//! R155: players who aren't using the app, run by the DM.
use Operation::*;
use aurora_combat_tracker::party::initiative::FightEdit;
use aurora_combat_tracker::party::{PartyError, Principal, RoomService, wire::*};
use serde_json::{Value, json};
use std::{fs, path::PathBuf};
use uuid::Uuid;

const HOST: Principal = Principal::LocalHost;
const PLAYER: Principal = Principal::Paired(Uuid::from_u128(7));
const ALLY: Principal = Principal::Paired(Uuid::from_u128(8));

struct Database(PathBuf);
impl Drop for Database {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn command(room_id: Uuid, command: Operation) -> Command {
    Command {
        version: VERSION,
        room_id,
        command_id: Uuid::new_v4(),
        command,
    }
}

fn view(service: &RoomService, room: Uuid, who: Principal) -> Value {
    service.poll(who, room, 0).unwrap().combat.unwrap()
}

fn try_edit(
    service: &mut RoomService,
    room: Uuid,
    who: Principal,
    edit: Value,
) -> Result<(), PartyError> {
    let board = view(service, room, HOST);
    service
        .execute(
            who,
            &command(
                room,
                Initiative(FightEdit {
                    encounter_id: serde_json::from_value(board["id"].clone()).unwrap(),
                    expected_revision: board["revision"].as_u64().unwrap(),
                    edit: serde_json::from_value(edit).unwrap(),
                }),
            ),
        )
        .map(|_| ())
}

fn edit(service: &mut RoomService, room: Uuid, who: Principal, edit: Value) {
    try_edit(service, room, who, edit).unwrap();
}

fn wolf() -> Value {
    let pack: Value = serde_json::from_str(include_str!(
        "../content/monster-packs/srd-5.1-monsters.json"
    ))
    .unwrap();
    let monster = pack["monsters"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == "ID_SRD51_MONSTER_WOLF")
        .unwrap()
        .clone();
    json!({"schema_version":pack["schema_version"],"pack":pack["info"],"revision":Uuid::new_v4(),"monster":monster})
}

struct Table {
    _db: Database,
    service: RoomService,
    room: Uuid,
    wolves: Vec<Value>,
}

/// A running DM room: Lark at 16, Wren at 15 and two hidden wolves at 10.
fn table() -> Table {
    let db =
        Database(std::env::temp_dir().join(format!("aurora-tools-{}.sqlite3", Uuid::new_v4())));
    let mut service = RoomService::open(&db.0).unwrap();
    let room = Uuid::new_v4();
    service
        .execute(
            HOST,
            &command(
                room,
                Create {
                    mode: HostMode::Dm,
                    name: "Warden".into(),
                },
            ),
        )
        .unwrap();
    for (who, name, score) in [(PLAYER, "Lark", 16), (ALLY, "Wren", 15)] {
        service
            .execute(who, &command(room, Join { name: name.into() }))
            .unwrap();
        edit(
            &mut service,
            room,
            who,
            json!({"kind":"submit","score":score,"companions":[]}),
        );
    }
    edit(
        &mut service,
        room,
        HOST,
        json!({"kind":"add_monsters","template":wolf(),"count":2,"score":10}),
    );
    edit(&mut service, room, HOST, json!({"kind":"start"}));
    let rows = view(&service, room, HOST)["rows"]
        .as_array()
        .unwrap()
        .clone();
    let wolves = rows
        .iter()
        .filter(|r| r.get("enemy").is_some())
        .map(|r| r["id"].clone())
        .collect();
    Table {
        _db: db,
        service,
        room,
        wolves,
    }
}

fn add(t: &mut Table, guest: Value) -> Value {
    let mut request = json!({"kind":"guest"});
    for (key, value) in guest.as_object().unwrap() {
        request[key] = value.clone();
    }
    edit(&mut t.service, t.room, HOST, request);
    let name = guest["name"].as_str().unwrap().trim();
    let board = view(&t.service, t.room, HOST);
    row_named(&board, name)
        .or_else(|| {
            let bench = board["guests"].as_array().unwrap();
            bench.iter().find(|g| g["enemy"]["name"] == name)
        })
        .unwrap()["id"]
        .clone()
}

fn row_named<'a>(board: &'a Value, name: &str) -> Option<&'a Value> {
    board["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == name)
}

fn row(board: &Value, id: &Value) -> Value {
    let rows = board["rows"].as_array().unwrap();
    rows.iter().find(|r| r["id"] == *id).unwrap().clone()
}

fn map_row(t: &Table, id: &Value) -> Value {
    row(
        &t.service.table_view(HOST, t.room).unwrap()["encounter"],
        id,
    )
}

fn hp(t: &mut Table, id: &Value, healing: bool, amount: u32) -> Result<(), PartyError> {
    let row = serde_json::from_value(id.clone()).unwrap();
    let op = t.service.map_hp(HOST, t.room, row, healing, amount)?;
    t.service.execute(HOST, &command(t.room, op)).map(|_| ())
}

fn sam() -> Value {
    json!({"name":"Sam","class":"Cleric","hp":20,"max_hp":20,"ac":16,"score":12})
}

#[test]
fn a_guest_is_a_player_to_everyone_and_only_the_dm_sees_the_numbers() {
    let mut t = table();
    let id = add(&mut t, sam());
    let dm = row(&view(&t.service, t.room, HOST), &id);
    assert_eq!(dm["guest"], true);
    assert_eq!(dm["enemy"]["hp"], 20);
    assert_eq!(dm["enemy"]["guest"]["class"], "Cleric");
    assert!(dm.get("actions").is_none(), "no monster actions");
    // Another player sees a name and a place in the order, as for any other player.
    let seen = row(&view(&t.service, t.room, PLAYER), &id);
    assert_eq!((&seen["name"], &seen["score"]), (&json!("Sam"), &json!(12)));
    assert_eq!(seen["guest"], true);
    assert!(
        seen["shared"].is_array(),
        "sheets read this as a player's row"
    );
    let text = view(&t.service, t.room, PLAYER).to_string();
    assert!(
        !text.contains("max_hp") && !text.contains("\"ac\""),
        "{text}"
    );
    // On the map they are a player token with a class icon.
    let token = map_row(&t, &id);
    assert_eq!(token["kind"], "player");
    assert_eq!(token["look"]["class"], "Cleric");
    assert_eq!(token["hp_fraction"], 1.0);
    // Only the DM adds or changes them.
    let request = json!({"kind":"guest","name":"Kit"});
    assert!(try_edit(&mut t.service, t.room, PLAYER, request).is_err());
    let seat = json!({"kind":"seat_guest","id":id,"score":1});
    assert!(try_edit(&mut t.service, t.room, PLAYER, seat).is_err());
}

#[test]
fn a_name_is_enough_and_each_name_is_used_once() {
    let mut t = table();
    let id = add(&mut t, json!({"name":" Kit "}));
    let board = view(&t.service, t.room, HOST);
    assert_eq!(board["guests"][0]["enemy"]["name"], "Kit");
    assert!(row_named(&board, "Kit").is_none(), "no roll, no place yet");
    let again = json!({"kind":"guest","name":"kit"});
    assert!(try_edit(&mut t.service, t.room, HOST, again).is_err());
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"seat_guest","id":id,"score":14}),
    );
    let token = map_row(&t, &id);
    assert_eq!(token["no_hp"], true);
    assert!(token.get("hp_fraction").is_none());
    assert!(
        hp(&mut t, &id, false, 3).is_err(),
        "nothing to take it from"
    );
    // What an enemy can do makes no sense here.
    for wrong in [
        json!({"kind":"reveal","id":id,"revealed":false}),
        json!({"kind":"duplicate","id":id}),
        json!({"kind":"group","id":id}),
        json!({"kind":"add_lair","owner":id}),
    ] {
        assert!(
            try_edit(&mut t.service, t.room, HOST, wrong.clone()).is_err(),
            "{wrong}"
        );
    }
    // Editing keeps the row, and can start or stop the HP.
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"guest","id":id,"name":"Kit","hp":9,"max_hp":9,"score":3,"passive_perception":13}),
    );
    let kit = row(&view(&t.service, t.room, HOST), &id);
    // R221: only the DM reads it.
    assert_eq!(kit["enemy"]["guest"]["passive_perception"], 13);
    let seen = view(&t.service, t.room, PLAYER).to_string();
    assert!(!seen.contains("passive_perception"), "{seen}");
    assert_eq!((&kit["score"], &kit["enemy"]["hp"]), (&json!(3), &json!(9)));
}

#[test]
fn a_guest_at_zero_keeps_their_turn_until_healed() {
    let mut t = table();
    let id = add(&mut t, sam());
    hp(&mut t, &id, false, 25).unwrap();
    let seen = row(&view(&t.service, t.room, PLAYER), &id);
    assert_eq!(seen["down"], true);
    assert_eq!(map_row(&t, &id)["down"], true);
    let log = view(&t.service, t.room, HOST)["log"].to_string();
    assert!(!log.contains("\"down\""), "a guest isn't a kill: {log}");
    // Lark, Wren, then Sam at 12: still their turn, for a death save.
    for _ in 0..2 {
        edit(&mut t.service, t.room, HOST, json!({"kind":"next"}));
    }
    assert_eq!(view(&t.service, t.room, HOST)["current"], id);
    let mut enemy = row(&view(&t.service, t.room, HOST), &id)["enemy"].clone();
    enemy["conditions"] = json!("Prone, Stable");
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"enemy","id":id,"score":12,"enemy":enemy}),
    );
    let seen = row(&view(&t.service, t.room, PLAYER), &id);
    assert_eq!(seen["stable"], true);
    assert_eq!(seen["conditions"], json!(["Prone"]));
    // Hurt again, they are dying again.
    hp(&mut t, &id, false, 1).unwrap();
    let dying = row(&view(&t.service, t.room, HOST), &id)["enemy"].clone();
    assert_eq!(dying["conditions"], "Prone");
    // Dead, their turn is skipped like a fallen enemy's.
    let mut dead = dying.clone();
    dead["conditions"] = json!("Prone, Dead");
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"enemy","id":id,"score":12,"enemy":dead}),
    );
    for _ in 0..5 {
        edit(&mut t.service, t.room, HOST, json!({"kind":"next"}));
        assert_ne!(view(&t.service, t.room, HOST)["current"], id);
    }
    hp(&mut t, &id, true, 4).unwrap();
    let dm = row(&view(&t.service, t.room, HOST), &id);
    assert_eq!(dm["enemy"]["conditions"], "Prone");
    assert_eq!(dm["guest"], true);
    assert!(map_row(&t, &id).get("down").is_none());
}

#[test]
fn a_guest_stays_with_the_party_between_fights() {
    let mut t = table();
    let id = add(&mut t, sam());
    hp(&mut t, &id, false, 5).unwrap();
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"remove","id":id}),
    );
    let board = view(&t.service, t.room, HOST);
    assert_eq!(board["guests"][0]["id"], id);
    assert!(view(&t.service, t.room, PLAYER).get("guests").is_none());
    let table = t.service.table_view(HOST, t.room).unwrap();
    assert_eq!(table["encounter"]["bench"], json!([id]));
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"seat_guest","id":id,"score":8}),
    );
    edit(&mut t.service, t.room, HOST, json!({"kind":"end"}));
    edit(&mut t.service, t.room, HOST, json!({"kind":"new"}));
    let board = view(&t.service, t.room, HOST);
    assert_eq!(board["rows"], json!([]));
    assert_eq!(board["guests"][0]["enemy"]["hp"], 15, "HP carries over");
    edit(&mut t.service, t.room, HOST, json!({"kind":"rest_guests"}));
    assert_eq!(
        view(&t.service, t.room, HOST)["guests"][0]["enemy"]["hp"],
        20
    );
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"forget_guest","id":id}),
    );
    assert_eq!(view(&t.service, t.room, HOST)["guests"], json!([]));
    let gone = json!({"kind":"seat_guest","id":id,"score":8});
    assert!(try_edit(&mut t.service, t.room, HOST, gone).is_err());
}

#[test]
fn saved_fights_leave_a_guests_hp_alone() {
    let mut t = table();
    let id = add(&mut t, sam());
    for (name, enemies_only) in [("wolves", true), ("night one", false)] {
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"save","name":name,"enemies_only":enemies_only}),
        );
    }
    let saved = view(&t.service, t.room, HOST)["save_details"].clone();
    let prepared = saved
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "wolves");
    assert_eq!(prepared.unwrap()["enemies"].as_array().unwrap().len(), 2);
    hp(&mut t, &id, false, 12).unwrap();
    edit(&mut t.service, t.room, HOST, json!({"kind":"end"}));
    for name in ["wolves", "night one"] {
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"load","name":name}),
        );
        let board = view(&t.service, t.room, HOST);
        assert_eq!(row(&board, &id)["enemy"]["hp"], 8, "{name}");
        assert_eq!(board["guests"], json!([]), "{name}");
    }
}

#[test]
fn damage_the_dm_records_reaches_a_guest() {
    let mut t = table();
    let sam = add(&mut t, sam());
    let kit = add(&mut t, json!({"name":"Kit","score":11}));
    let bite = t.wolves[0].clone();
    let rule = row(&view(&t.service, t.room, HOST), &bite)["actions"]["rules"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "Bite")
        .unwrap()["id"]
        .clone();
    let action = Uuid::new_v4();
    let strikes = [Uuid::new_v4(), Uuid::new_v4()];
    let input: Vec<Value> = strikes
        .iter()
        .zip([&sam, &kit])
        .map(|(id, target)| {
            json!({"id":id,"rule":rule,"target":target,"target_note":"","total":null,
                "outcome":"hit","attack_roll":null,"assist_damage":false})
        })
        .collect();
    while view(&t.service, t.room, HOST)["current"] != bite {
        edit(&mut t.service, t.room, HOST, json!({"kind":"next"}));
    }
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"monster_action","id":bite,"action":{"kind":"record",
            "action":{"id":action,"rule":rule,"note":"","strikes":input}}}),
    );
    for strike in strikes {
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"finalize_damage","action_id":action,"strike_id":strike,
                "decision":{"kind":"final","amount":7}}),
        );
        let board = view(&t.service, t.room, HOST);
        assert_eq!(board["damage"][strike.to_string()]["taken"], 7);
    }
    let board = view(&t.service, t.room, HOST);
    assert_eq!(row(&board, &sam)["enemy"]["hp"], 13);
    assert!(row(&board, &kit)["enemy"]["hp"].is_null());
    let hits = board["log"].as_array().unwrap().iter();
    assert_eq!(
        hits.filter(|e| e["kind"] == "damage" && e["amount"] == 7)
            .count(),
        2
    );
    // An area spell too, settled by the DM.
    let area = Uuid::new_v4();
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"queue_damage","request":{"id":area,"label":"Fire","amount":6,"targets":[sam, kit]}}),
    );
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"apply_area","id":area,"results":[
            {"row":sam,"amount":6,"save":"failed"},{"row":kit,"amount":6,"save":"failed"}]}),
    );
    assert_eq!(row(&view(&t.service, t.room, HOST), &sam)["enemy"]["hp"], 7);
    // R173: taking the damage back opens each strike again, also for a guest who keeps their
    // own HP and was only told the number.
    let undo = |t: &mut Table| {
        let last = view(&t.service, t.room, HOST)["hp_undo"].clone();
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"undo_hp","id":last["id"]}),
        );
        last
    };
    undo(&mut t);
    let told = undo(&mut t);
    assert_eq!(told["rows"][0]["row"], kit);
    assert_eq!(told["rows"][0]["told"], 7);
    undo(&mut t);
    let board = view(&t.service, t.room, HOST);
    assert_eq!(row(&board, &sam)["enemy"]["hp"], 20);
    assert_eq!((&board["damage"], &board["log"]), (&json!({}), &json!([])));
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"finalize_damage","action_id":action,"strike_id":strikes[0],
            "decision":{"kind":"final","amount":2}}),
    );
    assert_eq!(
        row(&view(&t.service, t.room, HOST), &sam)["enemy"]["hp"],
        18
    );
}

#[test]
fn the_table_screen_lists_a_guest_with_the_party() {
    let mut t = table();
    let id = add(&mut t, sam());
    let screen = t.service.screen_view(HOST, t.room).unwrap();
    let text = screen.to_string();
    assert!(text.contains("Sam") && !text.contains("hp"), "{text}");
    let rows = screen["combat"]["rows"]
        .as_array()
        .or(screen["rows"].as_array());
    let sam = rows.unwrap().iter().find(|r| r["id"] == id).unwrap();
    assert_eq!(sam["kind"], "player");
}

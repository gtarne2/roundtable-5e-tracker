//! R102 turn flow: defeated enemies skipped, up next in the view, rolled monster HP.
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

fn board(service: &RoomService, room: Uuid) -> Value {
    service.poll(HOST, room, 0).unwrap().combat.unwrap()
}

fn try_edit(
    service: &mut RoomService,
    room: Uuid,
    who: Principal,
    edit: Value,
) -> Result<(), PartyError> {
    let view = board(service, room);
    service
        .execute(
            who,
            &command(
                room,
                Initiative(FightEdit {
                    encounter_id: serde_json::from_value(view["id"].clone()).unwrap(),
                    expected_revision: view["revision"].as_u64().unwrap(),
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
    monster("ID_SRD51_MONSTER_WOLF")
}

fn monster(id: &str) -> Value {
    let pack: Value = serde_json::from_str(include_str!(
        "../content/monster-packs/srd-5.1-monsters.json"
    ))
    .unwrap();
    let monster = pack["monsters"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == id)
        .unwrap()
        .clone();
    json!({"schema_version":pack["schema_version"],"pack":pack["info"],"revision":Uuid::new_v4(),"monster":monster})
}

fn open() -> (Database, RoomService) {
    let db =
        Database(std::env::temp_dir().join(format!("aurora-turns-{}.sqlite3", Uuid::new_v4())));
    let service = RoomService::open(&db.0).unwrap();
    (db, service)
}

/// A DM room with Lark at 16, Wren at 15 and `wolves` wolves at 10.
fn room(service: &mut RoomService, room: Uuid, extra: Value) {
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
            service,
            room,
            who,
            json!({"kind":"submit","score":score,"companions":[]}),
        );
    }
    let mut add = json!({"kind":"add_monsters","template":wolf(),"count":2,"score":10});
    for (key, value) in extra.as_object().unwrap() {
        add[key] = value.clone();
    }
    edit(service, room, HOST, add);
}

fn rows(service: &RoomService, room: Uuid) -> Vec<Value> {
    board(service, room)["rows"].as_array().unwrap().clone()
}

fn name_of(service: &RoomService, room: Uuid, key: &str) -> String {
    let view = board(service, room);
    let id = view[key].clone();
    let row = view["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == id)
        .cloned();
    row.map(|r| {
        r.get("enemy")
            .map(|e| e["alias"].as_str().unwrap().to_string())
            .unwrap_or_else(|| r["name"].as_str().unwrap().to_string())
    })
    .unwrap_or_default()
}

fn set_hp(service: &mut RoomService, room: Uuid, row: &Value, hp: u64) {
    let mut enemy = row["enemy"].clone();
    enemy["hp"] = json!(hp);
    enemy.as_object_mut().unwrap().remove("template");
    enemy.as_object_mut().unwrap().remove("timers");
    edit(
        service,
        room,
        HOST,
        json!({"kind":"enemy","id":row["id"],"score":row["score"],"enemy":enemy}),
    );
}

#[test]
fn defeated_enemies_lose_their_turn_and_players_keep_theirs() {
    let (_db, mut service) = open();
    let id = Uuid::new_v4();
    room(&mut service, id, json!({}));
    let wolves: Vec<Value> = rows(&service, id)
        .into_iter()
        .filter(|r| r.get("enemy").is_some())
        .collect();
    edit(&mut service, id, HOST, json!({"kind":"start"}));
    assert_eq!(name_of(&service, id, "current"), "Lark");
    assert_eq!(
        name_of(&service, id, "next"),
        "Wren",
        "up next follows the order"
    );

    set_hp(&mut service, id, &wolves[0], 0);
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    assert_eq!(name_of(&service, id, "current"), "Wren");
    assert_eq!(
        name_of(&service, id, "next"),
        "Wolf 2",
        "up next skips the defeated wolf"
    );
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    assert_eq!(name_of(&service, id, "current"), "Wolf 2");

    // With every wolf down, Wren's turn wraps straight back to Lark in a new round.
    let living = rows(&service, id)
        .into_iter()
        .find(|r| r["id"] == wolves[1]["id"])
        .unwrap();
    set_hp(&mut service, id, &living, 0);
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    assert_eq!(name_of(&service, id, "current"), "Lark");
    assert_eq!(board(&service, id)["round"], 2);
    let current = board(&service, id)["current"].clone();
    edit(
        &mut service,
        id,
        PLAYER,
        json!({"kind":"end_turn","id":current}),
    );
    assert_eq!(name_of(&service, id, "current"), "Wren");
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    assert_eq!(name_of(&service, id, "current"), "Lark");
    assert_eq!(board(&service, id)["round"], 3);

    // A healed wolf gets its turn back; the DM can still put a defeated one on turn by hand.
    set_hp(&mut service, id, &living, 5);
    assert_eq!(name_of(&service, id, "next"), "Wren");
    edit(
        &mut service,
        id,
        HOST,
        json!({"kind":"correct","id":wolves[0]["id"]}),
    );
    assert_eq!(name_of(&service, id, "current"), "Wolf 1");
    assert_eq!(name_of(&service, id, "next"), "Wolf 2");
}

/// R151: a troll dies only if it starts its turn at 0 HP and doesn't regenerate, so its turn
/// still comes, until the DM marks it Dead.
#[test]
fn a_troll_at_0_hp_keeps_its_turn_until_it_is_dead() {
    let (_db, mut service) = open();
    let id = Uuid::new_v4();
    room(&mut service, id, json!({}));
    edit(
        &mut service,
        id,
        HOST,
        json!({"kind":"add_monsters","template":monster("ID_SRD51_MONSTER_TROLL"),"count":1,"score":1}),
    );
    edit(&mut service, id, HOST, json!({"kind":"start"}));
    for row in rows(&service, id) {
        if row.get("enemy").is_some() {
            set_hp(&mut service, id, &row, 0);
        }
    }
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    assert_eq!(name_of(&service, id, "current"), "Wren");
    assert_eq!(name_of(&service, id, "next"), "Troll");
    let mut troll = rows(&service, id)
        .into_iter()
        .find(|r| r["name"] == "Troll")
        .unwrap();
    troll["enemy"]["conditions"] = json!("Prone, dead");
    set_hp(&mut service, id, &troll, 0);
    assert_eq!(name_of(&service, id, "next"), "Lark");
}

#[test]
fn monster_hp_can_be_rolled_from_hit_dice() {
    let (_db, mut service) = open();
    let id = Uuid::new_v4();
    room(&mut service, id, json!({}));
    let average: Vec<u64> = rows(&service, id)
        .iter()
        .filter_map(|r| r.get("enemy").map(|e| e["max_hp"].as_u64().unwrap()))
        .collect();
    assert_eq!(average, vec![11, 11], "the printed average by default");

    let rolled = Uuid::new_v4();
    room(&mut service, rolled, json!({"roll_hp": true}));
    let mut seen = std::collections::BTreeSet::new();
    for _ in 0..30 {
        edit(
            &mut service,
            rolled,
            HOST,
            json!({"kind":"add_monsters","template":wolf(),"count":3,"score":9,"roll_hp":true}),
        );
    }
    for row in rows(&service, rolled) {
        if let Some(enemy) = row.get("enemy") {
            let hp = enemy["hp"].as_u64().unwrap();
            assert_eq!(enemy["max_hp"].as_u64(), Some(hp));
            assert!((4..=18).contains(&hp), "2d8+2 rolled {hp}");
            seen.insert(hp);
        }
    }
    assert!(seen.len() > 3, "rolls vary: {seen:?}");
}

/// R176: removing the creature whose turn it is moves on from its place in the order.
#[test]
fn removing_the_current_creature_goes_on_to_the_next_one() {
    let (_db, mut service) = open();
    let id = Uuid::new_v4();
    room(&mut service, id, json!({}));
    let wolves: Vec<Value> = rows(&service, id)
        .into_iter()
        .filter(|r| r.get("enemy").is_some())
        .collect();
    edit(&mut service, id, HOST, json!({"kind":"start"}));
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    assert_eq!(name_of(&service, id, "current"), "Wolf 1");
    edit(
        &mut service,
        id,
        HOST,
        json!({"kind":"remove","id":wolves[0]["id"]}),
    );
    assert_eq!(board(&service, id)["current"], wolves[1]["id"]);
    assert_eq!(board(&service, id)["round"], 1);
    // The last one in the order hands over to the top, in a new round.
    edit(
        &mut service,
        id,
        HOST,
        json!({"kind":"remove","id":wolves[1]["id"]}),
    );
    assert_eq!(name_of(&service, id, "current"), "Lark");
    assert_eq!(board(&service, id)["round"], 2);
}

/// R193: Undo Next Turn puts back the turn, the round, timers and spent actions, once.
#[test]
fn next_turn_can_be_taken_back() {
    let (_db, mut service) = open();
    let id = Uuid::new_v4();
    room(&mut service, id, json!({"count": 1}));
    edit(&mut service, id, HOST, json!({"kind":"start"}));
    assert!(board(&service, id)["turn_undo"].is_null());
    let wolf = rows(&service, id)[2].clone();
    // Restrained until the end of the wolf's own turn.
    edit(
        &mut service,
        id,
        HOST,
        json!({"kind":"add_timer","id":wolf["id"],"timer":{"id":Uuid::new_v4(),"name":"Restrained","remaining":1,"ends":"end"}}),
    );
    for _ in 0..2 {
        edit(&mut service, id, HOST, json!({"kind":"next"}));
    }
    assert_eq!(name_of(&service, id, "current"), "Wolf");
    let budget = |action: bool| json!({"kind":"monster_action","id":wolf["id"],"action":{"kind":"correct_budget","action":action,"bonus":true,"reaction":false,"legendary_max":0,"legendary_left":0,"legendary_reset":"start"}});
    edit(&mut service, id, HOST, budget(false));
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    let after = board(&service, id);
    assert_eq!(after["round"], 2);
    assert_eq!(after["turn_undo"], wolf["id"]);
    assert_eq!(after["rows"][2]["enemy"]["timers"][0]["remaining"], 0);
    let to = after["current"].clone();
    assert!(
        try_edit(
            &mut service,
            id,
            HOST,
            json!({"kind":"undo_turn","to":wolf["id"]})
        )
        .is_err()
    );
    assert!(
        try_edit(
            &mut service,
            id,
            PLAYER,
            json!({"kind":"undo_turn","to":to})
        )
        .is_err()
    );
    edit(&mut service, id, HOST, json!({"kind":"undo_turn","to":to}));
    let back = board(&service, id);
    assert_eq!(back["round"], 1);
    assert_eq!(name_of(&service, id, "current"), "Wolf");
    assert_eq!(back["rows"][2]["enemy"]["timers"][0]["remaining"], 1);
    assert_eq!(back["rows"][2]["actions"]["action"], false);
    assert!(back["turn_undo"].is_null(), "it goes back one turn");
    // The next one can be taken back again, until the DM corrects the turn by hand.
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    assert_eq!(board(&service, id)["turn_undo"], wolf["id"]);
    let lark = rows(&service, id)[0]["id"].clone();
    let wren = rows(&service, id)[1]["id"].clone();
    edit(&mut service, id, HOST, json!({"kind":"correct","id":wren}));
    edit(&mut service, id, HOST, json!({"kind":"correct","id":lark}));
    assert!(board(&service, id)["turn_undo"].is_null());
}

/// R185: Legendary Resistance counts its uses, and a repeated click spends one.
#[test]
fn legendary_resistance_counts_down() {
    let (_db, mut service) = open();
    let id = Uuid::new_v4();
    room(
        &mut service,
        id,
        json!({"template": monster("ID_SRD51_MONSTER_LICH"), "count": 1}),
    );
    let lich = rows(&service, id)[2].clone();
    assert_eq!(lich["actions"]["resistance"], json!({"max":3,"left":3}));
    let resist = |used: u32| json!({"kind":"monster_action","id":lich["id"],"action":{"kind":"resist","used":used}});
    edit(&mut service, id, HOST, resist(1));
    edit(&mut service, id, HOST, resist(1));
    assert_eq!(rows(&service, id)[2]["actions"]["resistance"]["left"], 2);
    assert!(try_edit(&mut service, id, HOST, resist(4)).is_err());
}

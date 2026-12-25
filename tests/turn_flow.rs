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
    assert_eq!(name_of(&service, id, "next"), "Lark");
}

/// The row with this players' name.
fn find(service: &RoomService, room: Uuid, name: &str) -> Value {
    let rows = rows(service, room).into_iter();
    rows.into_iter().find(|r| r["name"] == name).unwrap()
}

/// R220: enemies of one kind on one initiative take one turn.
#[test]
fn a_group_of_monsters_takes_one_turn() {
    let (_db, mut service) = open();
    let id = Uuid::new_v4();
    room(&mut service, id, json!({"count":3}));
    let start = |service: &mut RoomService, edge: &str, remaining: u32, row: &Value| {
        let timer = json!({"id":Uuid::new_v4(),"name":edge,"remaining":remaining,"ends":edge});
        edit(
            service,
            id,
            HOST,
            json!({"kind":"add_timer","id":row["id"],"timer":timer}),
        );
    };
    let third = find(&service, id, "Wolf 3");
    start(&mut service, "start", 1, &third);
    start(&mut service, "end", 1, &third);
    edit(&mut service, id, HOST, json!({"kind":"start"}));
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    let lead = find(&service, id, "Wolf 1");
    assert_eq!(lead["group"], json!({"name":"Wolf × 3","count":3}));
    assert_eq!(find(&service, id, "Wolf 3")["with"], lead["id"]);
    // Players hear nothing of a hidden group.
    let seen = service.poll(PLAYER, id, 0).unwrap().combat.unwrap();
    assert!(!seen.to_string().contains("\"with\"") && !seen.to_string().contains("\"group\""));

    // Reveal the third: the group's turn will stand on the wolf players can see.
    edit(
        &mut service,
        id,
        HOST,
        json!({"kind":"reveal","id":third["id"],"revealed":true}),
    );
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    let view = board(&service, id);
    assert_eq!(view["current"], third["id"]);
    let left = |service: &RoomService| {
        let row = find(service, id, "Wolf 3");
        let timers = row["enemy"]["timers"].as_array().unwrap().clone();
        timers
            .iter()
            .map(|t| t["remaining"].as_u64().unwrap())
            .collect::<Vec<_>>()
    };
    assert_eq!(left(&service), [0, 1], "every member's turn starts");
    // The hidden two are nobody's business, and the count would give them away.
    let seen = service.poll(PLAYER, id, 0).unwrap().combat.unwrap();
    assert!(!seen.to_string().contains("\"with\"") && !seen.to_string().contains("\"group\""));

    // Any member can act on the shared turn.
    for name in ["Wolf 1", "Wolf 2"] {
        let wolf = find(&service, id, name);
        edit(
            &mut service,
            id,
            HOST,
            json!({"kind":"monster_action","id":wolf["id"],"action":{"kind":"record","action":{
            "id":Uuid::new_v4(),"rule":"pack:actions.bite","note":"","strikes":[{"id":Uuid::new_v4(),"rule":"pack:actions.bite",
            "target":null,"target_note":"","total":16,"outcome":"miss"}]}}}),
        );
        assert_eq!(find(&service, id, name)["actions"]["action"], false);
    }
    // The one holding the turn falls, and the others keep it.
    let fallen = find(&service, id, "Wolf 3");
    set_hp(&mut service, id, &fallen, 0);
    assert_eq!(find(&service, id, "Wolf 3")["group"]["name"], "Wolf × 2");
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    assert_eq!(name_of(&service, id, "current"), "Lark");
    assert_eq!(board(&service, id)["round"], 2);
    assert_eq!(left(&service), [0, 0], "every member's turn ends");

    // Split up, each takes its own turn.
    edit(
        &mut service,
        id,
        HOST,
        json!({"kind":"together","id":lead["id"],"together":false}),
    );
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    for name in ["Wolf 1", "Wolf 2", "Lark"] {
        edit(&mut service, id, HOST, json!({"kind":"next"}));
        assert_eq!(name_of(&service, id, "current"), name);
    }
}

/// R222: fled and surrendered enemies lose their turns; one on the party's side keeps its own.
#[test]
fn enemies_flee_surrender_and_change_sides() {
    let (_db, mut service) = open();
    let id = Uuid::new_v4();
    room(&mut service, id, json!({"count":4}));
    let wolf = |service: &RoomService, n: u32| find(service, id, &format!("Wolf {n}"));
    let stance = |service: &mut RoomService, n: u32, stance: Value| {
        let row = wolf(service, n)["id"].clone();
        edit(
            service,
            id,
            HOST,
            json!({"kind":"stance","ids":[row],"stance":stance}),
        );
    };
    edit(&mut service, id, HOST, json!({"kind":"start"}));
    stance(&mut service, 1, json!("fled"));
    stance(&mut service, 2, json!("surrendered"));
    stance(&mut service, 3, json!("ally"));
    assert_eq!(wolf(&service, 3)["enemy"]["revealed"], true);
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    assert_eq!(name_of(&service, id, "current"), "Wolf 3");
    assert!(wolf(&service, 3).get("group").is_none(), "it left its pack");
    // An HP change keeps the side. A friend who falls is not a beaten enemy.
    let third = wolf(&service, 3);
    set_hp(&mut service, id, &third, 0);
    assert_eq!(wolf(&service, 3)["stance"], "ally");
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    assert_eq!(name_of(&service, id, "current"), "Wolf 4");
    // Changing your mind leaves one line for the recap, or none.
    stance(&mut service, 2, json!("fled"));
    stance(&mut service, 1, Value::Null);
    edit(&mut service, id, HOST, json!({"kind":"end"}));
    let log = board(&service, id)["log"].as_array().unwrap().clone();
    let of = |kind: &str| {
        log.iter()
            .filter(|e| e["kind"] == kind)
            .cloned()
            .collect::<Vec<_>>()
    };
    let told: Vec<_> = of("stance")
        .iter()
        .map(|e| (e["who"]["name"].clone(), e["stance"].clone()))
        .collect();
    assert_eq!(
        told,
        [
            (json!("Wolf 3"), json!("ally")),
            (json!("Wolf 2"), json!("fled"))
        ]
    );
    assert!(of("down").is_empty());
    // Players hear about the friend, and nothing about the hidden one that fled.
    let seen = service.poll(PLAYER, id, 0).unwrap().combat.unwrap();
    assert!(!seen.to_string().contains("fled"));
    assert!(
        try_edit(
            &mut service,
            id,
            PLAYER,
            json!({"kind":"stance","ids":[third["id"]]})
        )
        .is_err()
    );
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

/// Timers on a row as (name, turns left).
fn timers_on(service: &RoomService, id: Uuid, name: &str) -> Vec<(String, u64)> {
    let row = find(service, id, name);
    let list = row["enemy"]["timers"].as_array().cloned();
    list.unwrap_or_default()
        .iter()
        .map(|t| {
            let name = t["name"].as_str().unwrap().to_string();
            (name, t["remaining"].as_u64().unwrap())
        })
        .collect()
}

/// R176 with R220: a group keeps its turn when the member holding it is removed.
#[test]
fn removing_a_group_member_keeps_the_groups_turn() {
    let (_db, mut service) = open();
    let id = Uuid::new_v4();
    room(&mut service, id, json!({"count":3}));
    let holder = find(&service, id, "Wolf 1");
    for (on, name, ends) in [("Wolf 2", "own", "start"), ("Wolf 3", "his", "end")] {
        let on = find(&service, id, on);
        let mut timer = json!({"id":Uuid::new_v4(),"name":name,"remaining":3,"ends":ends});
        if name == "his" {
            timer["anchor"] = holder["id"].clone();
        }
        let add = json!({"kind":"add_timer","id":on["id"],"timer":timer});
        edit(&mut service, id, HOST, add);
    }
    edit(&mut service, id, HOST, json!({"kind":"start"}));
    for _ in 0..2 {
        edit(&mut service, id, HOST, json!({"kind":"next"}));
    }
    assert_eq!(board(&service, id)["current"], holder["id"]);
    assert_eq!(timers_on(&service, id, "Wolf 2"), [("own".into(), 2)]);

    let round = board(&service, id)["round"].clone();
    let gone = json!({"kind":"remove","id":holder["id"]});
    edit(&mut service, id, HOST, gone);
    let view = board(&service, id);
    assert_eq!(view["current"], find(&service, id, "Wolf 2")["id"]);
    assert_eq!(view["round"], round);
    // The turn didn't start again, and nothing has ended.
    assert_eq!(timers_on(&service, id, "Wolf 2"), [("own".into(), 2)]);
    assert_eq!(timers_on(&service, id, "Wolf 3"), [("his".into(), 3)]);

    // What counted the removed wolf's turns counts the group's.
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    assert_eq!(name_of(&service, id, "current"), "Lark");
    assert_eq!(timers_on(&service, id, "Wolf 3"), [("his".into(), 2)]);
}

/// R239 with R176 and R220: new rolls every round don't lose the end of a group's turn, or the
/// turns of the fallen at the end of the order.
#[test]
fn rolling_every_round_keeps_timers_of_groups_and_the_fallen() {
    let (_db, mut service) = open();
    let id = Uuid::new_v4();
    room(&mut service, id, json!({}));
    let ogre = json!({"kind":"add_monsters","template":monster("ID_SRD51_MONSTER_OGRE"),"count":1,"score":5});
    edit(&mut service, id, HOST, ogre);
    let fallen = find(&service, id, "Ogre");
    set_hp(&mut service, id, &fallen, 0);
    for (name, anchor) in [("group", None), ("fallen", Some(&fallen))] {
        let on = find(&service, id, "Wolf 2");
        let mut timer = json!({"id":Uuid::new_v4(),"name":name,"remaining":5,"ends":"end"});
        if let Some(anchor) = anchor {
            timer["anchor"] = anchor["id"].clone();
        }
        let add = json!({"kind":"add_timer","id":on["id"],"timer":timer});
        edit(&mut service, id, HOST, add);
    }
    let rules = serde_json::from_value(json!({"initiative":"round"})).unwrap();
    service
        .execute(HOST, &command(id, SetRules { rules }))
        .unwrap();
    edit(&mut service, id, HOST, json!({"kind":"start"}));
    for _ in 0..2 {
        edit(&mut service, id, HOST, json!({"kind":"next"}));
    }
    // The wolves are last standing: the round waits, and nothing has ended yet.
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    let view = board(&service, id);
    assert!(view["rolling"].is_array() && view["turn_undo"].is_null());
    let both = |a, b| vec![("group".to_string(), a), ("fallen".to_string(), b)];
    assert_eq!(timers_on(&service, id, "Wolf 2"), both(5, 5));

    // The wolves are split by their new numbers, and Wolf 2 opens the round.
    let (one, two) = (
        find(&service, id, "Wolf 1")["id"].clone(),
        find(&service, id, "Wolf 2")["id"].clone(),
    );
    let scores = json!({one.as_str().unwrap():3, two.as_str().unwrap():20});
    edit(
        &mut service,
        id,
        HOST,
        json!({"kind":"reroll","scores":scores}),
    );
    edit(&mut service, id, HOST, json!({"kind":"next"}));
    let view = board(&service, id);
    assert_eq!(
        (&view["current"], &view["round"], &view["rolling"]),
        (&two, &json!(2), &Value::Null)
    );
    assert_eq!(timers_on(&service, id, "Wolf 2"), both(4, 4));
    // There is no old order to go back into.
    assert!(view["turn_undo"].is_null());
}

/// R235 with R220: more wolves share the wolves' turn even when a player ties with them.
#[test]
fn reinforcements_join_their_kind_past_a_tie() {
    let (_db, mut service) = open();
    let id = Uuid::new_v4();
    let wolf = wolf();
    room(&mut service, id, json!({"score":15, "template":wolf}));
    let lark = json!({"kind":"submit","score":15,"companions":[]});
    edit(&mut service, id, PLAYER, lark);
    let ogre = json!({"kind":"add_monsters","template":monster("ID_SRD51_MONSTER_OGRE"),"count":1,"score":15});
    edit(&mut service, id, HOST, ogre);
    let more = json!({"kind":"add_monsters","template":wolf,"count":2,"score":15});
    edit(&mut service, id, HOST, more);
    let lead = find(&service, id, "Wolf 1");
    assert_eq!(lead["group"], json!({"name":"Wolf × 4","count":4}));
}

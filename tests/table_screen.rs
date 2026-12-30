//! R153: what the table screen may show the players.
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

#[test]
fn the_table_screen_shows_only_what_players_see() {
    let mut t = table();
    t.service
        .publish(
            ALLY,
            t.room,
            Publication::Vitals {
                vitals: Vitals {
                    current_hp: Some(0),
                    max_hp: Some(20),
                    conditions: vec!["Poisoned".into()],
                    ..Default::default()
                },
            },
        )
        .unwrap();
    let wolf = t.wolves[0].clone();
    let dm = view(&t.service, t.room, HOST);
    let row = dm["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == wolf)
        .unwrap();
    let mut enemy = row["enemy"].clone();
    enemy["name"] = json!("Fang the traitor");
    enemy["alias"] = json!("Grey wolf");
    enemy["notes"] = json!("Flees at half");
    enemy["conditions"] = json!("Prone");
    enemy["hp"] = json!(4);
    enemy["max_hp"] = json!(11);
    let change = |t: &mut Table, enemy: &Value| {
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"enemy","id":wolf,"score":10,"enemy":enemy}),
        );
    };
    let screen = |t: &Table| t.service.screen_view(HOST, t.room).unwrap();
    let shown = |view: &Value| {
        view["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == wolf)
            .unwrap()
            .clone()
    };

    // Hidden: a DM turn and nothing else about it, even with Bloodied on.
    t.service.show_bloodied(t.room, true);
    change(&mut t, &enemy);
    let view_now = screen(&t);
    assert_eq!(
        shown(&view_now),
        json!({"id":wolf,"kind":"enemy","revealed":false,"name":"DM turn","down":false})
    );
    let text = view_now.to_string();
    for private in [
        "Fang",
        "Grey wolf",
        "Flees",
        "Prone",
        "member_id",
        "\"hp\"",
        "max_hp",
        "\"ac\"",
        "score",
        "template",
    ] {
        assert!(!text.contains(private), "{private} reached the screen");
    }
    assert_eq!(view_now["party"].as_array().unwrap().len(), 2);
    assert_eq!(view_now["running"], true);

    // A player's shared conditions and downed state show, without their HP.
    let wren = view_now["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "Wren")
        .unwrap();
    assert_eq!(wren["conditions"], json!(["Poisoned"]));
    assert_eq!(wren["down"], true);
    assert_eq!(wren["dead"], false);

    // Revealed: the alias, its conditions and Bloodied, still no numbers or DM name.
    enemy["revealed"] = json!(true);
    change(&mut t, &enemy);
    let row = shown(&screen(&t));
    assert_eq!(row["name"], "Grey wolf");
    assert_eq!(row["conditions"], json!(["Prone"]));
    assert_eq!(row["bloodied"], true);
    assert!(row.get("ac").is_none(), "AC stays with the DM by default");
    t.service.show_enemy_ac(t.room, true);
    assert!(shown(&screen(&t))["ac"].is_number());
    assert!(!screen(&t).to_string().contains("Fang"));
    t.service.show_bloodied(t.room, false);
    assert!(shown(&screen(&t)).get("bloodied").is_none());

    // Down, with the credit the map's kill moment would use.
    enemy["hp"] = json!(0);
    change(&mut t, &enemy);
    let row = shown(&screen(&t));
    assert_eq!(row["down"], true);
    assert!(row.get("felled").is_some());

    // Only the DM's own helper may ask.
    assert!(t.service.screen_view(PLAYER, t.room).is_err());
}

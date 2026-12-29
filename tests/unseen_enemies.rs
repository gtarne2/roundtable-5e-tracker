//! R265: enemies that stay out of the players' turn list until somebody can see them.
use Operation::*;
use aurora_combat_tracker::party::initiative::FightEdit;
use aurora_combat_tracker::party::{PartyError, Principal, RoomService, wire::*};
use serde_json::{Value, json};
use std::{fs, path::PathBuf};
use uuid::Uuid;

const HOST: Principal = Principal::LocalHost;
const LARK: Principal = Principal::Paired(Uuid::from_u128(7));
const WREN: Principal = Principal::Paired(Uuid::from_u128(8));

struct Table {
    path: PathBuf,
    service: RoomService,
    room: Uuid,
}
impl Drop for Table {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

impl Table {
    fn run(&mut self, who: Principal, command: Operation) -> Result<(), PartyError> {
        let command = Command {
            version: VERSION,
            room_id: self.room,
            command_id: Uuid::new_v4(),
            command,
        };
        self.service.execute(who, &command).map(|_| ())
    }
    fn view(&self, who: Principal) -> Value {
        self.service
            .poll(who, self.room, 0)
            .unwrap()
            .combat
            .unwrap()
    }
    fn try_edit(&mut self, who: Principal, edit: Value) -> Result<(), PartyError> {
        let board = self.view(HOST);
        let edit = FightEdit {
            encounter_id: serde_json::from_value(board["id"].clone()).unwrap(),
            expected_revision: board["revision"].as_u64().unwrap(),
            edit: serde_json::from_value(edit).unwrap(),
        };
        self.run(who, Initiative(edit))
    }
    fn edit(&mut self, edit: Value) {
        self.try_edit(HOST, edit).unwrap();
    }
    /// The map says players see these rows.
    fn seen(&mut self, rows: &[Uuid]) -> bool {
        match self.service.map_seen(HOST, self.room, rows).unwrap() {
            Some(op) => self.run(HOST, op).is_ok(),
            None => false,
        }
    }
    fn names(&self, who: Principal) -> Vec<String> {
        let view = self.view(who);
        (view["rows"].as_array().unwrap().iter())
            .map(|r| r["name"].as_str().unwrap().to_string())
            .collect()
    }
    fn turn(&self) -> String {
        let view = self.view(HOST);
        let row = (view["rows"].as_array().unwrap().iter()).find(|r| r["id"] == view["current"]);
        row.unwrap()["name"].as_str().unwrap().to_string()
    }
}

fn monster(id: &str) -> Value {
    let pack: Value = serde_json::from_str(include_str!(
        "../content/monster-packs/srd-5.1-monsters.json"
    ))
    .unwrap();
    let monster = (pack["monsters"].as_array().unwrap().iter())
        .find(|m| m["id"] == id)
        .unwrap()
        .clone();
    json!({"schema_version":pack["schema_version"],"pack":pack["info"],"revision":Uuid::new_v4(),"monster":monster})
}

/// Two wolves at 20 that wait to be seen, Lark at 16, Wren at 12, and an ordinary hidden wolf at 5.
fn table() -> (Table, Vec<Uuid>) {
    let path = std::env::temp_dir().join(format!("aurora-unseen-{}.sqlite3", Uuid::new_v4()));
    let service = RoomService::open(&path).unwrap();
    let mut t = Table {
        path,
        service,
        room: Uuid::new_v4(),
    };
    let create = Create {
        mode: HostMode::Dm,
        name: "Warden".into(),
    };
    t.run(HOST, create).unwrap();
    for (who, name, score) in [(LARK, "Lark", 16), (WREN, "Wren", 12)] {
        t.run(who, Join { name: name.into() }).unwrap();
        t.try_edit(who, json!({"kind":"submit","score":score,"companions":[]}))
            .unwrap();
    }
    let wolf = monster("ID_SRD51_MONSTER_WOLF");
    t.edit(json!({"kind":"add_monsters","template":wolf,"count":2,"score":20}));
    t.edit(json!({"kind":"add_monsters","template":wolf,"count":1,"score":5}));
    let ids: Vec<Uuid> = (t.view(HOST)["rows"].as_array().unwrap().iter())
        .filter(|r| r["score"] == 20)
        .map(|r| serde_json::from_value(r["id"].clone()).unwrap())
        .collect();
    for id in &ids {
        t.edit(json!({"kind":"reveal","id":id,"revealed":false,"when_seen":true}));
    }
    (t, ids)
}

#[test]
fn an_unseen_enemy_is_on_no_player_screen_and_its_turn_is_passed() {
    let (mut t, wolves) = table();
    t.edit(json!({"kind":"start"}));
    assert_eq!(
        t.turn(),
        "Lark",
        "the fight opens with somebody the players know"
    );
    assert_eq!(t.names(LARK), ["Lark", "Wren", "DM turn"]);
    assert_eq!(t.names(HOST).len(), 5, "the DM sees everyone");

    let screen = t.service.screen_view(HOST, t.room).unwrap();
    assert_eq!(screen["rows"].as_array().unwrap().len(), 3);
    let player = t.view(LARK).to_string();
    for id in &wolves {
        assert!(!player.contains(&id.to_string()), "{player}");
        assert!(!screen.to_string().contains(&id.to_string()));
    }

    let mut round = vec![];
    for _ in 0..3 {
        t.edit(json!({"kind":"next"}));
        round.push(t.turn());
    }
    assert_eq!(round, ["Wren", "Wolf 3", "Lark"]);
    assert_eq!(
        t.view(HOST)["round"],
        2,
        "a passed wolf still leaves a new round"
    );
}

#[test]
fn seeing_one_puts_only_that_one_in_the_order() {
    let (mut t, wolves) = table();
    t.edit(json!({"kind":"start"}));
    assert!(t.seen(&wolves[..1]));
    assert_eq!(t.names(LARK), ["Wolf 1", "Lark", "Wren", "DM turn"]);
    let view = t.view(HOST);
    let rows = view["rows"].as_array().unwrap();
    assert_eq!(rows[0]["enemy"]["revealed"], true);
    assert!(rows[0]["enemy"].get("when_seen").is_none());
    assert!(
        rows[0].get("group").is_none(),
        "the unseen wolf isn't counted beside it"
    );
    assert!(
        !t.seen(&wolves[..1]),
        "it was seen already, so nothing changes"
    );

    // Hidden again by the DM, it stays hidden whatever the map says.
    t.edit(json!({"kind":"reveal","id":wolves[0],"revealed":false}));
    assert!(!t.seen(&wolves[..1]));
    assert_eq!(t.names(LARK), ["DM turn", "Lark", "Wren", "DM turn"]);

    // Next Turn stops at a wolf that has been seen, and both share a turn once both are.
    assert!(t.seen(&wolves));
    t.edit(json!({"kind":"reveal","id":wolves[0],"revealed":true}));
    for _ in 0..3 {
        t.edit(json!({"kind":"next"}));
    }
    assert!(t.turn().starts_with("Wolf"));
    assert_eq!(t.view(LARK)["rows"][0]["group"]["count"], 2);
}

#[test]
fn edits_keep_the_choice_and_only_the_dm_makes_it() {
    let (mut t, wolves) = table();
    let waits = |t: &Table| t.view(HOST)["rows"][0]["enemy"]["when_seen"] == true;
    let mut enemy = t.view(HOST)["rows"][0]["enemy"].clone();
    for key in ["template", "when_seen"] {
        enemy.as_object_mut().unwrap().remove(key);
    }
    enemy["hp"] = json!(3);
    t.edit(json!({"kind":"enemy","id":wolves[0],"score":20,"enemy":enemy}));
    assert!(waits(&t), "damage doesn't show it");
    enemy["revealed"] = json!(true);
    t.edit(json!({"kind":"enemy","id":wolves[0],"score":20,"enemy":enemy}));
    assert!(!waits(&t));

    for (who, edit) in [
        (LARK, json!({"kind":"seen","ids":[wolves[1]]})),
        (
            LARK,
            json!({"kind":"reveal","id":wolves[1],"revealed":false,"when_seen":true}),
        ),
        (
            HOST,
            json!({"kind":"reveal","id":wolves[1],"revealed":true,"when_seen":true}),
        ),
    ] {
        assert!(t.try_edit(who, edit).is_err());
    }
    assert!(t.service.map_seen(LARK, t.room, &wolves).is_err());
}

#[test]
fn an_unseen_creatures_lair_waits_with_it() {
    let (mut t, _) = table();
    t.edit(json!({"kind":"add_monsters","template":monster("ID_SRD51_MONSTER_ADULT_RED_DRAGON"),"count":1,"score":18,"lair":true}));
    let view = t.view(HOST);
    let dragon = (view["rows"].as_array().unwrap().iter())
        .find(|r| r["score"] == 18)
        .unwrap()["id"]
        .clone();
    t.edit(json!({"kind":"reveal","id":dragon,"revealed":false,"when_seen":true}));
    t.edit(json!({"kind":"start"}));
    assert_eq!(t.names(LARK), ["Lark", "Wren", "DM turn"]);
    let dragon: Uuid = serde_json::from_value(dragon).unwrap();
    assert!(t.seen(&[dragon]));
    assert!(t.names(LARK).contains(&"Lair".to_string()));
}

#[test]
fn a_turn_the_dm_gives_by_hand_reads_as_a_dm_turn() {
    let (mut t, wolves) = table();
    t.edit(json!({"kind":"start"}));
    t.edit(json!({"kind":"correct","id":wolves[1]}));
    let view = t.view(LARK);
    let current = (view["rows"].as_array().unwrap().iter()).find(|r| r["id"] == view["current"]);
    assert_eq!(current.unwrap()["name"], "DM turn");
    assert_eq!(view["rows"].as_array().unwrap().len(), 4);
    t.edit(json!({"kind":"next"}));
    assert_eq!(t.turn(), "Lark");
    assert_eq!(t.names(LARK).len(), 3);
}

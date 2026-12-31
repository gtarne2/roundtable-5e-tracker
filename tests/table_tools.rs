//! R82 reaction calls, R84 damage from lasting spell areas, and R86 the fight log.
use Operation::*;
use aurora_combat_tracker::party::initiative::FightEdit;
use aurora_combat_tracker::party::{PartyError, Principal, RoomService, SpotReport, wire::*};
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
    lark: Value,
    lark_member: Value,
    wren_member: Value,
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
    let lark = rows.iter().find(|r| r["name"] == "Lark").unwrap();
    let wren = rows.iter().find(|r| r["name"] == "Wren").unwrap();
    Table {
        _db: db,
        lark: lark["id"].clone(),
        lark_member: lark["damage_recipient"].clone(),
        wren_member: wren["damage_recipient"].clone(),
        service,
        room,
        wolves,
    }
}

#[test]
fn players_answer_reaction_calls_addressed_to_them() {
    let mut t = table();
    let call = Uuid::new_v4();
    // Only players in the order can be asked, and only while the fight runs.
    assert!(
        try_edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"call_reaction","call":{"id":Uuid::new_v4(),"source":t.wolves[0],"trigger":"casts_spell","recipients":[Uuid::new_v4()]}}),
        )
        .is_err()
    );
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"call_reaction","call":{"id":call,"source":t.wolves[0],"trigger":"casts_spell","detail":"Fireball (3rd)","recipients":[t.lark_member]}}),
    );
    // Lark sees it, named as a hidden creature; Wren does not.
    let lark = view(&t.service, t.room, PLAYER);
    assert_eq!(lark["calls"][0]["source"], "A hidden creature");
    assert_eq!(lark["calls"][0]["detail"], "Fireball (3rd)");
    assert!(lark["calls"][0].get("answers").is_none());
    assert_eq!(view(&t.service, t.room, ALLY)["calls"], json!([]));
    // Wren cannot answer it, and the DM cannot answer for a player.
    let answer =
        json!({"kind":"answer_call","id":call,"answer":{"reacted":true,"note":"Counterspell"}});
    assert!(try_edit(&mut t.service, t.room, ALLY, answer.clone()).is_err());
    assert!(try_edit(&mut t.service, t.room, HOST, answer.clone()).is_err());
    edit(&mut t.service, t.room, PLAYER, answer.clone());
    assert!(
        try_edit(&mut t.service, t.room, PLAYER, answer).is_err(),
        "one answer"
    );
    let dm = view(&t.service, t.room, HOST);
    let member = t.lark_member.as_str().unwrap();
    assert_eq!(dm["calls"][0]["answers"][member]["note"], "Counterspell");
    assert_eq!(
        view(&t.service, t.room, PLAYER)["calls"][0]["answer"]["reacted"],
        true
    );
    // The reaction is in the fight log, and the call goes when the turn moves on.
    assert!(
        dm["log"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["kind"] == "reaction" && e["note"] == "Counterspell")
    );
    // A sheet that cannot react passes by itself and says why; a reaction cannot claim that.
    let second = Uuid::new_v4();
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"call_reaction","call":{"id":second,"source":t.wolves[0],"trigger":"attacks","recipients":[t.lark_member]}}),
    );
    assert!(
        try_edit(
            &mut t.service,
            t.room,
            PLAYER,
            json!({"kind":"answer_call","id":second,"answer":{"reacted":true,"unable":"used"}}),
        )
        .is_err()
    );
    edit(
        &mut t.service,
        t.room,
        PLAYER,
        json!({"kind":"answer_call","id":second,"answer":{"reacted":false,"unable":"used"}}),
    );
    let dm = view(&t.service, t.room, HOST);
    assert_eq!(dm["calls"][1]["answers"][member]["unable"], "used");
    edit(&mut t.service, t.room, HOST, json!({"kind":"next"}));
    assert_eq!(view(&t.service, t.room, HOST)["calls"], json!([]));
}

#[test]
fn lasting_areas_queue_damage_for_a_creature_the_dm_picks() {
    let mut t = table();
    let template = Uuid::new_v4();
    edit(
        &mut t.service,
        t.room,
        PLAYER,
        json!({"kind":"place_template","template":{"id":template,"spell":"Spirit Guardians","shape":"emanation","size":15,"lasts":"removed","damage":"3d8","damage_type":"radiant","save":{"ability":"wisdom","dc":15,"on_success":"half"}}}),
    );
    // Players cannot queue zone damage.
    let zone = Uuid::new_v4();
    let queue = json!({"kind":"queue_zone","id":zone,"template":template,"targets":[t.wolves[1]],"amount":13});
    assert!(try_edit(&mut t.service, t.room, PLAYER, queue.clone()).is_err());
    edit(&mut t.service, t.room, HOST, queue);
    let dm = view(&t.service, t.room, HOST);
    let area = dm["areas"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["id"] == json!(zone))
        .unwrap();
    assert_eq!(area["spell"], "Spirit Guardians");
    assert_eq!(area["member_id"], t.lark_member);
    assert_eq!(area["save"]["dc"], 15);
    // The caster sees it among their own sends, and the DM applies it as usual.
    assert!(
        view(&t.service, t.room, PLAYER)["areas"]
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a["id"] == json!(zone))
    );
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"apply_area","id":zone,"results":[{"row":t.wolves[1],"amount":6,"save":"succeeded"}]}),
    );
    let log = view(&t.service, t.room, HOST)["log"].clone();
    assert!(log.as_array().unwrap().iter().any(|e| e["kind"] == "damage"
        && e["amount"] == 6
        && e["what"] == "Spirit Guardians"
        && e["by"]["name"] == "Lark"));
}

#[test]
fn the_fight_log_names_who_did_what_and_hides_unrevealed_enemies() {
    let mut t = table();
    let wolf = |t: &Table, i: usize| {
        view(&t.service, t.room, HOST)["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == t.wolves[i])
            .unwrap()["enemy"]
            .clone()
    };
    // Lark's turn: the DM's quick damage is credited to the current row.
    let mut enemy = wolf(&t, 0);
    let hp = enemy["hp"].as_u64().unwrap();
    enemy["hp"] = json!(0);
    enemy.as_object_mut().unwrap().remove("template");
    enemy.as_object_mut().unwrap().remove("timers");
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"enemy","id":t.wolves[0],"score":10,"enemy":enemy,"source":t.lark}),
    );
    edit(
        &mut t.service,
        t.room,
        PLAYER,
        json!({"kind":"cast","spell":"Hunter's Mark"}),
    );
    let dm = view(&t.service, t.room, HOST)["log"].clone();
    let entries = dm.as_array().unwrap();
    assert!(entries.iter().any(|e| e["kind"] == "damage"
        && e["amount"] == hp
        && e["by"]["name"] == "Lark"
        && e["to"]["name"] == "Wolf 1"));
    assert!(
        entries
            .iter()
            .any(|e| e["kind"] == "down" && e["who"]["name"] == "Wolf 1")
    );
    assert!(
        entries
            .iter()
            .any(|e| e["kind"] == "spell" && e["spell"] == "Hunter's Mark")
    );
    // R94: without a named source, HP changes go to whoever's turn it is (Lark's).
    let mut second = wolf(&t, 1);
    let full = second["hp"].as_u64().unwrap();
    second["hp"] = json!(full - 3);
    second.as_object_mut().unwrap().remove("template");
    second.as_object_mut().unwrap().remove("timers");
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"enemy","id":t.wolves[1],"score":10,"enemy":second.clone()}),
    );
    // Healing an enemy on a player's turn is nobody's.
    second["hp"] = json!(full - 1);
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"enemy","id":t.wolves[1],"score":10,"enemy":second}),
    );
    // Damage and healing typed on sheets: Wren is hurt on Lark's turn (credited to Lark);
    // Lark's own damage on Lark's turn is uncredited, Lark's own healing is Lark's.
    edit(
        &mut t.service,
        t.room,
        ALLY,
        json!({"kind":"log_hp","amount":5}),
    );
    edit(
        &mut t.service,
        t.room,
        PLAYER,
        json!({"kind":"log_hp","amount":4}),
    );
    edit(
        &mut t.service,
        t.room,
        PLAYER,
        json!({"kind":"log_hp","healing":true,"amount":6}),
    );
    assert!(
        try_edit(
            &mut t.service,
            t.room,
            PLAYER,
            json!({"kind":"log_hp","amount":0})
        )
        .is_err()
    );
    assert!(
        try_edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"log_hp","amount":3})
        )
        .is_err()
    );
    let log = view(&t.service, t.room, HOST)["log"].clone();
    let has = |f: &dyn Fn(&Value) -> bool| log.as_array().unwrap().iter().any(f);
    assert!(has(&|e| e["kind"] == "damage"
        && e["amount"] == 3
        && e["to"]["name"] == "Wolf 2"
        && e["by"]["name"] == "Lark"));
    assert!(has(&|e| e["kind"] == "heal"
        && e["amount"] == 2
        && e["to"]["name"] == "Wolf 2"
        && e["by"].is_null()));
    assert!(has(&|e| e["kind"] == "damage"
        && e["amount"] == 5
        && e["to"]["name"] == "Wren"
        && e["by"]["name"] == "Lark"));
    assert!(has(&|e| e["kind"] == "damage"
        && e["amount"] == 4
        && e["to"]["name"] == "Lark"
        && e["by"].is_null()));
    assert!(has(&|e| e["kind"] == "heal"
        && e["amount"] == 6
        && e["to"]["name"] == "Lark"
        && e["by"]["name"] == "Lark"));
    // Players get the log only after the fight, with the hidden wolf unnamed.
    assert!(view(&t.service, t.room, PLAYER).get("log").is_none());
    assert!(
        try_edit(
            &mut t.service,
            t.room,
            ALLY,
            json!({"kind":"cast","spell":"Bless"})
        )
        .is_ok()
    );
    edit(&mut t.service, t.room, HOST, json!({"kind":"end"}));
    let player = view(&t.service, t.room, PLAYER)["log"].clone();
    assert!(
        player
            .as_array()
            .unwrap()
            .iter()
            .all(|e| e["to"]["name"] != "Wolf 1" && e["who"]["name"] != "Wolf 1")
    );
    assert!(
        player
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["kind"] == "down" && e["who"]["name"] == "A hidden creature")
    );
    // Casting outside a running fight is refused; a fresh start clears the log.
    assert!(
        try_edit(
            &mut t.service,
            t.room,
            PLAYER,
            json!({"kind":"cast","spell":"Bless"})
        )
        .is_err()
    );
    edit(&mut t.service, t.room, HOST, json!({"kind":"clear_log"}));
    assert_eq!(view(&t.service, t.room, HOST)["log"], json!([]));
    let _ = t.wren_member;
}

/// R240: an ability the DM's dashboard heard goes in the fight log with its targets, and comes out
/// again. Neither moves the room's revision, so it never collides with the DM's next press.
#[test]
fn a_heard_ability_is_noted_and_dropped() {
    let mut t = table();
    let before = view(&t.service, t.room, HOST)["revision"].clone();
    let id = Uuid::new_v4();
    let note = json!({"kind":"note_ability","id":id,"by":t.lark,"name":"Web","to":[t.wolves[0]]});
    assert!(try_edit(&mut t.service, t.room, PLAYER, note.clone()).is_err());
    edit(&mut t.service, t.room, HOST, note);
    let after = view(&t.service, t.room, HOST);
    assert_eq!(after["revision"], before);
    let entry = after["log"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(entry["spell"], "Web");
    assert_eq!(entry["to"][0]["id"], t.wolves[0]);
    let missing =
        json!({"kind":"note_ability","id":Uuid::new_v4(),"by":Uuid::new_v4(),"name":"Web"});
    assert!(try_edit(&mut t.service, t.room, HOST, missing).is_err());
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"drop_note","id":id}),
    );
    let log = view(&t.service, t.room, HOST)["log"].clone();
    assert!(log.as_array().unwrap().iter().all(|e| e["kind"] != "spell"));
}

/// R240: the player whose spell was heard sees it on their sheet, and casting it there makes the
/// DM's note the cast instead of adding a second one.
#[test]
fn a_heard_spell_becomes_the_players_cast() {
    let mut t = table();
    let id = Uuid::new_v4();
    let note = json!({"kind":"note_ability","id":id,"by":t.lark,"name":"Web","to":[t.wolves[0]]});
    edit(&mut t.service, t.room, HOST, note);
    let seen = view(&t.service, t.room, PLAYER);
    assert_eq!(seen["heard"][0]["name"], "Web");
    assert!(view(&t.service, t.room, HOST)["heard"].is_null());
    let cast = json!({"kind":"cast","spell":"web"});
    edit(&mut t.service, t.room, PLAYER, cast.clone());
    let spells = |t: &Table| {
        let log = view(&t.service, t.room, HOST)["log"].clone();
        let log = log.as_array().unwrap().clone();
        log.iter().filter(|e| e["kind"] == "spell").count()
    };
    assert_eq!(spells(&t), 1);
    let drop = json!({"kind":"drop_note","id":id});
    assert!(try_edit(&mut t.service, t.room, HOST, drop).is_err());
    assert!(view(&t.service, t.room, PLAYER)["heard"].is_null());
    edit(&mut t.service, t.room, PLAYER, cast);
    assert_eq!(spells(&t), 2);
    // Half a name is still the same cast.
    let id = Uuid::new_v4();
    let note = json!({"kind":"note_ability","id":id,"by":t.lark,"name":"Spellbind Daggers"});
    edit(&mut t.service, t.room, HOST, note);
    let cast = json!({"kind":"cast","spell":"Spellbound Daggers","heard":id});
    edit(&mut t.service, t.room, PLAYER, cast);
    assert_eq!(spells(&t), 3);
}

/// R95: damage or healing from an Owlbear token. Enemies change HP with turn credit; players
/// get an offer, and the DM's damage is logged against whoever's turn it is.
#[test]
fn map_damage_reaches_enemies_and_players() {
    let mut t = table();
    let wolf_id: Uuid = serde_json::from_value(t.wolves[0].clone()).unwrap();
    let full = view(&t.service, t.room, HOST)["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == t.wolves[0])
        .unwrap()["enemy"]["hp"]
        .as_u64()
        .unwrap();
    let op = t.service.map_hp(HOST, t.room, wolf_id, false, 4).unwrap();
    t.service.execute(HOST, &command(t.room, op)).unwrap();
    let rows = view(&t.service, t.room, HOST)["rows"].clone();
    let hp = |rows: &Value| {
        rows.as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == t.wolves[0])
            .unwrap()["enemy"]["hp"]
            .as_u64()
            .unwrap()
    };
    assert_eq!(hp(&rows), full - 4);
    // Healing stops at maximum HP.
    let op = t.service.map_hp(HOST, t.room, wolf_id, true, 50).unwrap();
    t.service.execute(HOST, &command(t.room, op)).unwrap();
    assert_eq!(hp(&view(&t.service, t.room, HOST)["rows"]), full);
    // R240: the DM's temporary HP is for players' sheets only.
    assert!(t.service.temporary_hp(HOST, t.room, wolf_id, 4).is_err());
    // A player row becomes a damage offer from the DM.
    let wren_row: Uuid = serde_json::from_value(
        view(&t.service, t.room, HOST)["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["name"] == "Wren")
            .unwrap()["id"]
            .clone(),
    )
    .unwrap();
    let op = t.service.map_hp(HOST, t.room, wren_row, false, 6).unwrap();
    t.service.execute(HOST, &command(t.room, op)).unwrap();
    let offers = t.service.poll(ALLY, t.room, 0).unwrap().offers;
    assert!(
        serde_json::to_value(&offers)
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .any(|o| o["effect"]["kind"] == "damage" && o["effect"]["amount"] == 6)
    );
    let log = view(&t.service, t.room, HOST)["log"].clone();
    let has = |f: &dyn Fn(&Value) -> bool| log.as_array().unwrap().iter().any(f);
    assert!(has(&|e| e["kind"] == "damage"
        && e["amount"] == 4
        && e["to"]["name"] == "Wolf 1"
        && e["by"]["name"] == "Lark"));
    assert!(has(&|e| e["kind"] == "damage"
        && e["amount"] == 6
        && e["to"]["name"] == "Wren"
        && e["by"]["name"] == "Lark"
        && e["what"].is_null()));
    // Players can't use it, and zero or unknown rows are refused.
    assert!(t.service.map_hp(PLAYER, t.room, wolf_id, false, 4).is_err());
    assert!(t.service.map_hp(HOST, t.room, wolf_id, false, 0).is_err());
    assert!(
        t.service
            .map_hp(HOST, t.room, Uuid::new_v4(), false, 4)
            .is_err()
    );
}

/// R274: the DM's damage, healing and temporary HP for a player's companion, with or without a row
/// of its own, are offers for its card. The log keeps them apart from the player's own.
#[test]
fn a_companion_takes_its_own_damage() {
    let mut t = table();
    try_edit(
        &mut t.service,
        t.room,
        ALLY,
        json!({"kind": "submit", "score": 15, "companions": [
            {"local_id": 3, "name": "Cannon", "initiative": null},
            {"local_id": 4, "name": "Owl", "initiative": 2}]}),
    )
    .unwrap();
    let rows = view(&t.service, t.room, HOST)["rows"].clone();
    let row = |name: &str| {
        let rows = rows.as_array().unwrap();
        rows.iter().find(|r| r["name"] == name).unwrap().clone()
    };
    let id = |value: &Value| -> Uuid { serde_json::from_value(value.clone()).unwrap() };
    let cannon = id(&row("Wren")["riders"][0]["id"]);
    let owl = id(&row("Owl")["id"]);
    // Players' own lists don't carry the DM's handle on it.
    assert!(
        !view(&t.service, t.room, PLAYER)
            .to_string()
            .contains("riders")
    );
    let hit = t.service.map_hp(HOST, t.room, cannon, false, 9).unwrap();
    t.service.execute(HOST, &command(t.room, hit)).unwrap();
    let heal = t.service.map_hp(HOST, t.room, owl, true, 4).unwrap();
    t.service.execute(HOST, &command(t.room, heal)).unwrap();
    let temp = t.service.temporary_hp(HOST, t.room, owl, 5).unwrap();
    t.service.execute(HOST, &command(t.room, temp)).unwrap();
    let offers = t.service.poll(ALLY, t.room, 0).unwrap().offers;
    let sent = |name: &str, kind: &str| {
        let found = offers.iter().find(|o| {
            o.companion.as_deref() == Some(name)
                && serde_json::to_value(o.effect).unwrap()["amount"]["change"] == kind
        });
        serde_json::to_value(found.unwrap().effect).unwrap()["amount"].clone()
    };
    assert_eq!(
        sent("Cannon", "damage"),
        json!({"local_id": 3, "change": "damage", "amount": 9})
    );
    assert_eq!(sent("Owl", "healing")["local_id"], 4);
    assert_eq!(sent("Owl", "temporary_hp")["amount"], 5);
    let entry = |t: &Table| {
        let log = view(&t.service, t.room, HOST)["log"].clone();
        let log = log.as_array().unwrap().clone();
        log.into_iter()
            .find(|e| e["to"]["name"] == "Cannon")
            .unwrap()
    };
    assert_eq!(entry(&t)["amount"], 9);
    assert!(entry(&t)["to"]["member_id"].is_null());
    // The sheet says what the cannon had left to lose.
    let offer_id = offers
        .iter()
        .find(|o| o.companion.as_deref() == Some("Cannon"))
        .unwrap()
        .offer_id;
    for op in [
        Claim { offer_id },
        Accept { offer_id },
        Took {
            offer_id,
            amount: 6,
        },
    ] {
        t.service.execute(ALLY, &command(t.room, op)).unwrap();
    }
    assert_eq!(entry(&t)["amount"], 6);
    // Only the DM, and only a companion that is in the fight.
    let send = |local_id| Send {
        action_id: Uuid::new_v4(),
        recipient: offers[0].recipient,
        source: "DM".into(),
        effect: Effect::Companion(CompanionHp {
            local_id,
            change: HpKind::Damage,
            amount: 1.try_into().unwrap(),
        }),
    };
    assert!(
        t.service
            .execute(PLAYER, &command(t.room, send(3)))
            .is_err()
    );
    assert!(t.service.execute(HOST, &command(t.room, send(9))).is_err());
}

#[test]
fn an_enemy_only_roster_resumes_the_same_turn_even_after_restart() {
    let mut t = table();
    for who in [PLAYER, ALLY] {
        edit(&mut t.service, t.room, who, json!({"kind":"leave"}));
    }
    let first = t.wolves[0].clone();
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"together","id":first,"together":false}),
    );
    for _ in 0..3 {
        edit(&mut t.service, t.room, HOST, json!({"kind":"next"}));
    }
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"save","name":"Cliffhanger"}),
    );
    let saved = view(&t.service, t.room, HOST);
    assert_eq!(saved["round"], 2);
    assert_eq!(saved["current"], saved["rows"][1]["id"]);
    edit(&mut t.service, t.room, HOST, json!({"kind":"end"}));
    edit(
        &mut t.service,
        t.room,
        PLAYER,
        json!({"kind":"submit","score":17,"companions":[]}),
    );
    t.service = RoomService::open(&t._db.0).unwrap();
    for who in [HOST, PLAYER] {
        t.service.execute(who, &command(t.room, Resume)).unwrap();
    }
    let load = json!({"kind":"load","name":"Cliffhanger"});
    edit(&mut t.service, t.room, HOST, load.clone());
    let restored = view(&t.service, t.room, HOST);
    assert_eq!(restored["current"], saved["current"]);
    assert_eq!(restored["rows"], saved["rows"]);
    assert_eq!(restored["round"], saved["round"]);
    assert_eq!(restored["save_details"][0]["kind"], "roster");
    assert!(
        view(&t.service, t.room, PLAYER)
            .get("save_details")
            .is_none()
    );
    edit(&mut t.service, t.room, HOST, json!({"kind":"start"}));
    assert_eq!(view(&t.service, t.room, HOST)["current"], saved["current"]);
    assert!(try_edit(&mut t.service, t.room, HOST, load).is_err());
    let append =
        json!({"kind":"prepare","name":"Cliffhanger","template":wolf(),"count":1,"score":1});
    assert!(try_edit(&mut t.service, t.room, HOST, append).is_err());
}

#[test]
fn old_room_saves_keep_their_meaning_when_the_last_player_leaves() {
    let mut t = table();
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"save","name":"Party"}),
    );
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"save","name":"Pack","enemies_only":true}),
    );
    for id in [&t.lark_member, &t.wren_member] {
        let member = view(&t.service, t.room, HOST)["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["damage_recipient"] == *id)
            .unwrap()["id"]
            .clone();
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"remove","id":member}),
        );
    }
    let paused = view(&t.service, t.room, HOST);
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"save","name":"Paused"}),
    );
    // Recreate the exact old on-disk shape, including the omitted save kind.
    let db = rusqlite::Connection::open(&t._db.0).unwrap();
    db.execute(
        "UPDATE rooms SET state = json_remove(state,
        '$.fight.saves.Party.kind', '$.fight.saves.Pack.kind', '$.fight.saves.Paused.kind')",
        [],
    )
    .unwrap();
    let kinds = |service: &RoomService| {
        let board = view(service, t.room, HOST);
        board["save_details"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| (s["name"].as_str().unwrap().to_owned(), s["kind"].clone()))
            .collect::<serde_json::Map<_, _>>()
    };
    let expected = json!({"Party":"roster","Pack":"prepared","Paused":"roster"});
    assert_eq!(Value::Object(kinds(&t.service)), expected);
    for who in [PLAYER, ALLY] {
        t.service.execute(who, &command(t.room, Leave)).unwrap();
    }
    assert_eq!(Value::Object(kinds(&t.service)), expected);
    edit(&mut t.service, t.room, HOST, json!({"kind":"end"}));
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"load","name":"Paused"}),
    );
    assert_eq!(view(&t.service, t.room, HOST)["current"], paused["current"]);
}

/// R95: prepared fights are built without touching the current encounter, show what they
/// hold, and load with the players already in the order.
/// R263: showing a planned fight brings all of its enemies at once, each on its spot, and players
/// who aren't in the order have a seat on the map.
#[test]
fn a_planned_fight_arrives_with_its_spots() {
    let mut t = table();
    let spot = json!({"scene": "cellar", "x": 7.5, "y": 3.5});
    let groups = json!([
        {"template": wolf(), "count": 2, "score": 12, "spots": [spot, null], "each": [{}, {"start": "visible", "alias": "Greyfang", "hp": 30, "ac": 15}]},
        {"template": wolf(), "count": 1, "score": 8, "alias": "Alpha"},
    ]);
    let waves = json!([{"id": uuid::Uuid::from_u128(77), "round": 2, "groups": [{"template": wolf(), "count": 1, "score": 40, "alias": "Late"}]},
        {"id": uuid::Uuid::from_u128(78), "groups": [{"template": wolf(), "count": 2, "score": 3, "alias": "Called"}]}]);
    let muster = json!({"kind": "muster", "groups": groups, "waves": waves});
    assert!(try_edit(&mut t.service, t.room, PLAYER, muster.clone()).is_err());
    edit(&mut t.service, t.room, HOST, muster.clone());
    let table = t.service.table_view(HOST, t.room).unwrap();
    let rows = table["encounter"]["rows"].as_array().unwrap();
    let enemies: Vec<&Value> = rows.iter().filter(|r| r["kind"] == "enemy").collect();
    assert_eq!(enemies.len(), 2 + 3, "beside the table's own two wolves");
    assert_eq!(
        enemies
            .iter()
            .filter(|r| r["spot"]["scene"] == "cellar")
            .count(),
        1
    );
    let board = view(&t.service, t.room, HOST);
    let names: Vec<&str> = (board["rows"].as_array().unwrap().iter())
        .filter(|r| r["enemy"].is_object())
        .map(|r| r["enemy"]["alias"].as_str().unwrap())
        .collect();
    assert!(names.contains(&"Alpha"), "{names:?}");
    let seen = view(&t.service, t.room, PLAYER)["rows"].to_string();
    assert!(
        seen.contains("Greyfang") && !seen.contains("Alpha"),
        "only the one that starts visible"
    );
    let boss = |board: &Value| {
        let rows = board["rows"].as_array().unwrap().clone();
        rows.into_iter()
            .find(|r| r["enemy"]["alias"] == "Greyfang")
            .unwrap()["enemy"]
            .clone()
    };
    assert_eq!(
        (&boss(&board)["hp"], &boss(&board)["ac"]),
        (&json!(30), &json!(15))
    );
    // Reinforcements: one comes with round 2 and opens it, and undoing that turn takes it back.
    let count = |t: &Table, alias: &str| {
        let board = view(&t.service, t.room, HOST);
        let rows = board["rows"].as_array().unwrap().iter();
        rows.filter(|r| {
            r["enemy"]["alias"]
                .as_str()
                .is_some_and(|a| a.starts_with(alias))
        })
        .count()
    };
    assert_eq!(board["waves"].as_array().unwrap().len(), 2);
    assert!(view(&t.service, t.room, PLAYER).get("waves").is_none());
    let round = |t: &Table| view(&t.service, t.room, HOST)["round"].as_u64().unwrap();
    for _ in 0..2 {
        assert_eq!((round(&t), count(&t, "Late")), (1, 0));
        while round(&t) == 1 {
            edit(&mut t.service, t.room, HOST, json!({"kind": "next"}));
        }
        let board = view(&t.service, t.room, HOST);
        let late = board["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["enemy"]["alias"] == "Late");
        assert_eq!(late.unwrap()["id"], board["current"]);
        assert_eq!(board["waves"].as_array().unwrap().len(), 1);
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind": "undo_turn", "to": board["current"]}),
        );
    }
    let call = json!({"kind": "wave", "id": uuid::Uuid::from_u128(78), "arrive": true});
    assert!(try_edit(&mut t.service, t.room, PLAYER, call.clone()).is_err());
    edit(&mut t.service, t.room, HOST, call.clone());
    assert_eq!(count(&t, "Called"), 2);
    assert!(
        try_edit(&mut t.service, t.room, HOST, call).is_err(),
        "only once"
    );
    // Everyone in the room is on the map once: by their row, or by their seat.
    let on_map = |table: &Value| {
        let encounter = &table["encounter"];
        let both = [&encounter["rows"], &encounter["seats"]];
        let people = both.iter().flat_map(|list| list.as_array().unwrap());
        people.filter(|r| r["kind"] == "player").count()
    };
    let before = on_map(&table);
    assert!(before > 0);
    edit(&mut t.service, t.room, HOST, json!({"kind": "end"}));
    edit(&mut t.service, t.room, HOST, json!({"kind": "new"}));
    let table = t.service.table_view(HOST, t.room).unwrap();
    assert!(table["encounter"]["rows"].as_array().unwrap().is_empty());
    assert_eq!(on_map(&table), before);
    // Too many at once changes nothing.
    let horde =
        json!({"kind": "muster", "groups": [{"template": wolf(), "count": 200, "score": 1}]});
    assert!(try_edit(&mut t.service, t.room, HOST, horde).is_err());
}

#[test]
fn prepared_fights_load_with_the_seated_players() {
    let mut t = table();
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"prepare","name":"Wolf den","template":wolf(),"count":3,"score":12}),
    );
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"prepare","name":"Wolf den","template":wolf(),"count":1,"score":8,"alias":"Alpha"}),
    );
    let board = view(&t.service, t.room, HOST);
    assert_eq!(
        board["rows"].as_array().unwrap().len(),
        4,
        "current fight untouched"
    );
    let den = board["save_details"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "Wolf den")
        .unwrap()
        .clone();
    assert_eq!(den["enemies"].as_array().unwrap().len(), 4);
    assert_eq!(den["players"], 0);
    assert_eq!(den["kind"], "prepared");
    assert_eq!(den["enemies"][0]["template"]["monster"]["name"], "Wolf");
    // Players can't prepare.
    assert!(
        try_edit(
            &mut t.service,
            t.room,
            PLAYER,
            json!({"kind":"prepare","name":"Mine","template":wolf(),"count":1,"score":1}),
        )
        .is_err()
    );
    // R109: during the fight, loading adds the den as reinforcements, numbered on.
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"load","name":"Wolf den"}),
    );
    let during = view(&t.service, t.room, HOST);
    assert_eq!(during["running"], true);
    assert_eq!(during["rows"].as_array().unwrap().len(), 8);
    assert!(
        during["rows"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["name"] == "Wolf 5")
    );
    // Between fights it replaces the enemies and keeps Lark and Wren.
    edit(&mut t.service, t.room, HOST, json!({"kind":"end"}));
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"load","name":"Wolf den"}),
    );
    let rows = view(&t.service, t.room, HOST)["rows"].clone();
    let rows = rows.as_array().unwrap();
    assert_eq!(rows.len(), 6);
    assert_eq!(rows.iter().filter(|r| r.get("enemy").is_some()).count(), 4);
    assert!(rows.iter().any(|r| r["name"] == "Lark"));
    assert!(rows.iter().any(|r| r["name"] == "Wren"));
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"forget","name":"Wolf den"}),
    );
    assert_eq!(view(&t.service, t.room, HOST)["save_details"], json!([]));
}

/// R101: healing and temporary HP one player sends another join the fight log, temp HP marked.
#[test]
fn temporary_hp_offers_join_the_fight_log() {
    let mut t = table();
    let wren: Uuid = serde_json::from_value(t.wren_member.clone()).unwrap();
    for effect in [
        json!({"kind":"temporary_hp","amount":7}),
        json!({"kind":"healing","amount":5}),
    ] {
        t.service
            .execute(
                PLAYER,
                &command(
                    t.room,
                    Send {
                        action_id: Uuid::new_v4(),
                        recipient: wren,
                        source: "Inspiring Leader".into(),
                        effect: serde_json::from_value(effect).unwrap(),
                    },
                ),
            )
            .unwrap();
    }
    let log = view(&t.service, t.room, HOST)["log"].clone();
    let has = |f: &dyn Fn(&Value) -> bool| log.as_array().unwrap().iter().any(f);
    assert!(has(&|e| e["kind"] == "heal"
        && e["amount"] == 7
        && e["temp"] == true
        && e["by"]["name"] == "Lark"
        && e["to"]["name"] == "Wren"));
    assert!(has(&|e| e["kind"] == "heal"
        && e["amount"] == 5
        && e.get("temp").is_none()
        && e["by"]["name"] == "Lark"));
    let _ = &t.lark_member;
}

/// Ending a fight and pressing Start again begins a new fight: round 1 from the top of the
/// order and an empty log, so the next recap starts fresh.
#[test]
fn starting_after_an_ended_fight_starts_fresh() {
    let mut t = table();
    edit(
        &mut t.service,
        t.room,
        PLAYER,
        json!({"kind":"cast","spell":"Bless"}),
    );
    edit(&mut t.service, t.room, HOST, json!({"kind":"next"}));
    edit(&mut t.service, t.room, HOST, json!({"kind":"next"}));
    edit(&mut t.service, t.room, HOST, json!({"kind":"next"}));
    edit(&mut t.service, t.room, HOST, json!({"kind":"next"}));
    let before = view(&t.service, t.room, HOST);
    assert_eq!(before["round"], 2);
    edit(&mut t.service, t.room, HOST, json!({"kind":"end"}));
    // The recap of the ended fight is still there until the next one starts.
    assert!(
        view(&t.service, t.room, HOST)["log"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["kind"] == "spell")
    );
    edit(&mut t.service, t.room, HOST, json!({"kind":"start"}));
    let after = view(&t.service, t.room, HOST);
    assert_eq!(after["log"], json!([]));
    assert_eq!(after["round"], 1);
    assert_eq!(after["current"], t.lark, "the top of the order goes first");
    // Ending and starting once more still starts fresh.
    edit(
        &mut t.service,
        t.room,
        PLAYER,
        json!({"kind":"cast","spell":"Shield"}),
    );
    edit(&mut t.service, t.room, HOST, json!({"kind":"end"}));
    edit(&mut t.service, t.room, HOST, json!({"kind":"start"}));
    assert_eq!(view(&t.service, t.room, HOST)["log"], json!([]));
}

/// A player's area can't name a hidden enemy, so the DM may add hidden enemies when applying it.
/// The caster's view of the outcome leaves them out; rows that aren't hidden still can't be added.
#[test]
fn the_dm_can_add_hidden_enemies_to_a_players_area() {
    let mut t = table();
    let wren = view(&t.service, t.room, HOST)["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "Wren")
        .unwrap()["id"]
        .clone();
    let request = Uuid::new_v4();
    edit(
        &mut t.service,
        t.room,
        PLAYER,
        json!({"kind":"send_spell","request":{"id":request,"spell":"Fireball","amount":20,"targets":[wren],"damage_type":"fire","save":{"ability":"dexterity","dc":15,"on_success":"half"}}}),
    );
    // Lark is not hidden and was not targeted, so the DM can't slip Lark in.
    assert!(
        try_edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"apply_area","id":request,"results":[{"row":wren,"amount":10,"save":"succeeded"},{"row":t.lark,"amount":20,"save":"failed"}]}),
        )
        .is_err()
    );
    let hp = |t: &Table| -> u64 {
        view(&t.service, t.room, HOST)["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == t.wolves[0])
            .unwrap()["enemy"]["hp"]
            .as_u64()
            .unwrap()
    };
    let before = hp(&t);
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"apply_area","id":request,"results":[{"row":wren,"amount":10,"save":"succeeded"},{"row":t.wolves[0],"amount":5,"save":"failed"}]}),
    );
    assert_eq!(hp(&t), before.saturating_sub(5));
    // The DM sees both results; Lark sees only Wren's.
    let dm = view(&t.service, t.room, HOST);
    assert_eq!(dm["areas"][0]["results"].as_array().unwrap().len(), 2);
    let lark = view(&t.service, t.room, PLAYER);
    let results = lark["areas"][0]["results"].as_array().unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0]["row"], wren);
}

/// R109: the DM saves the enemies in the encounter as they stand, with their Owlbear token
/// spots and no players, and loading the fight brings them back with fresh rows that the
/// extension places on those spots.
#[test]
fn saved_fights_keep_enemy_state_and_token_spots() {
    let mut t = table();
    let wolf_a: Uuid = serde_json::from_value(t.wolves[0].clone()).unwrap();
    let wolf_b: Uuid = serde_json::from_value(t.wolves[1].clone()).unwrap();
    let lark: Uuid = serde_json::from_value(t.lark.clone()).unwrap();
    let art = json!({"url":"https://images.owlbear.rodeo/wolf.webp","mime":"image/webp",
        "width":300,"height":300,"dpi":300,"offset_x":150,"offset_y":150,"scale_x":2,"scale_y":2});
    let spot = |x: f64, art: Option<&Value>| {
        let mut s = json!({"x":x,"y":450.5,"scene":"scene-1"});
        if let Some(a) = art {
            s["art"] = a.clone();
        }
        s
    };
    // The extension reports spots; a player row and a bad spot are dropped.
    let reports: Vec<SpotReport> = serde_json::from_value(json!([
        {"row":wolf_a,"spot":spot(150.0, Some(&art))},
        {"row":wolf_b,"spot":spot(300.0, None)},
        {"row":lark,"spot":spot(600.0, None)},
        {"row":wolf_b,"spot":{"x":1,"y":1,"scene":"bad tag!"}},
    ]))
    .unwrap();
    t.service.report_spots(HOST, t.room, reports).unwrap();
    assert!(t.service.report_spots(PLAYER, t.room, vec![]).is_err());
    let board = view(&t.service, t.room, HOST);
    let spots = board["spots"].as_object().unwrap();
    assert_eq!(spots.len(), 2, "Lark's spot and the bad one are dropped");
    assert!(spots.contains_key(&wolf_a.to_string()));
    assert!(view(&t.service, t.room, PLAYER).get("spots").is_none());
    let reports: Vec<SpotReport> = serde_json::from_value(json!([
        {"row":wolf_a,"spot":spot(150.0, Some(&art))},
        {"row":wolf_b,"spot":spot(300.0, None)},
    ]))
    .unwrap();
    t.service.report_spots(HOST, t.room, reports).unwrap();
    let spots = view(&t.service, t.room, HOST)["spots"].clone();

    // Wolf A is hurt and prone when the DM saves.
    let mut enemy = view(&t.service, t.room, HOST)["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == json!(wolf_a))
        .unwrap()["enemy"]
        .clone();
    enemy["hp"] = json!(3);
    enemy["conditions"] = json!("Prone");
    enemy.as_object_mut().unwrap().remove("template");
    enemy.as_object_mut().unwrap().remove("timers");
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"enemy","id":wolf_a,"score":10,"enemy":enemy}),
    );
    // A bad spot is refused outright when saving.
    assert!(
        try_edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"save","name":"Den","enemies_only":true,
                "spots":{wolf_a.to_string():{"x":f64::MAX,"y":0,"scene":"s"}}}),
        )
        .is_err()
    );
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"save","name":"Den","enemies_only":true,"spots":spots}),
    );
    let board = view(&t.service, t.room, HOST);
    let den = board["save_details"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "Den")
        .unwrap()
        .clone();
    assert_eq!(den["players"], 0);
    assert_eq!(den["enemies"].as_array().unwrap().len(), 2);
    assert_eq!(den["spots"], 2);

    // A new evening: the old wolves are gone, the players are seated.
    edit(&mut t.service, t.room, HOST, json!({"kind":"end"}));
    for id in [wolf_a, wolf_b] {
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"remove","id":id}),
        );
    }
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"load","name":"Den"}),
    );
    let rows = view(&t.service, t.room, HOST)["rows"].clone();
    let rows = rows.as_array().unwrap();
    assert_eq!(rows.len(), 4);
    let wolves: Vec<&Value> = rows.iter().filter(|r| r.get("enemy").is_some()).collect();
    assert_eq!(wolves.len(), 2);
    assert!(
        wolves
            .iter()
            .all(|w| w["id"] != json!(wolf_a) && w["id"] != json!(wolf_b))
    );
    let hurt = wolves
        .iter()
        .find(|w| w["enemy"]["hp"] == 3)
        .expect("saved HP kept");
    assert_eq!(hurt["enemy"]["conditions"], "Prone");
    // The DM extension gets each loaded row's spot and art for its first placement.
    let map = t.service.table_view(HOST, t.room).unwrap();
    let placed: Vec<&Value> = map["encounter"]["rows"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["kind"] == "enemy")
        .collect();
    assert_eq!(placed.len(), 2);
    assert!(placed.iter().all(|r| r["spot"]["scene"] == "scene-1"));
    let with_art = placed.iter().find(|r| r["id"] == hurt["id"]).unwrap();
    assert_eq!(with_art["spot"]["x"], 150.0);
    assert_eq!(
        with_art["spot"]["art"]["url"],
        "https://images.owlbear.rodeo/wolf.webp"
    );
    // Loading it again during a fight adds two more wolves with their own rows and spots.
    edit(&mut t.service, t.room, HOST, json!({"kind":"start"}));
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"load","name":"Den"}),
    );
    let map = t.service.table_view(HOST, t.room).unwrap();
    let enemies: Vec<&Value> = map["encounter"]["rows"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["kind"] == "enemy")
        .collect();
    assert_eq!(enemies.len(), 4);
    assert!(enemies.iter().all(|r| r["spot"].is_object()));
    // R164: an exported file carries the places too: the live report first, else the loaded spot.
    edit(&mut t.service, t.room, HOST, json!({"kind":"end"}));
    let board = view(&t.service, t.room, HOST);
    let moved = board["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["enemy"]["hp"] == 3)
        .unwrap()["id"]
        .clone();
    let square = json!({"x":3.5,"y":6.5,"columns":26,"rows":18,"name":"Shrine"});
    let reports: Vec<SpotReport> = serde_json::from_value(json!([
        {"row":moved,"spot":{"x":525,"y":975,"scene":"scene-1","map":square}},
    ]))
    .unwrap();
    t.service.report_spots(HOST, t.room, reports).unwrap();
    let file = serde_json::to_value(t.service.export_encounter(HOST, t.room).unwrap()).unwrap();
    let rows = file["rows"].as_array().unwrap();
    assert_eq!(rows.iter().filter(|r| r["spot"].is_object()).count(), 4);
    assert!(
        rows.iter()
            .all(|r| r["actor"]["kind"] == "enemy" || r.get("spot").is_none())
    );
    let exported = rows.iter().find(|r| r["id"] == moved).unwrap();
    assert_eq!(exported["spot"]["map"]["columns"], 26.0);
    // Importing gives each placed enemy a new row, so its token goes back to its place.
    let import = |file: &Value| json!({"kind":"import","encounter":file,"seats":{}});
    edit(&mut t.service, t.room, HOST, import(&file));
    let map = t.service.table_view(HOST, t.room).unwrap();
    let enemies = map["encounter"]["rows"].as_array().unwrap();
    assert_eq!(enemies.len(), 4);
    assert!(enemies.iter().all(|r| r["spot"].is_object()));
    assert!(
        enemies
            .iter()
            .all(|r| rows.iter().all(|old| old["id"] != r["id"]))
    );
    assert!(enemies.iter().any(|r| r["spot"]["map"]["x"] == 3.5));
    // A spot off its map, or on a player's seat, is refused.
    for (kind, spot) in [
        (
            "enemy",
            json!({"x":1,"y":1,"scene":"s","map":{"x":27,"y":1,"columns":26,"rows":18}}),
        ),
        ("player", json!({"x":1,"y":1,"scene":"s"})),
    ] {
        let mut bad = file.clone();
        let rows = bad["rows"].as_array_mut().unwrap();
        rows.iter_mut()
            .find(|r| r["actor"]["kind"] == kind)
            .unwrap()["spot"] = spot;
        assert!(try_edit(&mut t.service, t.room, HOST, import(&bad)).is_err());
    }
    // An empty encounter can't be saved as a fight.
    edit(&mut t.service, t.room, HOST, json!({"kind":"new"}));
    assert!(
        try_edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"save","name":"Empty","enemies_only":true}),
        )
        .is_err()
    );
}

/// R165: a box dragged around several tokens on the map damages them in one go.
#[test]
fn a_box_on_the_map_damages_several_at_once() {
    use aurora_combat_tracker::party::initiative::AreaResult;
    let mut t = table();
    let rows = |t: &Table| {
        view(&t.service, t.room, HOST)["rows"]
            .as_array()
            .unwrap()
            .clone()
    };
    let hp = |t: &Table, id: &Value| {
        rows(t).iter().find(|r| r["id"] == *id).unwrap()["enemy"]["hp"]
            .as_u64()
            .unwrap()
    };
    let wolves = t.wolves.clone();
    let wren = rows(&t).iter().find(|r| r["name"] == "Wren").unwrap()["id"].clone();
    let hit = |id: &Value, amount: u32| -> AreaResult {
        serde_json::from_value(json!({"row": id, "amount": amount})).unwrap()
    };
    let before = [hp(&t, &wolves[0]), hp(&t, &wolves[1])];

    // Only the DM may, and one bad row refuses the whole box without hurting anyone.
    for (who, hits) in [
        (PLAYER, vec![hit(&wolves[0], 4)]),
        (HOST, vec![]),
        (HOST, vec![hit(&wolves[0], 0)]),
        (HOST, vec![hit(&wolves[0], 4), hit(&wolves[0], 4)]),
        (
            HOST,
            vec![hit(&wolves[0], 4), hit(&json!(Uuid::new_v4()), 4)],
        ),
    ] {
        assert!(t.service.map_hits(who, t.room, hits).is_err());
    }
    assert_eq!([hp(&t, &wolves[0]), hp(&t, &wolves[1])], before);

    // One wolf saved for half, and Wren was in it too.
    t.service
        .map_hits(
            HOST,
            t.room,
            vec![hit(&wolves[0], 6), hit(&wolves[1], 3), hit(&wren, 6)],
        )
        .unwrap();
    assert_eq!(
        [hp(&t, &wolves[0]), hp(&t, &wolves[1])],
        [before[0] - 6, before[1] - 3]
    );
    let offers = serde_json::to_value(t.service.poll(ALLY, t.room, 0).unwrap().offers).unwrap();
    assert!(
        offers
            .as_array()
            .unwrap()
            .iter()
            .any(|o| o["effect"]["kind"] == "damage" && o["effect"]["amount"] == 6)
    );
    // Nothing is left for the DM to settle.
    let dm = view(&t.service, t.room, HOST);
    assert!(
        dm["areas"]
            .as_array()
            .unwrap()
            .iter()
            .all(|a| !a["results"].is_null())
    );
}

fn wolf_hp(t: &Table, wolf: usize) -> u64 {
    let rows = view(&t.service, t.room, HOST)["rows"].clone();
    let rows = rows.as_array().unwrap();
    let row = rows.iter().find(|r| r["id"] == t.wolves[wolf]).unwrap();
    row["enemy"]["hp"].as_u64().unwrap()
}

/// Damage or heal a row the way the dashboard's HP box and the Owlbear token menu do.
fn hurt(t: &mut Table, row: &Value, healing: bool, amount: u32) {
    let row = serde_json::from_value(row.clone()).unwrap();
    let op = t
        .service
        .map_hp(HOST, t.room, row, healing, amount)
        .unwrap();
    t.service.execute(HOST, &command(t.room, op)).unwrap();
}

fn undo(t: &mut Table) {
    let id = view(&t.service, t.room, HOST)["hp_undo"]["id"].clone();
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"undo_hp","id":id}),
    );
}

fn undo_at(t: &mut Table, at: usize) {
    let id = view(&t.service, t.room, HOST)["hp_changes"][at]["id"].clone();
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"undo_hp","id":id}),
    );
}

/// The amounts and drops the fight log holds, in order.
fn told(t: &Table) -> Vec<String> {
    let board = view(&t.service, t.room, HOST);
    (board["log"].as_array().unwrap().iter())
        .map(|e| match e["kind"].as_str().unwrap() {
            "down" => "down".into(),
            kind => format!("{kind} {}", e["amount"]),
        })
        .collect()
}

/// R243: an older change goes back on its own. What came after it counts in full.
#[test]
fn the_dm_undoes_an_older_hp_change() {
    let mut t = table();
    let wolf = t.wolves[0].clone();
    let full = wolf_hp(&t, 0);
    assert!(full > 9, "{full}");
    let left = full - 9;
    // 6, then a hit bigger than what is left.
    hurt(&mut t, &wolf, false, 6);
    hurt(&mut t, &wolf, false, full as u32 - 3);
    assert_eq!(wolf_hp(&t, 0), 0);
    assert_eq!(
        told(&t),
        [
            "damage 6".into(),
            format!("damage {}", full - 6),
            "down".to_string()
        ]
    );
    let board = view(&t.service, t.room, HOST);
    assert_eq!(board["hp_changes"][0]["rows"][0]["then"], 3);
    assert_eq!(board["log"][0]["change"], board["hp_changes"][0]["id"]);
    undo_at(&mut t, 0);
    assert_eq!(wolf_hp(&t, 0), 3, "the whole second hit counts");
    assert_eq!(told(&t), [format!("damage {}", full - 3)]);
    undo_at(&mut t, 0);
    assert_eq!(wolf_hp(&t, 0), full);

    // Without the healing, the later hit is the one that drops it.
    hurt(&mut t, &wolf, false, full as u32 - 2);
    hurt(&mut t, &wolf, true, 5);
    hurt(&mut t, &wolf, false, 4);
    assert_eq!(wolf_hp(&t, 0), 3);
    undo_at(&mut t, 1);
    assert_eq!(wolf_hp(&t, 0), 0);
    assert_eq!(told(&t).last().unwrap(), "down");
    // Healing stops at the maximum again.
    undo_at(&mut t, 1);
    hurt(&mut t, &wolf, true, 1000);
    undo_at(&mut t, 0);
    assert_eq!(wolf_hp(&t, 0), full);
    undo_at(&mut t, 0);
    assert_eq!(wolf_hp(&t, 0), full);

    // HP the DM set by hand is what they meant.
    hurt(&mut t, &wolf, false, 2);
    let rows = view(&t.service, t.room, HOST)["rows"].clone();
    let row = (rows.as_array().unwrap().iter())
        .find(|r| r["id"] == wolf)
        .unwrap();
    let mut enemy = json!({"hp": left});
    for name in [
        "name",
        "alias",
        "revealed",
        "max_hp",
        "ac",
        "conditions",
        "notes",
    ] {
        enemy[name] = row["enemy"][name].clone();
    }
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"enemy","id":wolf,"score":row["score"],"enemy":enemy}),
    );
    hurt(&mut t, &wolf, false, 1);
    undo_at(&mut t, 0);
    assert_eq!(wolf_hp(&t, 0), left - 1);
    undo_at(&mut t, 0);
    assert_eq!(wolf_hp(&t, 0), full - 1);
}

/// R173: the DM steps back through their own HP changes, and the log forgets each one.
#[test]
fn the_dm_undoes_hp_changes_one_at_a_time() {
    let mut t = table();
    let wolves = t.wolves.clone();
    let full = wolf_hp(&t, 0);
    assert!(view(&t.service, t.room, HOST)["hp_undo"].is_null());
    hurt(&mut t, &wolves[0], false, 3);
    hurt(&mut t, &wolves[1], false, 500);
    let board = view(&t.service, t.room, HOST);
    let last = board["hp_undo"].clone();
    assert_eq!(last["rows"][0]["row"], wolves[1]);
    assert_eq!(
        (&last["rows"][0]["from"], &last["rows"][0]["to"]),
        (&json!(full), &json!(0))
    );
    assert!(
        board["log"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["kind"] == "down")
    );
    // It is the DM's alone.
    assert!(
        view(&t.service, t.room, PLAYER)
            .as_object()
            .unwrap()
            .get("hp_undo")
            .is_none()
    );
    assert!(
        try_edit(
            &mut t.service,
            t.room,
            PLAYER,
            json!({"kind":"undo_hp","id":last["id"]})
        )
        .is_err()
    );

    // The turn moving on, and a condition added since, stay.
    edit(&mut t.service, t.room, HOST, json!({"kind":"next"}));
    undo(&mut t);
    assert_eq!(wolf_hp(&t, 1), full);
    let board = view(&t.service, t.room, HOST);
    let log = board["log"].as_array().unwrap();
    assert!(log.iter().all(|e| e["kind"] != "down"));
    assert_eq!(log.iter().filter(|e| e["kind"] == "damage").count(), 1);
    assert_eq!(board["current"], json!(row_id(&board, "Wren")));
    // The same button can't reverse the change before it.
    assert!(
        try_edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"undo_hp","id":last["id"]})
        )
        .is_err()
    );
    undo(&mut t);
    assert_eq!(wolf_hp(&t, 0), full);
    assert!(view(&t.service, t.room, HOST)["hp_undo"].is_null());

    // A creature that left takes its changes with it.
    hurt(&mut t, &wolves[0], false, 3);
    hurt(&mut t, &wolves[1], false, 4);
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"remove","id":wolves[1]}),
    );
    assert_eq!(
        view(&t.service, t.room, HOST)["hp_undo"]["rows"][0]["row"],
        wolves[0]
    );
}

fn row_id(board: &Value, name: &str) -> Value {
    let rows = board["rows"].as_array().unwrap();
    rows.iter().find(|r| r["name"] == name).unwrap()["id"].clone()
}

/// R173: one box on the map is one change, and a player is asked to take their part back.
#[test]
fn undoing_a_box_reaches_every_creature_and_the_players_sheet() {
    let mut t = table();
    let full = [wolf_hp(&t, 0), wolf_hp(&t, 1)];
    let wren = row_id(&view(&t.service, t.room, HOST), "Wren");
    let hits = |t: &Table| {
        serde_json::from_value(json!([
            {"row": t.wolves[0], "amount": 6}, {"row": t.wolves[1], "amount": 500}, {"row": wren, "amount": 6}
        ]))
        .unwrap()
    };
    let offers = |t: &Table| t.service.poll(ALLY, t.room, 0).unwrap().offers;
    // Before the sheet has it, the damage is withdrawn.
    let batch = hits(&t);
    t.service.map_hits(HOST, t.room, batch).unwrap();
    undo(&mut t);
    assert_eq!([wolf_hp(&t, 0), wolf_hp(&t, 1)], full);
    assert_eq!(offers(&t)[0].status, Status::Withdrawn);
    let board = view(&t.service, t.room, HOST);
    assert_eq!(
        (&board["log"], &board["areas"]),
        (&json!([]), &json!([])),
        "plain damage leaves nothing to settle"
    );

    // Afterwards the sheet is asked to take it back.
    let batch = hits(&t);
    t.service.map_hits(HOST, t.room, batch).unwrap();
    let offer_id = (offers(&t).iter())
        .find(|o| o.status == Status::Pending)
        .unwrap()
        .offer_id;
    for op in [Claim { offer_id }, Accept { offer_id }] {
        t.service.execute(ALLY, &command(t.room, op)).unwrap();
    }
    undo(&mut t);
    assert_eq!([wolf_hp(&t, 0), wolf_hp(&t, 1)], full);
    let taken = offers(&t);
    assert!(
        taken
            .iter()
            .any(|o| o.offer_id == offer_id && o.reversal_requested)
    );
}

/// R173: undoing an area with a save puts it back in the queue, so the DM can settle it again,
/// and the player's right amount still reaches them.
#[test]
fn undoing_an_area_with_a_save_reopens_it() {
    let mut t = table();
    let full = wolf_hp(&t, 0);
    let wren = row_id(&view(&t.service, t.room, HOST), "Wren");
    let area = Uuid::new_v4();
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"queue_damage","request":{"id":area,"label":"Trap","amount":8,"targets":[t.wolves[0], t.wolves[1], wren],
            "save":{"ability":"dexterity","dc":12,"on_success":"half"}}}),
    );
    // Wren rolls their own save first; that answer is theirs.
    edit(
        &mut t.service,
        t.room,
        ALLY,
        json!({"kind":"answer_save","id":area,"outcome":"succeeded","amount":4}),
    );
    let apply = |wolves: [u32; 2], t: &Table| {
        json!({"kind":"apply_area","id":area,"results":[
        {"row":t.wolves[0],"amount":wolves[0],"save":"failed"},{"row":t.wolves[1],"amount":wolves[1],"save":"failed"}]})
    };
    let first = apply([8, 8], &t);
    edit(&mut t.service, t.room, HOST, first);
    assert!(!view(&t.service, t.room, HOST)["areas"][0]["results"].is_null());
    undo(&mut t);
    let board = view(&t.service, t.room, HOST);
    assert!(board["areas"][0]["results"].is_null());
    assert_eq!(
        board["areas"][0]["settled"],
        json!([{"row":wren,"amount":4,"save":"succeeded"}])
    );
    assert_eq!(wolf_hp(&t, 0), full);
    let again = apply([4, 8], &t);
    edit(&mut t.service, t.room, HOST, again);
    assert_eq!(wolf_hp(&t, 0), full - 4);

    // The DM settling a player's save by mistake, then again.
    let second = Uuid::new_v4();
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"queue_damage","request":{"id":second,"label":"Trap","amount":8,"targets":[wren],
            "save":{"ability":"dexterity","dc":12,"on_success":"half"}}}),
    );
    for amount in [8, 4] {
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"apply_area","id":second,"results":[{"row":wren,"amount":amount,"save":"failed"}]}),
        );
        if amount == 8 {
            undo(&mut t);
        }
    }
    let offers = t.service.poll(ALLY, t.room, 0).unwrap().offers;
    let open: Vec<_> = offers
        .iter()
        .filter(|o| o.status == Status::Pending)
        .map(|o| serde_json::to_value(o.effect).unwrap()["amount"].clone())
        .collect();
    assert_eq!(open, [json!(4), json!(4)], "Wren's own answer and the redo");
}

fn wren_offers(t: &Table) -> Vec<Value> {
    t.service
        .poll(ALLY, t.room, 0)
        .unwrap()
        .offers
        .iter()
        .map(|offer| serde_json::to_value(offer).unwrap())
        .collect()
}

/// Two revealed wolves the players call "Grey hound".
fn add_hounds(t: &mut Table) -> Vec<Value> {
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"add_monsters","template":wolf(),"count":2,"score":9,"alias":"Grey hound"}),
    );
    let hounds: Vec<Value> = view(&t.service, t.room, HOST)["rows"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| {
            r["enemy"]["alias"]
                .as_str()
                .is_some_and(|a| a.starts_with("Grey"))
        })
        .map(|r| r["id"].clone())
        .collect();
    for id in &hounds {
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"reveal","id":id,"revealed":true}),
        );
    }
    hounds
}

#[test]
fn an_enemy_has_one_name_on_every_dm_screen() {
    let mut t = table();
    let hounds = add_hounds(&mut t);
    let row = |t: &Table| {
        view(&t.service, t.room, HOST)["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == hounds[0])
            .unwrap()
            .clone()
    };
    // The stat block's own numbering ("Wolf 3") stays in the record only.
    assert_eq!(row(&t)["name"], "Grey hound 1");
    assert_eq!(row(&t)["enemy"]["name"], "Wolf 3");
    let id: Uuid = serde_json::from_value(hounds[0].clone()).unwrap();
    let op = t.service.map_hp(HOST, t.room, id, false, 4).unwrap();
    t.service.execute(HOST, &command(t.room, op)).unwrap();
    let hurt = |t: &Table| {
        view(&t.service, t.room, HOST)["log"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["kind"] == "damage")
            .unwrap()["to"]["name"]
            .clone()
    };
    assert_eq!(hurt(&t), "Grey hound 1");
    // Renamed during the fight: the log follows.
    let mut enemy = row(&t)["enemy"].clone();
    enemy["alias"] = json!("Old One-Eye");
    for key in ["template", "timers"] {
        enemy.as_object_mut().unwrap().remove(key);
    }
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"enemy","id":hounds[0],"score":9,"enemy":enemy}),
    );
    assert_eq!(row(&t)["name"], "Old One-Eye");
    assert_eq!(hurt(&t), "Old One-Eye");
}

#[test]
fn damage_tells_the_player_who_hit_them() {
    let mut t = table();
    let hounds = add_hounds(&mut t);
    let until = |t: &mut Table, id: &Value| {
        while view(&t.service, t.room, HOST)["current"] != *id {
            edit(&mut t.service, t.room, HOST, json!({"kind":"next"}));
        }
    };
    let wren = view(&t.service, t.room, HOST)["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "Wren")
        .unwrap()["id"]
        .clone();
    let wren_id: Uuid = serde_json::from_value(wren.clone()).unwrap();
    let typed = |t: &mut Table| {
        let op = t.service.map_hp(HOST, t.room, wren_id, false, 5).unwrap();
        t.service.execute(HOST, &command(t.room, op)).unwrap();
        wren_offers(t).pop().unwrap()
    };
    let bite = |t: &mut Table, attacker: &Value| {
        let rows = view(&t.service, t.room, HOST)["rows"].clone();
        let row = rows
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == *attacker)
            .unwrap()
            .clone();
        let rule = row["actions"]["rules"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["name"] == "Bite")
            .unwrap()["id"]
            .clone();
        let (action, strike) = (Uuid::new_v4(), Uuid::new_v4());
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"monster_action","id":attacker,"action":{"kind":"record",
                "action":{"id":action,"rule":rule,"note":"","strikes":[
                    {"id":strike,"rule":rule,"target":wren,"target_note":"","total":null,
                    "outcome":"hit","attack_roll":null,"assist_damage":false}]}}}),
        );
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"finalize_damage","action_id":action,"strike_id":strike,
                "decision":{"kind":"final","amount":7}}),
        );
        wren_offers(t).pop().unwrap()
    };

    // On another player's turn the DM's typed damage blames nobody.
    assert!(typed(&mut t).get("from").is_none());

    // A hidden wolf: its strike gives away neither its name nor its weapon.
    let wolf = t.wolves[0].clone();
    until(&mut t, &wolf);
    assert!(typed(&mut t).get("from").is_none());
    let unseen = bite(&mut t, &wolf);
    assert_eq!(unseen["hit"], "A hidden creature hits you");
    // R203: nor the row to answer.
    assert!(unseen.get("by").is_none());

    until(&mut t, &hounds[0]);
    // Two hounds share the turn (R220), and the DM didn't say which one it was, so the sheet has
    // no row to answer either. Only a number was typed, so it is told no type (R200).
    let offer = typed(&mut t);
    assert_eq!(offer["from"], "a Grey hound");
    assert_eq!((offer.get("by"), offer.get("types")), (None, None));
    // R243: but it is told what a hound's stat block can deal, so it offers no other resistance.
    assert_eq!(offer["could"], json!(["piercing"]));
    let offer = bite(&mut t, &hounds[0]);
    assert_eq!(offer["hit"], "Grey hound 1's Bite hits you");
    assert_eq!(
        (&offer["by"], &offer["melee"], &offer["types"]),
        (
            &hounds[0],
            &json!(true),
            &json!([{"damage_type":"piercing","amount":7}])
        )
    );
    // The event a sheet hears carries the same words as the poll.
    let events = t.service.poll(ALLY, t.room, 0).unwrap().events;
    let events = serde_json::to_value(events).unwrap().to_string();
    assert_eq!(events.matches("Grey hound 1's Bite hits you").count(), 1);

    // An area the DM credits to an enemy, and one credited to a player's turn.
    for (by, from) in [(&hounds[0], json!("Grey hound 1")), (&t.lark, Value::Null)] {
        let area = Uuid::new_v4();
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"queue_damage","request":{"id":area,"label":"Howl","amount":6,
                "targets":[wren],"by":by}}),
        );
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"apply_area","id":area,"results":[{"row":wren,"amount":6}]}),
        );
        let offer = wren_offers(&t).pop().unwrap();
        assert_eq!((&offer["source"], &offer["from"]), (&json!("Howl"), &from));
        assert!(offer.get("types").is_none());
    }

    // R200: two types split when the total is the roll or half of it, and not when the DM
    // settles on another number.
    for (amount, fire, cold) in [
        (12, json!(8), json!(4)),
        (6, json!(4), json!(2)),
        (5, Value::Null, Value::Null),
    ] {
        let area = Uuid::new_v4();
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"queue_damage","request":{"id":area,"label":"Breath","amount":8,
                "damage_type":"fire","extra":{"amount":4,"damage_type":"cold"},
                "targets":[wren],"by":hounds[0]}}),
        );
        edit(
            &mut t.service,
            t.room,
            HOST,
            json!({"kind":"apply_area","id":area,"results":[{"row":wren,"amount":amount}]}),
        );
        let types = &wren_offers(&t).pop().unwrap()["types"];
        assert_eq!((&types[0]["amount"], &types[1]["amount"]), (&fire, &cold));
        assert_eq!(types[1]["damage_type"], "cold");
    }

    // A description takes an article.
    let mut enemy = view(&t.service, t.room, HOST)["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == hounds[0])
        .unwrap()["enemy"]
        .clone();
    enemy["alias"] = json!("Giggling goblin");
    for key in ["template", "timers"] {
        enemy.as_object_mut().unwrap().remove(key);
    }
    edit(
        &mut t.service,
        t.room,
        HOST,
        json!({"kind":"enemy","id":hounds[0],"score":9,"enemy":enemy}),
    );
    assert_eq!(typed(&mut t)["from"], "the Giggling goblin");
}

/// R243: a rest nobody answered is no use in a fight, so starting one takes it back.
#[test]
fn starting_a_fight_takes_back_an_unanswered_rest() {
    let mut t = table();
    edit(&mut t.service, t.room, HOST, json!({"kind":"end"}));
    let rest = Send {
        action_id: Uuid::new_v4(),
        recipient: serde_json::from_value(t.wren_member.clone()).unwrap(),
        source: "Short rest".into(),
        effect: Effect::Rest(RestKind::Short),
    };
    t.service.execute(HOST, &command(t.room, rest)).unwrap();
    let last = |t: &Table| wren_offers(t).pop().unwrap()["status"].clone();
    assert_eq!(last(&t), "pending");
    edit(&mut t.service, t.room, HOST, json!({"kind":"start"}));
    assert_eq!(last(&t), "withdrawn");
}

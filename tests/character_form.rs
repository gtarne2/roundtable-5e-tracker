//! Characters typed into the tracker's own form (R157). Every character here is made up.

use std::{fs, path::PathBuf};

use aurora_combat_tracker::{
    aurora::ImportedCharacter,
    combat::CombatSheet,
    import::{form, import_file, made_here},
    preview,
};
use serde_json::{Value, json};

/// A file in its own scratch folder, removed again when the test ends.
struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str, form: &Value) -> Self {
        let folder =
            std::env::temp_dir().join(format!("roundtable-form-{}-{name}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join(format!("{name}.json"));
        fs::write(&file, form.to_string()).unwrap();
        Self(file)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(self.0.parent().unwrap());
    }
}

fn character(name: &str, mut form: Value) -> ImportedCharacter {
    form["format"] = json!("roundtable-character");
    form["version"] = json!(1);
    form["name"] = json!(name);
    form["armorClass"] = json!(16);
    form["maxHp"] = json!(40);
    let file = Scratch::new(name, &form);
    assert!(made_here(&file.0));
    import_file(&file.0, &[]).unwrap()
}

fn features(character: &ImportedCharacter) -> Vec<&str> {
    character
        .build_elements
        .iter()
        .filter_map(|entry| entry.saved_name.as_deref())
        .collect()
}

fn pools(character: &ImportedCharacter) -> Vec<String> {
    CombatSheet::from_character(character)
        .resources
        .iter()
        .map(|pool| format!("{} {}", pool.name, pool.capacity))
        .collect()
}

#[test]
fn a_class_and_a_level_fill_in_the_rest() {
    let brannoc = character(
        "Brannoc",
        json!({
            "rules": "2014", "race": "Hill Dwarf",
            "classes": [{"name": "fighter", "subclass": "champion", "level": 5}],
            "scores": [16, 12, 15, 8, 13, 10],
            "skills": {"Athletics": "proficient"},
            "attacks": [{"name": "Longsword"}, {"name": "Family Axe", "bonus": 7, "damage": "1d10+4 slashing"}],
            "items": [{"name": "Potion of Healing", "quantity": 2}],
        }),
    );
    let stats = &brannoc.profile.stats;
    assert_eq!(stats.saves[0], Some(6));
    assert_eq!(stats.saves[2], Some(5));
    assert_eq!(stats.saves[1], Some(1));
    assert_eq!(stats.speed.as_deref(), Some("25 ft."));
    assert_eq!(stats.hit_dice, [(10, 5)]);
    let names = features(&brannoc);
    for name in [
        "Second Wind",
        "Action Surge",
        "Extra Attack",
        "Improved Critical",
        "Dwarven Resilience",
        "Dwarven Toughness",
    ] {
        assert!(names.contains(&name), "{name} in {names:?}");
    }
    // Later levels, other subclasses and headings for a choice stay out.
    for name in [
        "Indomitable",
        "Remarkable Athlete",
        "Martial Archetype",
        "Age",
    ] {
        assert!(!names.contains(&name), "{name}");
    }
    let rows: Vec<_> = brannoc
        .attacks
        .iter()
        .map(|row| (row.attack.as_deref(), row.damage.as_deref()))
        .collect();
    assert_eq!(
        rows,
        [
            (Some("+6"), Some("1d8+3 slashing")),
            (Some("+7"), Some("1d10+4 slashing")),
        ]
    );
    assert_eq!(
        brannoc.equipment[0].inventory.as_ref().unwrap().quantity,
        Some(2)
    );
}

#[test]
fn a_caster_gets_slots_numbers_and_spell_texts() {
    let wren = character(
        "Wren",
        json!({
            "rules": "2024", "race": "High Elf",
            "classes": [{"name": "Wizard", "subclass": "Evoker", "level": 5}],
            "scores": [8, 14, 14, 18, 12, 10],
            "spells": [{"name": "fireball"}, {"name": "Made Up Blade", "level": 0, "time": "Bonus Action"}],
            "features": [{"name": "Lucky", "text": "Three points.", "uses": 3, "rest": "long"}],
        }),
    );
    assert_eq!(wren.spell_slots.standard[..4], [4, 3, 2, 0]);
    assert_eq!(wren.spellcasting[0].save_dc, Some(15));
    assert_eq!(wren.spellcasting[0].attack_bonus, Some(7));
    // The wood elf's speed stands in the same rules text and is not a high elf's.
    assert_eq!(wren.profile.stats.speed.as_deref(), Some("30 ft."));
    assert_eq!(wren.profile.senses, ["Darkvision 60 ft."]);
    assert_eq!(wren.spells[0].saved_name.as_deref(), Some("Fireball"));
    assert_eq!(wren.spells[1].saved_spell_level, Some(0));
    assert!(
        pools(&wren).contains(&"Lucky 3".to_owned()),
        "{:?}",
        pools(&wren)
    );
}

#[test]
fn a_subclass_brings_its_always_prepared_spells() {
    let spells = |name: &str, level: u8, typed: Value| -> Vec<String> {
        character(
            name,
            json!({
                "rules": "2024", "classes": [{"name": "Cleric", "subclass": "Life Domain", "level": level}],
                "scores": [10, 10, 14, 8, 16, 12], "spells": typed,
            }),
        )
        .spells
        .iter()
        .filter_map(|spell| spell.saved_name.clone())
        .collect()
    };
    let five = spells("Dagna", 5, json!([{"name": "bless"}]));
    for spell in ["Bless", "Cure Wounds", "Aid", "Mass Healing Word"] {
        assert_eq!(
            five.iter().filter(|name| *name == spell).count(),
            1,
            "{spell} in {five:?}"
        );
    }
    assert!(!spells("Young", 3, json!([])).contains(&"Mass Healing Word".to_owned()));
}

#[test]
fn a_character_without_a_class_saves_with_nothing_extra() {
    let plain = character("Commoner", json!({"scores": [14, 10, 10, 10, 10, 10]}));
    assert_eq!(plain.profile.stats.saves[0], Some(2));
}

#[test]
fn names_are_understood_the_way_players_write_them() {
    let has = |rules: &str, class: &str, subclass: &str, feature: &str| {
        let form = json!({"rules": rules,
            "classes": [{"name": class, "subclass": subclass, "level": 7}]});
        let form: form::Form = serde_json::from_value(form).unwrap();
        let numbers = form.worked_out();
        assert_eq!(numbers["classes"][0]["name"], true);
        let given = numbers["features"].as_array().unwrap().clone();
        let listed = given.contains(&json!(feature));
        assert_eq!(numbers["classes"][0]["subclass"], listed, "{subclass}");
        listed
    };
    assert!(has("2014", "Warlock", "Fiend", "Dark One’s Blessing"));
    assert!(has("2014", "Paladin", "Devotion", "Aura of Devotion"));
    assert!(has(
        "2014",
        "Fighter",
        "Champion Fighter",
        "Improved Critical"
    ));
    assert!(has(
        "2014",
        "Monk",
        "Warrior of the Open Hand",
        "Open Hand Technique"
    ));
    assert!(has("2014", "Wizard", "Evoker", "Sculpt Spells"));
    assert!(has(
        "2024",
        "Wizard",
        "School of Evocation",
        "Sculpt Spells"
    ));
    assert!(!has("2014", "Warlock", "Hexblade", "Dark One’s Blessing"));
    assert!(!has(
        "2014",
        "Fighter",
        "Battle Master",
        "Improved Critical"
    ));
}

#[test]
fn choices_change_the_numbers_they_should() {
    let vex = character(
        "Vex",
        json!({
            "rules": "2014", "scores": [16, 10, 10, 10, 10, 18],
            "classes": [{"name": "Fighter", "subclass": "Battle Master", "level": 5},
                {"name": "Warlock", "level": 2}],
            "attacks": [{"name": "Longsword"}, {"name": "Greatsword"}, {"name": "Shortbow"}],
            "spells": [{"name": "Eldritch Blast"}, {"name": "Divine Smite"}],
            "features": [{"name": "Dueling"}, {"name": "Agonizing Blast"}, {"name": "Combat Superiority"}],
            "items": [{"name": "gp", "quantity": 15}, {"name": "Silver pieces", "quantity": 4}, {"name": "Rope"}],
        }),
    );
    let damage: Vec<_> = vex
        .attacks
        .iter()
        .map(|row| row.damage.as_deref().unwrap())
        .collect();
    assert_eq!(damage, ["1d8+5 slashing", "2d6+3 slashing", "1d6 piercing"]);
    let notes = vex.attacks[0].description.as_deref().unwrap();
    assert!(notes.contains("1d10+3 slashing with two hands") && notes.contains("Includes Dueling"));
    let sheet = CombatSheet::from_character(&vex);
    let blast = sheet
        .groups
        .iter()
        .flat_map(|group| &group.options)
        .find(|option| option.name == "Eldritch Blast")
        .unwrap();
    let rolls: Vec<_> = blast
        .details
        .iter()
        .map(|detail| detail.value.as_str())
        .collect();
    assert!(rolls.contains(&"2 beams · 1d10+4 per beam"), "{rolls:?}");
    assert!(
        pools(&vex)
            .iter()
            .any(|pool| pool.ends_with(" 4") && pool.contains("uperiority")),
        "{:?}",
        pools(&vex)
    );
    let coins = vex.currency.as_ref().unwrap();
    assert_eq!(coins.balances, [0, 4, 0, 15, 0].map(Some));
    assert_eq!(vex.equipment.len(), 1);

    // Two classes: no second Extra Attack, and each class's own spellcasting text.
    let two = character(
        "Two",
        json!({"rules": "2014", "scores": [16, 10, 10, 10, 10, 16],
            "classes": [{"name": "Paladin", "level": 5}, {"name": "Ranger", "level": 5}],
            "spells": [{"name": "Divine Smite"}, {"name": "Bless"}]}),
    );
    let names = features(&two);
    let count = |name: &str| names.iter().filter(|known| **known == name).count();
    assert_eq!(
        (
            count("Extra Attack"),
            count("Spellcasting"),
            count("Spellcasting (Ranger)")
        ),
        (1, 1, 1)
    );
    // In 2014 the smite is the class feature already on the sheet.
    assert_eq!(two.spells.len(), 1);
}

#[test]
fn a_row_without_a_name_is_named_instead_of_dropped() {
    let field = |rows: Value| {
        let mut form = json!({"name": "A", "armorClass": 12, "maxHp": 9});
        form.as_object_mut()
            .unwrap()
            .extend(rows.as_object().unwrap().clone());
        let form: form::Form = serde_json::from_value(form).unwrap();
        form.problem().map(|problem| problem.field)
    };
    let attacks = json!({"attacks": [{"name": "Club"}, {"name": " ", "damage": "1d6+3"}]});
    assert_eq!(field(attacks).as_deref(), Some("attack-1"));
    let classes = json!({"classes": [{"name": "", "subclass": "Hexblade", "level": 1}]});
    assert_eq!(field(classes).as_deref(), Some("class-0"));
    let blank = json!({"classes": [{"name": "", "level": 1}], "attacks": [{"name": ""}]});
    assert_eq!(field(blank), None);
}

#[test]
fn typed_numbers_win_over_worked_out_ones() {
    let form = json!({
        "rules": "2024",
        "classes": [{"name": "Paladin", "level": 6}, {"name": "Homebrewer", "level": 2}],
        "scores": [16, 10, 14, 8, 12, 16],
        "saves": [{"trained": true}, {"total": 4}, {}, {}, {"trained": false}, {}],
        "speed": 40, "initiative": 5, "spellDc": 17,
        "spells": [{"name": "Bless"}],
    });
    let pal = character("Pal", form.clone());
    let stats = &pal.profile.stats;
    assert_eq!(stats.saves.map(Option::unwrap), [6, 4, 2, -1, 1, 6]);
    assert_eq!(stats.speed.as_deref(), Some("40 ft."));
    assert_eq!(pal.profile.rolls.initiative.total(), Some(5));
    assert_eq!(pal.spellcasting[0].save_dc, Some(17));
    assert_eq!(pal.level, Some(8));
    // The page keeps showing what the app would say in the empty boxes.
    let numbers = serde_json::from_value::<form::Form>(form)
        .unwrap()
        .worked_out();
    assert_eq!(numbers["speed"], 30);
    assert_eq!(numbers["initiative"], 0);
    assert_eq!(numbers["spellDc"], 14);
    assert_eq!(numbers["saves"][1]["total"], 0);
}

#[test]
fn every_class_at_every_level_opens() {
    for rules in ["2014", "2024"] {
        let names = form::suggestions(rules == "2024");
        for class in names["classes"].as_array().unwrap() {
            for level in 1..=20 {
                let subclass = class["subclasses"].get(0).cloned().unwrap_or(json!(""));
                let form = json!({"rules": rules, "scores": [10, 10, 10, 10, 10, 10],
                    "classes": [{"name": class["name"], "subclass": subclass, "level": level}]});
                let form: form::Form = serde_json::from_value(form).unwrap();
                let numbers = form.worked_out();
                let given = numbers["features"].as_array().unwrap();
                let artificer = class["name"] == "Artificer";
                assert_eq!(given.is_empty(), artificer, "{rules} {class} {level}");
            }
        }
    }
}

#[test]
fn the_sheet_can_send_only_its_own_characters_back_to_the_form() {
    let form = json!({"format": "roundtable-character", "version": 1, "name": "Edie",
        "armorClass": 12, "maxHp": 9});
    let file = Scratch::new("Edie", &form);
    let sheet = preview::render(&file.0, &[]).unwrap();
    assert!(sheet.html.contains("data-character-form"));
    let foundry =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/characters/foundry.json");
    assert!(!made_here(&foundry));

    let newer = json!({"format": "roundtable-character", "version": 99, "name": "Edie"});
    let error = import_file(&Scratch::new("Newer", &newer).0, &[]).unwrap_err();
    assert!(error.to_string().contains("newer Roundtable"), "{error}");
}

/// R178, R182 and R184: the class's book gives the edition, a 2024 short rest brings back one
/// use, and drinking a potion costs an action in 2014 and a bonus action in 2024.
#[test]
fn the_edition_decides_rests_and_potions() {
    for (rules, class, pool, recovery, potion) in [
        ("2014", "fighter", "Second Wind", "short", 0),
        ("2024", "fighter", "Second Wind", "one", 1),
        ("2014", "barbarian", "Rage", "long", 0),
        ("2024", "barbarian", "Rage", "one", 1),
        ("2014", "druid", "Wild Shape", "short", 0),
        ("2024", "druid", "Wild Shape", "one", 1),
        ("2014", "cleric", "Channel Divinity", "short", 0),
        ("2024", "cleric", "Channel Divinity", "one", 1),
    ] {
        let hero = character(
            "Asha",
            json!({
                "rules": rules, "race": "Human", "classes": [{"name": class, "level": 5}],
                "items": [{"name": "Potion of Healing", "quantity": 2}],
            }),
        );
        let sheet = CombatSheet::from_character(&hero);
        assert_eq!(sheet.edition, Some(rules), "{class}");
        let found: Vec<_> = sheet
            .resources
            .iter()
            .map(|r| (r.name.as_str(), r.recovery))
            .collect();
        assert!(
            found
                .iter()
                .any(|(name, back)| name.starts_with(pool) && *back == recovery),
            "{rules} {class}: {found:?}"
        );
        let at = sheet.groups.iter().position(|group| {
            group
                .options
                .iter()
                .any(|option| option.name == "Potion of Healing")
        });
        assert_eq!(at, Some(potion), "{rules} potion");
    }
}

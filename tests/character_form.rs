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

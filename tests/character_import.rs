//! Characters from other apps (R154). Every character here is made up.

use std::{
    fs,
    path::{Path, PathBuf},
};

use aurora_combat_tracker::{
    aurora::{ContentNode, ImportedCharacter, ImportedReference, RollProficiency, SKILLS},
    combat::{CombatSheet, OptionKind, render_html},
    import::import_file,
    session::{CharacterSession, Pin},
};
use lopdf::{Document, Object, dictionary, text_string};

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/characters")
        .join(name)
}

fn import(name: &str) -> ImportedCharacter {
    import_file(&fixture(name), &[]).expect(name)
}

/// A file in its own scratch folder, removed again when the test ends.
struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str, bytes: &[u8]) -> Self {
        let folder =
            std::env::temp_dir().join(format!("roundtable-import-{}-{name}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join(name);
        fs::write(&file, bytes).unwrap();
        Self(file)
    }

    fn import(&self) -> Result<ImportedCharacter, String> {
        import_file(&self.0, &[]).map_err(|error| error.to_string())
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(self.0.parent().unwrap());
    }
}

/// A one-page PDF with a form field for each row, placed down the page in order.
fn pdf(fields: &[(&str, &str)]) -> Vec<u8> {
    let mut document = Document::with_version("1.7");
    let pages = document.new_object_id();
    let widgets: Vec<Object> = fields
        .iter()
        .enumerate()
        .map(|(row, (name, value))| {
            let height = 2000 - 10 * row as i64;
            document
                .add_object(dictionary! {
                    "Type" => "Annot",
                    "Subtype" => "Widget",
                    "FT" => "Tx",
                    "T" => Object::string_literal(*name),
                    "V" => text_string(value),
                    "Rect" => vec![10.into(), height.into(), 90.into(), (height + 9).into()],
                })
                .into()
        })
        .collect();
    let page = document.add_object(dictionary! {
        "Type" => "Page", "Parent" => pages, "Annots" => widgets.clone(),
    });
    document.objects.insert(
        pages,
        dictionary! { "Type" => "Pages", "Kids" => vec![page.into()], "Count" => 1 }.into(),
    );
    let catalog = document.add_object(dictionary! {
        "Type" => "Catalog", "Pages" => pages,
        "AcroForm" => dictionary! { "Fields" => widgets },
    });
    document.trailer.set("Root", catalog);
    let mut bytes = Vec::new();
    document.save_to(&mut bytes).unwrap();
    bytes
}

fn field<'a>(character: &'a ImportedCharacter, label: &str) -> Option<&'a str> {
    let mut fields = character.profile.fields.iter();
    fields
        .find(|field| field.label == label)
        .map(|field| field.value.as_str())
}

fn skill(character: &ImportedCharacter, name: &str) -> (RollProficiency, Option<i32>) {
    let index = SKILLS.iter().position(|(skill, _)| *skill == name).unwrap();
    let roll = character.profile.rolls.skills[index];
    (roll.training, roll.total())
}

/// Name, bonus, damage and range of every attack.
fn attacks(character: &ImportedCharacter) -> Vec<[&str; 4]> {
    character
        .attacks
        .iter()
        .map(|attack| {
            [
                attack.name.as_str(),
                attack.attack.as_deref().unwrap_or("-"),
                attack.damage.as_deref().unwrap_or("-"),
                attack.range.as_deref().unwrap_or("-"),
            ]
        })
        .collect()
}

fn named<'a>(list: &'a [ImportedReference], name: &str) -> &'a ImportedReference {
    list.iter()
        .find(|entry| entry.saved_name.as_deref() == Some(name))
        .unwrap_or_else(|| panic!("{name} is missing"))
}

fn words(nodes: &[ContentNode]) -> String {
    nodes
        .iter()
        .map(|node| match node {
            ContentNode::Text(text) => text.clone(),
            ContentNode::Element(element) => words(&element.children),
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn text_of(entry: &ImportedReference) -> String {
    words(&entry.definition.as_ref().unwrap().element.children)
}

fn resources(character: &ImportedCharacter) -> Vec<String> {
    let mut list: Vec<_> = CombatSheet::from_character(character)
        .resources
        .iter()
        .map(|pool| format!("{} {}/{}", pool.name, pool.capacity, pool.recovery))
        .collect();
    list.sort();
    list
}

#[test]
fn a_fight_club_character_works_out_its_numbers() {
    let character = import("fight-club.xml");
    assert_eq!(character.name.as_deref(), Some("Tamsin Quill"));
    assert_eq!(character.level, Some(5));
    assert_eq!(field(&character, "Class"), Some("Bard"));
    assert_eq!(field(&character, "Archetype"), Some("College of Samples"));
    assert_eq!(field(&character, "Alignment"), Some("Chaotic Good"));
    let profile = &character.profile;
    let stats = &profile.stats;
    // The race raises Constitution; what a later level brings does not count yet.
    assert_eq!(stats.scores, [10, 16, 14, 12, 8, 18].map(Some));
    assert_eq!(stats.saves, [0, 6, 2, 1, -1, 7].map(Some));
    assert_eq!(stats.max_hp, Some(33));
    // Leather is worn. The plate armor is only carried.
    assert_eq!(stats.armor_class, Some(14));
    assert_eq!(stats.speed.as_deref(), Some("25 ft."));
    assert_eq!(stats.hit_dice, [(8, 5)]);
    assert_eq!(profile.senses, ["Darkvision 60 ft."]);
    assert_eq!(profile.languages, ["Common", "Gnomish"]);
    let tools: Vec<_> = profile.rolls.tools.iter().map(|tool| &tool.name).collect();
    assert_eq!(tools, ["Lute", "Disguise kit"]);
    assert_eq!(
        skill(&character, "Deception"),
        (RollProficiency::Expertise, Some(10))
    );
    assert_eq!(
        skill(&character, "Performance"),
        (RollProficiency::Full, Some(7))
    );
    assert_eq!(
        skill(&character, "Acrobatics"),
        (RollProficiency::Full, Some(6))
    );
    assert_eq!(
        skill(&character, "Stealth"),
        (RollProficiency::Half, Some(4))
    );
    assert_eq!(
        attacks(&character),
        [
            ["Rapier +1", "+7", "1d8+4 piercing", "5 ft."],
            // Bards are not trained with a greataxe.
            ["Greataxe", "+0", "1d12 slashing", "5 ft."],
            ["Sample Spark", "-", "3d6 psychic", "-"],
        ]
    );
    // The weapon itself stays in the inventory and out of the attack list.
    let sheet = CombatSheet::from_character(&character);
    let rows = sheet.groups.iter().flat_map(|group| &group.options);
    let rapier: Vec<_> = rows.filter(|row| row.name == "Rapier +1").collect();
    assert_eq!(rapier.len(), 2);
    assert_eq!(
        rapier[0].pin_key.as_deref(),
        Some("saved-attack:IMPORT_RAPIER_1")
    );
    assert_eq!(rapier[0].linked_item, rapier[1].inventory_key);
    assert_eq!(
        rapier
            .iter()
            .filter(|row| row.kind == OptionKind::Attack)
            .count(),
        1
    );
    let coins = character.currency.as_ref().unwrap();
    assert_eq!(coins.balances, [7, 0, 0, 48, 0].map(Some));
    let items: Vec<_> = character
        .equipment
        .iter()
        .map(|item| item.saved_name.as_deref().unwrap())
        .collect();
    assert!(items.contains(&"Bedroll") && items.contains(&"Backpack"));
    assert!(
        !items.contains(&"Potions"),
        "an empty heading is not an item"
    );
}

#[test]
fn a_fight_club_character_keeps_its_features_spells_and_counters() {
    let character = import("fight-club.xml");
    let features = &character.build_elements;
    assert_eq!(
        named(features, "Sample Flourish").kind(),
        Some("Archetype Feature")
    );
    assert_eq!(
        named(features, "Sample Welcome").kind(),
        Some("Background Feature")
    );
    assert_eq!(named(features, "Lucky").kind(), Some("Feat"));
    let inspiration = named(features, "Bardic Inspiration");
    let definition = inspiration.definition.as_ref().unwrap();
    assert_eq!(definition.source.as_deref(), Some("Player's Handbook"));
    assert!(!text_of(inspiration).contains("Source:"));
    for hidden in [
        "Size",
        "Description",
        "Later Feature",
        "Bardic Inspiration (d8)",
    ] {
        assert!(
            !features
                .iter()
                .any(|entry| entry.saved_name.as_deref() == Some(hidden))
        );
    }
    assert_eq!(
        resources(&character),
        [
            "Bardic Inspiration 4/short",
            "Level 1 Spell slot 4/long",
            "Level 2 Spell slot 3/long",
            "Level 3 Spell slot 2/long",
            "Lucky 3/long",
            "Tavern Favors 2/long",
        ]
    );
    let shriek = named(&character.spells, "Sample Shriek");
    assert_eq!(shriek.saved_spell_level, Some(2));
    assert_eq!(
        shriek.preparation, None,
        "a bard knows spells and prepares none"
    );
    let casting = shriek.spellcasting.as_ref().unwrap();
    assert_eq!((casting.attack_bonus, casting.save_dc), (Some(7), Some(15)));
    assert_eq!(
        shriek.definition.as_ref().unwrap().source.as_deref(),
        Some("Book of Samples")
    );
    assert_eq!(
        named(&character.spells, "Vicious Mockery").saved_spell_level,
        Some(0)
    );
}

#[test]
fn a_fantasy_grounds_character_keeps_its_own_totals() {
    let character = import("fantasy-grounds.xml");
    // The file is in an older encoding than UTF-8.
    assert_eq!(character.name.as_deref(), Some("Renée Holt"));
    assert_eq!(field(&character, "Archetype"), Some("Sample Domain"));
    let profile = &character.profile;
    assert_eq!(profile.stats.max_hp, Some(38));
    assert_eq!(profile.stats.armor_class, Some(17));
    assert_eq!(profile.stats.saves, [2, 3, 1, 0, 6, 2].map(Some));
    assert_eq!(profile.rolls.passive[0], Some(16));
    assert_eq!(
        skill(&character, "Religion"),
        (RollProficiency::Expertise, Some(6))
    );
    assert_eq!(
        skill(&character, "Stealth"),
        (RollProficiency::None, Some(4))
    );
    let tools: Vec<_> = profile.rolls.tools.iter().map(|tool| &tool.name).collect();
    assert_eq!(tools, ["Herbalism kit", "Dice set"]);
    assert_eq!(
        attacks(&character),
        [
            // Held or thrown, a dagger is one attack.
            ["Dagger", "+6", "1d4+3 piercing", "20/60 ft."],
            [
                "Sample Maul",
                "+3",
                "2d6+3 bludgeoning + 1d8 radiant",
                "5 ft."
            ],
        ]
    );
    let coins = character.currency.as_ref().unwrap();
    assert_eq!(coins.balances, [0, 3, 0, 12, 0].map(Some));

    let features = &character.build_elements;
    assert_eq!(
        named(features, "Channel Divinity").kind(),
        Some("Class Feature")
    );
    assert_eq!(
        named(features, "Sample Blessing").kind(),
        Some("Archetype Feature")
    );
    assert_eq!(
        named(features, "Shelter").kind(),
        Some("Background Feature")
    );
    assert_eq!(
        resources(&character),
        [
            "Channel Divinity 1/short",
            "Level 1 Spell slot 4/long",
            "Level 2 Spell slot 3/long",
            "Level 3 Spell slot 2/long",
            "Sample Rally 2/long",
        ]
    );
    // The names lose the player's reminders, so the free rules can fill in a missing text.
    let bless = named(&character.spells, "Bless");
    assert_eq!(bless.preparation, Some(true));
    assert!(text_of(bless).contains("Text from the SRD 5.1"));
    assert_eq!(
        named(&character.spells, "Detect Magic").preparation,
        Some(false)
    );
    let flame = named(&character.spells, "Sacred Flame");
    assert_eq!(flame.spellcasting.as_ref().unwrap().save_dc, Some(15));
}

#[test]
fn an_unidentified_item_stays_a_secret() {
    let character = import("fantasy-grounds.xml");
    let ring = named(&character.equipment, "Plain silver ring");
    assert!(!text_of(ring).contains("not told"));
    let html = render_html(&CombatSheet::from_character(&character));
    assert!(html.contains("Plain silver ring"));
    assert!(!html.contains("Secret Doom") && !html.contains("has not told you"));
}

#[test]
fn a_foundry_character_is_worked_out_from_its_items_and_effects() {
    let character = import("foundry.json");
    assert_eq!(character.name.as_deref(), Some("Odalys Reed"));
    assert_eq!(character.level, Some(5));
    assert_eq!(field(&character, "Archetype"), Some("Arcane Trickster"));
    assert_eq!(
        field(&character, "Ideals"),
        Some("Never pay for a locked door.")
    );
    assert_eq!(field(&character, "Backstory"), Some("Raised above a shop."));
    let stats = &character.profile.stats;
    // 8, then 5 on each of four levels, with +2 Constitution and +1 a level.
    assert_eq!(stats.max_hp, Some(28 + 10 + 5));
    // Studded leather, Dexterity, and a feat's effect.
    assert_eq!(stats.armor_class, Some(12 + 3 + 1));
    assert_eq!(stats.saves, [-1, 6, 2, 4, 0, 2].map(Some));
    assert_eq!(
        skill(&character, "Stealth"),
        (RollProficiency::Expertise, Some(9))
    );
    assert_eq!(character.profile.rolls.passive[0], Some(13));
    assert_eq!(character.profile.senses, ["Darkvision 60 ft."]);
    assert_eq!(
        attacks(&character),
        [["Rapier", "+7", "1d8+4 piercing", "5 ft."]]
    );
    let notes = character.attacks[0].description.as_deref().unwrap();
    assert!(notes.contains("Mastery: Vex"), "{notes}");

    let sheet = CombatSheet::from_character(&character);
    assert_eq!(sheet.sneak_attack.as_deref(), Some("3d6"));
    let sneak = text_of(named(&character.build_elements, "Sneak Attack"));
    assert!(
        sneak.contains("3d6") && sneak.contains("another rule"),
        "{sneak}"
    );
    assert!(!sneak.contains("@UUID") && !sneak.contains("[["), "{sneak}");
    assert_eq!(
        resources(&character),
        ["Level 1 Spell slot 3/long", "Sample Trick 3/long"]
    );
    let bolt = named(&character.spells, "Sample Bolt");
    assert_eq!(bolt.preparation, Some(true));
    let casting = bolt.spellcasting.as_ref().unwrap();
    assert_eq!((casting.attack_bonus, casting.save_dc), (Some(4), Some(12)));
}

const BEYOND: [(&str, &str); 54] = [
    ("CharacterName", "Isolde Marrow"),
    ("CLASS  LEVEL", "Warlock 5"),
    ("RACE", "Half-Elf"),
    ("BACKGROUND", "Charlatan"),
    ("STR", "8"),
    ("STRmod", "-1"),
    ("DEX", "14"),
    ("DEXmod ", "+2"),
    ("CON", "14"),
    ("CONmod", "+2"),
    ("INT", "10"),
    ("INTmod", "+0"),
    ("WIS", "12"),
    ("WISmod", "+1"),
    ("CHA", "18"),
    ("CHamod", "+4"),
    ("ProfBonus", "+3"),
    ("AC", "13"),
    ("Init", "+2"),
    ("Speed", "30 ft. (Walking)"),
    ("MaxHP", "38"),
    ("ST Wisdom", "+4"),
    ("WisProf", "\u{2022}"),
    ("ST Charisma", "+7"),
    ("ChaProf", "\u{2022}"),
    ("Deception ", "+10"),
    ("DeceptionProf", "E"),
    ("Stealth ", "+2"),
    ("Passive1", "11"),
    ("AdditionalSenses", "Darkvision 60 ft."),
    (
        "ProficienciesLang",
        "=== WEAPONS === \nSimple Weapons\n\n=== TOOLS === \nForgery Kit\n\n=== LANGUAGES === \nCommon, Elvish",
    ),
    ("Wpn Name", "Dagger"),
    ("Wpn1 AtkBonus", "+5"),
    ("Wpn1 Damage", "1d4+2 Piercing"),
    (
        "Wpn Notes 1",
        "Simple, Finesse, Light, Thrown, Range (20/60)",
    ),
    (
        "FeaturesTraits1",
        "=== WARLOCK FEATURES ===\n\n* Pact Magic \u{2022} PHB 107\nSample text for the pact.\n\n* Otherworldly Patron \u{2022} PHB 107\n\n   | The Sample Patron \u{2022} PHB 108\n\n* Sample Presence \u{2022} PHB 109\nSample text for a feature that goes on",
    ),
    (
        "FeaturesTraits2",
        "in the next box.\n\n   | 1 / Short Rest \u{2022} 1 Action\n\n=== HALF-ELF SPECIES TRAITS ===\n\n* Fey Ancestry \u{2022} BR 39\nSample text.\n\n=== FEATS ===\n\n* Sample Luck \u{2022} PHB 167\nSample text.\n\n   | 3 / Long Rest \u{2022} Special",
    ),
    ("Eq Name0", "Dagger"),
    ("Eq Qty0", "2"),
    ("Eq Name1", "Cloak of Samples"),
    ("Eq Qty1", "1"),
    ("Attuned Name1", "Cloak of Samples"),
    ("GP", "57"),
    ("spellCastingClass0", "Warlock"),
    ("spellCastingAbility0", "CHA"),
    ("spellSaveDC0", "15"),
    ("spellAtkBonus0", "+7"),
    ("spellHeader0", "=== CANTRIPS ==="),
    ("spellName0", "Eldritch Blast"),
    ("spellSource0", "Warlock"),
    ("spellHeader1", "=== 3rd LEVEL ==="),
    ("spellSlotHeader1", "2 Pact Slots OO"),
    ("spellName1", "Sample Terror"),
    ("spellSaveHit1", "WIS 15"),
];

#[test]
fn a_dnd_beyond_pdf_is_read_from_its_form_fields() {
    let character = Scratch::new("beyond.pdf", &pdf(&BEYOND)).import().unwrap();
    assert_eq!(character.name.as_deref(), Some("Isolde Marrow"));
    assert_eq!(field(&character, "Class"), Some("Warlock"));
    assert_eq!(field(&character, "Archetype"), Some("The Sample Patron"));
    let profile = &character.profile;
    assert_eq!(profile.stats.scores, [8, 14, 14, 10, 12, 18].map(Some));
    assert_eq!(profile.stats.max_hp, Some(38));
    assert_eq!(profile.stats.armor_class, Some(13));
    assert_eq!(profile.stats.speed.as_deref(), Some("30 ft."));
    assert_eq!(profile.stats.saves[5], Some(7));
    assert_eq!(
        skill(&character, "Deception"),
        (RollProficiency::Expertise, Some(10))
    );
    assert_eq!(profile.languages, ["Common", "Elvish"]);
    assert_eq!(
        attacks(&character),
        [["Dagger", "+5", "1d4+2 Piercing", "20/60 ft."]]
    );
    let presence = named(&character.build_elements, "Sample Presence");
    assert!(text_of(presence).contains("goes on in the next box."));
    assert_eq!(
        resources(&character),
        [
            "Level 3 Pact Magic slot 2/short",
            "Sample Luck 3/long",
            "Sample Presence 1/short",
        ]
    );
    let cloak = named(&character.equipment, "Cloak of Samples");
    assert!(cloak.inventory.as_ref().unwrap().attuned);

    // A free spell gets the free text; any other names what is missing and where to look.
    let blast = named(&character.spells, "Eldritch Blast");
    assert_eq!(blast.saved_spell_level, Some(0));
    assert!(text_of(blast).contains("Text from the SRD"));
    let terror = named(&character.spells, "Sample Terror");
    assert_eq!(terror.saved_spell_level, Some(3));
    let text = text_of(terror);
    assert!(
        text.contains("Wisdom saving throw") && text.contains("Look it up"),
        "{text}"
    );
}

#[test]
fn the_official_fillable_sheet_is_read() {
    let bytes = pdf(&[
        ("CharacterName", "Bram Tallow"),
        ("ClassLevel", "Fighter 5 (Champion)"),
        ("Race ", "Dwarf"),
        ("STR", "18"),
        ("STRmod", "+4"),
        ("CON", "16"),
        ("ProfBonus", "+3"),
        ("AC", "18"),
        ("HPMax", "49"),
        ("Speed", "25"),
        ("ST Strength", "+7"),
        ("Athletics", "+7"),
        ("Wpn Name", "Battleaxe"),
        ("Wpn1 AtkBonus", "+7"),
        ("Wpn1 Damage", "1d8+4 slashing"),
        (
            "Features and Traits",
            "Second Wind\nAction Surge\nExtra Attack",
        ),
        ("Equipment", "Battleaxe, 2 torches, rope"),
    ]);
    let character = Scratch::new("official.pdf", &bytes).import().unwrap();
    assert_eq!(field(&character, "Class"), Some("Fighter"));
    assert_eq!(field(&character, "Archetype"), Some("Champion"));
    assert_eq!(character.profile.stats.max_hp, Some(49));
    assert_eq!(character.profile.stats.speed.as_deref(), Some("25 ft."));
    assert_eq!(
        skill(&character, "Athletics"),
        (RollProficiency::Full, Some(7))
    );
    let sheet = CombatSheet::from_character(&character);
    assert_eq!(sheet.attacks_per_action, 2);
    assert_eq!(
        resources(&character),
        ["Action Surge 1/short", "Second Wind 1/short"]
    );
    let torches = named(&character.equipment, "torches");
    assert_eq!(torches.inventory.as_ref().unwrap().quantity, Some(2));
}

#[test]
fn an_imported_character_cannot_be_exported_to_aurora() {
    let imported = render_html(&CombatSheet::from_character(&import("fight-club.xml")));
    assert!(imported.contains("id=\"gold-amount\""));
    assert!(!imported.contains("Export Aurora copy"));
    assert!(!imported.contains("id=\"aurora-currency-file\""));
    // Anything in the file is text on the sheet, never markup.
    let foundry = render_html(&CombatSheet::from_character(&import("foundry.json")));
    assert!(!foundry.contains("alert(1)"));
}

#[test]
fn a_newer_export_keeps_what_the_player_pinned() {
    let old = fs::read_to_string(fixture("foundry.json")).unwrap();
    let mut file: serde_json::Value = serde_json::from_str(&old).unwrap();
    let character = Scratch::new("refresh.json", old.as_bytes());
    let mut session = CharacterSession::open(character.0.clone(), vec![], (), ()).unwrap();
    let pin = Pin::Spell(session.character().spells[0].content_id.clone());
    session.pins.push(pin.clone());

    // The export lists its items in another order after a change.
    file["name"] = "Another Name".into();
    file["items"].as_array_mut().unwrap().reverse();
    fs::write(&character.0, file.to_string()).unwrap();
    assert!(session.reimport().unwrap().is_empty());
    assert_eq!(session.character().name.as_deref(), Some("Another Name"));
    assert_eq!(session.pins, [pin]);
}

#[test]
fn absurd_numbers_do_not_stop_the_sheet() {
    let mut file: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(fixture("foundry.json")).unwrap()).unwrap();
    for item in file["items"].as_array_mut().unwrap() {
        if item["type"] == "class" {
            item["system"]["levels"] = 9_000_000_000_000_u64.into();
        }
    }
    file["system"]["abilities"]["con"]["value"] = (-1e300).into();
    let character = Scratch::new("absurd.json", file.to_string().as_bytes())
        .import()
        .unwrap();
    render_html(&CombatSheet::from_character(&character));
}

#[test]
fn a_file_that_cannot_be_used_says_why() {
    for (name, bytes, reason) in [
        ("notes.txt", b"hello".to_vec(), "not a character file"),
        (
            "page.xml",
            b"<html></html>".to_vec(),
            "not a character file",
        ),
        ("broken.json", b"{\"name\":".to_vec(), "could not be read"),
        (
            "other.json",
            b"{\"data\": {\"id\": 5}}".to_vec(),
            "Export to PDF",
        ),
        (
            "monster.json",
            br#"{"type":"npc","system":{"abilities":{}},"items":[]}"#.to_vec(),
            "Only player characters",
        ),
        (
            "old.xml",
            b"<pc version=\"3\"><character><class/></character></pc>".to_vec(),
            "another edition",
        ),
        (
            "gm.xml",
            b"<pc version=\"5\"><character><name>A</name></character></pc>".to_vec(),
            "shortened copy",
        ),
        (
            "compendium.xml",
            b"<compendium version=\"5\"/>".to_vec(),
            "no character in it",
        ),
        (
            "coreRPG.xml",
            b"<root><character><name>A</name></character></root>".to_vec(),
            "5E",
        ),
        (
            "cut.pdf",
            b"%PDF-1.7 cut off".to_vec(),
            "could not be opened",
        ),
        ("printed.pdf", pdf(&[]), "no form fields"),
        (
            "tax.pdf",
            pdf(&[("Total due", "12")]),
            "not a character sheet",
        ),
    ] {
        let error = Scratch::new(name, &bytes).import().unwrap_err();
        assert!(error.contains(reason), "{name}: {error}");
        assert!(error.contains(name), "{error}");
    }
}

/// RUSTSEC-2026-0650: nested raw values once got past serde_json's depth limit and ended the
/// program with a stack overflow.
#[test]
fn a_file_built_to_crash_the_import_is_refused() {
    let mut nested = "1".to_string();
    for _ in 0..12 {
        let text = format!("{}{nested}{}", "[".repeat(120), "]".repeat(120))
            .replace('\\', "\\u005c")
            .replace('"', "\\u0022");
        nested = format!(r#"{{"$serde_json::private::RawValue":"{text}"}}"#);
    }
    // Deep enough for the old version to overflow a small stack, and still a small file.
    let read = std::thread::Builder::new()
        .stack_size(512 * 1024)
        .spawn(move || {
            Scratch::new("trap.json", nested.as_bytes())
                .import()
                .is_err()
        });
    assert!(read.unwrap().join().unwrap());
}

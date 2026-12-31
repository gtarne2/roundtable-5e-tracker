//! Characters typed into the tracker's own form (R157), for a player with no character file.
//!
//! The file keeps what the player typed and nothing else. Everything the free rules can fill in
//! (save proficiencies, slots, weapon numbers, class features and rules texts) is worked out
//! each time the file is read, so a new level is one changed number.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::{
    library, numbers,
    sheet::{Activity, Attack, Caster, Check, Class, Feature, Item, Origin, Sheet, Spell},
    text::{html, paragraphs, plain},
};
use crate::aurora::{ABILITIES, ContentNode, RollProficiency, SKILLS, SpellSlots};

const FORMAT: &str = "roundtable-character";
const VERSION: u32 = 1;
const ACTIONS: [&str; 3] = ["Action", "Bonus Action", "Reaction"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Form {
    format: String,
    version: u32,
    pub name: String,
    /// "2024" or "2014".
    rules: String,
    classes: Vec<FormClass>,
    race: String,
    background: String,
    scores: [Option<i32>; 6],
    saves: [FormSave; 6],
    skills: BTreeMap<String, Training>,
    armor_class: Option<i32>,
    max_hp: Option<i32>,
    /// From here on, `None` means the worked out number.
    speed: Option<i32>,
    initiative: Option<i32>,
    spell_dc: Option<i32>,
    spell_attack: Option<i32>,
    slots: Option<[u16; 9]>,
    attacks: Vec<FormAttack>,
    spells: Vec<FormSpell>,
    items: Vec<FormItem>,
    features: Vec<FormFeature>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default)]
struct FormClass {
    name: String,
    subclass: String,
    level: u32,
}

/// `None` follows the class for the training and the scores for the total.
#[derive(Debug, Default, Clone, Copy, Serialize, Deserialize)]
#[serde(default)]
struct FormSave {
    trained: Option<bool>,
    total: Option<i32>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Training {
    Proficient,
    Expertise,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default)]
struct FormAttack {
    name: String,
    bonus: Option<i32>,
    damage: String,
    range: String,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default)]
struct FormSpell {
    name: String,
    /// The level and casting time are only needed for a spell the free rules don't have.
    level: Option<u8>,
    time: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
struct FormItem {
    name: String,
    quantity: u32,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default)]
struct FormFeature {
    name: String,
    text: String,
    /// "Action", "Bonus Action" or "Reaction" for something done on a turn.
    action: String,
    /// How often it can be used before a rest, for the tracker to count.
    uses: Option<u32>,
    rest: Rest,
}

#[derive(Debug, Default, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Rest {
    Short,
    #[default]
    Long,
}

impl Default for Form {
    fn default() -> Self {
        Self {
            format: FORMAT.into(),
            version: VERSION,
            name: String::new(),
            rules: "2024".into(),
            classes: Vec::new(),
            race: String::new(),
            background: String::new(),
            scores: [None; 6],
            saves: Default::default(),
            skills: BTreeMap::new(),
            armor_class: None,
            max_hp: None,
            speed: None,
            initiative: None,
            spell_dc: None,
            spell_attack: None,
            slots: None,
            attacks: Vec::new(),
            spells: Vec::new(),
            items: Vec::new(),
            features: Vec::new(),
        }
    }
}

impl Default for FormItem {
    fn default() -> Self {
        Self {
            name: String::new(),
            quantity: 1,
        }
    }
}

/// What stops a character from being saved, and the box it is about.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Problem {
    pub field: String,
    pub message: String,
}

/// True for a file the form wrote.
pub fn is_form(text: &str) -> bool {
    #[derive(Deserialize)]
    struct Mark {
        format: String,
    }
    serde_json::from_str::<Mark>(text).is_ok_and(|mark| mark.format == FORMAT)
}

pub fn parse(text: &str) -> Result<Form, String> {
    let form: Form = serde_json::from_str(text)
        .map_err(|error| format!("this Roundtable character file is damaged: {error}"))?;
    if form.format != FORMAT {
        return Err("this is not a character made in Roundtable".into());
    }
    if form.version > VERSION {
        return Err("this character was made in a newer Roundtable. Update this one first".into());
    }
    Ok(form)
}

pub(super) fn read(text: &str) -> Result<Sheet, String> {
    let form = parse(text)?;
    if let Some(problem) = form.problem() {
        return Err(problem.message);
    }
    Ok(form.sheet())
}

/// Spells a subclass of the free rules always has prepared, by the class level that brings them.
/// The feature's own text lists them too, but as prose.
const ALWAYS: [(bool, &str, &[(u32, &[&str])]); 6] = [
    (
        false,
        "Domain Spells",
        &[
            (1, &["Bless", "Cure Wounds"]),
            (3, &["Lesser Restoration", "Spiritual Weapon"]),
            (5, &["Beacon of Hope", "Revivify"]),
            (7, &["Death Ward", "Guardian of Faith"]),
            (9, &["Mass Cure Wounds", "Raise Dead"]),
        ],
    ),
    (
        false,
        "Oath Spells",
        &[
            (3, &["Protection from Evil and Good", "Sanctuary"]),
            (5, &["Lesser Restoration", "Zone of Truth"]),
            (9, &["Beacon of Hope", "Dispel Magic"]),
            (13, &["Freedom of Movement", "Guardian of Faith"]),
            (17, &["Commune", "Flame Strike"]),
        ],
    ),
    (
        true,
        "Life Domain Spells",
        &[
            (3, &["Aid", "Bless", "Cure Wounds", "Lesser Restoration"]),
            (5, &["Mass Healing Word", "Revivify"]),
            (7, &["Aura of Life", "Death Ward"]),
            (9, &["Greater Restoration", "Mass Cure Wounds"]),
        ],
    ),
    (
        true,
        "Oath of Devotion Spells",
        &[
            (3, &["Protection from Evil and Good", "Shield of Faith"]),
            (5, &["Aid", "Zone of Truth"]),
            (9, &["Beacon of Hope", "Dispel Magic"]),
            (13, &["Freedom of Movement", "Guardian of Faith"]),
            (17, &["Commune", "Flame Strike"]),
        ],
    ),
    (
        true,
        "Draconic Spells",
        &[
            (
                3,
                &["Alter Self", "Chromatic Orb", "Command", "Dragon’s Breath"],
            ),
            (5, &["Fear", "Fly"]),
            (7, &["Arcane Eye", "Charm Monster"]),
            (9, &["Legend Lore", "Summon Dragon"]),
        ],
    ),
    (
        true,
        "Fiend Spells",
        &[
            (
                3,
                &["Burning Hands", "Command", "Scorching Ray", "Suggestion"],
            ),
            (5, &["Fireball", "Stinking Cloud"]),
            (7, &["Fire Shield", "Wall of Fire"]),
            (9, &["Geas", "Insect Plague"]),
        ],
    ),
];

/// The class and the name of each spell this character always has prepared.
fn always_prepared(sheet: &Sheet) -> Vec<(String, String)> {
    let mut found = Vec::new();
    for feature in &sheet.features {
        let Origin::Subclass(class) = &feature.origin else {
            continue;
        };
        let level = (sheet.classes.iter())
            .find(|known| known.name == *class)
            .map_or(0, |known| known.level);
        for (modern, name, levels) in ALWAYS {
            if modern != sheet.modern || name != feature.name {
                continue;
            }
            for name in (levels.iter().filter(|(needed, _)| *needed <= level))
                .flat_map(|(_, names)| names.iter())
            {
                let name = library::spell(name, modern).map_or(*name, |entry| &entry.name);
                found.push((class.clone(), name.to_owned()));
            }
        }
    }
    found
}

impl FormClass {
    /// A row the player started. A new row says level 1 by itself.
    fn filled(&self) -> bool {
        !self.name.trim().is_empty() || !self.subclass.trim().is_empty() || self.level > 1
    }
}

impl FormAttack {
    fn filled(&self) -> bool {
        self.bonus.is_some()
            || [&self.name, &self.damage, &self.range]
                .iter()
                .any(|text| !text.trim().is_empty())
    }
}

impl Form {
    pub fn to_json(&self) -> String {
        serde_json::to_string_pretty(self).expect("a form is plain data")
    }

    /// Drops empty rows and stray spaces.
    pub fn tidy(mut self) -> Self {
        let trim = |text: &mut String| *text = text.trim().to_owned();
        for text in [&mut self.name, &mut self.race, &mut self.background] {
            trim(text);
        }
        for class in &mut self.classes {
            trim(&mut class.name);
            trim(&mut class.subclass);
        }
        self.classes.retain(FormClass::filled);
        for attack in &mut self.attacks {
            for text in [&mut attack.name, &mut attack.damage, &mut attack.range] {
                trim(text);
            }
        }
        self.attacks.retain(FormAttack::filled);
        self.spells
            .iter_mut()
            .for_each(|spell| trim(&mut spell.name));
        self.spells.retain(|spell| !spell.name.is_empty());
        self.items.iter_mut().for_each(|item| trim(&mut item.name));
        self.items.retain(|item| !item.name.is_empty());
        for feature in &mut self.features {
            trim(&mut feature.name);
            trim(&mut feature.text);
        }
        self.features.retain(|feature| !feature.name.is_empty());
        self
    }

    pub fn problem(&self) -> Option<Problem> {
        let problem = |field: &str, message: &str| {
            Some(Problem {
                field: field.to_owned(),
                message: message.to_owned(),
            })
        };
        if self.name.trim().is_empty() {
            return problem("name", "Your character needs a name.");
        }
        let nameless = |class: &FormClass| class.name.trim().is_empty() && class.filled();
        if let Some(index) = self.classes.iter().position(nameless) {
            return problem(&format!("class-{index}"), "This class needs a name.");
        }
        let within = |value: Option<i32>, low: i32, high: i32| {
            value.is_some_and(|value| (low..=high).contains(&value))
        };
        if self
            .classes
            .iter()
            .any(|class| !(1..=20).contains(&class.level))
            || self.classes.iter().map(|class| class.level).sum::<u32>() > 20
        {
            return problem("level", "Levels go from 1 to 20, all classes together.");
        }
        if !within(self.armor_class, 1, 50) {
            return problem("armorClass", "Fill in your Armor Class.");
        }
        if !within(self.max_hp, 1, 9999) {
            return problem("maxHp", "Fill in your maximum Hit Points.");
        }
        for (index, score) in self.scores.iter().enumerate() {
            if score.is_some() && !within(*score, 1, 30) {
                return problem(
                    &format!("score-{index}"),
                    &format!("{} goes from 1 to 30.", ABILITIES[index]),
                );
            }
        }
        let nameless = |attack: &FormAttack| attack.name.trim().is_empty() && attack.filled();
        if let Some(index) = self.attacks.iter().position(nameless) {
            return problem(&format!("attack-{index}"), "This attack needs a name.");
        }
        // The numbers the player typed over. They are added to others, so they stay sensible.
        let odd = |value: &Option<i32>| value.is_some_and(|value| !(-99..=999).contains(&value));
        if [
            self.speed,
            self.initiative,
            self.spell_dc,
            self.spell_attack,
        ]
        .iter()
        .chain(self.saves.iter().map(|save| &save.total))
        .chain(self.attacks.iter().map(|attack| &attack.bonus))
        .any(odd)
        {
            return problem("", "One of the numbers is too large.");
        }
        None
    }

    fn modern(&self) -> bool {
        self.rules != "2014"
    }

    fn sheet(&self) -> Sheet {
        let modern = self.modern();
        let some = |text: &str| Some(text.trim().to_owned()).filter(|text| !text.is_empty());
        let mut sheet = Sheet {
            name: self.name.trim().to_owned(),
            modern,
            classes: self
                .classes
                .iter()
                .filter(|class| !class.name.trim().is_empty())
                .map(|class| Class {
                    name: class_name(&class.name, modern),
                    subclass: some(&class.subclass),
                    level: class.level.clamp(1, 20),
                    hit_die: None,
                })
                .collect(),
            race: some(&self.race),
            background: some(&self.background),
            scores: self.scores,
            initiative: self.initiative,
            armor_class: self.armor_class,
            max_hp: self.max_hp,
            slots: self.slots.map(|standard| SpellSlots {
                standard,
                ..Default::default()
            }),
            ..Default::default()
        };
        let own = sheet
            .classes
            .first()
            .map_or([usize::MAX; 2], |class| numbers::saves(&class.name));
        sheet.saves = std::array::from_fn(|ability| Check {
            training: Some(match self.saves[ability].trained {
                Some(true) => RollProficiency::Full,
                Some(false) => RollProficiency::None,
                None if own.contains(&ability) => RollProficiency::Full,
                None => RollProficiency::None,
            }),
            total: self.saves[ability].total,
        });
        sheet.skills = std::array::from_fn(|index| Check {
            training: Some(match self.skills.get(SKILLS[index].0) {
                Some(Training::Expertise) => RollProficiency::Expertise,
                Some(Training::Proficient) => RollProficiency::Full,
                None => RollProficiency::None,
            }),
            total: None,
        });
        self.features(&mut sheet);
        if sheet.feature_named("Jack of All Trades") {
            sheet.general_training = RollProficiency::Half;
        }
        if sheet.initiative.is_none() && sheet.feature_named("Alert") {
            let alert = if modern { proficiency(&sheet) } else { 5 };
            sheet.initiative = sheet.modifier(1).map(|dexterity| dexterity + alert);
        }
        self.casting(&mut sheet);
        sheet.attacks = self
            .attacks
            .iter()
            .filter(|attack| !attack.name.trim().is_empty())
            .map(|attack| {
                let known = weapon(&attack.name, &sheet).unwrap_or_default();
                Attack {
                    name: attack.name.trim().to_owned(),
                    range: some(&attack.range).or(known.range),
                    bonus: attack.bonus.or(known.bonus),
                    damage: some(&attack.damage).or(known.damage),
                    notes: known.notes,
                }
            })
            .collect();
        for item in &self.items {
            if let Some(index) = coin(&item.name) {
                sheet.coins[index] = sheet.coins[index].saturating_add(item.quantity);
            }
        }
        sheet.items = self
            .items
            .iter()
            .filter(|item| !item.name.trim().is_empty() && coin(&item.name).is_none())
            .map(|item| Item {
                name: item.name.trim().to_owned(),
                quantity: Some(item.quantity.clamp(1, 9999)),
                ..Default::default()
            })
            .collect();
        sheet
    }

    /// The class features up to this level, the ancestry's traits, and the player's own rows.
    fn features(&self, sheet: &mut Sheet) {
        let modern = sheet.modern;
        for class in &sheet.classes {
            let subclass = class.subclass.as_deref();
            for (entry, from_subclass) in
                library::class_features(&class.name, subclass, class.level, modern)
            {
                let known = |feature: &Feature| feature.name == entry.name;
                let again = sheet.features.iter().any(known);
                // A second class's attacks don't add up. Its other features read differently.
                if again && ["Extra Attack", "Evasion"].contains(&entry.name.as_str()) {
                    continue;
                }
                let (name, text) = if again {
                    let mut text = html(&entry.html);
                    text.push(entry.credit());
                    (format!("{} ({})", entry.name, class.name), text)
                } else {
                    (entry.name.clone(), Vec::new())
                };
                sheet.features.push(Feature {
                    name,
                    text,
                    origin: if from_subclass {
                        Origin::Subclass(class.name.clone())
                    } else {
                        Origin::Class(class.name.clone())
                    },
                    ..Default::default()
                });
            }
        }
        let mut speed = 30;
        if let Some(race) = &sheet.race {
            for trait_ in library::ancestry(race, modern) {
                let words = plain(&trait_.text);
                // "Elven Lineage" also describes the lineages the character does not have.
                let chosen = library::key(&trait_.name) == library::key(race);
                if let Some(found) = feet_after(&words, "walking speed is ")
                    .or_else(|| feet_after(&words, "Speed: "))
                    .or_else(|| chosen.then(|| feet_after(&words, "Speed increases to "))?)
                {
                    speed = found;
                }
                if trait_.name == "Darkvision"
                    || chosen && words.contains("your Darkvision increases")
                {
                    let distance = feet_after(&words, "a range of ")
                        .or_else(|| feet_after(&words, "increases to "))
                        .or_else(|| feet_after(&words, "within "))
                        .unwrap_or(60);
                    sheet.senses = vec![format!("Darkvision {distance} ft.")];
                }
                if trait_.shown {
                    sheet.features.push(Feature {
                        name: trait_.name,
                        origin: Origin::Race,
                        text: trait_.text,
                        ..Default::default()
                    });
                }
            }
        }
        for feature in &self.features {
            let name = feature.name.trim();
            if name.is_empty() {
                continue;
            }
            let class = sheet.classes.iter().find(|class| {
                library::class_feature(name, &class.name, modern).is_some()
                    || counted(name, class, modern)
            });
            let origin = match class {
                Some(class) => Origin::Class(class.name.clone()),
                None if library::origin(name, modern).is_some() => Origin::Feat,
                None => Origin::Other,
            };
            // The player's own row wins over the one the free rules gave.
            sheet
                .features
                .retain(|known| library::key(&known.name) != library::key(name));
            sheet.features.push(Feature {
                name: name.to_owned(),
                origin,
                text: paragraphs(feature.text.trim()),
                activity: Activity {
                    action: ACTIONS
                        .into_iter()
                        .find(|known| *known == feature.action)
                        .map(str::to_owned),
                    uses: feature.uses.filter(|uses| *uses > 0).map(|uses| {
                        let rest = match feature.rest {
                            Rest::Short => "Short Rest",
                            Rest::Long => "Long Rest",
                        };
                        (uses.min(999), rest)
                    }),
                    ..Default::default()
                },
                ..Default::default()
            });
        }
        let faster: i32 = sheet
            .classes
            .iter()
            .map(|class| numbers::extra_speed(&class.name, class.level))
            .sum();
        sheet.speed = Some(format!("{} ft.", self.speed.unwrap_or(speed + faster)));
    }

    fn casting(&self, sheet: &mut Sheet) {
        let modern = sheet.modern;
        let casters: Vec<Class> = sheet
            .classes
            .iter()
            .filter(|class| {
                numbers::casting(&class.name, class.subclass.as_deref(), modern)
                    != numbers::Casting::None
            })
            .cloned()
            .collect();
        let named: Vec<_> = self
            .spells
            .iter()
            .filter(|spell| !spell.name.trim().is_empty())
            .collect();
        sheet.casting = casters
            .iter()
            .map(|class| Caster {
                class: class.name.clone(),
                ability: numbers::spell_ability(&class.name).map(str::to_owned),
                ..Default::default()
            })
            .collect();
        // Spells from a feat, an ancestry or a homebrew class still have the player's numbers.
        if sheet.casting.is_empty() && !named.is_empty() {
            sheet.casting.push(Caster {
                class: sheet
                    .classes
                    .first()
                    .map_or_else(|| "Spells".to_owned(), |class| class.name.clone()),
                ..Default::default()
            });
        }
        if let Some(first) = sheet.casting.first_mut() {
            first.dc = self.spell_dc;
            first.attack = self.spell_attack;
        }
        let always = always_prepared(sheet);
        let blast = sheet
            .feature_named("Agonizing Blast")
            .then(|| sheet.modifier(5).filter(|charisma| *charisma > 0))
            .flatten()
            .map(|charisma| agonizing_blast(sheet.level(), charisma));
        sheet.spells = named
            .into_iter()
            .map(|spell| {
                (
                    spell.name.trim(),
                    library::spell(spell.name.trim(), modern),
                    spell,
                )
            })
            // Divine Smite is a spell in 2024 and a class feature in 2014.
            .filter(|(name, entry, _)| {
                entry.is_none_or(|entry| entry.modern() == modern) || !sheet.feature_named(name)
            })
            .map(|(name, entry, spell)| {
                let owner = casters
                    .iter()
                    .find(|class| {
                        entry.is_some_and(|entry| {
                            entry
                                .tagged(numbers::spell_list(&class.name, class.subclass.as_deref()))
                        })
                    })
                    .or(casters.first())
                    .map(|class| class.name.clone())
                    .or_else(|| sheet.casting.first().map(|caster| caster.class.clone()));
                let prepares = owner
                    .as_deref()
                    .is_some_and(|class| numbers::prepares(class, modern));
                Spell {
                    name: entry.map_or_else(|| name.to_owned(), |entry| entry.name.clone()),
                    level: match entry {
                        Some(_) => None,
                        None => Some(spell.level.unwrap_or(1).min(9)),
                    },
                    // Without a time the sheet could not list it under what you can do now.
                    time: entry.is_none().then(|| {
                        let time = ACTIONS.into_iter().chain(["1 minute"]);
                        let mut time = time.filter(|known| *known == spell.time);
                        time.next().unwrap_or("Action").to_owned()
                    }),
                    prepared: prepares.then_some(true),
                    damage: blast
                        .clone()
                        .filter(|_| library::key(name) == "eldritchblast"),
                    caster: owner,
                    ..Default::default()
                }
            })
            .collect();
        for (class, name) in always {
            let known = sheet.spells.iter_mut().find(|spell| spell.name == name);
            match known {
                Some(spell) => spell.prepared = Some(true),
                None => sheet.spells.push(Spell {
                    name,
                    prepared: Some(true),
                    caster: Some(class),
                    ..Default::default()
                }),
            }
        }
    }

    /// The numbers the page shows in its empty boxes, from the same steps that read the file.
    pub fn worked_out(&self) -> Value {
        let mut plain = self.clone();
        plain.saves.iter_mut().for_each(|save| save.total = None);
        plain.speed = None;
        plain.initiative = None;
        plain.spell_dc = None;
        plain.spell_attack = None;
        plain.slots = None;
        let mut sheet = plain.sheet();
        let modern = sheet.modern;
        let attacks: Vec<_> = self
            .attacks
            .iter()
            .map(|attack| {
                let known = weapon(&attack.name, &sheet);
                json!({
                    "bonus": known.as_ref().and_then(|known| known.bonus),
                    "damage": known.as_ref().and_then(|known| known.damage.clone()),
                    "range": known.as_ref().and_then(|known| known.range.clone()),
                    // A cantrip is often on a paper sheet's list of attacks.
                    "spell": known.is_none().then(|| {
                        library::spell(&attack.name, modern).map(|entry| &entry.name)
                    }).flatten(),
                })
            })
            .collect();
        let spells: Vec<_> = self
            .spells
            .iter()
            .map(|spell| {
                let entry = library::spell(&spell.name, modern);
                let facts = entry.and_then(|entry| entry.spell.as_ref());
                json!({
                    "name": entry.map_or(&spell.name, |entry| &entry.name),
                    "level": facts.map(|facts| facts.level),
                })
            })
            .collect();
        let named = |wanted: fn(&Origin) -> bool| -> Vec<String> {
            sheet
                .features
                .iter()
                .filter(|feature| wanted(&feature.origin))
                .map(|feature| feature.name.clone())
                .collect()
        };
        // Only what the free rules add by themselves, not the player's own rows.
        let own: Vec<_> = self
            .features
            .iter()
            .map(|row| library::key(&row.name))
            .collect();
        let mut features = named(|origin| matches!(origin, Origin::Class(_) | Origin::Subclass(_)));
        features.retain(|name| !own.contains(&library::key(name)));
        let traits = named(|origin| *origin == Origin::Race);
        sheet.spells.clear();
        let always: Vec<_> = always_prepared(&sheet)
            .into_iter()
            .map(|(_, name)| name)
            .collect();
        let lists: Vec<String> = sheet
            .classes
            .iter()
            .filter(|class| {
                numbers::casting(&class.name, class.subclass.as_deref(), modern)
                    != numbers::Casting::None
            })
            .map(|class| numbers::spell_list(&class.name, class.subclass.as_deref()).to_owned())
            .collect();
        let character = sheet.into_character();
        let stats = &character.profile.stats;
        let caster = character.spellcasting.first();
        // Names the free rules don't have. The page says so, in case it is a typing mistake.
        let known: Vec<_> = self
            .classes
            .iter()
            .map(|class| {
                let name = class_name(&class.name, modern);
                let listed = name == "Artificer"
                    || library::names(modern)
                        .classes
                        .iter()
                        .any(|(known, _)| *known == name);
                json!({
                    "name": listed,
                    "subclass": library::subclass(&name, &class.subclass, modern).is_some(),
                })
            })
            .collect();
        json!({
            "classes": known,
            "always": always,
            "race": !library::ancestry(&self.race, modern).is_empty(),
            "proficiency": character.profile.rolls.proficiency_bonus,
            "modifiers": stats.modifiers,
            "saves": character.profile.rolls.saves.map(|save| json!({
                "total": save.total(), "trained": save.training >= RollProficiency::Full,
            })),
            "skills": character.profile.rolls.skills.map(|skill| skill.total()),
            "initiative": character.profile.rolls.initiative.total(),
            "speed": stats.speed.as_deref().and_then(|speed| speed.split(' ').next()?.parse::<i32>().ok()),
            "spellDc": caster.and_then(|caster| caster.save_dc),
            "spellAttack": caster.and_then(|caster| caster.attack_bonus),
            "spellAbility": caster.and_then(|caster| caster.ability.clone()),
            "spellLists": lists,
            "slots": character.spell_slots.standard,
            "pact": character.spell_slots.pact,
            "attacks": attacks,
            "spells": spells,
            "features": features,
            "traits": traits,
        })
    }
}

/// Names the page offers while typing, for one edition.
pub fn suggestions(modern: bool) -> Value {
    let mut names = library::names(modern);
    let mut classes: Vec<Value> = names
        .classes
        .iter()
        .map(|(name, subclasses)| json!({"name": name, "subclasses": subclasses}))
        .collect();
    classes.push(json!({"name": "Artificer", "subclasses": []}));
    names.weapons.push("Unarmed Strike");
    json!({
        "classes": classes,
        "ancestries": names.ancestries,
        "backgrounds": names.backgrounds,
        "weapons": names.weapons,
        "items": names.items,
        "features": names.features,
        "spells": names.spells.iter().map(|entry| {
            let facts = entry.spell.as_ref().expect("a spell has its facts");
            json!([entry.name, facts.level, entry.tags()])
        }).collect::<Vec<_>>(),
    })
}

/// The class as the free rules write it, so "wizard" finds its features.
fn class_name(name: &str, modern: bool) -> String {
    let name = name.trim();
    if name.eq_ignore_ascii_case("artificer") {
        return "Artificer".into();
    }
    library::names(modern)
        .classes
        .iter()
        .find(|(known, _)| known.eq_ignore_ascii_case(name))
        .map_or_else(|| name.to_owned(), |(known, _)| (*known).to_owned())
}

/// True for a feature whose uses the app knows although the free rules don't have its text,
/// such as Combat Superiority.
fn counted(name: &str, class: &Class, modern: bool) -> bool {
    let build = numbers::Build {
        class: &class.name,
        level: class.level,
        modern,
        proficiency: 2,
        modifiers: [0; 6],
    };
    numbers::feature(name, &build) != numbers::FeatureNumbers::default()
}

/// Eldritch Blast with Charisma on each beam, written the way the sheet writes its beams.
fn agonizing_blast(level: u32, charisma: i32) -> String {
    let beams = match level {
        0..=4 => "",
        5..=10 => "2 beams · ",
        11..=16 => "3 beams · ",
        _ => "4 beams · ",
    };
    format!("{beams}1d10+{charisma} per beam")
}

/// Where "gp" or "Gold pieces" goes among the sheet's coins.
fn coin(name: &str) -> Option<usize> {
    let name = library::key(name);
    let name = name
        .strip_suffix("pieces")
        .or(name.strip_suffix("piece"))
        .or(name.strip_suffix("coins"))
        .unwrap_or(&name);
    [
        ["cp", "copper"],
        ["sp", "silver"],
        ["ep", "electrum"],
        ["gp", "gold"],
        ["pp", "platinum"],
    ]
    .iter()
    .position(|names| names.contains(&name))
}

fn proficiency(sheet: &Sheet) -> i32 {
    2 + (sheet.level().clamp(1, 20) as i32 - 1) / 4
}

/// "35" out of "Speed increases to 35 feet".
fn feet_after(text: &str, words: &str) -> Option<i32> {
    let (_, tail) = text.split_once(words)?;
    let (number, rest) = tail.split_once(' ')?;
    rest.starts_with("feet").then(|| number.parse().ok())?
}

/// A weapon's numbers for this character. `None` when the free rules don't have it.
fn weapon(name: &str, sheet: &Sheet) -> Option<Attack> {
    let modifier = |ability| sheet.modifier(ability);
    let monk = sheet
        .classes
        .iter()
        .find(|class| class.name == "Monk")
        .map(|class| numbers::martial_arts(class.level, sheet.modern));
    let better = || modifier(0).max(modifier(1));
    let magic = name
        .split_once('+')
        .and_then(|(_, tail)| tail.chars().next()?.to_digit(10))
        .unwrap_or(0) as i32;
    if ["unarmedstrike", "unarmedstrikes", "unarmed"].contains(&library::key(name).as_str()) {
        let modifier = if monk.is_some() {
            better()
        } else {
            modifier(0)
        };
        return Some(Attack {
            name: name.to_owned(),
            range: Some("5 ft.".into()),
            bonus: modifier.map(|modifier| modifier + proficiency(sheet)),
            damage: modifier.map(|modifier| match monk {
                Some(die) => with_bonus(&format!("1d{die}"), modifier, "bludgeoning"),
                None => format!("{} bludgeoning", (1 + modifier).max(1)),
            }),
            notes: None,
        });
    }
    let entry = library::item(name, sheet.modern)?;
    let category = entry.fact("Category")?;
    let properties = entry.fact("Properties").unwrap_or_default();
    let has = |property: &str| properties.split(", ").any(|known| known == property);
    let two_handed = has("Twohanded") || has("Two-Handed");
    let ranged = category.contains("Ranged");
    let martial_arts = monk.filter(|_| {
        !ranged
            && !two_handed
            && !has("Heavy")
            && (category.starts_with("Simple")
                || entry.name == "Shortsword"
                || sheet.modern && has("Light"))
    });
    let modifier = if has("Finesse") || martial_arts.is_some() {
        better()
    } else if ranged {
        modifier(1)
    } else {
        modifier(0)
    };
    let archery = ranged && sheet.feature_named("Archery");
    let dueling = !ranged
        && !two_handed
        && ["Dueling", "Fighting Style: Dueling"]
            .iter()
            .any(|name| sheet.feature_named(name));
    let damage = |printed: &str, kind: &str, extra: i32| {
        let die = printed
            .strip_prefix("1d")
            .and_then(|die| die.parse::<u32>().ok());
        let dice = match (martial_arts, die) {
            (Some(own), Some(die)) if own > die => format!("1d{own}"),
            _ => printed.to_owned(),
        };
        with_bonus(&dice, modifier.unwrap_or(0) + magic + extra, kind)
    };
    let (dice, kind) = entry
        .fact("Damage")
        .map(|damage| damage.split_once(' ').unwrap_or((damage, "")))
        .unwrap_or_default();
    let near = if has("Reach") { "10 ft." } else { "5 ft." };
    let range = match entry.fact("Range") {
        Some(range) if ranged => format!("{range} ft."),
        Some(range) => format!("{near} or {range} ft."),
        None => near.to_owned(),
    };
    let mut notes: Vec<String> = properties
        .split(", ")
        .filter(|property| {
            !property.is_empty()
                && !["Special Lance", "Special Net", "Versatile"].contains(property)
        })
        .map(|property| match property {
            "Twohanded" => "Two-Handed".to_owned(),
            property => property.to_owned(),
        })
        .collect();
    if let Some(both) = entry.fact("Versatile") {
        notes.push(format!("{} with two hands", damage(both, kind, 0)));
    }
    if dueling {
        notes.push("Includes Dueling".into());
    }
    if let Some(mastery) = entry.fact("Mastery")
        && sheet.feature_named("Weapon Mastery")
    {
        notes.push(format!("Mastery: {mastery}"));
    }
    Some(Attack {
        name: name.to_owned(),
        range: Some(range),
        bonus: modifier
            .map(|modifier| modifier + proficiency(sheet) + magic + if archery { 2 } else { 0 }),
        damage: (!dice.is_empty()).then(|| damage(dice, kind, if dueling { 2 } else { 0 })),
        notes: (!notes.is_empty()).then(|| notes.join(", ")),
    })
}

fn with_bonus(dice: &str, bonus: i32, kind: &str) -> String {
    let bonus = match bonus {
        0 => String::new(),
        bonus => format!("{bonus:+}"),
    };
    format!("{dice}{bonus} {kind}").trim().to_owned()
}

/// A trait of an ancestry. `shown` is false for a line that only sets a number, such as speed.
pub(super) struct Trait {
    pub name: String,
    pub text: Vec<ContentNode>,
    pub shown: bool,
}

impl Trait {
    pub fn new(name: &str, source: &str, entry: &library::Entry) -> Self {
        const NUMBERS: [&str; 6] = [
            "Ability Score Increase",
            "Age",
            "Alignment",
            "Size",
            "Speed",
            "Languages",
        ];
        let mut text = html(source);
        text.push(entry.credit());
        Self {
            name: name.to_owned(),
            text,
            shown: !NUMBERS.contains(&name),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn form(value: Value) -> Form {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn weapons_use_the_right_ability_and_die() {
        let attack = |class: &str, rules: &str, name: &str| {
            let sheet = form(json!({
                "rules": rules, "scores": [16, 14, 12, 10, 8, 8],
                "classes": [{"name": class, "level": 5}],
            }))
            .sheet();
            let attack = weapon(name, &sheet).unwrap();
            (
                attack.bonus.unwrap(),
                attack.damage.unwrap_or_default(),
                attack.range.unwrap(),
            )
        };
        let row = |bonus, damage: &str, range: &str| (bonus, damage.to_owned(), range.to_owned());
        assert_eq!(
            attack("Fighter", "2024", "longsword"),
            row(6, "1d8+3 slashing", "5 ft.")
        );
        assert_eq!(
            attack("Fighter", "2024", "Longbow +1"),
            row(6, "1d8+3 piercing", "150/600 ft.")
        );
        assert_eq!(
            attack("Fighter", "2014", "Crossbow, light"),
            row(5, "1d8+2 piercing", "80/320 ft.")
        );
        assert_eq!(
            attack("Rogue", "2024", "Dagger"),
            row(6, "1d4+3 piercing", "5 ft. or 20/60 ft.")
        );
        assert_eq!(
            attack("Fighter", "2024", "Glaive"),
            row(6, "1d10+3 slashing", "10 ft.")
        );
        assert_eq!(
            attack("Fighter", "2024", "Unarmed Strike"),
            row(6, "4 bludgeoning", "5 ft.")
        );
        assert_eq!(
            attack("Monk", "2024", "Unarmed Strike"),
            row(6, "1d8+3 bludgeoning", "5 ft.")
        );
        assert_eq!(
            attack("Monk", "2014", "Shortsword"),
            row(6, "1d6+3 piercing", "5 ft.")
        );
        assert_eq!(
            attack("Monk", "2024", "Dagger"),
            row(6, "1d8+3 piercing", "5 ft. or 20/60 ft.")
        );
    }

    #[test]
    fn what_is_missing_is_named() {
        let problem = |value| form(value).problem().map(|problem| problem.field);
        assert_eq!(problem(json!({})).as_deref(), Some("name"));
        assert_eq!(problem(json!({"name": "A"})).as_deref(), Some("armorClass"));
        assert_eq!(
            problem(json!({"name": "A", "armorClass": 12})).as_deref(),
            Some("maxHp")
        );
        let full = json!({"name": "A", "armorClass": 12, "maxHp": 9});
        assert_eq!(problem(full), None);
        let two = json!({"name": "A", "armorClass": 12, "maxHp": 9,
            "classes": [{"name": "Bard", "level": 15}, {"name": "Monk", "level": 6}]});
        assert_eq!(problem(two).as_deref(), Some("level"));
    }
}

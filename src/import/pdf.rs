//! Fillable character sheet PDFs: the export of D&D Beyond, and the official 2014 sheet that
//! many other tools fill in. Only the form fields are read, never the drawing.

use std::collections::BTreeMap;

use lopdf::{Dictionary, Document, Object, decode_text_string};

use super::{
    library, numbers,
    sheet::{Activity, Attack, Caster, Check, Class, Feature, Item, Origin, Sheet, Spell},
    text::{paragraphs, squeeze},
};
use crate::aurora::{ABILITIES, ProfileSection, RollProficiency, SKILLS, SpellSlots};

struct Field {
    page: u32,
    /// Distance from the bottom of the page.
    height: f32,
    value: String,
}

/// Field values by name, lowercase and without spaces, because the same sheet writes
/// "Wpn1 AtkBonus" and "Wpn2 AtkBonus ".
struct Fields(BTreeMap<String, Field>);

impl Fields {
    fn text(&self, name: &str) -> Option<&str> {
        self.0.get(&normal(name)).map(|field| field.value.as_str())
    }

    fn owned(&self, name: &str) -> Option<String> {
        self.text(name).map(squeeze)
    }

    fn number(&self, name: &str) -> Option<i32> {
        number(self.text(name)?)
    }

    /// The parts of a text split over "FeaturesTraits1", "FeaturesTraits2" and so on.
    fn joined(&self, name: &str) -> String {
        let mut text = String::new();
        for part in (1..=30).filter_map(|part| self.text(&format!("{name}{part}"))) {
            let starts_line = part.trim_start().starts_with(['*', '|', '=', '-']);
            if !text.is_empty() {
                let ended = text.trim_end().ends_with(['.', ':', '!', '?']);
                text.push(if starts_line || ended { '\n' } else { ' ' });
            }
            text.push_str(part);
        }
        text
    }
}

fn normal(name: &str) -> String {
    name.chars()
        .filter(|ch| !ch.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect()
}

pub(super) fn read(bytes: &[u8]) -> Result<Sheet, String> {
    let document = Document::load_mem(bytes)
        .map_err(|error| format!("this PDF could not be opened ({error})"))?;
    let fields = fields(&document);
    if fields.0.is_empty() {
        return Err(
            "this PDF has no form fields to read. Use the PDF the app itself exports, \
            such as D&D Beyond's Export to PDF. A printed, scanned or flattened copy keeps only \
            the picture of the sheet"
                .into(),
        );
    }
    let sheet = if fields.text("ClassLevel").is_some()
        && fields.text("MaxHP").is_none()
        && fields.text("spellHeader0").is_none()
    {
        official(&fields)
    } else {
        beyond(&fields)
    };
    if sheet.classes.is_empty() && sheet.scores.iter().all(Option::is_none) {
        return Err(
            "this PDF is not a character sheet the tracker knows. It reads D&D Beyond's \
            Export to PDF and the official fillable 2014 character sheet"
                .into(),
        );
    }
    Ok(sheet)
}

fn fields(document: &Document) -> Fields {
    let mut fields = BTreeMap::new();
    for (page, id) in document.get_pages() {
        let widgets = document
            .get_dictionary(id)
            .ok()
            .and_then(|page| page.get(b"Annots").ok())
            .and_then(|annotations| array(document, annotations));
        for widget in widgets.into_iter().flatten() {
            if let Some(widget) = dictionary(document, widget) {
                add(document, widget, page, &mut fields);
            }
        }
    }
    if fields.is_empty() {
        let roots = document
            .catalog()
            .ok()
            .and_then(|catalog| catalog.get(b"AcroForm").ok())
            .and_then(|form| dictionary(document, form))
            .and_then(|form| form.get(b"Fields").ok())
            .and_then(|list| array(document, list));
        for field in roots.into_iter().flatten() {
            if let Some(field) = dictionary(document, field) {
                add(document, field, 1, &mut fields);
            }
        }
    }
    Fields(fields)
}

fn add(document: &Document, widget: &Dictionary, page: u32, fields: &mut BTreeMap<String, Field>) {
    let parent = widget
        .get(b"Parent")
        .ok()
        .and_then(|parent| dictionary(document, parent));
    let own = |key: &[u8]| {
        widget
            .get(key)
            .ok()
            .or_else(|| parent?.get(key).ok())
            .and_then(|value| string(document, value))
    };
    let Some(name) = own(b"T") else { return };
    let value = own(b"V").or_else(|| own(b"AS")).unwrap_or_default();
    let value = value.replace("\r\n", "\n").replace('\r', "\n");
    if matches!(value.trim(), "" | "--" | "Off") {
        return;
    }
    let height = widget
        .get(b"Rect")
        .ok()
        .and_then(|rect| array(document, rect))
        .and_then(|rect| rect.get(1)?.as_float().ok())
        .unwrap_or(0.0);
    fields.entry(normal(&name)).or_insert(Field {
        page,
        height,
        value,
    });
}

fn dictionary<'a>(document: &'a Document, object: &'a Object) -> Option<&'a Dictionary> {
    document.dereference(object).ok()?.1.as_dict().ok()
}

fn array<'a>(document: &'a Document, object: &'a Object) -> Option<&'a Vec<Object>> {
    document.dereference(object).ok()?.1.as_array().ok()
}

fn string(document: &Document, object: &Object) -> Option<String> {
    let (_, object) = document.dereference(object).ok()?;
    match object {
        Object::String(..) => decode_text_string(object).ok(),
        Object::Name(name) => Some(String::from_utf8_lossy(name).into_owned()),
        _ => None,
    }
}

/// The first whole number in a text such as "+5", "13 (Leather)" or "1,000".
fn number(text: &str) -> Option<i32> {
    let text = text.replace([',', ' '], "").replace('−', "-");
    let start = text.find(|ch: char| ch.is_ascii_digit())?;
    let digits: String = text[start..]
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    let value: i32 = digits.parse().ok().filter(|value| *value < 10_000_000)?;
    Some(if text[..start].ends_with('-') {
        -value
    } else {
        value
    })
}

const KNOWN_CLASSES: [&str; 14] = [
    "Artificer",
    "Barbarian",
    "Bard",
    "Blood Hunter",
    "Cleric",
    "Druid",
    "Fighter",
    "Monk",
    "Paladin",
    "Ranger",
    "Rogue",
    "Sorcerer",
    "Warlock",
    "Wizard",
];

/// "Rogue 5 / Warlock 8", "Level 5 Wizard", "Fighter (Champion) 3" or "Champion Fighter 3".
fn classes(text: &str) -> Vec<Class> {
    text.split(['/', ',', '&', '+', ';', '\n'])
        .flat_map(|part| part.split(" and "))
        .filter_map(|part| {
            let level = u32::try_from(number(part)?).ok()?;
            let (outside, inside) = match part.split_once('(') {
                Some((head, tail)) => {
                    let (inside, rest) = tail.split_once(')').unwrap_or((tail, ""));
                    (format!("{head} {rest}"), Some(inside))
                }
                None => (part.to_owned(), None),
            };
            let words: Vec<_> = outside
                .split_whitespace()
                .filter(|word| {
                    !word.chars().any(|ch| ch.is_ascii_digit())
                        && !["level", "lvl", "lv", "lvl.", "lv."]
                            .contains(&word.to_ascii_lowercase().as_str())
                })
                .collect();
            let name = words.join(" ");
            let lower = name.to_ascii_lowercase();
            let known = KNOWN_CLASSES
                .iter()
                .find(|known| lower.contains(&known.to_ascii_lowercase()));
            let (class, rest) = match known {
                Some(known) => {
                    let at = lower.find(&known.to_ascii_lowercase()).unwrap_or(0);
                    let rest = format!("{} {}", &name[..at], &name[at + known.len()..]);
                    ((*known).to_owned(), squeeze(&rest))
                }
                None => (name, String::new()),
            };
            let subclass = inside
                .map(squeeze)
                .filter(|text| text.chars().any(char::is_alphabetic))
                .or_else(|| Some(rest).filter(|rest| !rest.is_empty()));
            (!class.is_empty() && (1..=30).contains(&level)).then_some(Class {
                name: class,
                subclass,
                level,
                hit_die: None,
            })
        })
        .collect()
}

/// The score and the modifier, whichever of the two boxes the player put them in.
fn ability(first: Option<&str>, second: Option<&str>) -> (Option<i32>, Option<i32>) {
    let (a, b) = (first.and_then(number), second.and_then(number));
    let signed = |text: Option<&str>| text.is_some_and(|text| text.trim().starts_with(['+', '-']));
    let score_first = match (a, b) {
        (Some(a), Some(b)) if (a - 10).div_euclid(2) == b && !signed(first) => true,
        (Some(a), Some(b)) if (b - 10).div_euclid(2) == a && !signed(second) => false,
        _ => !signed(first),
    };
    let (score, modifier) = if score_first { (a, b) } else { (b, a) };
    (score.filter(|score| (1..=30).contains(score)), modifier)
}

const SKILL_FIELDS: [&str; 18] = [
    "Acrobatics",
    "Animal",
    "Arcana",
    "Athletics",
    "Deception",
    "History",
    "Insight",
    "Intimidation",
    "Investigation",
    "Medicine",
    "Nature",
    "Perception",
    "Performance",
    "Persuasion",
    "Religion",
    "SleightofHand",
    "Stealth",
    "Survival",
];

/// The parts both sheets name the same way.
fn common(fields: &Fields) -> Sheet {
    let mut sheet = Sheet {
        name: fields.owned("CharacterName").unwrap_or_default(),
        classes: classes(fields.text("CLASS LEVEL").unwrap_or_default()),
        race: fields.owned("RACE"),
        background: fields.owned("BACKGROUND"),
        proficiency: fields.number("ProfBonus"),
        armor_class: fields.number("AC"),
        max_hp: fields.number("MaxHP").or_else(|| fields.number("HPMax")),
        initiative: fields
            .number("Init")
            .or_else(|| fields.number("Initiative")),
        ..Default::default()
    };
    for (index, name) in ABILITIES.into_iter().enumerate() {
        let short = &name[..3];
        (sheet.scores[index], sheet.modifiers[index]) =
            ability(fields.text(short), fields.text(&format!("{short}mod")));
        sheet.saves[index].total = fields.number(&format!("ST {name}"));
    }
    for (index, name) in SKILL_FIELDS.into_iter().enumerate() {
        debug_assert!(normal(SKILLS[index].0).starts_with(&normal(name)));
        sheet.skills[index].total = fields.number(name);
    }
    for (coin, value) in ["CP", "SP", "EP", "GP", "PP"]
        .into_iter()
        .zip(&mut sheet.coins)
    {
        *value = fields
            .number(coin)
            .and_then(|amount| u32::try_from(amount).ok())
            .unwrap_or(0);
    }
    for (section, label, name) in [
        (ProfileSection::Personality, "Traits", "PersonalityTraits"),
        (ProfileSection::Personality, "Ideals", "Ideals"),
        (ProfileSection::Personality, "Bonds", "Bonds"),
        (ProfileSection::Personality, "Flaws", "Flaws"),
        (ProfileSection::Lore, "Backstory", "Backstory"),
        (ProfileSection::Lore, "Allies", "AlliesOrganizations"),
        (ProfileSection::Lore, "Allies", "Allies"),
        (ProfileSection::Identity, "Alignment", "ALIGNMENT"),
    ] {
        if let Some(value) = fields.text(name) {
            // D&D Beyond puts a heading such as "=== Allies ===" above the text.
            let value: Vec<_> = value
                .lines()
                .filter(|line| self::section(line).is_none())
                .collect();
            let value = value.join("\n").trim().to_owned();
            sheet.fields.push((section, label, value));
        }
    }
    let attacks = (1..=20).filter_map(|row| {
        let name = match row {
            1 => fields.owned("Wpn Name"),
            _ => fields.owned(&format!("Wpn Name {row}")),
        }?;
        let notes = fields.owned(&format!("Wpn Notes {row}"));
        Some(Attack {
            name,
            range: notes.as_deref().and_then(range),
            bonus: fields.number(&format!("Wpn{row} AtkBonus")),
            damage: fields.owned(&format!("Wpn{row} Damage")),
            notes,
        })
    });
    sheet.attacks = attacks.collect();
    sheet
}

/// "20/60 ft." out of "Simple, Thrown, Range (20/60)", or a melee weapon's reach.
fn range(notes: &str) -> Option<String> {
    let lower = notes.to_ascii_lowercase();
    if let Some((_, tail)) = lower.split_once("range (") {
        let (range, _) = tail.split_once(')')?;
        return Some(format!("{} ft.", range.trim_end_matches("ft.").trim()));
    }
    let has = |word: &str| lower.split(", ").any(|part| part.trim() == word);
    (has("simple") || has("martial")).then(|| if has("reach") { "10 ft." } else { "5 ft." }.into())
}

fn beyond(fields: &Fields) -> Sheet {
    let mut sheet = common(fields);
    for (index, name) in ABILITIES.into_iter().enumerate() {
        let trained = fields.text(&format!("{}Prof", &name[..3])).is_some();
        sheet.saves[index].training = Some(if trained {
            RollProficiency::Full
        } else {
            RollProficiency::None
        });
    }
    for (index, name) in SKILL_FIELDS.into_iter().enumerate() {
        sheet.skills[index].training =
            Some(match fields.text(&format!("{name}Prof")).map(str::trim) {
                Some("E") => RollProficiency::Expertise,
                Some("H") => RollProficiency::Half,
                Some(_) => RollProficiency::Full,
                None => RollProficiency::None,
            });
    }
    sheet.passive = [
        fields.number("Passive1"),
        fields.number("Passive3"),
        fields.number("Passive2"),
    ];
    sheet.speed = fields
        .text("Speed")
        .map(|speed| squeeze(&speed.replace(" (Walking)", "").replace('\n', ", ")));
    sheet.senses = fields
        .text("AdditionalSenses")
        .map(list)
        .unwrap_or_default();
    let mut heading = String::new();
    for line in fields.text("ProficienciesLang").unwrap_or("").lines() {
        if let Some(name) = section(line) {
            heading = name.to_ascii_uppercase();
        } else if heading == "LANGUAGES" {
            sheet.languages.extend(list(line));
        } else if heading == "TOOLS" {
            sheet.tools.extend(
                list(line)
                    .into_iter()
                    .map(|name| (name, RollProficiency::Full)),
            );
        }
    }

    features(&fields.joined("FeaturesTraits"), &mut sheet);
    if sheet.feature_named("Jack of All Trades") {
        sheet.general_training = RollProficiency::Half;
    }
    casting(fields, &mut sheet);
    spells(fields, &mut sheet);
    // A spell on the weapon list would repeat the spell, which has more to say. It stays when
    // its damage has a bonus the spell's own text cannot know, such as Agonizing Blast.
    let Sheet {
        attacks, spells, ..
    } = &mut sheet;
    attacks.retain(|attack| {
        let name = library::key(&attack.name);
        let Some(spell) = spells
            .iter_mut()
            .find(|spell| library::key(&spell.name) == name)
        else {
            return true;
        };
        if library::spell(&spell.name, false).is_none() {
            spell.damage.clone_from(&attack.damage);
            return false;
        }
        attack
            .damage
            .as_deref()
            .is_some_and(|damage| damage.contains('+'))
    });
    items(fields, &mut sheet);
    sheet
}

/// "ROGUE FEATURES" out of "=== ROGUE FEATURES ===".
fn section(line: &str) -> Option<&str> {
    let line = line.trim();
    Some(line.strip_prefix("===")?.strip_suffix("===")?.trim())
}

fn list(text: &str) -> Vec<String> {
    text.split([',', ';', '\n'])
        .map(squeeze)
        .filter(|part| !part.is_empty())
        .collect()
}

/// The features whose only choice names the subclass.
const SUBCLASS_CHOICES: [&str; 14] = [
    "artificerspecialist",
    "primalpath",
    "bardcollege",
    "divinedomain",
    "druidcircle",
    "martialarchetype",
    "monastictradition",
    "sacredoath",
    "rangerconclave",
    "rangerarchetype",
    "roguisharchetype",
    "sorcerousorigin",
    "otherworldlypatron",
    "arcanetradition",
];

/// Reads the text D&D Beyond writes for features: a heading for each class, species and the
/// feats, "* Name • PHB 107" for a feature, "| Name • PHB 110" for a choice made in it, and
/// "| 1 / Short Rest • 1 Action" for how it is used.
fn features(text: &str, sheet: &mut Sheet) {
    struct Entry {
        feature: Feature,
        lines: Vec<String>,
        choice: bool,
    }
    let mut origin = Origin::Other;
    let mut entries: Vec<Entry> = Vec::new();
    let mut subclass_of = None::<String>;
    let mut modern = 0i32;
    for line in text.lines() {
        if let Some(heading) = section(line) {
            let lower = heading.to_ascii_lowercase();
            subclass_of = None;
            origin = if let Some(class) = lower.strip_suffix(" features") {
                let name = sheet
                    .classes
                    .iter()
                    .find(|entry| entry.name.eq_ignore_ascii_case(class))
                    .map_or_else(|| squeeze(class), |entry| entry.name.clone());
                Origin::Class(name)
            } else if lower.contains("traits") {
                Origin::Race
            } else if lower.contains("feat") {
                Origin::Feat
            } else {
                Origin::Other
            };
            continue;
        }
        let trimmed = line.trim();
        let entry = |title: &str, choice: bool, origin: &Origin| {
            let (name, page) = title.split_once('•').unwrap_or((title, ""));
            Entry {
                feature: Feature {
                    name: squeeze(name),
                    origin: origin.clone(),
                    source: Some(book_part(page)).filter(|book| !book.is_empty()),
                    ..Default::default()
                },
                lines: Vec::new(),
                choice,
            }
        };
        if let Some(title) = trimmed.strip_prefix("* ") {
            let entry = entry(title, false, &origin);
            if let Some(book) = &entry.feature.source {
                modern += if book.contains("2024") { 1 } else { -1 };
            }
            let choice = library::key(&entry.feature.name);
            subclass_of = match &origin {
                Origin::Class(class)
                    if SUBCLASS_CHOICES.contains(&choice.as_str())
                        || choice == library::key(&format!("{class} Subclass")) =>
                {
                    Some(class.clone())
                }
                _ => None,
            };
            entries.push(entry);
        } else if let Some(option) = trimmed.strip_prefix('|') {
            if let Some(activity) = activity(option) {
                if let Some(last) = entries.last_mut() {
                    let known = &mut last.feature.activity;
                    known.action = activity.action.or(known.action.take());
                    known.uses = activity.uses.or(known.uses.take());
                }
                continue;
            }
            let entry = entry(option, true, &origin);
            if let Some(class) = subclass_of.take() {
                if let Some(class) = sheet
                    .classes
                    .iter_mut()
                    .find(|known| known.name == class && known.subclass.is_none())
                {
                    class.subclass = Some(entry.feature.name.clone());
                }
                // The choice is on the sheet as the subclass; what it grants has its own rows.
                entries.pop();
                continue;
            }
            entries.push(entry);
        } else if let Some(last) = entries.last_mut() {
            last.lines.push(line.to_owned());
        }
    }
    sheet.modern = modern > 0;
    sheet.features = entries
        .into_iter()
        .filter(|entry| {
            // "| Charisma •" under a feat only names the ability it raised.
            !(entry.choice
                && ABILITIES
                    .iter()
                    .any(|ability| entry.feature.name.starts_with(ability)))
        })
        .map(|entry| Feature {
            text: paragraphs(&entry.lines.join("\n")),
            ..entry.feature
        })
        .filter(|feature| !feature.name.is_empty())
        .collect();
}

/// "TCoE" out of "TCoE 70", or "PHB-2024" out of "PHB-2024 320".
fn book_part(page: &str) -> String {
    let page = squeeze(page);
    match page.rsplit_once(' ') {
        Some((book, number)) if number.chars().all(|ch| ch.is_ascii_digit()) => book.to_owned(),
        _ => page,
    }
}

/// "1 / Short Rest • 1 Action", "1 Bonus Action", "3 / Long Rest • No Action" or "Special".
fn activity(text: &str) -> Option<Activity> {
    let mut activity = Activity::default();
    let mut known = false;
    for part in text
        .split('•')
        .map(str::trim)
        .filter(|part| !part.is_empty())
    {
        let part = part.rsplit_once(": ").map_or(part, |(_, tail)| tail);
        if let Some((amount, period)) = part.split_once('/')
            && let Ok(amount) = amount.trim().replace(',', "").parse()
        {
            activity.uses = Some((amount, numbers::period(period)));
            known = true;
            continue;
        }
        let lower = part.to_ascii_lowercase();
        let plain = lower
            .trim_start_matches(|ch: char| ch.is_ascii_digit() || ch == ' ')
            .trim_end_matches('s');
        match plain {
            "action" => activity.action = Some("Action".into()),
            "bonu action" | "bonus action" => activity.action = Some("Bonus Action".into()),
            "reaction" => activity.action = Some("Reaction".into()),
            "special" | "no action" => {}
            "minute" | "hour" => activity.action = Some(part.to_owned()),
            _ => return None,
        }
        known = true;
    }
    known.then_some(activity)
}

fn casting(fields: &Fields, sheet: &mut Sheet) {
    let parts = |text: Option<&str>| -> Vec<String> {
        text.unwrap_or_default()
            .split(['/', ','])
            .map(squeeze)
            .filter(|part| !part.is_empty())
            .collect()
    };
    for index in 0..10 {
        let names = parts(fields.text(&format!("spellCastingClass{index}")));
        let abilities = parts(fields.text(&format!("spellCastingAbility{index}")));
        let saves = parts(fields.text(&format!("spellSaveDC{index}")));
        let attacks = parts(fields.text(&format!("spellAtkBonus{index}")));
        for (at, class) in names.into_iter().enumerate() {
            let pick = |values: &[String]| values.get(at).or(values.first()).cloned();
            if sheet.casting.iter().any(|known| known.class == class) {
                continue;
            }
            sheet.casting.push(Caster {
                class,
                ability: pick(&abilities).and_then(|short| full_ability(&short)),
                attack: pick(&attacks).as_deref().and_then(number),
                dc: pick(&saves).as_deref().and_then(number),
            });
        }
    }
}

fn full_ability(short: &str) -> Option<String> {
    super::sheet::ability_index(short).map(|index| ABILITIES[index].to_owned())
}

fn spells(fields: &Fields, sheet: &mut Sheet) {
    // Each heading covers the rows below it, on into the next page.
    let place = |name: &str| {
        let field = fields.0.get(&normal(name))?;
        Some((field.page, -field.height))
    };
    let mut headings = Vec::new();
    let mut slots = SpellSlots::default();
    for index in 0..30 {
        let Some(text) = fields.text(&format!("spellHeader{index}")) else {
            continue;
        };
        let level = if text.to_ascii_uppercase().contains("CANTRIP") {
            0
        } else {
            match number(text).and_then(|level| usize::try_from(level).ok()) {
                Some(level @ 1..=9) => level,
                _ => continue,
            }
        };
        if let Some(place) = place(&format!("spellHeader{index}")) {
            headings.push((place, level));
        }
        let counts = fields
            .text(&format!("spellSlotHeader{index}"))
            .unwrap_or("");
        let words: Vec<_> = counts.split_whitespace().collect();
        for pair in words.windows(2).filter(|_| level > 0) {
            let Ok(count) = pair[0].parse::<u16>() else {
                continue;
            };
            let kind = pair[1].to_ascii_lowercase();
            if kind.starts_with("pact") {
                slots.pact[level - 1] = count;
            } else if kind.starts_with("slot") {
                slots.standard[level - 1] = count;
            }
        }
    }
    let mut rows = Vec::new();
    for index in 0..200 {
        let Some(name) = fields.owned(&format!("spellName{index}")) else {
            continue;
        };
        let cell = |label: &str| fields.owned(&format!("spell{label}{index}"));
        let place = place(&format!("spellName{index}"));
        let level = headings
            .iter()
            .filter(|(heading, _)| place.is_some_and(|place| *heading < place))
            .max_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal))
            .map(|(_, level)| *level as u8);
        let (name, ritual) = match name.strip_suffix("[R]") {
            Some(name) => (name.trim().to_owned(), Some(true)),
            None => (name, None),
        };
        let page = cell("Page");
        let origin = cell("Source");
        let class = origin
            .as_deref()
            .and_then(|origin| {
                sheet
                    .casting
                    .iter()
                    .find(|caster| caster.class.eq_ignore_ascii_case(origin))
            })
            .map(|caster| caster.class.clone());
        let components = cell("Components").map(|text| {
            let letters: Vec<_> = text.split([',', '/', ' ']).map(str::trim).collect();
            ["V", "S", "M"].map(|letter| letters.contains(&letter))
        });
        let duration = cell("Duration").map(|text| spell_out(&text));
        let hit = cell("SaveHit").unwrap_or_default();
        let save = hit.split_whitespace().next().and_then(full_ability);
        rows.push(Spell {
            level,
            ritual,
            time: cell("CastingTime").map(|text| spell_out(&text)),
            range: cell("Range"),
            concentration: duration
                .as_deref()
                .map(|text| text.starts_with("Concentration"))
                .filter(|known| *known),
            duration,
            components,
            prepared: match cell("Prepared").as_deref() {
                Some("P" | "A") => Some(true),
                Some("O") => Some(false),
                _ => None,
            },
            granted_by: origin.filter(|_| class.is_none()),
            caster: class,
            source: page.as_deref().map(book_part),
            page,
            attack: save.is_none().then(|| number(&hit)).flatten(),
            save,
            notes: cell("Notes").as_deref().and_then(notes),
            name,
            ..Default::default()
        });
    }
    // Someone who knows spells rather than preparing them has nothing marked as prepared.
    let prepares: Vec<_> = rows
        .iter()
        .filter(|spell| spell.prepared == Some(true))
        .map(|spell| spell.caster.clone())
        .collect();
    for spell in &mut rows {
        if !prepares.contains(&spell.caster) || spell.caster.is_none() {
            spell.prepared = None;
        }
    }
    sheet.spells = rows;
    let printed = slots
        .standard
        .iter()
        .chain(&slots.pact)
        .any(|count| *count > 0);
    sheet.slots = printed.then_some(slots);
}

/// "1BA" as "1 bonus action", "Concentration, up to 10m" as "Concentration, up to 10 minutes".
fn spell_out(text: &str) -> String {
    let text = squeeze(text);
    let (head, time) = match text.rsplit_once("up to ") {
        Some((head, time)) => (format!("{head}up to "), time),
        None => (String::new(), text.as_str()),
    };
    let digits = time.chars().take_while(char::is_ascii_digit).count();
    let (count, unit) = time.split_at(digits);
    let unit = match unit.trim().to_ascii_lowercase().as_str() {
        "a" => "action",
        "ba" => "bonus action",
        "r" => "reaction",
        "rnd" => "round",
        "m" => "minute",
        "h" => "hour",
        "d" => "day",
        _ => return text,
    };
    let plural = if matches!(count, "" | "1") { "" } else { "s" };
    format!("{head}{count} {unit}{plural}")
}

/// The spell notes without the duration and the components, which have their own columns.
fn notes(text: &str) -> Option<String> {
    let kept: Vec<_> = text
        .split(", ")
        .map(str::trim)
        .filter(|part| {
            !part.starts_with("D: ")
                && !part
                    .split('/')
                    .all(|letter| matches!(letter, "V" | "S" | "M"))
        })
        .collect();
    (!kept.is_empty()).then(|| kept.join(", "))
}

fn items(fields: &Fields, sheet: &mut Sheet) {
    let attuned: Vec<_> = (1..=10)
        .filter_map(|row| fields.text(&format!("Attuned Name{row}")))
        .map(library::key)
        .collect();
    let mut used = Vec::new();
    for row in 0..400 {
        let Some(name) = fields.owned(&format!("Eq Name{row}")) else {
            continue;
        };
        let key = library::key(&name);
        let bound = attuned.contains(&key) && !used.contains(&key);
        if bound {
            used.push(key.clone());
        }
        let quantity = fields
            .number(&format!("Eq Qty{row}"))
            .and_then(|amount| u32::try_from(amount).ok());
        sheet.items.push(Item {
            // The weapon list only shows what the character holds ready.
            equipped: bound
                || sheet
                    .attacks
                    .iter()
                    .any(|attack| library::key(&attack.name) == key),
            attuned: bound,
            quantity: quantity.or(Some(1)),
            name,
            ..Default::default()
        });
    }
}

/// The spell list of the official sheet numbers its lines by level, with gaps and swaps.
fn official_level(line: u32) -> Option<u8> {
    Some(match line {
        1014 | 1016..=1022 => 0,
        1015 | 1023..=1033 => 1,
        1034..=1046 => 2,
        1047..=1059 => 3,
        1060..=1072 => 4,
        1073..=1081 => 5,
        1082..=1090 => 6,
        1091..=1099 => 7,
        10100..=10106 => 8,
        10107..=10109 | 101010..=101013 => 9,
        _ => return None,
    })
}

fn official(fields: &Fields) -> Sheet {
    let mut sheet = common(fields);
    // The proficiency marks are bare numbered boxes, so training comes from the totals.
    for check in sheet.saves.iter_mut().chain(&mut sheet.skills) {
        *check = Check {
            training: None,
            total: check.total,
        };
    }
    sheet.passive[0] = fields.number("Passive");
    sheet.speed = fields.owned("Speed").map(|speed| {
        if speed.chars().all(|ch| ch.is_ascii_digit()) {
            format!("{speed} ft.")
        } else {
            speed
        }
    });
    if let Some(text) = fields.text("ProficienciesLang") {
        sheet.fields.push((
            ProfileSection::Lore,
            "Additional features",
            text.trim().to_owned(),
        ));
    }
    for line in fields
        .text("Features and Traits")
        .into_iter()
        .chain(fields.text("Feat+Traits"))
        .flat_map(str::lines)
        .map(squeeze)
        .filter(|line| !line.is_empty())
    {
        let split = line
            .split_once(": ")
            .or_else(|| line.split_once(". "))
            .filter(|(name, _)| name.chars().count() <= 40);
        let (name, text) = match split {
            Some((name, text)) => (name, text),
            None if line.chars().count() <= 60 && !line.ends_with('.') => (line.as_str(), ""),
            None => match sheet.features.last_mut() {
                Some(last) => {
                    last.text.extend(paragraphs(&line));
                    continue;
                }
                None => (line.as_str(), ""),
            },
        };
        let name = name.trim_matches(|ch: char| !ch.is_alphanumeric() && ch != ')');
        if name.is_empty() {
            continue;
        }
        let class = sheet
            .classes
            .iter()
            .find(|class| library::class_feature(name, &class.name, false).is_some());
        sheet.features.push(Feature {
            name: name.to_owned(),
            origin: class.map_or(Origin::Other, |class| Origin::Class(class.name.clone())),
            text: paragraphs(text),
            ..Default::default()
        });
    }
    if let Some(class) = fields.owned("Spellcasting Class 2").or_else(|| {
        fields
            .text("SpellSaveDC 2")
            .and(sheet.classes.first())
            .map(|c| c.name.clone())
    }) {
        let known = classes(&format!("{class} 1"))
            .pop()
            .map_or(class, |class| class.name);
        sheet.casting.push(Caster {
            class: known,
            ability: fields.text("SpellcastingAbility 2").and_then(full_ability),
            attack: fields.number("SpellAtkBonus 2"),
            dc: fields.number("SpellSaveDC 2"),
        });
    }
    let mut slots = SpellSlots::default();
    for (level, count) in slots.standard.iter_mut().enumerate() {
        *count = fields
            .number(&format!("SlotsTotal {}", 19 + level))
            .and_then(|count| u16::try_from(count).ok())
            .unwrap_or(0);
    }
    let warlock = matches!(&sheet.classes[..], [only] if only.name == "Warlock");
    if warlock {
        std::mem::swap(&mut slots.standard, &mut slots.pact);
    }
    if slots != SpellSlots::default() {
        sheet.slots = Some(slots);
    }
    let caster = sheet.casting.first().map(|caster| caster.class.clone());
    let mut lines: Vec<_> = fields
        .0
        .iter()
        .filter_map(|(name, field)| {
            let line: u32 = name.strip_prefix("spells")?.parse().ok()?;
            Some((official_level(line)?, line, squeeze(&field.value)))
        })
        .collect();
    lines.sort_unstable();
    for (level, _, name) in lines {
        // The printed rules know the level for certain; the line only suggests it.
        let known = library::spell(&name, false).and_then(|entry| entry.spell.as_ref());
        sheet.spells.push(Spell {
            level: Some(known.map_or(level, |facts| facts.level)),
            caster: caster.clone(),
            name,
            ..Default::default()
        });
    }
    for line in fields
        .text("Equipment")
        .unwrap_or_default()
        .split(['\n', ',', ';'])
        .map(squeeze)
        .filter(|line| !line.is_empty())
    {
        let (quantity, name) = counted(&line);
        sheet.items.push(Item {
            equipped: sheet
                .attacks
                .iter()
                .any(|attack| library::key(&attack.name) == library::key(&name)),
            name,
            quantity: Some(quantity),
            ..Default::default()
        });
    }
    sheet
}

/// "20 arrows", "Arrows (20)", "2x Torch" or "Torch x2" as a count and a name.
fn counted(line: &str) -> (u32, String) {
    let count = |text: &str| {
        text.trim_matches(['x', 'X', '×', '(', ')'])
            .parse::<u32>()
            .ok()
    };
    if let Some((first, rest)) = line.split_once(' ')
        && let Some(amount) = count(first)
    {
        return (amount, rest.trim().to_owned());
    }
    if let Some((rest, last)) = line.rsplit_once(' ')
        && let Some(amount) = count(last)
    {
        return (amount, rest.trim().to_owned());
    }
    (1, line.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn class_lines_are_read_however_they_are_written() {
        let read = |text| {
            classes(text)
                .into_iter()
                .map(|class| (class.name, class.subclass, class.level))
                .collect::<Vec<_>>()
        };
        assert_eq!(
            read("Rogue 5 / Warlock 8"),
            [
                ("Rogue".to_owned(), None, 5),
                ("Warlock".to_owned(), None, 8)
            ]
        );
        assert_eq!(read("Level 3 Wizard"), [("Wizard".to_owned(), None, 3)]);
        for text in ["Champion Fighter 4", "Fighter (Champion) 4"] {
            assert_eq!(
                read(text),
                [("Fighter".to_owned(), Some("Champion".to_owned()), 4)]
            );
        }
        assert_eq!(read("Wizard"), []);
    }

    #[test]
    fn short_times_are_spelled_out() {
        for (short, long) in [
            ("1A", "1 action"),
            ("1BA", "1 bonus action"),
            ("1R", "1 reaction"),
            ("10m", "10 minutes"),
            ("Instantaneous", "Instantaneous"),
            ("Concentration, up to 1h", "Concentration, up to 1 hour"),
            ("Special", "Special"),
        ] {
            assert_eq!(spell_out(short), long);
        }
    }

    #[test]
    fn swapped_score_boxes_are_recognised() {
        assert_eq!(ability(Some("16"), Some("+3")), (Some(16), Some(3)));
        assert_eq!(ability(Some("+3"), Some("16")), (Some(16), Some(3)));
        assert_eq!(ability(Some("8"), Some("-1")), (Some(8), Some(-1)));
        assert_eq!(ability(Some("14"), None), (Some(14), None));
    }

    #[test]
    fn use_lines_are_told_apart_from_choices() {
        let used = activity(" 1 / Short Rest • 1 Bonus Action").unwrap();
        assert_eq!(used.uses, Some((1, "Short Rest")));
        assert_eq!(used.action.as_deref(), Some("Bonus Action"));
        assert!(activity("Special").unwrap().action.is_none());
        assert!(activity(" Agonizing Blast • PHB 110").is_none());
        assert!(activity("").is_none());
    }
}

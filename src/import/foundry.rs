//! A Foundry VTT "Export Data" file for a player character of the dnd5e system. Foundry works
//! most numbers out when it opens a character, so this repeats that from what the file holds:
//! the items, the class levels, the choices made and the effects that are switched on.

use serde_json::{Map, Value, json};

use super::{
    enrich,
    formula::evaluate,
    numbers::{self, Casting},
    sheet::{
        Activity, Attack, Caster, Check, Class, Feature, Item, ItemKind, Origin, Sheet, Spell,
    },
    text::{html, plain, squeeze},
};
use crate::aurora::{ABILITIES, ProfileSection, RollProficiency, SKILLS};

const ABILITY_KEYS: [&str; 6] = ["str", "dex", "con", "int", "wis", "cha"];
/// In the order of `SKILLS`.
const SKILL_KEYS: [&str; 18] = [
    "acr", "ani", "arc", "ath", "dec", "his", "ins", "itm", "inv", "med", "nat", "prc", "prf",
    "per", "rel", "slt", "ste", "sur",
];

pub(super) fn read(text: &str) -> Result<Sheet, String> {
    let mut file: Value = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|error| format!("this JSON could not be read ({error})"))?;
    // Files from before Foundry 10 keep the same fields under "data".
    modernise(&mut file);
    if let Some(items) = file.get_mut("items").and_then(Value::as_array_mut) {
        items.iter_mut().for_each(modernise);
    }
    if file.get("system").is_none() || file.get("items").is_none() {
        return Err(
            "this JSON is not a character exported from Foundry VTT. In Foundry, right-click \
            the character in the Actors list and choose Export Data. For D&D Beyond, use its \
            Export to PDF"
                .into(),
        );
    }
    if let Some(kind) = file["type"].as_str().filter(|kind| *kind != "character") {
        return Err(format!(
            "this Foundry VTT export is of type \"{kind}\". Only player characters can be imported"
        ));
    }
    if file["system"]["abilities"]["str"].is_null() {
        return Err(
            "this Foundry VTT character does not use the Dungeons & Dragons 5e game system".into(),
        );
    }
    Ok(Actor::new(file).sheet())
}

fn modernise(value: &mut Value) {
    if let Some(object) = value.as_object_mut()
        && !object.contains_key("system")
        && let Some(data) = object.remove("data")
    {
        object.insert("system".into(), data);
    }
}

struct Actor {
    file: Value,
    items: Vec<Value>,
    modern: bool,
    level: u32,
    proficiency: i32,
}

fn is(item: &Value, kind: &str) -> bool {
    item["type"].as_str() == Some(kind)
}

fn text_of(value: &Value) -> Option<String> {
    value.as_str().map(squeeze).filter(|text| !text.is_empty())
}

fn name_of(item: &Value) -> String {
    text_of(&item["name"]).unwrap_or_else(|| "Unnamed".into())
}

/// Lists are arrays today; some old exports keep them as objects keyed by position.
fn list(value: &Value) -> Vec<&Value> {
    match value {
        Value::Array(values) => values.iter().collect(),
        Value::Object(values) => values.values().collect(),
        _ => Vec::new(),
    }
}

fn strings(value: &Value) -> Vec<&str> {
    list(value).into_iter().filter_map(Value::as_str).collect()
}

/// The name rules refer to an item by, such as "fighter" or "eldritch-knight".
fn identifier(item: &Value) -> String {
    text_of(&item["system"]["identifier"]).unwrap_or_else(|| kebab(&name_of(item)))
}

fn kebab(name: &str) -> String {
    let mut result = String::new();
    for ch in name.chars().filter(|ch| !matches!(ch, '\'' | '’')) {
        if ch.is_alphanumeric() {
            result.extend(ch.to_lowercase());
        } else if !result.is_empty() && !result.ends_with('-') {
            result.push('-');
        }
    }
    result.trim_end_matches('-').to_owned()
}

/// Rounded down, and kept to a size that sums of a few such numbers cannot overflow.
fn whole(value: f64) -> i32 {
    value.floor().clamp(-1e7, 1e7) as i32
}

fn levels(class: &Value) -> u32 {
    class["system"]["levels"]
        .as_u64()
        .map_or(0, |level| level.min(30) as u32)
}

impl Actor {
    fn new(mut file: Value) -> Self {
        let mut items: Vec<Value> = match file["items"].take() {
            Value::Array(items) => items,
            _ => Vec::new(),
        };
        // An enchantment changes the item it sits on, such as a sword's name and +1.
        for item in &mut items {
            for effect in effects(item, On::Itself) {
                for (key, value, mode) in changes(&effect) {
                    if !key.starts_with("activities") {
                        change(item, &key, &value, &mode, &|_| None);
                    }
                }
            }
        }
        let classes: Vec<_> = items.iter().filter(|item| is(item, "class")).collect();
        let level = classes.iter().map(|class| levels(class)).sum::<u32>();
        let recent = classes
            .iter()
            .filter(|class| recent(&class["system"]["source"]))
            .count();
        let modern = !classes.is_empty() && recent * 2 >= classes.len();
        let mut actor = Self {
            file,
            items,
            modern,
            level,
            proficiency: 2 + (level.clamp(1, 20) as i32 - 1) / 4,
        };
        actor.apply_effects();
        actor
    }

    /// Adds the effects that are always on: those of worn gear, traits and class features.
    /// Effects with a duration, such as a spell someone cast, are left out.
    fn apply_effects(&mut self) {
        let mut pending: Vec<(String, Value, String)> = Vec::new();
        for item in &self.items {
            let system = &item["system"];
            let needs_attunement = system["attunement"] == json!("required")
                || system["attunement"] == json!(1)
                || system["attunement"] == json!(2);
            let attuned = system["attuned"] == json!(true) || system["attunement"] == json!(2);
            if system["equipped"] == json!(false) || (needs_attunement && !attuned) {
                continue;
            }
            for effect in effects(item, On::Owner) {
                pending.extend(changes(&effect));
            }
        }
        for effect in effects(&self.file, On::Character) {
            let duration = &effect["duration"];
            let lasts = ["seconds", "rounds", "turns", "value"]
                .iter()
                .any(|unit| duration[*unit].as_f64().is_some_and(|time| time > 0.0));
            if !lasts && list(&effect["statuses"]).is_empty() {
                pending.extend(changes(&effect));
            }
        }
        // Plain numbers first, so a formula sees the final ability scores.
        pending.sort_by_key(|(_, value, _)| value.as_str().is_some_and(|text| text.contains('@')));
        for (key, value, mode) in pending {
            let number = value.as_str().and_then(|text| self.number(text));
            change(&mut self.file, &key, &value, &mode, &|_| number);
        }
    }

    fn system(&self) -> &Value {
        &self.file["system"]
    }

    fn modifier(&self, key: &str) -> i32 {
        let score = self
            .amount(&self.system()["abilities"][key]["value"])
            .unwrap_or(10);
        (score - 10).div_euclid(2)
    }

    /// The value of a Foundry path such as "abilities.cha.mod" or "scale.rogue.sneak-attack".
    fn path(&self, path: &str) -> Option<f64> {
        let parts: Vec<_> = path.split('.').collect();
        let whole = |value: i32| Some(f64::from(value));
        match parts[..] {
            ["prof"] | ["attributes", "prof"] => whole(self.proficiency),
            ["details", "level"] => Some(f64::from(self.level)),
            ["abilities", ability, "mod"] => whole(self.modifier(ability)),
            ["abilities", ability, "value"] => {
                whole(self.amount(&self.system()["abilities"][ability]["value"])?)
            }
            ["attributes", "spell" | "spellmod" | "spelldc", ..] => {
                let modifier = self.modifier(self.spell_ability()?);
                match path {
                    "attributes.spell.dc" | "attributes.spelldc" => {
                        whole(8 + self.proficiency + modifier)
                    }
                    "attributes.spell.attack" => whole(self.proficiency + modifier),
                    _ => whole(modifier),
                }
            }
            ["classes", class, "levels"] => self.class(class)?["system"]["levels"].as_f64(),
            ["scale", ..] => self.scale(path)?.parse().ok(),
            _ => None,
        }
    }

    fn number(&self, text: &str) -> Option<f64> {
        evaluate(text, &|path| self.path(path))
    }

    /// A stored number, or the result of a stored formula.
    fn amount(&self, value: &Value) -> Option<i32> {
        match value {
            Value::Number(number) => number.as_f64().map(whole),
            Value::String(text) => self.number(text).map(whole),
            _ => None,
        }
    }

    fn bonus(&self, value: &Value) -> i32 {
        self.amount(value).unwrap_or(0)
    }

    fn class(&self, id: &str) -> Option<&Value> {
        self.items
            .iter()
            .find(|item| is(item, "class") && identifier(item) == id)
    }

    fn subclass(&self, class: &str) -> Option<&Value> {
        self.items.iter().find(|item| {
            is(item, "subclass") && item["system"]["classIdentifier"].as_str() == Some(class)
        })
    }

    /// The step a growing class number has reached, such as "3d6" for "scale.rogue.sneak-attack".
    fn scale(&self, path: &str) -> Option<String> {
        let mut parts = path.strip_prefix("scale.")?.split('.');
        let (owner, name) = (parts.next()?, parts.next()?);
        let part = parts.next();
        let item = self
            .items
            .iter()
            .find(|item| identifier(item) == owner && !is(item, "spell"))?;
        let level = match item["type"].as_str()? {
            "class" => u64::from(levels(item)),
            "subclass" => {
                let class = item["system"]["classIdentifier"].as_str()?;
                u64::from(levels(self.class(class)?))
            }
            _ => u64::from(self.level),
        };
        let advancement = list(&item["system"]["advancement"])
            .into_iter()
            .find(|entry| {
                entry["type"] == json!("ScaleValue")
                    && text_of(&entry["configuration"]["identifier"])
                        .unwrap_or_else(|| kebab(entry["title"].as_str().unwrap_or_default()))
                        == name
            })?;
        let (_, step) = advancement["configuration"]["scale"]
            .as_object()?
            .iter()
            .filter_map(|(at, step)| Some((at.parse::<u64>().ok()?, step)))
            .filter(|(at, _)| *at <= level)
            .max_by_key(|(at, _)| *at)?;
        let faces = step["faces"].as_u64().or_else(|| step["die"].as_u64());
        let Some(faces) = faces else {
            return match &step["value"] {
                Value::Number(number) => Some(number.to_string()),
                Value::String(text) => Some(text.clone()),
                _ => None,
            };
        };
        let count = step["number"].as_u64().or_else(|| step["n"].as_u64());
        Some(match part {
            Some("number") => count.unwrap_or(1).to_string(),
            Some("die") => format!("d{faces}"),
            Some("faces") => faces.to_string(),
            _ => format!("{}d{faces}", count.unwrap_or(1)),
        })
    }

    /// A formula with every "@path" replaced, worked out completely when no dice are left.
    fn resolve(&self, text: &str) -> String {
        if let Some(value) = self.number(text) {
            return (value.floor() as i64).to_string();
        }
        let mut output = String::new();
        let mut rest = text;
        while let Some((head, tail)) = rest.split_once('@') {
            output.push_str(head);
            let end = tail
                .find(|ch: char| !(ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_')))
                .unwrap_or(tail.len());
            let (path, after) = tail.split_at(end);
            let value = self.scale(path).or_else(|| {
                self.path(path)
                    .map(|value| (value.floor() as i64).to_string())
            });
            output.push_str(&value.unwrap_or_else(|| "0".into()));
            rest = after;
        }
        output.push_str(rest);
        // "1d8[radiant]" names the damage type of one part.
        squeeze(&output.replace('[', " ").replace(']', ""))
    }

    fn description(&self, item: &Value, level: Option<u8>) -> Vec<crate::aurora::ContentNode> {
        let description = &item["system"]["description"];
        let Some(text) = description["value"]
            .as_str()
            .or_else(|| description.as_str())
        else {
            return Vec::new();
        };
        let value = |path: &str| match path {
            "item.level" => level.map(|level| level.to_string()),
            _ => self.scale(path).or_else(|| {
                self.path(path)
                    .map(|value| (value.floor() as i64).to_string())
            }),
        };
        let number = |text: &str| {
            evaluate(text, &|path| value(path)?.parse().ok()).map(|value| value.floor() as i64)
        };
        let nodes = html(&enrich::clean(text, &value, &number));
        if plain(&nodes).is_empty() {
            Vec::new()
        } else {
            nodes
        }
    }

    fn spell_ability(&self) -> Option<&str> {
        self.system()["attributes"]["spellcasting"]
            .as_str()
            .filter(|key| ABILITY_KEYS.contains(key))
            .or_else(|| {
                self.casters()
                    .first()
                    .and_then(|(_, _, _, ability)| *ability)
            })
    }

    /// Each class that casts: its name, how its slots grow, its level and its ability.
    fn casters(&self) -> Vec<(String, Casting, u32, Option<&str>)> {
        self.items
            .iter()
            .filter(|item| is(item, "class"))
            .filter_map(|class| {
                let own = &class["system"]["spellcasting"];
                let subclass = self
                    .subclass(&identifier(class))
                    .map(|subclass| &subclass["system"]["spellcasting"]);
                [Some(own), subclass]
                    .into_iter()
                    .flatten()
                    .find_map(|casting| {
                        // The oldest exports only name the progression.
                        let progression = casting["progression"]
                            .as_str()
                            .or_else(|| casting.as_str())?;
                        let kind = match progression {
                            "full" => Casting::Full,
                            "half" if self.modern => Casting::HalfUp,
                            "half" => Casting::Half,
                            "third" => Casting::Third,
                            "artificer" => Casting::HalfUp,
                            "pact" => Casting::Pact,
                            _ => return None,
                        };
                        let level = levels(class);
                        let ability = casting["ability"]
                            .as_str()
                            .filter(|key| ABILITY_KEYS.contains(key));
                        Some((name_of(class), kind, level, ability))
                    })
            })
            .collect()
    }

    fn sheet(&self) -> Sheet {
        let system = self.system();
        let attributes = &system["attributes"];
        let bonuses = &system["bonuses"]["abilities"];
        let flags = &self.file["flags"]["dnd5e"];
        let on = |flag: &Value| matches!(flag, Value::Bool(true)) || *flag == json!(1);
        let race = self.items.iter().find(|item| is(item, "race"));
        let jack = on(&flags["jackOfAllTrades"]);
        let alert = on(&flags["initiativeAlert"]);
        let mut sheet = Sheet {
            name: text_of(&self.file["name"]).unwrap_or_default(),
            modern: self.modern,
            race: race
                .map(name_of)
                .or_else(|| text_of(&system["details"]["race"])),
            background: self
                .items
                .iter()
                .find(|item| is(item, "background"))
                .map(name_of)
                .or_else(|| text_of(&system["details"]["background"])),
            proficiency: Some(self.proficiency),
            armor_class: self.armor_class(),
            max_hp: self.max_hp(),
            speed: self.speed(race),
            senses: self.senses(race),
            languages: languages(&system["traits"]["languages"]),
            general_training: if jack {
                RollProficiency::Half
            } else {
                RollProficiency::None
            },
            ..Default::default()
        };
        for class in self.items.iter().filter(|item| is(item, "class")) {
            let details = &class["system"];
            let die = details["hd"]["denomination"]
                .as_str()
                .or_else(|| details["hitDice"].as_str())
                .and_then(|die| die.trim_start_matches('d').parse().ok());
            sheet.classes.push(Class {
                name: name_of(class),
                subclass: self
                    .subclass(&identifier(class))
                    .map(name_of)
                    .or_else(|| text_of(&details["subclass"])),
                level: levels(class),
                hit_die: die,
            });
        }
        let checks = self.bonus(&bonuses["check"]);
        for (index, key) in ABILITY_KEYS.into_iter().enumerate() {
            let ability = &system["abilities"][key];
            sheet.scores[index] = self.amount(&ability["value"]);
            let trained = ability["proficient"].as_f64().unwrap_or(0.0) >= 1.0;
            sheet.saves[index] = Check {
                training: Some(if trained {
                    RollProficiency::Full
                } else {
                    RollProficiency::None
                }),
                total: Some(
                    self.modifier(key)
                        + if trained { self.proficiency } else { 0 }
                        + self.bonus(&ability["bonuses"]["save"])
                        + self.bonus(&bonuses["save"]),
                ),
            };
        }
        for (index, key) in SKILL_KEYS.into_iter().enumerate() {
            let skill = &system["skills"][key];
            let value = skill["value"].as_f64().unwrap_or(0.0);
            let training = if value >= 2.0 {
                RollProficiency::Expertise
            } else if value >= 1.0 {
                RollProficiency::Full
            } else if value > 0.0 || jack {
                RollProficiency::Half
            } else {
                RollProficiency::None
            };
            let ability = skill["ability"]
                .as_str()
                .filter(|key| ABILITY_KEYS.contains(key))
                .unwrap_or(ABILITY_KEYS[SKILLS[index].1]);
            let total = self.modifier(ability)
                + training.bonus(Some(self.proficiency)).unwrap_or(0)
                + self.bonus(&skill["bonuses"]["check"])
                + self.bonus(&system["abilities"][ability]["bonuses"]["check"])
                + self.bonus(&bonuses["skill"])
                + checks;
            sheet.skills[index] = Check {
                training: Some(training),
                total: Some(total),
            };
            let passive = match key {
                "prc" => 0,
                "inv" => 1,
                "ins" => 2,
                _ => continue,
            };
            sheet.passive[passive] = Some(10 + total + self.bonus(&skill["bonuses"]["passive"]));
        }
        let initiative = attributes["init"]["ability"]
            .as_str()
            .filter(|key| ABILITY_KEYS.contains(key))
            .unwrap_or("dex");
        sheet.initiative = Some(
            self.modifier(initiative)
                + self.bonus(&attributes["init"]["bonus"])
                + checks
                + match (alert, self.modern) {
                    (true, true) => self.proficiency,
                    (true, false) => 5,
                    _ if jack && !self.modern => self.proficiency / 2,
                    _ => 0,
                },
        );
        if let Some(tools) = system["tools"].as_object() {
            for (key, tool) in tools {
                let training = match tool["value"].as_f64().unwrap_or(0.0) {
                    value if value >= 2.0 => RollProficiency::Expertise,
                    value if value >= 1.0 => RollProficiency::Full,
                    value if value > 0.0 => RollProficiency::Half,
                    _ => continue,
                };
                sheet.tools.push((self.tool(key), training));
            }
        }
        for (class, _, _, ability) in self.casters() {
            let Some(ability) = ability.or_else(|| self.spell_ability()) else {
                continue;
            };
            let base = self.proficiency + self.modifier(ability);
            let index = ABILITY_KEYS.iter().position(|key| *key == ability);
            sheet.casting.push(Caster {
                class,
                ability: index.map(|index| ABILITIES[index].to_owned()),
                attack: Some(base + self.bonus(&system["bonuses"]["rsak"]["attack"])),
                dc: Some(8 + base + self.bonus(&system["bonuses"]["spell"]["dc"])),
            });
        }
        self.slots(&mut sheet);
        self.coins(&mut sheet);
        self.fields(&mut sheet);
        for item in &self.items {
            match item["type"].as_str().unwrap_or_default() {
                "feat" => sheet.features.push(self.feature(item, &sheet.classes)),
                "spell" => {
                    if let Some(spell) = self.spell(item) {
                        sheet.spells.push(spell);
                    }
                }
                "class" | "subclass" | "race" | "background" => {}
                kind => {
                    if kind == "weapon" {
                        let attack = self.attack(item);
                        if !sheet
                            .attacks
                            .iter()
                            .any(|known| known.name == attack.name && known.damage == attack.damage)
                        {
                            sheet.attacks.push(attack);
                        }
                    }
                    if item["system"]["type"]["value"] != json!("natural") {
                        sheet.items.push(self.item(item));
                    }
                }
            }
        }
        // A trait that grants a spell keeps its own copy beside the one the class prepared.
        let listed: Vec<_> = sheet
            .spells
            .iter()
            .filter(|spell| spell.granted_by.is_none())
            .map(|spell| spell.name.clone())
            .collect();
        sheet
            .spells
            .retain(|spell| spell.granted_by.is_none() || !listed.contains(&spell.name));
        sheet
    }

    fn armor_class(&self) -> Option<i32> {
        let armor = &self.system()["attributes"]["ac"];
        if let Some(old) = armor.get("value").filter(|_| armor.get("calc").is_none()) {
            return self.amount(old);
        }
        let dexterity = self.modifier("dex");
        let worn = |kinds: &[&str]| {
            self.items
                .iter()
                .filter(|item| {
                    let system = &item["system"];
                    let kind = system["type"]["value"]
                        .as_str()
                        .or_else(|| system["armor"]["type"].as_str());
                    is(item, "equipment")
                        && system["equipped"] == json!(true)
                        && kind.is_some_and(|kind| kinds.contains(&kind))
                })
                .map(|item| {
                    let system = &item["system"];
                    let armor = &system["armor"];
                    let magic = self.bonus(&armor["magicalBonus"]);
                    let value = self.bonus(&armor["value"]) + magic;
                    let limit = self.amount(&armor["dex"]).or_else(|| {
                        let kind = system["type"]["value"]
                            .as_str()
                            .or_else(|| armor["type"].as_str());
                        match kind {
                            Some("medium") => Some(2),
                            Some("heavy") => Some(0),
                            _ => None,
                        }
                    });
                    let heavy = system["type"]["value"] == json!("heavy")
                        || armor["type"] == json!("heavy");
                    let ability = match limit {
                        _ if heavy => 0,
                        Some(limit) => dexterity.min(limit),
                        None => dexterity,
                    };
                    (value, value + ability)
                })
                .max_by_key(|(_, total)| *total)
        };
        let shield = worn(&["shield"]).map_or(0, |(value, _)| value);
        let suit = worn(&["light", "medium", "heavy"]).map(|(_, total)| total);
        let bonus = self.bonus(&armor["bonus"]);
        let calculation = armor["calc"].as_str().unwrap_or("default");
        let bare = 10 + dexterity;
        let base = match calculation {
            "flat" => return self.amount(&armor["flat"]).map(|flat| flat + bonus),
            "natural" => self.amount(&armor["flat"]).unwrap_or(bare),
            "custom" => armor["formula"]
                .as_str()
                .and_then(|formula| {
                    let worn = f64::from(suit.unwrap_or(bare) - dexterity);
                    evaluate(formula, &|path| match path {
                        "attributes.ac.armor" => Some(worn),
                        "attributes.ac.dex" => Some(f64::from(dexterity)),
                        "attributes.ac.shield" => Some(0.0),
                        path => self.path(path),
                    })
                })
                .map(whole)
                .unwrap_or_else(|| suit.unwrap_or(bare)),
            // Without armor on, each of these replaces the usual 10 + Dexterity.
            name => suit.unwrap_or(match name {
                "mage" | "draconic" => 13 + dexterity,
                "unarmoredMonk" => bare + self.modifier("wis"),
                "unarmoredBarb" => bare + self.modifier("con"),
                "unarmoredBard" => bare + self.modifier("cha"),
                _ => bare,
            }),
        };
        Some(base + shield + bonus)
    }

    fn max_hp(&self) -> Option<i32> {
        let points = &self.system()["attributes"]["hp"];
        if let Some(max) = self.amount(&points["max"]).filter(|max| *max > 0) {
            return Some(max);
        }
        let constitution = self.modifier("con");
        let mut total = 0;
        let mut levels = 0;
        for class in self.items.iter().filter(|item| is(item, "class")) {
            let system = &class["system"];
            let die = system["hd"]["denomination"]
                .as_str()
                .or_else(|| system["hitDice"].as_str())
                .and_then(|die| die.trim_start_matches('d').parse::<i32>().ok())
                .filter(|die| (1..=100).contains(die))
                .or_else(|| numbers::hit_die(&name_of(class)).map(|die| die as i32));
            let taken = system["levels"].as_i64().unwrap_or(0);
            let gains = list(&system["advancement"])
                .into_iter()
                .find(|entry| entry["type"] == json!("HitPoints"))
                .and_then(|entry| entry["value"].as_object());
            let (Some(die), Some(gains)) = (die, gains) else {
                continue;
            };
            for (level, gain) in gains {
                if level.parse::<i64>().is_ok_and(|level| level > taken) {
                    continue;
                }
                let value = match gain.as_str() {
                    Some("max") => die,
                    Some("avg") => die / 2 + 1,
                    _ => match gain.as_i64() {
                        Some(rolled) => whole(rolled as f64),
                        None => continue,
                    },
                };
                total += (value + constitution).max(1);
                levels += 1;
            }
        }
        if levels == 0 || levels != self.level {
            // Nothing says how the hit points were gained; the current ones are all there is.
            return self.amount(&points["value"]).filter(|value| *value > 0);
        }
        Some(
            total
                + self.bonus(&points["bonuses"]["overall"])
                + self.bonus(&points["bonuses"]["level"]) * levels as i32,
        )
    }

    fn speed(&self, race: Option<&Value>) -> Option<String> {
        let own = &self.system()["attributes"]["movement"];
        let none = Value::Null;
        let base = race.map_or(&none, |race| &race["system"]["movement"]);
        let extra = self.bonus(&own["bonus"]);
        let units = [own, base]
            .iter()
            .find_map(|movement| text_of(&movement["units"]))
            .unwrap_or_else(|| "ft".into());
        let mut parts = Vec::new();
        for kind in ["walk", "fly", "swim", "climb", "burrow"] {
            let Some(distance) = self
                .amount(&own[kind])
                .into_iter()
                .chain(self.amount(&base[kind]))
                .max()
                .filter(|distance| *distance > 0)
            else {
                continue;
            };
            let distance = distance + extra;
            parts.push(if kind == "walk" {
                format!("{distance} {units}.")
            } else {
                format!("{kind} {distance} {units}.")
            });
        }
        if let Some(old) = text_of(&self.system()["attributes"]["speed"]["value"])
            && parts.is_empty()
        {
            parts.push(old);
        }
        (!parts.is_empty()).then(|| parts.join(", "))
    }

    fn senses(&self, race: Option<&Value>) -> Vec<String> {
        let own = &self.system()["attributes"]["senses"];
        let none = Value::Null;
        let base = race.map_or(&none, |race| &race["system"]["senses"]);
        let mut senses: Vec<_> = ["darkvision", "blindsight", "tremorsense", "truesight"]
            .into_iter()
            .filter_map(|sense| {
                let distance = [own, base]
                    .iter()
                    .flat_map(|senses| [&senses[sense], &senses["ranges"][sense]])
                    .filter_map(|value| self.amount(value))
                    .max()
                    .filter(|distance| *distance > 0)?;
                Some(format!("{} {distance} ft.", capital(sense)))
            })
            .collect();
        senses.extend(text_of(&own["special"]));
        senses
    }

    fn tool(&self, key: &str) -> String {
        self.items
            .iter()
            .find(|item| is(item, "tool") && item["system"]["type"]["baseItem"] == json!(key))
            .map(name_of)
            .unwrap_or_else(|| {
                match key {
                    "art" => "Artisan's Tools",
                    "disg" => "Disguise Kit",
                    "forg" => "Forgery Kit",
                    "game" => "Gaming Set",
                    "herb" => "Herbalism Kit",
                    "music" => "Musical Instrument",
                    "navg" => "Navigator's Tools",
                    "pois" => "Poisoner's Kit",
                    "thief" => "Thieves' Tools",
                    "vehicle" => "Vehicles",
                    _ => return capital(key),
                }
                .to_owned()
            })
    }

    fn slots(&self, sheet: &mut Sheet) {
        let classes: Vec<_> = self
            .casters()
            .into_iter()
            .map(|(_, kind, level, _)| (kind, level))
            .collect();
        let mut slots = numbers::slots(&classes);
        let stored = &self.system()["spells"];
        for (index, count) in slots.standard.iter_mut().enumerate() {
            let own = &stored[format!("spell{}", index + 1)]["override"];
            if let Some(fixed) = self.amount(own).and_then(|value| u16::try_from(value).ok()) {
                *count = fixed;
            }
        }
        if let Some(fixed) = self
            .amount(&stored["pact"]["override"])
            .and_then(|value| u16::try_from(value).ok())
        {
            for count in slots.pact.iter_mut().filter(|count| **count > 0) {
                *count = fixed;
            }
        }
        sheet.slots = Some(slots);
    }

    fn coins(&self, sheet: &mut Sheet) {
        let purses = std::iter::once(&self.system()["currency"])
            .chain(self.items.iter().map(|item| &item["system"]["currency"]));
        for purse in purses {
            for (coin, total) in ["cp", "sp", "ep", "gp", "pp"].iter().zip(&mut sheet.coins) {
                let amount = self.amount(&purse[*coin]).unwrap_or(0);
                *total = total.saturating_add(u32::try_from(amount).unwrap_or(0));
            }
        }
    }

    fn fields(&self, sheet: &mut Sheet) {
        use ProfileSection::{Identity, Lore, Personality};
        let details = &self.system()["details"];
        for (section, label, value) in [
            (Identity, "Alignment", &details["alignment"]),
            (Personality, "Traits", &details["trait"]),
            (Personality, "Ideals", &details["ideal"]),
            (Personality, "Bonds", &details["bond"]),
            (Personality, "Flaws", &details["flaw"]),
            (Lore, "Appearance", &details["appearance"]),
            (Lore, "Backstory", &details["biography"]["value"]),
        ] {
            let text = value.as_str().unwrap_or_default();
            let text = enrich::clean(text, &|_| None, &|_| None);
            sheet.fields.push((section, label, plain(&html(&text))));
        }
        let resisted: Vec<_> = strings(&self.system()["traits"]["dr"]["value"])
            .into_iter()
            .map(capital)
            .collect();
        sheet
            .fields
            .push((Identity, "Resistances", resisted.join(", ")));
    }

    fn source(&self, item: &Value) -> Option<String> {
        let source = &item["system"]["source"];
        let book = source["book"]
            .as_str()
            .filter(|book| !book.trim().is_empty())
            .or_else(|| source["custom"].as_str())
            .or_else(|| source.as_str())
            .map(squeeze)
            .filter(|book| !book.is_empty());
        // The free rules name their book by its licence or only by the rules year.
        match book {
            Some(book) if recent(source) && !book.contains("20") && book.starts_with("PHB") => {
                Some("PHB-2024".into())
            }
            Some(book) => Some(book),
            None => source["rules"].as_str().map(|rules| {
                if rules == "2024" {
                    "PHB-2024".into()
                } else {
                    "PHB".into()
                }
            }),
        }
    }

    fn feature(&self, item: &Value, classes: &[Class]) -> Feature {
        let system = &item["system"];
        let kind = system["type"]["value"].as_str().unwrap_or_default();
        // "itemId.advancementId" of the class, subclass or species that granted it.
        let giver = item["flags"]["dnd5e"]["advancementOrigin"]
            .as_str()
            .and_then(|origin| origin.split('.').next())
            .and_then(|id| self.items.iter().find(|item| item["_id"] == json!(id)));
        let written = text_of(&system["requirements"]).unwrap_or_default();
        let origin = match giver.and_then(|giver| giver["type"].as_str()) {
            Some("class") => Origin::Class(giver.map(name_of).unwrap_or_default()),
            Some("subclass") => {
                let class = giver
                    .and_then(|giver| giver["system"]["classIdentifier"].as_str())
                    .and_then(|id| self.class(id));
                class.map_or(Origin::Other, |class| Origin::Subclass(name_of(class)))
            }
            _ => match kind {
                "race" => Origin::Race,
                "feat" => Origin::Feat,
                "background" => Origin::Background,
                "class" | "" => {
                    let lower = written.to_ascii_lowercase();
                    let named = classes
                        .iter()
                        .find(|class| lower.contains(&class.name.to_ascii_lowercase()));
                    match (named, classes) {
                        (Some(class), _) => Origin::Class(class.name.clone()),
                        (None, [only]) if kind == "class" => Origin::Class(only.name.clone()),
                        _ => Origin::Other,
                    }
                }
                _ => Origin::Other,
            },
        };
        let mut activity = self.activity(item);
        if identifier(item).ends_with("spellcasting") {
            // This counts changes to the prepared spells, which nobody tracks in a fight.
            activity.uses = None;
        }
        Feature {
            name: name_of(item),
            origin,
            text: self.description(item, None),
            source: self.source(item),
            activity,
        }
    }

    /// What using an item costs and asks for, from its first activity.
    fn activity(&self, item: &Value) -> Activity {
        let system = &item["system"];
        let activities = list(&system["activities"]);
        let activity = activities
            .iter()
            .find(|activity| {
                activity["activation"]["type"]
                    .as_str()
                    .is_some_and(|kind| !kind.is_empty())
            })
            .or(activities.first());
        let activation = activity.map_or(&system["activation"], |activity| &activity["activation"]);
        let action = activation["type"].as_str().and_then(|kind| {
            Some(match kind {
                "action" => "Action".to_owned(),
                "bonus" => "Bonus Action".to_owned(),
                "reaction" => "Reaction".to_owned(),
                "minute" | "hour" => {
                    let count = self.amount(&activation["value"]).unwrap_or(1);
                    format!("{count} {kind}{}", if count == 1 { "" } else { "s" })
                }
                _ => return None,
            })
        });
        let uses = &system["uses"];
        let recovery = list(&uses["recovery"]);
        let full = recovery
            .iter()
            .filter(|entry| entry["type"] == json!("recoverAll"));
        let period = full
            .filter_map(|entry| entry["period"].as_str())
            .min_by_key(|period| *period != "sr")
            .or_else(|| recovery.first()?["period"].as_str())
            .or_else(|| uses["per"].as_str());
        let uses = self
            .amount(&uses["max"])
            .and_then(|count| u32::try_from(count).ok())
            .filter(|count| *count > 0)
            .zip(period.map(numbers::period));
        let save = activities
            .iter()
            .find(|activity| activity["type"] == json!("save"))
            .map(|activity| &activity["save"]["dc"]);
        let save_dc = save
            .and_then(|dc| {
                let own = dc["calculation"].as_str().unwrap_or_default();
                let ability = match own {
                    "spellcasting" => self.spell_ability(),
                    key if ABILITY_KEYS.contains(&key) => Some(key),
                    _ => None,
                };
                match ability {
                    Some(ability) => Some(8 + self.proficiency + self.modifier(ability)),
                    None => self.amount(&dc["formula"]),
                }
            })
            .or_else(|| self.amount(&system["save"]["dc"]));
        let damage = activities
            .iter()
            .flat_map(|activity| list(&activity["damage"]["parts"]))
            .filter_map(|part| self.damage(part, 0))
            .next()
            .filter(|_| !is(item, "weapon"));
        Activity {
            action,
            uses,
            save_dc,
            attack: None,
            damage,
        }
    }

    /// "2d6+3 fire" out of a damage entry, with `extra` added to the dice.
    fn damage(&self, part: &Value, extra: i32) -> Option<String> {
        // The oldest exports store ["1d8 + @mod", "slashing"].
        if let Some(old) = part.as_array() {
            let text = old.first()?.as_str()?.replace("@mod", &extra.to_string());
            let kind = old.get(1).and_then(Value::as_str).unwrap_or_default();
            return Some(squeeze(&format!("{} {kind}", self.resolve(&text))));
        }
        let kind = strings(&part["types"])
            .first()
            .map(|kind| kind.to_ascii_lowercase())
            .unwrap_or_default();
        let custom = &part["custom"];
        if custom["enabled"] == json!(true) {
            let formula = custom["formula"].as_str()?;
            let formula = formula.replace("@mod", &extra.to_string());
            return Some(squeeze(&format!("{} {kind}", self.resolve(&formula))));
        }
        let mut flat = extra;
        let mut dice = match (part["number"].as_u64(), part["denomination"].as_u64()) {
            (Some(number), Some(faces)) if number > 0 && faces > 0 => format!("{number}d{faces}"),
            _ => String::new(),
        };
        if let Some(bonus) = text_of(&part["bonus"]) {
            match self.number(&bonus) {
                Some(value) => flat += whole(value),
                None if dice.is_empty() => dice = self.resolve(&bonus),
                None => dice = format!("{dice}+{}", self.resolve(&bonus)),
            }
        }
        if dice.is_empty() && flat == 0 {
            return None;
        }
        let total = match (dice.is_empty(), flat) {
            (true, flat) => flat.to_string(),
            (false, 0) => dice,
            (false, flat) => format!("{dice}{flat:+}"),
        };
        Some(squeeze(&format!("{total} {kind}")))
    }

    fn attack(&self, item: &Value) -> Attack {
        let system = &item["system"];
        let activities = list(&system["activities"]);
        let none = Value::Null;
        let activity = activities
            .iter()
            .find(|activity| activity["type"] == json!("attack"))
            .copied()
            .unwrap_or(&none);
        let kind = system["type"]["value"]
            .as_str()
            .or_else(|| system["weaponType"].as_str())
            .unwrap_or_default();
        let ranged = kind.ends_with('R');
        let properties = match &system["properties"] {
            Value::Object(old) => old
                .iter()
                .filter(|(_, on)| **on == json!(true))
                .map(|(key, _)| key.as_str())
                .collect(),
            other => strings(other),
        };
        let has = |key: &str| properties.contains(&key);
        let chosen = [&activity["attack"]["ability"], &system["ability"]]
            .into_iter()
            .filter_map(Value::as_str)
            .find_map(|key| match key {
                "spellcasting" => self.spell_ability(),
                key if ABILITY_KEYS.contains(&key) => Some(key),
                _ => None,
            });
        let nimble = has("fin") && self.modifier("dex") > self.modifier("str");
        let ability = chosen.unwrap_or(if ranged || nimble { "dex" } else { "str" });
        let modifier = self.modifier(ability);
        let trained = match &system["proficient"] {
            Value::Bool(known) => *known,
            Value::Number(value) => value.as_f64().is_some_and(|value| value > 0.0),
            _ => {
                let known = strings(&self.system()["traits"]["weaponProf"]["value"]);
                let base = system["type"]["baseItem"].as_str().unwrap_or_default();
                let name = kebab(&name_of(item)).replace('-', "");
                kind == "natural"
                    || kind.starts_with("simple") && known.contains(&"sim")
                    || kind.starts_with("martial") && known.contains(&"mar")
                    || known.contains(&base)
                    || known.contains(&name.as_str())
            }
        };
        let magic = self.bonus(&system["magicalBonus"]);
        let everywhere = &self.system()["bonuses"][if ranged { "rwak" } else { "mwak" }];
        let bonus = modifier
            + if trained { self.proficiency } else { 0 }
            + magic
            + self.bonus(&system["attackBonus"])
            + self.bonus(&activity["attack"]["bonus"])
            + self.bonus(&everywhere["attack"]);
        let extra = self.bonus(&everywhere["damage"]);
        let base = &system["damage"]["base"];
        let mut damage = if base.is_null() {
            list(&system["damage"]["parts"])
                .into_iter()
                .filter_map(|part| self.damage(part, modifier))
                .collect::<Vec<_>>()
        } else {
            self.damage(base, modifier + magic + extra)
                .into_iter()
                .collect()
        };
        damage.extend(
            list(&activity["damage"]["parts"])
                .into_iter()
                .filter_map(|part| self.damage(part, 0)),
        );
        // A bonus with dice, such as "1d8[radiant]", stays its own part.
        if let Some(text) = text_of(&everywhere["damage"])
            && self.number(&text).is_none()
        {
            damage.push(self.resolve(&text));
        }
        let distance = &system["range"];
        let reach = self
            .amount(&distance["reach"])
            .unwrap_or(if has("rch") { 10 } else { 5 });
        let range = match (
            self.amount(&distance["value"]).filter(|value| *value > 0),
            self.amount(&distance["long"]).filter(|value| *value > 0),
        ) {
            (Some(near), Some(far)) => format!("{near}/{far} ft."),
            (Some(near), None) if ranged || near > 5 => format!("{near} ft."),
            _ => format!("{reach} ft."),
        };
        let mut notes: Vec<String> = properties
            .iter()
            .filter_map(|key| {
                Some(
                    match *key {
                        "amm" => "Ammunition",
                        "fin" => "Finesse",
                        "hvy" => "Heavy",
                        "lgt" => "Light",
                        "lod" => "Loading",
                        "rch" => "Reach",
                        "ret" => "Returning",
                        "thr" => "Thrown",
                        "two" => "Two-Handed",
                        "ver" => "Versatile",
                        "mgc" => "Magical",
                        "sil" => "Silvered",
                        "ada" => "Adamantine",
                        _ => return None,
                    }
                    .to_owned(),
                )
            })
            .collect();
        if has("ver") {
            let mut versatile = system["damage"]["versatile"].clone();
            let grip = if let Some(old) = versatile.as_str() {
                Some(self.resolve(&old.replace("@mod", &modifier.to_string())))
                    .filter(|text| !text.is_empty())
            } else {
                if versatile["denomination"].is_null()
                    && let Some(faces) = base["denomination"].as_u64().filter(|faces| *faces < 1000)
                {
                    versatile = base.clone();
                    versatile["denomination"] = json!(faces + 2);
                }
                self.damage(&versatile, modifier + magic + extra)
            };
            notes.extend(grip.map(|damage| format!("{damage} with two hands")));
        }
        if let Some(mastery) = text_of(&system["mastery"])
            && strings(&self.system()["traits"]["weaponProf"]["mastery"]["value"])
                .iter()
                .any(|known| Some(*known) == system["type"]["baseItem"].as_str())
        {
            notes.push(format!("Mastery: {}", capital(&mastery)));
        }
        Attack {
            name: name_of(item),
            range: Some(range),
            bonus: Some(bonus),
            damage: (!damage.is_empty()).then(|| damage.join(" + ")),
            notes: (!notes.is_empty()).then(|| notes.join(", ")),
        }
    }

    fn item(&self, item: &Value) -> Item {
        let system = &item["system"];
        let kind = system["type"]["value"]
            .as_str()
            .or_else(|| system["consumableType"].as_str())
            .or_else(|| system["armor"]["type"].as_str())
            .unwrap_or_default();
        let kind = match (item["type"].as_str().unwrap_or_default(), kind) {
            ("weapon", _) => ItemKind::Weapon,
            ("equipment", "light" | "medium" | "heavy" | "shield") => ItemKind::Armor,
            ("consumable", "potion") if !name_of(item).starts_with("Oil") => ItemKind::Potion,
            ("consumable", "scroll") => ItemKind::Scroll,
            ("consumable", "ammo") => ItemKind::Ammunition,
            ("consumable", "potion" | "food" | "poison") => ItemKind::Consumable,
            _ => ItemKind::Gear,
        };
        let mut activity = self.activity(item);
        if matches!(
            kind,
            ItemKind::Potion | ItemKind::Scroll | ItemKind::Ammunition | ItemKind::Consumable
        ) {
            // One use empties a potion; the quantity is what the tracker counts down.
            activity.uses = None;
        }
        let quantity = system["quantity"]
            .as_f64()
            .map_or(Some(1), |count| u32::try_from(count.floor() as i64).ok());
        let attack = (kind == ItemKind::Weapon).then(|| &system["damage"]["base"]);
        Item {
            name: name_of(item),
            kind,
            quantity,
            equipped: system["equipped"] == json!(true),
            attuned: system["attuned"] == json!(true) || system["attunement"] == json!(2),
            requires_attunement: system["attunement"] == json!("required")
                || system["attunement"] == json!(1),
            text: self.description(item, None),
            source: self.source(item),
            damage: attack.and_then(|base| self.damage(base, 0)),
            range: None,
            activity,
        }
    }

    fn spell(&self, item: &Value) -> Option<Spell> {
        let system = &item["system"];
        let level = system["level"]
            .as_u64()
            .and_then(|level| u8::try_from(level).ok());
        // A spell an item casts is stored beside it as ".Item.<id>.Activity.<id>".
        let holder = item["flags"]["dnd5e"]["cachedFor"]
            .as_str()
            .and_then(|path| {
                let id = path.split('.').skip_while(|part| *part != "Item").nth(1)?;
                self.items.iter().find(|item| item["_id"] == json!(id))
            });
        if holder.is_some_and(|holder| is(holder, "consumable")) {
            return None;
        }
        let properties = strings(&system["properties"]);
        let old = &system["components"];
        let has = |key: &str| properties.contains(&key) || old[key] == json!(true);
        let school = system["school"].as_str().map(|code| {
            match code {
                "abj" => "Abjuration",
                "con" => "Conjuration",
                "div" => "Divination",
                "enc" => "Enchantment",
                "evo" => "Evocation",
                "ill" => "Illusion",
                "nec" => "Necromancy",
                "trs" => "Transmutation",
                other => other,
            }
            .to_owned()
        });
        let concentration = has("concentration");
        let method = system["method"]
            .as_str()
            .or_else(|| system["preparation"]["mode"].as_str())
            .unwrap_or("spell");
        let stored = if system["prepared"].is_null() {
            &system["preparation"]["prepared"]
        } else {
            &system["prepared"]
        };
        let ready = match stored {
            Value::Bool(ready) => *ready,
            Value::Number(state) => state.as_u64().is_some_and(|state| state > 0),
            _ => false,
        };
        let class = system["sourceItem"]
            .as_str()
            .or_else(|| system["sourceClass"].as_str())
            .map(|id| id.rsplit(':').next().unwrap_or(id))
            .and_then(|id| {
                self.class(id).or_else(|| {
                    let subclass = self
                        .items
                        .iter()
                        .find(|item| is(item, "subclass") && identifier(item) == id)?;
                    self.class(subclass["system"]["classIdentifier"].as_str()?)
                })
            })
            .map(name_of);
        Some(Spell {
            name: name_of(item),
            level,
            school,
            time: self.time(&system["activation"]),
            range: self.range(&system["range"]),
            duration: self.duration(&system["duration"], concentration),
            components: Some(["vocal", "somatic", "material"].map(has)),
            material: text_of(&system["materials"]["value"]),
            concentration: Some(concentration),
            ritual: Some(has("ritual")),
            prepared: match method {
                "always" => Some(true),
                "spell" | "prepared" | "ritual" => Some(ready),
                _ => None,
            },
            caster: class,
            text: self.description(item, level),
            source: self.source(item),
            granted_by: holder.map(name_of),
            ..Default::default()
        })
    }

    fn time(&self, activation: &Value) -> Option<String> {
        let kind = activation["type"].as_str()?;
        let unit = match kind {
            "bonus" => "bonus action",
            "action" | "reaction" | "minute" | "hour" => kind,
            _ => return None,
        };
        let count = activation["value"]
            .as_u64()
            .or_else(|| activation["cost"].as_u64())
            .unwrap_or(1)
            .max(1);
        Some(format!(
            "{count} {unit}{}",
            if count == 1 { "" } else { "s" }
        ))
    }

    fn range(&self, range: &Value) -> Option<String> {
        let value = self.amount(&range["value"]).filter(|value| *value > 0);
        Some(match (range["units"].as_str()?, value) {
            ("self", _) => "Self".into(),
            ("touch", _) => "Touch".into(),
            ("spec", _) => "Special".into(),
            ("any", _) => "Unlimited".into(),
            ("ft", Some(value)) => format!("{value} feet"),
            ("mi", Some(value)) => format!("{value} mile{}", if value == 1 { "" } else { "s" }),
            ("m", Some(value)) => format!("{value} meters"),
            _ => return None,
        })
    }

    fn duration(&self, duration: &Value, concentration: bool) -> Option<String> {
        let units = duration["units"].as_str()?;
        let time = match units {
            "inst" => return Some("Instantaneous".into()),
            "perm" | "disp" | "dstr" => "Until dispelled".into(),
            "spec" => "Special".into(),
            "turn" | "round" | "minute" | "hour" | "day" | "month" | "year" => {
                let count = self.amount(&duration["value"]).unwrap_or(1);
                format!("{count} {units}{}", if count == 1 { "" } else { "s" })
            }
            _ => return None,
        };
        Some(if concentration {
            format!("Concentration, up to {time}")
        } else {
            time
        })
    }
}

/// True when an entry's source says it is written for the 2024 rules.
fn recent(source: &Value) -> bool {
    source["rules"] == json!("2024")
        || source["book"]
            .as_str()
            .and_then(numbers::book)
            .is_some_and(|(_, modern)| modern)
}

/// Whose effects to list, and what they change.
#[derive(Clone, Copy, PartialEq, Eq)]
enum On {
    /// An item's enchantments, which change the item.
    Itself,
    /// An item's effects that reach the character holding it.
    Owner,
    /// The character's own effects.
    Character,
}

/// The effects that are switched on.
fn effects(holder: &Value, on: On) -> Vec<Value> {
    list(&holder["effects"])
        .into_iter()
        .filter(|effect| {
            let enchantment = effect["type"] == json!("enchantment");
            effect["disabled"] != json!(true)
                && enchantment == (on == On::Itself)
                && (on != On::Owner || effect["transfer"] != json!(false))
        })
        .cloned()
        .collect()
}

/// (key, value, mode) of each change, from either place Foundry has kept them.
fn changes(effect: &Value) -> Vec<(String, Value, String)> {
    let list_of = |value: &Value| value.as_array().cloned().unwrap_or_default();
    let mut found = list_of(&effect["changes"]);
    found.extend(list_of(&effect["system"]["changes"]));
    found
        .into_iter()
        .filter_map(|change| {
            let mode = match &change["mode"] {
                Value::Number(code) => match code.as_u64()? {
                    1 => "multiply",
                    2 => "add",
                    3 => "downgrade",
                    4 => "upgrade",
                    5 => "override",
                    _ => return None,
                }
                .to_owned(),
                _ => change["type"].as_str().unwrap_or("add").to_owned(),
            };
            let value = match &change["value"] {
                Value::String(text) => Value::String(text.trim().to_owned()),
                other => other.clone(),
            };
            Some((change["key"].as_str()?.to_owned(), value, mode))
        })
        .collect()
}

/// Makes one change at a dotted path. `number` works out a value that is a formula.
fn change(
    root: &mut Value,
    key: &str,
    value: &Value,
    mode: &str,
    number: &dyn Fn(&str) -> Option<f64>,
) {
    let mut target = root;
    for part in key.split('.') {
        if target.is_null() {
            *target = Value::Object(Map::new());
        }
        let Value::Object(object) = target else {
            return;
        };
        target = object.entry(part.to_owned()).or_insert(Value::Null);
    }
    let text = match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    };
    let amount = text.parse().ok().or_else(|| number(&text));
    let plain = match (text.to_ascii_lowercase().as_str(), amount) {
        ("true", _) => json!(true),
        ("false", _) => json!(false),
        (_, Some(amount)) => json!(amount),
        _ => json!(text),
    };
    let current = target.as_f64();
    *target = match (&*target, mode) {
        (Value::Array(list), "add") => {
            let mut list = list.clone();
            match text.strip_prefix('-') {
                Some(removed) => list.retain(|entry| entry.as_str() != Some(removed)),
                None => list.push(json!(text)),
            }
            Value::Array(list)
        }
        (Value::String(old), "override") if text.contains("{}") => json!(text.replace("{}", old)),
        (_, "override") => plain,
        (Value::String(old), "add") if !old.is_empty() => json!(format!("{old} + {text}")),
        (_, "add") => match (current, amount) {
            (Some(current), Some(amount)) => json!(current + amount),
            (Some(current), None) => json!(current),
            _ => plain,
        },
        (_, "multiply") => match (current, amount) {
            (Some(current), Some(amount)) => json!(current * amount),
            _ => return,
        },
        (_, "upgrade") => match (current, amount) {
            (Some(current), Some(amount)) => json!(current.max(amount)),
            (None, Some(amount)) => json!(amount),
            _ => return,
        },
        (_, "downgrade") => match (current, amount) {
            (Some(current), Some(amount)) => json!(current.min(amount)),
            _ => return,
        },
        _ => return,
    };
}

fn languages(known: &Value) -> Vec<String> {
    let mut names: Vec<_> = strings(&known["value"])
        .into_iter()
        .map(|code| match code {
            "cant" => "Thieves' Cant".to_owned(),
            "deep" => "Deep Speech".to_owned(),
            "sign" => "Common Sign Language".to_owned(),
            code => capital(code),
        })
        .collect();
    names.extend(
        known["custom"]
            .as_str()
            .unwrap_or_default()
            .split([';', ','])
            .map(squeeze)
            .filter(|name| !name.is_empty()),
    );
    names
}

pub(super) fn capital(word: &str) -> String {
    let mut letters = word.chars();
    letters
        .next()
        .map(|first| first.to_uppercase().chain(letters).collect())
        .unwrap_or_default()
}

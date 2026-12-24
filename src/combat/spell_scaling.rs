use std::fmt::Write;

use crate::aurora::{ABILITIES, ImportedCharacter, SpellcastingStats};

#[derive(Clone, Copy, PartialEq, Eq)]
struct Dice {
    count: u16,
    sides: u16,
}

impl Dice {
    fn parse(word: &str) -> Option<Self> {
        let (count, sides) = word.split_once('d')?;
        let (count, sides) = (count.parse().ok()?, sides.parse().ok()?);
        (count > 0 && sides > 1).then_some(Self { count, sides })
    }

    fn display(self) -> String {
        format!("{}d{}", self.count, self.sides)
    }
}

/// An amount a spell writes out in full, such as "70" or "4d8 + 15".
#[derive(Clone, Copy)]
struct Amount {
    dice: Option<Dice>,
    flat: u16,
}

impl Amount {
    fn parse(text: &str) -> Option<Self> {
        let text = text.replace('+', " ");
        let mut parts = text.split_whitespace();
        let first = parts.next()?;
        let amount = match Dice::parse(first) {
            Some(dice) => Self {
                dice: Some(dice),
                flat: parts.next().map_or(Some(0), |flat| flat.parse().ok())?,
            },
            None => Self {
                dice: None,
                flat: first.parse().ok()?,
            },
        };
        parts.next().is_none().then_some(amount)
    }

    /// This amount with `step` added `times` times.
    fn plus(self, step: Self, times: u16) -> Option<Self> {
        let dice = match (self.dice, step.dice) {
            (dice, None) => dice,
            (Some(dice), Some(more)) if dice.sides == more.sides => Some(Dice {
                count: dice.count.checked_add(more.count.checked_mul(times)?)?,
                ..dice
            }),
            _ => return None,
        };
        let flat = self.flat.checked_add(step.flat.checked_mul(times)?)?;
        Some(Self { dice, flat })
    }

    fn display(self) -> String {
        match self.dice {
            Some(dice) => format!("{}{}", dice.display(), signed(self.flat.into())),
            None => self.flat.to_string(),
        }
    }
}

pub(super) struct SpellPreview {
    pub label: &'static str,
    /// Empty when the spell adds no dice at this character's level.
    pub roll: String,
    pub slots: Vec<String>,
}

pub(super) fn casting_modifier(
    character: &ImportedCharacter,
    casting: Option<&SpellcastingStats>,
) -> Option<i32> {
    let ability = casting?.ability.as_deref()?.trim();
    let index = ABILITIES.iter().position(|name| {
        name.eq_ignore_ascii_case(ability)
            || name
                .get(..3)
                .is_some_and(|short| short.eq_ignore_ascii_case(ability))
    })?;
    character.profile.stats.modifiers[index]
}

pub(super) fn preview(
    text: &str,
    spell_level: Option<u8>,
    character_level: Option<u32>,
    casting_modifier: Option<i32>,
) -> Option<SpellPreview> {
    let text = text
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase();
    let spell_level = spell_level?;
    if spell_level == 0 {
        let level = character_level?;
        let roll = cantrip_damage(&text, level)
            .or_else(|| beams(&text, level))
            .or_else(|| weapon_die(&text, level))
            .or_else(|| extra_weapon_damage(&text, level))?;
        return Some(SpellPreview {
            label: "Damage",
            roll,
            slots: Vec::new(),
        });
    }
    if let Some(two) = two_parts(&text, spell_level) {
        return Some(two);
    }
    if let Some(written) = written_amount(&text, spell_level) {
        return Some(written);
    }
    let (base, upcast) = upcast_split(&text)?;
    // 2014 Spiritual Weapon grows with every second slot level.
    let every_two = upcast.replace(
        " for every two slot levels above ",
        " for every slot level above ",
    );
    let every = if every_two == upcast { 1 } else { 2 };
    let (increase, floor) = upcast_step(&every_two)?;
    if floor != spell_level {
        return None;
    }
    for (phrase, label) in [
        ("damage increases by ", "Damage"),
        ("healing increases by ", "Healing"),
    ] {
        if let Some((_, delta)) = increase.rsplit_once(phrase) {
            let delta = Dice::parse(delta)?;
            let (initial, suffix) = base_roll(base, label, casting_modifier)?;
            if initial.sides != delta.sides {
                return None;
            }
            return at_slots(spell_level, label, |extra| {
                let count = initial
                    .count
                    .checked_add(delta.count.checked_mul(extra / every)?)?;
                Some(format!("{}{}", Dice { count, ..initial }.display(), suffix))
            });
        }
    }
    for (singular, plural) in [("dart", "darts"), ("ray", "rays")] {
        if ![
            format!("one more {singular}"),
            format!("one additional {singular}"),
        ]
        .iter()
        .any(|phrase| increase.ends_with(phrase))
        {
            continue;
        }
        let count = base.split(['.', '!', '?']).find_map(|sentence| {
            let tokens = super::words(sentence);
            tokens.iter().enumerate().find_map(|(index, word)| {
                if *word != plural {
                    return None;
                }
                positive(tokens.get(index.checked_sub(1)?)?).or_else(|| {
                    // An adjective can separate the count from the projectile noun.
                    positive(tokens.get(index.checked_sub(2)?)?)
                })
            })
        })?;
        // A separate roll or point of impact for each projectile remains separate in the preview.
        let (dice, suffix) = base_roll(base, "Damage", casting_modifier)?;
        return at_slots(spell_level, "Damage", |extra| {
            Some(format!(
                "{} {plural} · {}{suffix} per {singular}",
                count.checked_add(extra / every)?,
                dice.display()
            ))
        });
    }
    None
}

/// The amount between a verb and "hit points", such as "restoring 70 hit points".
fn amount_after(text: &str, verbs: &[&str], noun: &str) -> Option<Amount> {
    verbs.iter().find_map(|verb| {
        text.match_indices(verb)
            .find_map(|(at, _)| Amount::parse(text[at + verb.len()..].split_once(noun)?.0))
    })
}

const HEALING_VERBS: [&str; 4] = [" regain ", " regains ", " restoring ", " restores "];

/// True when a lowercase description heals an amount it writes out, such as Heal's 70.
pub(super) fn written_healing(text: &str) -> bool {
    text.contains("regains all its hit points")
        || amount_after(text, &HEALING_VERBS, " hit points").is_some()
        || amount_after(text, &[" restore up to "], " hit points").is_some()
}

/// Healing or temporary hit points written out in the text, without a spellcasting modifier.
fn written_amount(text: &str, spell_level: u8) -> Option<SpellPreview> {
    let (base, upcast) = upcast_split(text).map_or((text, None), |(base, up)| (base, Some(up)));
    if base.contains("regains all its hit points") {
        return at_slots(spell_level, "Healing", |_| Some("full".into()));
    }
    if let Some(shared) = amount_after(base, &[" restore up to "], " hit points") {
        return at_slots(spell_level, "Healing", |_| {
            Some(format!("up to {}", shared.display()))
        });
    }
    let (label, amount) = amount_after(base, &HEALING_VERBS, " hit points")
        .map(|amount| ("Healing", amount))
        .or_else(|| {
            amount_after(base, &["you gain "], " temporary hit points")
                .filter(|amount| amount.dice.is_some())
                .map(|amount| ("Temporary HP", amount))
        })?;
    let Some(upcast) = upcast else {
        return at_slots(spell_level, label, |_| Some(amount.display()));
    };
    let step = upcast_step(upcast).filter(|(_, floor)| *floor == spell_level);
    step.and_then(|(increase, _)| {
        let step = match label {
            "Healing" => increase.rsplit_once("healing increases by ")?.1,
            _ => increase
                .rsplit_once("you gain ")?
                .1
                .strip_suffix(" additional temporary hit points")?,
        };
        let step = Amount::parse(step)?;
        at_slots(spell_level, label, |extra| {
            Some(amount.plus(step, extra)?.display())
        })
    })
    // The base amount still shows when the higher-slot text can't be read.
    .or_else(|| {
        Some(SpellPreview {
            label,
            roll: amount.display(),
            slots: Vec::new(),
        })
    })
}

/// R112: a roll with two damage types, such as "2d8 bludgeoning + 4d6 cold" for Ice Storm.
/// Upcasting adds dice to the part the "At Higher Levels" text names first.
fn two_parts(text: &str, spell_level: u8) -> Option<SpellPreview> {
    let base_text = upcast_split(text).map_or(text, |(base, _)| base);
    let [(a, a_type), (b, b_type)] = super::spell_options::damage_parts(base_text)?;
    let (a, b) = (Dice::parse(&a)?, Dice::parse(&b)?);
    let render = |a: Dice, b: Dice| format!("{} {a_type} + {} {b_type}", a.display(), b.display());
    let upcast = || {
        let (increase, floor) = upcast_step(upcast_split(text)?.1)?;
        if floor != spell_level {
            return None;
        }
        // "The Fire damage and the Radiant damage increase by 1d6" grows both parts.
        if let Some((named, delta)) = increase.rsplit_once(" increase by ") {
            let delta = Dice::parse(delta.trim())?;
            if !named.contains(a_type)
                || !named.contains(b_type)
                || delta.sides != a.sides
                || delta.sides != b.sides
            {
                return None;
            }
            return at_slots(spell_level, "Damage", |extra| {
                let grow = |part: Dice| {
                    let count = part.count.checked_add(delta.count.checked_mul(extra)?)?;
                    Some(Dice { count, ..part })
                };
                Some(render(grow(a)?, grow(b)?))
            });
        }
        let (named, delta) = increase.rsplit_once("increases by ")?;
        let delta = Dice::parse(delta.trim())?;
        let first_named = |kind: &str| named.find(kind).unwrap_or(usize::MAX);
        let grow_a = if first_named(a_type) == first_named(b_type) {
            delta.sides == a.sides
        } else {
            first_named(a_type) < first_named(b_type)
        };
        let grown = if grow_a { a } else { b };
        if grown.sides != delta.sides {
            return None;
        }
        at_slots(spell_level, "Damage", |extra| {
            let count = grown.count.checked_add(delta.count.checked_mul(extra)?)?;
            let grown = Dice { count, ..grown };
            Some(if grow_a {
                render(grown, b)
            } else {
                render(a, grown)
            })
        })
    };
    Some(upcast().unwrap_or_else(|| SpellPreview {
        label: "Damage",
        roll: render(a, b),
        slots: Vec::new(),
    }))
}

/// The description before and after its higher-slot heading, in 2014 or 2024 wording.
pub(super) fn upcast_split(text: &str) -> Option<(&str, &str)> {
    ["at higher levels", "using a higher-level spell slot"]
        .into_iter()
        .find_map(|heading| text.split_once(heading))
}

/// "... increases by 1d6 for each slot level above 3rd" (or "spell slot level above 3").
pub(super) fn upcast_step(upcast: &str) -> Option<(&str, u8)> {
    let (increase, floor) = [
        " for each slot level above ",
        " for each spell slot level above ",
        " for every slot level above ",
    ]
    .into_iter()
    .find_map(|step| upcast.split_once(step))?;
    let floor = floor
        .split_whitespace()
        .next()?
        .trim_end_matches(|ch: char| !ch.is_ascii_alphanumeric());
    Some((increase, ordinal(floor).or_else(|| floor.parse().ok())?))
}

/// True when a higher slot changes the spell's damage, so the base dice are wrong above it.
pub(super) fn upcasts_damage(text: &str) -> bool {
    let text = text
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase();
    upcast_split(&text).is_some_and(|(_, upcast)| upcast.contains("damage"))
}

fn at_slots(
    base: u8,
    label: &'static str,
    render: impl Fn(u16) -> Option<String>,
) -> Option<SpellPreview> {
    let roll = render(0)?;
    let mut slots = vec![String::new(); usize::from(base - 1)];
    for slot in base..=9 {
        slots.push(format!("{label}: {}", render(u16::from(slot - base))?));
    }
    Some(SpellPreview { label, roll, slots })
}

fn cantrip_damage(text: &str, level: u32) -> Option<String> {
    let clause = text.split(['.', '!', '?']).map(str::trim).find(|clause| {
        [
            "this spell’s damage increases by ",
            "this spell's damage increases by ",
            "the spell’s damage increases by ",
            "the spell's damage increases by ",
            "the damage increases by ",
        ]
        .iter()
        .any(|prefix| clause.starts_with(prefix))
    })?;
    let amounts: Vec<_> = tier_rolls(clause)?
        .into_iter()
        .map(|dice| {
            dice.split(" or ")
                .map(Dice::parse)
                .collect::<Option<Vec<_>>>()
        })
        .collect::<Option<_>>()?;
    let step = clause
        .split_once("increases by ")?
        .1
        .split_once(" when you reach")?
        .0;
    let first = &amounts[0];
    let mut base = Vec::new();
    for (index, dice) in first.iter().enumerate() {
        let growth = if step == "one die" {
            1
        } else {
            let growth = Dice::parse(step)?;
            if first.len() != 1 || growth.sides != dice.sides {
                return None;
            }
            growth.count
        };
        let count = dice.count.checked_sub(growth)?;
        if count == 0
            || amounts.iter().enumerate().any(|(tier, values)| {
                values.len() != first.len()
                    || values.get(index).is_none_or(|next| {
                        next.sides != dice.sides
                            || Some(next.count)
                                != count.checked_add(growth.saturating_mul(tier as u16 + 1))
                    })
            })
        {
            return None;
        }
        base.push(Dice { count, ..*dice });
    }
    let tier = tier(level);
    let picks = if tier == 0 { &base } else { &amounts[tier - 1] };
    let damage_type = base_roll(text.split(clause).next()?, "Damage", None)
        .filter(|(roll, _)| base.len() == 1 && *roll == base[0])
        .map(|(_, suffix)| suffix)
        .unwrap_or_default();
    Some(format!(
        "{}{damage_type}",
        picks
            .iter()
            .map(|roll| roll.display())
            .collect::<Vec<_>>()
            .join(" or ")
    ))
}

/// How many of the cantrip upgrades at levels 5, 11 and 17 this character has.
fn tier(level: u32) -> usize {
    [5, 11, 17]
        .into_iter()
        .filter(|threshold| level >= *threshold)
        .count()
}

/// The rolls a cantrip lists for levels 5, 11 and 17. 2014 says "5th level (2d6), 11th level
/// (...)"; 2024 says "levels 5 (2d6), 11 (...)".
fn tier_rolls(clause: &str) -> Option<Vec<&str>> {
    [
        ["5th level (", "levels 5 ("],
        ["11th level (", ", 11 ("],
        ["17th level (", " 17 ("],
    ]
    .into_iter()
    .map(|patterns| {
        let (_, tail) = patterns
            .iter()
            .find_map(|pattern| clause.split_once(pattern))?;
        Some(tail.split_once(')')?.0)
    })
    .collect()
}

/// Shillelagh replaces the weapon's die: a d8 in 2014, growing with the character in 2024.
fn weapon_die(text: &str, level: u32) -> Option<String> {
    let (_, tail) = text.split_once("damage die becomes a ")?;
    let first = tail.split(|ch: char| !ch.is_ascii_alphanumeric()).next()?;
    let die = match (
        tail.split_once("damage die changes when you reach "),
        tier(level),
    ) {
        (Some((_, upgrades)), 1..) => tier_rolls(upgrades)?[tier(level) - 1],
        _ => first,
    };
    let dice = Dice::parse(die).or_else(|| Dice::parse(&format!("1{die}")))?;
    let noun = if dice.count == 1 { "die" } else { "dice" };
    Some(format!("{} weapon {noun}", dice.display()))
}

/// 2024 True Strike adds dice to the weapon's own damage from level 5.
fn extra_weapon_damage(text: &str, level: u32) -> Option<String> {
    let (_, tail) = text.split_once("the attack deals extra ")?;
    let (damage_type, upgrades) = tail.split_once(" damage when you reach ")?;
    let rolls = tier_rolls(upgrades)?;
    let Some(index) = tier(level).checked_sub(1) else {
        return Some(String::new());
    };
    Some(format!(
        "+{} {damage_type}",
        Dice::parse(rolls[index])?.display()
    ))
}

fn beams(text: &str, level: u32) -> Option<String> {
    let says = |phrase: &str| text.contains(phrase);
    let tiers = [
        ("two", "5th", 5),
        ("three", "11th", 11),
        ("four", "17th", 17),
    ]
    .into_iter()
    .all(|(count, nth, level)| {
        says(&format!("{count} beams at {nth} level"))
            || says(&format!("{count} beams at level {level}"))
    });
    if !tiers || !says("separate attack roll for each beam") {
        return None;
    }
    let count = 1 + tier(level);
    let (dice, suffix) = base_roll(text, "Damage", None)?;
    if count == 1 {
        Some(format!("{}{suffix} per beam", dice.display()))
    } else {
        Some(format!(
            "{count} beams · {}{suffix} per beam",
            dice.display()
        ))
    }
}

fn base_roll(text: &str, label: &str, modifier: Option<i32>) -> Option<(Dice, String)> {
    let mut result: Option<(Dice, String)> = None;
    for sentence in text.split(['.', '!', '?']).filter(|sentence| {
        if label == "Healing" {
            sentence.contains("hit points equal to") || sentence.contains("hit points by")
        } else {
            sentence.contains("damage")
        }
    }) {
        let words: Vec<_> = sentence.split_whitespace().collect();
        for (index, word) in words.iter().enumerate() {
            let Some(dice) = Dice::parse(word.trim_matches(|ch: char| !ch.is_ascii_alphanumeric()))
            else {
                continue;
            };
            let rest = words[index + 1..].join(" ");
            let (modifier_text, tail) = if let Some(tail) =
                ["+", "plus"].into_iter().find_map(|sign| {
                    rest.strip_prefix(sign)?
                        .strip_prefix(" your spellcasting ability modifier")
                }) {
                (
                    modifier.map_or_else(|| " + spellcasting modifier".into(), signed),
                    tail,
                )
            } else if let Some((sign, more)) = rest.split_once(' ')
                && matches!(sign, "+" | "-")
            {
                let (amount, tail) = more.split_once(' ').unwrap_or((more, ""));
                let value = amount.parse::<i32>().ok()?;
                (signed(if sign == "-" { -value } else { value }), tail)
            } else {
                (String::new(), rest.as_str())
            };
            let damage_type = if label == "Damage" {
                let after = super::words(tail);
                if after.first() == Some(&"damage") {
                    ""
                } else if after.get(1) == Some(&"damage") {
                    after[0]
                } else if let [.., kind, "damage", "equal", "to"] = &words[..index]
                    && super::spell_options::DAMAGE_TYPES.contains(kind)
                {
                    // Spiritual Weapon: "takes force damage equal to 1d8 plus your ...".
                    kind
                } else {
                    continue;
                }
            } else {
                ""
            };
            // Spirit Guardians: "3d8 radiant damage (if ...) or 3d8 necrotic damage (if ...)".
            if let Some((other, suffix)) = &mut result
                && *other == dice
                && !damage_type.is_empty()
                && index > 0
                && words[index - 1] == "or"
                && suffix.starts_with(&modifier_text)
            {
                if !suffix.ends_with(damage_type) {
                    write!(suffix, " or {damage_type}").unwrap();
                }
                continue;
            }
            let suffix = if damage_type.is_empty() {
                modifier_text
            } else {
                format!("{modifier_text} {damage_type}")
            };
            let candidate = (dice, suffix);
            if result.as_ref().is_some_and(|other| other != &candidate) {
                return None;
            }
            result = Some(candidate);
        }
    }
    result
}

fn signed(value: i32) -> String {
    match value {
        0 => String::new(),
        value if value > 0 => format!(" + {value}"),
        value => format!(" − {}", value.unsigned_abs()),
    }
}

pub(super) fn ordinal(word: &str) -> Option<u8> {
    ["st", "nd", "rd", "th"]
        .into_iter()
        .find_map(|suffix| word.strip_suffix(suffix))?
        .parse()
        .ok()
}

fn positive(word: &str) -> Option<u16> {
    let number = match word {
        "one" => 1,
        "two" => 2,
        "three" => 3,
        "four" => 4,
        "five" => 5,
        word => word.parse().ok()?,
    };
    (number > 0).then_some(number)
}

#[cfg(test)]
mod tests {
    use super::preview;

    #[test]
    fn two_damage_types_preview_both_parts_and_upcast_the_named_one() {
        let ice = "A hail of rock-hard ice pounds to the ground in a 20-foot-radius, 40-foot-high cylinder centered on a point within range. Each creature in the cylinder must make a Dexterity saving throw. A creature takes 2d8 bludgeoning damage and 4d6 cold damage on a failed save, or half as much damage on a successful one. At Higher Levels. When you cast this spell using a spell slot of 5th level or higher, the bludgeoning damage increases by 1d8 for each slot level above 4th.";
        let shown = preview(ice, Some(4), Some(9), None).unwrap();
        assert_eq!(shown.roll, "2d8 bludgeoning + 4d6 cold");
        assert_eq!(shown.slots[4], "Damage: 3d8 bludgeoning + 4d6 cold");
        let flame = "A vertical column of divine fire roars down from the heavens in a location you specify. Each creature in a 10-foot-radius, 40-foot-high cylinder centered on a point within range must make a Dexterity saving throw. A creature takes 4d6 fire damage and 4d6 radiant damage on a failed save, or half as much damage on a successful one. At Higher Levels. When you cast this spell using a spell slot of 6th level or higher, the fire damage or the radiant damage (your choice) increases by 1d6 for each slot level above 5th.";
        let shown = preview(flame, Some(5), Some(9), None).unwrap();
        assert_eq!(shown.roll, "4d6 fire + 4d6 radiant");
        assert_eq!(shown.slots[6], "Damage: 6d6 fire + 4d6 radiant");
        // A choice between types stays one roll.
        let guardians = "On a failed save, the creature takes 3d8 radiant damage (if you are good or neutral) or 3d8 necrotic damage (if you are evil). At Higher Levels. When you cast this spell using a spell slot of 4th level or higher, the damage increases by 1d8 for each slot level above 3rd.";
        assert!(
            preview(guardians, Some(3), Some(9), None)
                .is_none_or(|shown| !shown.roll.contains('+'))
        );
    }

    #[test]
    fn every_bundled_damage_cantrip_scales() {
        let rules: serde_json::Value =
            serde_json::from_str(include_str!("../../content/rules/srd-rules.json")).unwrap();
        let mut read = 0;
        let mut unread = Vec::new();
        for entry in rules["entries"].as_array().unwrap() {
            if entry["kind"] != "spell" || !entry["sub"].as_str().unwrap_or("").contains("cantrip")
            {
                continue;
            }
            let mut tag = false;
            let text: String = entry["html"]
                .as_str()
                .unwrap()
                .chars()
                .filter(|&ch| {
                    let inside = tag || ch == '<';
                    tag = inside && ch != '>';
                    !inside
                })
                .collect();
            let lower = text.to_ascii_lowercase();
            if !lower.contains("damage")
                || !lower.contains("when you reach") && !lower.contains("beams at")
                // These change a weapon's damage; `weapon_cantrips_show_this_level` reads them.
                || lower.contains("weapon")
            {
                continue;
            }
            match preview(&text, Some(0), Some(11), Some(3)) {
                Some(shown) => {
                    assert!(
                        shown.roll.starts_with('3'),
                        "{}: {}",
                        entry["id"],
                        shown.roll
                    );
                    read += 1;
                }
                None => unread.push(entry["id"].as_str().unwrap().to_owned()),
            }
        }
        assert!(read >= 20, "{read}");
        assert!(unread.is_empty(), "{unread:?}");
    }

    /// The bundled description of a spell, as plain text.
    fn bundled(id: &str) -> String {
        let rules: serde_json::Value =
            serde_json::from_str(include_str!("../../content/rules/srd-rules.json")).unwrap();
        let entries = rules["entries"].as_array().unwrap();
        let entry = entries.iter().find(|entry| entry["id"] == id).unwrap();
        let html = entry["html"].as_str().unwrap();
        html.split('<')
            .map(|part| part.split_once('>').map_or(part, |(_, text)| text))
            .collect::<Vec<_>>()
            .join(" ")
    }

    #[test]
    fn weapon_cantrips_show_this_level() {
        let rolls = |id: &str| {
            [1, 5, 11, 17].map(|level| {
                preview(&bundled(id), Some(0), Some(level), Some(3)).map(|shown| shown.roll)
            })
        };
        let shown = |rolls: [&str; 4]| rolls.map(|roll| Some(roll.to_owned()));
        assert_eq!(
            rolls("srd-5.2.1:spell:shillelagh"),
            shown([
                "1d8 weapon die",
                "1d10 weapon die",
                "1d12 weapon die",
                "2d6 weapon dice"
            ])
        );
        assert_eq!(
            rolls("srd-5.1:spell:shillelagh"),
            shown(["1d8 weapon die"; 4])
        );
        // Below level 5 True Strike adds nothing, and says so with an empty roll.
        assert_eq!(
            rolls("srd-5.2.1:spell:true-strike"),
            shown(["", "+1d6 radiant", "+2d6 radiant", "+3d6 radiant"])
        );
        assert_eq!(rolls("srd-5.1:spell:true-strike"), [None, None, None, None]);
    }

    #[test]
    fn spiritual_weapon_and_spirit_guardians_read_their_base_roll() {
        let at = |id: &str, level: u8, slot: usize| {
            let shown = preview(&bundled(id), Some(level), Some(9), Some(3)).unwrap();
            (shown.roll, shown.slots[slot - 1].clone())
        };
        let pair = |roll: &str, slot: &str| (roll.to_owned(), format!("Damage: {slot}"));
        // 2014 adds a die for every two slot levels, 2024 for every one.
        for (slot, dice) in [(3, "1d8"), (4, "2d8"), (5, "2d8"), (6, "3d8")] {
            assert_eq!(
                at("srd-5.1:spell:spiritual-weapon", 2, slot),
                pair("1d8 + 3 force", &format!("{dice} + 3 force"))
            );
        }
        assert_eq!(
            at("srd-5.2.1:spell:spiritual-weapon", 2, 4),
            pair("1d8 + 3 force", "3d8 + 3 force")
        );
        for id in [
            "srd-5.1:spell:spirit-guardians",
            "srd-5.2.1:spell:spirit-guardians",
        ] {
            assert_eq!(
                at(id, 3, 5),
                pair("3d8 radiant or necrotic", "5d8 radiant or necrotic")
            );
        }
    }

    #[test]
    fn written_healing_and_temporary_hit_points_show_their_amount() {
        let at = |id: &str, level: u8, slot: usize| {
            let text = bundled(id);
            let shown = preview(&text, Some(level), Some(17), Some(5)).unwrap();
            let healing = super::written_healing(&text.to_ascii_lowercase().replace("  ", " "));
            (healing, shown.slots[slot - 1].clone())
        };
        for (id, level, slot, healing, shown) in [
            ("srd-5.1:spell:heal", 6, 6, true, "Healing: 70"),
            ("srd-5.2.1:spell:heal", 6, 6, true, "Healing: 70"),
            ("srd-5.1:spell:heal", 6, 8, true, "Healing: 90"),
            ("srd-5.2.1:spell:heal", 6, 8, true, "Healing: 90"),
            ("srd-5.1:spell:mass-heal", 9, 9, true, "Healing: up to 700"),
            (
                "srd-5.2.1:spell:mass-heal",
                9,
                9,
                true,
                "Healing: up to 700",
            ),
            (
                "srd-5.2.1:spell:prayer-of-healing",
                2,
                4,
                true,
                "Healing: 4d8",
            ),
            ("srd-5.1:spell:regenerate", 7, 7, true, "Healing: 4d8 + 15"),
            (
                "srd-5.2.1:spell:regenerate",
                7,
                9,
                true,
                "Healing: 4d8 + 15",
            ),
            (
                "srd-5.2.1:spell:power-word-heal",
                9,
                9,
                true,
                "Healing: full",
            ),
            (
                "srd-5.1:spell:false-life",
                1,
                3,
                false,
                "Temporary HP: 1d4 + 14",
            ),
            (
                "srd-5.2.1:spell:false-life",
                1,
                3,
                false,
                "Temporary HP: 2d4 + 14",
            ),
        ] {
            assert_eq!(at(id, level, slot), (healing, shown.to_owned()), "{id}");
        }
        for id in [
            "srd-5.1:spell:chill-touch",
            "srd-5.2.1:spell:chill-touch",
            "srd-5.1:spell:goodberry",
            "srd-5.2.1:spell:aura-of-life",
            "srd-5.2.1:spell:wish",
        ] {
            assert!(
                !super::written_healing(&bundled(id).to_ascii_lowercase()),
                "{id}"
            );
        }
    }

    /// Spells that mention saving throws without asking anyone for one, in either edition.
    #[test]
    fn only_spells_that_ask_for_a_save_read_one() {
        use super::super::spell_options::{asks_save, uses_stat_block};
        let rules: serde_json::Value =
            serde_json::from_str(include_str!("../../content/rules/srd-rules.json")).unwrap();
        let mut none: Vec<_> = rules["entries"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|entry| entry["kind"] == "spell")
            .map(|entry| entry["id"].as_str().unwrap())
            .filter(|id| {
                let text = bundled(id);
                let lower = text.to_ascii_lowercase();
                lower.contains("saving throw") && (!asks_save(&text) || uses_stat_block(&lower))
            })
            .filter_map(|id| id.rsplit(':').next())
            .collect();
        none.sort_unstable();
        none.dedup();
        assert_eq!(
            none,
            [
                "beacon-of-hope",
                "bless",
                "find-steed",
                "foresight",
                "gaseous-form",
                "giant-insect",
                "haste",
                "heroes-feast",
                "protection-from-evil-and-good",
                "protection-from-poison",
                "raise-dead",
                "resistance",
                "resurrection",
                "shapechange",
                "summon-dragon",
                "warding-bond",
                "wish"
            ]
        );
        assert!(asks_save(&bundled("srd-5.1:spell:bane")));
    }

    #[test]
    fn upcast_reads_2014_and_2024_wording() {
        let slot = |text: &str, level: u8, at: usize| {
            preview(text, Some(level), Some(9), Some(3)).unwrap().slots[at - 1].clone()
        };
        for text in [
            "A creature takes 8d6 Fire damage on a failed save. At Higher Levels. When you cast this spell using a spell slot of 4th level or higher, the damage increases by 1d6 for each slot level above 3rd.",
            "A creature takes 8d6 Fire damage on a failed save. Using a Higher-Level Spell Slot. The damage increases by 1d6 for each spell slot level above 3.",
        ] {
            assert_eq!(slot(text, 3, 3), "Damage: 8d6 fire");
            assert_eq!(slot(text, 3, 5), "Damage: 10d6 fire");
        }
        let cure = "A creature you touch regains a number of Hit Points equal to 2d8 plus your spellcasting ability modifier. Using a Higher-Level Spell Slot. The healing increases by 2d8 for each spell slot level above 1.";
        assert_eq!(slot(cure, 1, 2), "Healing: 4d8 + 3");
        let missile = "You create three glowing darts of magical force. A dart deals 1d4 + 1 Force damage to its target. Using a Higher-Level Spell Slot. The spell creates one more dart for each spell slot level above 1.";
        assert_eq!(
            slot(missile, 1, 2),
            "Damage: 4 darts · 1d4 + 1 force per dart"
        );
        let flame = "A creature takes 5d6 Fire damage and 5d6 Radiant damage on a failed save. Using a Higher-Level Spell Slot. The Fire damage and the Radiant damage increase by 1d6 for each spell slot level above 5.";
        assert_eq!(slot(flame, 5, 6), "Damage: 6d6 fire + 6d6 radiant");
        let ice = "A creature takes 2d10 Bludgeoning damage and 4d6 Cold damage on a failed save. Using a Higher-Level Spell Slot. The Bludgeoning damage increases by 1d10 for each spell slot level above 4.";
        assert_eq!(slot(ice, 4, 5), "Damage: 3d10 bludgeoning + 4d6 cold");
        // Scaling that isn't read gives no slots, and still marks the damage as changing.
        let arrow = "A target takes 4d4 Acid damage. Using a Higher-Level Spell Slot. The damage (both initial and later) increases by 1d4 for each spell slot level above 2.";
        assert!(preview(arrow, Some(2), Some(9), None).is_none());
        assert!(super::upcasts_damage(arrow));
    }
}

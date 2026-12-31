//! Extra damage a character may add once a weapon attack has hit (R166): slot-fuelled smites,
//! once-per-turn feature dice, and spells that wait for, or answer, a hit.

use crate::aurora::{ImportedCharacter, is_feature_kind};

use super::{description, feature_rules::RuleValues, plain_text, spell_options};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HitRider {
    /// The Aurora content ID, which the sheet uses to remember a once-per-turn use.
    pub key: String,
    pub name: String,
    pub count: u16,
    pub sides: u16,
    pub damage_type: String,
    pub cost: RiderCost,
    pub melee: bool,
    pub once_per_turn: bool,
    /// What the player still has to judge, such as the creature's type.
    pub note: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RiderCost {
    None,
    /// One spell slot. Each level above 1st adds a die, up to `most` dice.
    Slot {
        pact_only: bool,
        most: u16,
    },
}

pub(super) fn hit_riders(character: &ImportedCharacter) -> Vec<HitRider> {
    let mut riders: Vec<HitRider> = Vec::new();
    for entry in &character.build_elements {
        let name = entry
            .saved_name
            .as_deref()
            .or_else(|| entry.definition.as_ref()?.name.as_deref())
            .unwrap_or_default()
            .trim();
        // 2024's Divine Smite is a spell of the same name; its casting time marks it instead.
        let spell = entry.kind().map_or_else(
            || entry.content_id.contains("_SPELL_"),
            |kind| kind.eq_ignore_ascii_case("Spell"),
        );
        if spell
            || riders
                .iter()
                .any(|rider| rider.name.eq_ignore_ascii_case(name))
        {
            continue;
        }
        let slot_smite = |count, damage_type: &str, cost, melee, note| HitRider {
            key: entry.content_id.clone(),
            name: name.to_owned(),
            count,
            sides: 8,
            damage_type: damage_type.to_owned(),
            cost,
            melee,
            once_per_turn: !melee,
            note,
        };
        if name.eq_ignore_ascii_case("Divine Smite") {
            let cost = RiderCost::Slot {
                pact_only: false,
                most: 5,
            };
            let note = "+1d8 against undead or fiends";
            riders.push(slot_smite(2, "radiant", cost, true, note));
        } else if name.eq_ignore_ascii_case("Eldritch Smite") {
            let cost = RiderCost::Slot {
                pact_only: true,
                most: 6,
            };
            let note = "you can knock a Huge or smaller target prone";
            riders.push(slot_smite(2, "force", cost, false, note));
        } else if entry.kind().is_some_and(is_feature_kind)
            && !name.eq_ignore_ascii_case("Sneak Attack")
        {
            let definition = entry.definition.as_ref();
            let rules = RuleValues::new(character, &entry.content_id, definition);
            let text = plain_text(&description(character, &entry.content_id, definition));
            let level = rules.class_level().or(character.level).unwrap_or(1);
            if let Some((count, sides, damage_type)) =
                once_per_turn_dice(&rules.interpolate(&text), level)
            {
                riders.push(HitRider {
                    key: entry.content_id.clone(),
                    name: name.to_owned(),
                    count,
                    sides,
                    damage_type,
                    cost: RiderCost::None,
                    melee: false,
                    once_per_turn: true,
                    note: "",
                });
            }
        }
    }
    riders
}

fn dice(word: &str) -> Option<(u16, u16)> {
    let word = word.trim_matches(|ch: char| !ch.is_ascii_alphanumeric());
    let (count, sides) = word.split_once('d')?;
    let (count, sides) = (count.parse().ok()?, sides.parse().ok()?);
    (count > 0 && sides > 1).then_some((count, sides))
}

/// "an extra 1d8 radiant damage": the dice, and the words up to "damage".
fn extra_dice(text: &str) -> Option<(u16, u16, String)> {
    let tokens: Vec<_> = text.split_whitespace().collect();
    tokens.iter().enumerate().find_map(|(index, word)| {
        let (count, sides) = dice(word)?;
        if tokens.get(index.checked_sub(1)?) != Some(&"extra") {
            return None;
        }
        let rest = &tokens[index + 1..];
        let end = rest
            .iter()
            .take(5)
            .position(|word| word.starts_with("damage"))?;
        Some((count, sides, rest[..end].join(" ")))
    })
}

/// Divine Strike, Colossus Slayer and the like: free extra dice on one hit each turn. Text that
/// spends something, or that lists several options, is left to the feature's own card.
fn once_per_turn_dice(text: &str, level: u32) -> Option<(u16, u16, String)> {
    let text = text
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase();
    let (_, tail) = text.split_once("when you hit ")?;
    if !["once on each of your turns", "once per turn"]
        .iter()
        .any(|phrase| text.contains(phrase))
        || [
            "expend",
            "spend",
            "following option",
            "options of your choice",
        ]
        .iter()
        .any(|phrase| text.contains(phrase))
    {
        return None;
    }
    let (mut count, mut sides, kind) = extra_dice(tail)?;
    // "When you reach 14th level, the extra damage increases to 2d8."
    for (at, _) in tail.match_indices("level") {
        let words: Vec<_> = tail[..at].split_whitespace().collect();
        let after: Vec<_> = tail[at..].split_whitespace().collect();
        let needed = words.last().and_then(|word| {
            word.trim_end_matches(|ch: char| !ch.is_ascii_digit())
                .parse::<u32>()
                .ok()
        });
        if needed.is_some_and(|needed| level >= needed)
            && let Some(raised) = after.windows(3).take(8).find_map(|part| {
                (part[0].starts_with("increases") && part[1] == "to")
                    .then(|| dice(part[2]))
                    .flatten()
            })
        {
            (count, sides) = raised;
        }
    }
    Some((count, sides, kind))
}

/// How a spell joins a weapon hit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HitSpell {
    /// Cast right after the hit (2024), or cast earlier and waiting for the next hit (2014).
    pub after_hit: bool,
    pub reach: &'static str,
    pub damage: Option<String>,
}

impl HitSpell {
    pub(super) fn read(text: &str, time: Option<&str>) -> Option<Self> {
        let text = text
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_ascii_lowercase();
        let time = time.unwrap_or("").to_ascii_lowercase();
        let after_hit = ["after hitting", "after you hit"]
            .iter()
            .any(|phrase| time.contains(phrase));
        let (rule, tail) = if after_hit {
            (time.as_str(), text.as_str())
        } else {
            let (_, tail) = text.split_once("next time you hit ")?;
            (tail.split('.').next().unwrap_or(tail), tail)
        };
        let damage = extra_dice(tail).map(|(count, sides, kind)| {
            // Only a named type is worth repeating; "of the weapon's type" is not.
            if spell_options::DAMAGE_TYPES.contains(&kind.as_str()) {
                format!("{count}d{sides} {kind}")
            } else {
                format!("{count}d{sides}")
            }
        });
        let reach = if rule.contains("melee") {
            "melee"
        } else if rule.contains("ranged weapon") {
            "ranged"
        } else {
            ""
        };
        Some(Self {
            after_hit,
            reach,
            damage,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn once_per_turn_features_read_their_dice_at_this_level() {
        let strike = "Once on each of your turns when you hit a creature with a weapon attack, \
            you can cause the attack to deal an extra 1d8 radiant damage to the target. When you \
            reach 14th level, the extra damage increases to 2d8.";
        let read = |text, level| once_per_turn_dice(text, level);
        assert_eq!(read(strike, 8), Some((1, 8, "radiant".into())));
        assert_eq!(read(strike, 14), Some((2, 8, "radiant".into())));
        assert_eq!(
            read(
                "When you hit a creature with a weapon attack, the creature takes an extra 1d8 \
                 damage if it's below its hit point maximum. You can deal this extra damage only \
                 once per turn.",
                3
            ),
            Some((1, 8, String::new()))
        );
        for text in [
            "Once per turn when you hit a creature, you can expend a use to deal an extra 1d8 damage.",
            "Once per turn when you hit a creature, you can reroll one of the damage dice.",
            "When you hit a creature, it takes an extra 1d8 radiant damage.",
        ] {
            assert_eq!(read(text, 20), None, "{text}");
        }
    }

    #[test]
    fn spells_say_whether_they_follow_or_wait_for_a_hit() {
        let after = HitSpell::read(
            "The target takes an extra 2d8 Radiant damage from the attack.",
            Some(
                "Bonus Action, which you take immediately after hitting a target with a Melee \
                 weapon or an Unarmed Strike",
            ),
        )
        .unwrap();
        assert!(after.after_hit);
        assert_eq!(after.reach, "melee");
        assert_eq!(after.damage.as_deref(), Some("2d8 radiant"));

        let waiting = HitSpell::read(
            "The next time you hit a creature with a weapon attack before this spell ends, the \
             weapon gleams, and the attack deals an extra 2d6 radiant damage to the target.",
            Some("1 bonus action"),
        )
        .unwrap();
        assert!(!waiting.after_hit);
        assert_eq!(waiting.reach, "");
        assert_eq!(waiting.damage.as_deref(), Some("2d6 radiant"));

        assert_eq!(
            HitSpell::read(
                "You deal an extra 1d6 damage whenever you hit.",
                Some("1 bonus action")
            ),
            None
        );
    }
}

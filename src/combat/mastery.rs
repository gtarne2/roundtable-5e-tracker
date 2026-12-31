//! Weapon mastery, 2024 rules (R216): which property a character may use with an attack.

use crate::aurora::ImportedCharacter;

use super::{CombatOption, OptionKind, setter};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mastery {
    /// Lower case, as in the SRD data: "topple".
    pub property: &'static str,
    /// Topple's save DC, or the damage Graze deals on a miss.
    pub amount: Option<i32>,
}

const PROPERTIES: [&str; 8] = [
    "cleave", "graze", "nick", "push", "sap", "slow", "topple", "vex",
];

// The SRD 5.2.1 weapon table. Saved attacks often carry only a name.
const WEAPONS: [(&str, &str); 38] = [
    ("club", "slow"),
    ("dagger", "nick"),
    ("greatclub", "push"),
    ("handaxe", "vex"),
    ("javelin", "slow"),
    ("light hammer", "nick"),
    ("mace", "sap"),
    ("quarterstaff", "topple"),
    ("sickle", "nick"),
    ("spear", "sap"),
    ("dart", "vex"),
    ("light crossbow", "slow"),
    ("shortbow", "vex"),
    ("sling", "slow"),
    ("battleaxe", "topple"),
    ("flail", "sap"),
    ("glaive", "graze"),
    ("greataxe", "cleave"),
    ("greatsword", "graze"),
    ("halberd", "cleave"),
    ("lance", "topple"),
    ("longsword", "sap"),
    ("maul", "topple"),
    ("morningstar", "sap"),
    ("pike", "push"),
    ("rapier", "vex"),
    ("scimitar", "nick"),
    ("shortsword", "vex"),
    ("trident", "topple"),
    ("warhammer", "push"),
    ("war pick", "sap"),
    ("whip", "slow"),
    ("blowgun", "vex"),
    ("hand crossbow", "vex"),
    ("heavy crossbow", "push"),
    ("longbow", "slow"),
    ("musket", "slow"),
    ("pistol", "vex"),
];

/// The SRD weapon a name is about: "+1 Longsword" and "Crossbow, light" both count.
fn weapon_in(name: &str) -> Option<(&'static str, &'static str)> {
    let words: Vec<String> = name
        .split(|ch: char| !ch.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
        .collect();
    WEAPONS.into_iter().find(|(weapon, _)| {
        let parts: Vec<_> = weapon.split(' ').collect();
        words.windows(parts.len()).any(|found| {
            found.iter().zip(&parts).all(|(a, b)| a == b)
                || found.iter().zip(parts.iter().rev()).all(|(a, b)| a == b)
        })
    })
}

fn known(text: &str) -> Option<&'static str> {
    let text = text.trim().trim_end_matches('.');
    PROPERTIES
        .into_iter()
        .find(|property| text.eq_ignore_ascii_case(property))
}

/// Which weapon property each attack has, for a character with the Weapon Mastery feature.
/// Where the file names the weapons that were chosen, only those count.
pub(super) fn assign<'a>(
    character: &ImportedCharacter,
    options: impl Iterator<Item = &'a mut CombatOption>,
) {
    let names = || {
        character.build_elements.iter().filter_map(|entry| {
            entry
                .saved_name
                .as_deref()
                .or_else(|| entry.definition.as_ref()?.name.as_deref())
        })
    };
    let feature = |name: &str| name.trim().to_lowercase().starts_with("weapon mastery");
    if !names().any(feature) {
        return;
    }
    let chosen: Vec<_> = names()
        .filter(|name| name.to_lowercase().contains("mastery"))
        .filter_map(weapon_in)
        .collect();
    for option in options.filter(|option| option.kind == OptionKind::Attack) {
        let item = option
            .inventory
            .and_then(|listing| character.equipment.get(listing.index));
        let base = weapon_in(&option.name).or_else(|| weapon_in(item?.saved_name.as_deref()?));
        if !chosen.is_empty() && !base.is_some_and(|weapon| chosen.contains(&weapon)) {
            continue;
        }
        let Some(property) = setter(item.and_then(|item| item.definition.as_ref()), "mastery")
            .and_then(|value| known(&value))
            .or(base.map(|(_, property)| property))
        else {
            continue;
        };
        let amount = matches!(property, "topple" | "graze")
            .then(|| {
                let modifier = attack_modifier(character, option)?;
                Some(if property == "topple" {
                    8 + modifier + character.profile.rolls.proficiency_bonus?
                } else {
                    modifier.max(0)
                })
            })
            .flatten();
        option.mastery = Some(Mastery { property, amount });
    }
}

/// The ability modifier behind an attack bonus. A magic weapon can add up to 3 more, so an exact
/// match counts first: Strength, Dexterity, or the ability a pact weapon uses.
fn attack_modifier(character: &ImportedCharacter, option: &CombatOption) -> Option<i32> {
    let rolls = &character.profile.rolls;
    let text = &option
        .details
        .iter()
        .find(|detail| detail.label == "Attack roll")?
        .value;
    let bonus: i32 = text
        .trim_start_matches('+')
        .split(|ch: char| !ch.is_ascii_digit() && ch != '-')
        .next()?
        .parse()
        .ok()?;
    let left = bonus - rolls.proficiency_bonus?;
    let [strength, dexterity, _, mind @ ..] = character.profile.stats.modifiers;
    let physical = [strength, dexterity];
    let exact = physical.contains(&Some(left)) || mind.contains(&Some(left));
    if exact {
        return Some(left);
    }
    (1..=3)
        .map(|extra| left - extra)
        .find(|modifier| physical.contains(&Some(*modifier)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_table_matches_the_srd() {
        let data: serde_json::Value = serde_json::from_str(include_str!(
            "../../content/rules/upstream/srd-5.2.1/equipment/weapons.json"
        ))
        .unwrap();
        let listed = data["elements"].as_array().unwrap();
        assert_eq!(listed.len(), WEAPONS.len());
        for weapon in listed {
            let name = weapon["name"].as_str().unwrap();
            let found = weapon_in(name).unwrap();
            assert_eq!(found.0, name.to_lowercase());
            assert_eq!(Some(found.1), weapon["data"]["mastery"].as_str());
        }
    }

    #[test]
    fn names_are_read_as_people_write_them() {
        for (name, weapon) in [
            ("+1 Longsword", Some("longsword")),
            ("Crossbow, light", Some("light crossbow")),
            ("Warhammer (two hands)", Some("warhammer")),
            ("Unarmed Strike", None),
            ("Clubfoot Kick", None),
        ] {
            assert_eq!(weapon_in(name).map(|found| found.0), weapon, "{name}");
        }
    }
}

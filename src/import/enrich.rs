//! Foundry VTT writes links, rolls and references into its texts, such as "@UUID[…]{Prone}" or
//! "[[/damage 2d6 type=fire]]". This turns them into the words a reader would see.

use super::foundry::capital;
use crate::aurora::{ABILITIES, SKILLS};

const SKILL_KEYS: [&str; 18] = [
    "acr", "ani", "arc", "ath", "dec", "his", "ins", "itm", "inv", "med", "nat", "prc", "prf",
    "per", "rel", "slt", "ste", "sur",
];

/// `value` gives the text of an "@path"; `number` works out a formula without dice.
pub(super) fn clean(
    source: &str,
    value: &dyn Fn(&str) -> Option<String>,
    number: &dyn Fn(&str) -> Option<i64>,
) -> String {
    let mut text = source.replace("&amp;Reference[", "&Reference[");
    // From the last one back, so a roll inside another one's label is done first.
    while let Some(start) = text.rfind("[[") {
        let Some(length) = text[start..].find("]]") else {
            text.replace_range(start..start + 2, "");
            continue;
        };
        let inside = text[start + 2..start + length].to_owned();
        let after = start + length + 2;
        let (label, end) = label(&text, after);
        let shown = match inside.trim().strip_prefix('/') {
            Some(command) => match label {
                Some(label) => label,
                None => roll(command, &text[end..], value, number),
            },
            None => {
                let formula = inside.trim();
                let path = formula.strip_prefix("lookup").map(str::trim);
                let found = path
                    .and_then(|path| path.split_whitespace().next()?.strip_prefix('@'))
                    .and_then(value);
                found
                    .or_else(|| number(path.unwrap_or(formula)).map(|value| value.to_string()))
                    .or(label)
                    .unwrap_or_default()
            }
        };
        text.replace_range(start..end, &shown);
    }
    for marker in [
        "@UUID[",
        "@Compendium[",
        "@Item[",
        "@Actor[",
        "@JournalEntry[",
    ] {
        text = replace(text, marker, |_, label| label.unwrap_or_default());
    }
    text = replace(text, "@Embed[", |_, _| String::new());
    replace(text, "&Reference[", |inside, label| {
        label.unwrap_or_else(|| {
            let words: Vec<_> = inside
                .split_whitespace()
                .filter(|word| !word.starts_with("apply="))
                .map(|word| word.split_once('=').map_or(word, |(_, value)| value))
                .collect();
            let name = words.join(" ").trim_matches('"').to_owned();
            match name.to_ascii_lowercase().as_str() {
                "difficultterrain" => "Difficult Terrain".into(),
                "dimlight" => "Dim Light".into(),
                "brightlight" => "Bright Light".into(),
                _ => capital(&name),
            }
        })
    })
}

/// The "{label}" that directly follows, and where the text goes on.
fn label(text: &str, after: usize) -> (Option<String>, usize) {
    let Some(tail) = text[after..].strip_prefix('{') else {
        return (None, after);
    };
    match tail.find('}') {
        Some(end) => (Some(tail[..end].to_owned()), after + end + 2),
        None => (None, after),
    }
}

fn replace(
    mut text: String,
    marker: &str,
    shown: impl Fn(&str, Option<String>) -> String,
) -> String {
    let mut from = 0;
    while let Some(found) = text[from..].find(marker) {
        let start = from + found;
        let inside = start + marker.len();
        let Some(length) = text[inside..].find(']') else {
            break;
        };
        let (label, end) = label(&text, inside + length + 1);
        let new = shown(&text[inside..inside + length], label);
        text.replace_range(start..end, &new);
        from = start + new.len();
    }
    text
}

fn roll(
    command: &str,
    next: &str,
    value: &dyn Fn(&str) -> Option<String>,
    number: &dyn Fn(&str) -> Option<i64>,
) -> String {
    let (kind, rest) = command.split_once(' ').unwrap_or((command, ""));
    let mut formula = Vec::new();
    let mut words = Vec::new();
    let mut difficulty = None;
    for word in rest
        .split('#')
        .next()
        .unwrap_or_default()
        .split_whitespace()
    {
        match word.split_once('=') {
            Some(("dc", dc)) => difficulty = number(dc),
            Some(("type" | "ability" | "skill" | "tool", known)) => words.push(known),
            Some(("formula", known)) => formula.push(known),
            Some(_) => {}
            None => formula.push(word),
        }
    }
    // "[[/save dex 15]]" writes the DC without naming it.
    let difficulty = difficulty
        .or_else(|| formula.iter().find_map(|word| word.parse().ok()))
        .map_or(String::new(), |dc: i64| format!("DC {dc} "));
    let ability = |key: &str| {
        ABILITIES.into_iter().find(|name| {
            key.len() >= 3 && name.to_ascii_lowercase().starts_with(&key.to_lowercase())
        })
    };
    let follows = |word: &str| next.trim_start().starts_with(word);
    match kind {
        "save" | "concentration" => {
            let name = words
                .iter()
                .chain(&formula)
                .find_map(|word| ability(word))
                .unwrap_or("Constitution");
            let tail = if follows("sav") { "" } else { " saving throw" };
            format!("{difficulty}{name}{tail}")
        }
        "check" | "skill" | "tool" => {
            let all = || words.iter().chain(&formula);
            let skill = all().find_map(|word| {
                SKILL_KEYS.iter().position(|key| key == word).or_else(|| {
                    SKILLS
                        .iter()
                        .position(|(name, _)| name.eq_ignore_ascii_case(word))
                })
            });
            let base = all().find_map(|word| ability(word));
            let name = match (skill.map(|index| SKILLS[index]), base) {
                (Some((skill, own)), base) => {
                    format!("{} ({skill})", base.unwrap_or(ABILITIES[own]))
                }
                (None, Some(base)) => base.to_owned(),
                (None, None) => "ability".to_owned(),
            };
            let tail = if follows("check") { "" } else { " check" };
            format!("{difficulty}{name}{tail}")
        }
        "damage" | "heal" | "healing" => {
            let formula = formula
                .iter()
                .map(|word| {
                    word.strip_prefix('@')
                        .and_then(value)
                        .unwrap_or_else(|| (*word).to_owned())
                })
                .chain(words.iter().map(|word| (*word).to_owned()))
                .collect::<Vec<_>>()
                .join(" ");
            let tail = match kind {
                "damage" if follows("damage") => "",
                "damage" => " damage",
                _ if follows("Hit") || follows("hit") => "",
                _ => " Hit Points",
            };
            if formula.is_empty() {
                String::new()
            } else {
                format!("{formula}{tail}")
            }
        }
        "attack" => String::new(),
        "award" => rest.to_owned(),
        "item" => rest.split(" activity=").next().unwrap_or(rest).to_owned(),
        _ => formula.join(" ").replace("cs1", ""),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_and_rolls_become_readable_words() {
        let value = |path: &str| match path {
            "scale.rogue.sneak-attack" => Some("3d6".to_owned()),
            "item.level" => Some("3".to_owned()),
            _ => None,
        };
        let number = |text: &str| match text {
            "@attributes.spell.dc" => Some(15),
            "2 + @item.level" => Some(5),
            _ => None,
        };
        let clean = |text: &str| clean(text, &value, &number);
        for (source, shown) in [
            (
                "a @UUID[Compendium.x.y]{Longsword} here",
                "a Longsword here",
            ),
            ("@Embed[Compendium.x inline]", ""),
            ("is &amp;Reference[prone apply=false]", "is Prone"),
            ("&Reference[difficultterrain]{rough ground}", "rough ground"),
            (
                "takes [[/damage 2d4 type=fire]] damage",
                "takes 2d4 fire damage",
            ),
            ("takes [[/damage 2d4 fire]].", "takes 2d4 fire damage."),
            (
                "a [[/save ability=wis dc=@attributes.spell.dc]] saving throw",
                "a DC 15 Wisdom saving throw",
            ),
            ("a [[/save dex 12]]", "a DC 12 Dexterity saving throw"),
            (
                "a [[/check ability=int skill=arc]]",
                "a Intelligence (Arcana) check",
            ),
            (
                "[[/skill ath 10]] check",
                "DC 10 Strength (Athletics) check",
            ),
            ("extra [[lookup @scale.rogue.sneak-attack]]", "extra 3d6"),
            (
                "[[2 + @item.level]]{Level [[lookup @item.level]] darts}",
                "5",
            ),
            ("[[/r 1d20]]", "1d20"),
            ("broken [[/r 1d20", "broken /r 1d20"),
        ] {
            assert_eq!(clean(source), shown, "{source}");
        }
    }
}

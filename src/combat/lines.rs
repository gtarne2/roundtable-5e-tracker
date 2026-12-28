//! R261: one short line in our own words for things on the Character page, looked up by name.
//! `content/rules/lines.json` covers the free rules. A thing without a line shows only its name.

use std::{collections::HashMap, sync::OnceLock};

use serde::Deserialize;

const FREE: &str = include_str!("../../content/rules/lines.json");

#[derive(Debug, PartialEq, Eq, Deserialize)]
#[serde(from = "Written")]
pub struct Line {
    pub text: String,
    /// True for something that only matters in a fight, so the page leaves it out at first.
    pub combat: bool,
}

/// `"text"`, or `["text", "combat"]`.
#[derive(Deserialize)]
#[serde(untagged)]
enum Written {
    Plain(String),
    Marked(String, Mark),
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Mark {
    Combat,
}

impl From<Written> for Line {
    fn from(written: Written) -> Self {
        match written {
            Written::Plain(text) => Self {
                text,
                combat: false,
            },
            Written::Marked(text, Mark::Combat) => Self { text, combat: true },
        }
    }
}

/// Section, then name. A name can be narrowed to a class, an edition or both, such as
/// "Unarmored Defense [monk]" or "Rage [barbarian 2024]".
type Sections = HashMap<String, HashMap<String, Line>>;

#[derive(Deserialize)]
struct File {
    lines: Sections,
}

fn lines() -> &'static Sections {
    static LINES: OnceLock<Sections> = OnceLock::new();
    LINES.get_or_init(|| {
        let file: File = serde_json::from_str(FREE).expect("the bundled lines are valid");
        let keyed = |names: HashMap<String, Line>| {
            names
                .into_iter()
                .map(|(name, line)| (key(&name), line))
                .collect()
        };
        file.lines
            .into_iter()
            .map(|(section, names)| (section, keyed(names)))
            .collect()
    })
}

/// Lowercase letters, digits and the narrowing brackets, so apostrophes and spacing don't matter.
fn key(name: &str) -> String {
    name.chars()
        .filter(|ch| ch.is_alphanumeric() || matches!(ch, '[' | ']'))
        .flat_map(char::to_lowercase)
        .collect()
}

/// The line for `name` in the first of `sections` that has one. `classes` are the character's own,
/// for features that several classes share by name.
pub(super) fn find(
    sections: &[&str],
    name: &str,
    classes: &[String],
    edition: Option<&str>,
) -> Option<&'static Line> {
    // "Level 5: Uncanny Dodge", "Bardic Inspiration (d8)" and "Channel Divinity: Turn Undead".
    let plain = name
        .strip_prefix("Level ")
        .and_then(|rest| rest.split_once(": "))
        .map_or(name, |(_, rest)| rest);
    let short = plain.split(" (").next().unwrap_or(plain);
    let last = short.rsplit(": ").next().unwrap_or(short);
    let edition = edition.unwrap_or("");
    sections.iter().find_map(|section| {
        let names = lines().get(*section)?;
        [plain, short, last].into_iter().find_map(|name| {
            let name = key(name);
            let narrowed = classes
                .iter()
                .flat_map(|class| {
                    let class = key(class);
                    [
                        format!("{name}[{class}{edition}]"),
                        format!("{name}[{class}]"),
                    ]
                })
                .chain([format!("{name}[{edition}]"), name.clone()]);
            narrowed.into_iter().find_map(|key| names.get(&key))
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_are_found_by_class_edition_and_plain_name() {
        let monk = ["Monk".to_owned()];
        let barbarian = ["Barbarian".to_owned()];
        let text = |name: &str, classes: &[String]| {
            find(&["feature"], name, classes, Some("2014")).map(|line| line.text.as_str())
        };
        assert!(text("Unarmored Defense", &monk).unwrap().contains("Wisdom"));
        assert!(
            text("Unarmored Defense", &barbarian)
                .unwrap()
                .contains("Constitution")
        );
        assert_eq!(text("Level 7: Evasion", &monk), text("Evasion", &monk));
        assert!(text("Evasion", &monk).is_some());
        assert_eq!(text("A made-up feature", &monk), None);
    }

    #[test]
    fn every_line_is_short_and_plain() {
        for (section, names) in lines() {
            assert!(
                ["feature", "trait", "feat", "background", "spell", "item"]
                    .contains(&section.as_str())
            );
            for (name, line) in names {
                assert!(!line.text.trim().is_empty(), "{name}");
                assert!(line.text.chars().count() <= 90, "{name}: {}", line.text);
                assert!(!line.text.ends_with('.'), "{name}: {}", line.text);
            }
        }
    }
}

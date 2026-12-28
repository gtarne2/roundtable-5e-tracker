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
/// "Unarmored Defense [monk]" or "Rage [barbarian 2024]". A subclass counts as a class, because
/// several use one name for different things: "Bonus Proficiencies [College of Lore]".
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

/// The line for `name` in the first of `sections` that has one. `classes` are the character's own
/// classes and subclasses, for features that several share by name.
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

        // Another college's feature of the same name is another feature.
        let bard = |college: &str| ["Bard".to_owned(), college.to_owned()];
        assert!(text("Bonus Proficiencies", &bard("College of Lore")).is_some());
        assert_eq!(text("Bonus Proficiencies", &bard("College of Tests")), None);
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
                let stop = line.text.ends_with('.') && !line.text.ends_with(" ft.");
                assert!(!stop, "{name}: {}", line.text);
            }
        }
    }

    #[test]
    fn no_two_names_share_a_key() {
        let file: File = serde_json::from_str(FREE).unwrap();
        for (section, names) in file.lines {
            assert_eq!(names.len(), lines()[&section].len(), "{section}");
        }
    }

    /// Everything with rules text of its own in the free rules has a line. Headings, languages and
    /// score increases say it all in their names.
    #[test]
    fn the_free_rules_are_covered() {
        #[derive(Deserialize)]
        struct Rules {
            entries: Vec<Rule>,
        }
        #[derive(Deserialize)]
        struct Rule {
            kind: String,
            name: String,
            src: String,
            #[serde(default)]
            sub: String,
        }
        let rules: Rules = serde_json::from_str(crate::combat::html::RULES_DB).unwrap();
        let missing: Vec<_> = rules
            .entries
            .iter()
            .filter(|rule| {
                let sections: &[&str] = match rule.kind.as_str() {
                    "feature" => &["feature", "trait"],
                    "origin" => &["trait", "feat", "background"],
                    "spell" => &["spell"],
                    "magic-item" => &["item"],
                    _ => return false,
                };
                // "Barbarian feature · level 3", "Species trait", "Origin feat"
                let own_text = match rule.kind.as_str() {
                    "feature" => {
                        rule.sub.contains(" · level ") && !rule.name.ends_with(" Subclass")
                    }
                    "origin" => rule.sub.ends_with(" trait") || rule.sub.ends_with(" feat"),
                    _ => true,
                };
                // Class features also come as "Bard (College of Lore) feature · level 3".
                let source = rule.sub.split(" feature").next().unwrap();
                let (class, subclass) = source.split_once(" (").unwrap_or((source, ""));
                let classes = [class.to_owned(), subclass.trim_end_matches(')').to_owned()];
                let edition = if rule.src == "srd-5.1" {
                    "2014"
                } else {
                    "2024"
                };
                own_text
                    && !rule.name.starts_with("Ability Score I")
                    && find(sections, &rule.name, &classes, Some(edition)).is_none()
            })
            .map(|rule| format!("{} ({}, {})", rule.name, rule.sub, rule.src))
            .collect();
        assert!(missing.is_empty(), "{missing:#?}");
    }
}

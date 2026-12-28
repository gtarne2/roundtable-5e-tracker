//! R261: one short line in our own words for things on the Character page, looked up by name.
//! `content/rules/lines.json` covers the free rules, and `lines-books.json` the books listed in it.
//! A thing without a line shows only its name.

use std::{collections::HashMap, sync::OnceLock};

use serde::Deserialize;

const FREE: &str = include_str!("../../content/rules/lines.json");
/// Books that aren't free. Build with `--no-default-features` to leave the file out.
#[cfg(feature = "book-lines")]
const BOOKS: &str = include_str!("../../content/rules/lines-books.json");
#[cfg(not(feature = "book-lines"))]
const BOOKS: &str = r#"{"lines":{}}"#;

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
/// "Unarmored Defense [monk]" or "Rage [barbarian 2024]". A subclass or race counts as a class,
/// because several use one name for different things: "Bonus Proficiencies [College of Lore]".
type Sections = HashMap<String, HashMap<String, Line>>;

#[derive(Deserialize)]
struct File {
    /// The books the lines were written for. The free rules need none.
    #[serde(default)]
    books: Vec<String>,
    lines: Sections,
}

impl File {
    fn read(text: &str) -> Self {
        let mut file: Self = serde_json::from_str(text).expect("the bundled lines are valid");
        file.books = file.books.iter().map(|book| key(book)).collect();
        for names in file.lines.values_mut() {
            *names = names
                .drain()
                .map(|(name, line)| (key(&name), line))
                .collect();
        }
        file
    }

    fn line(&self, section: &str, key: &str) -> Option<&Line> {
        self.lines.get(section)?.get(key)
    }
}

fn free() -> &'static File {
    static FILE: OnceLock<File> = OnceLock::new();
    FILE.get_or_init(|| File::read(FREE))
}

fn books() -> &'static File {
    static FILE: OnceLock<File> = OnceLock::new();
    FILE.get_or_init(|| File::read(BOOKS))
}

/// Whether the book lines were written for this thing. A later book, a new edition or homebrew may
/// use the same name for something else. Without a book to go by, the character's edition decides.
fn in_books(book: Option<&str>, edition: Option<&str>) -> bool {
    match book {
        Some(book) => books().books.contains(&key(book)),
        None => edition != Some("2024"),
    }
}

/// Lowercase letters, digits and the narrowing brackets, so apostrophes and spacing don't matter.
fn key(name: &str) -> String {
    name.chars()
        .filter(|ch| ch.is_alphanumeric() || matches!(ch, '[' | ']'))
        .flat_map(char::to_lowercase)
        .collect()
}

/// The line for `name` in the first of `sections` that has one. `classes` are the character's own
/// classes, subclasses and races, for features that several share by name. `book` is where the
/// character file says the thing comes from.
pub(super) fn find(
    sections: &[&str],
    name: &str,
    classes: &[String],
    edition: Option<&str>,
    book: Option<&str>,
) -> Option<&'static Line> {
    // "Level 5: Uncanny Dodge", "Bardic Inspiration (d8)" and "Channel Divinity: Turn Undead".
    let plain = name
        .strip_prefix("Level ")
        .and_then(|rest| rest.split_once(": "))
        .map_or(name, |(_, rest)| rest);
    let short = plain.split(" (").next().unwrap_or(plain);
    let last = short.rsplit(": ").next().unwrap_or(short);
    let books = in_books(book, edition).then(books);
    let edition = edition.unwrap_or("");
    sections.iter().find_map(|section| {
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
            narrowed.into_iter().find_map(|key| {
                free()
                    .line(section, &key)
                    .or_else(|| books?.line(section, &key))
            })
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
            find(&["feature"], name, classes, Some("2014"), None).map(|line| line.text.as_str())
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

    #[cfg(feature = "book-lines")]
    #[test]
    fn a_book_line_shows_only_for_a_thing_from_that_book() {
        let text = |name: &str, classes: &[&str], edition: &str, book: Option<&str>| {
            let classes: Vec<_> = classes.iter().map(|&class| class.to_owned()).collect();
            find(
                &["feature", "trait", "feat"],
                name,
                &classes,
                Some(edition),
                book,
            )
            .map(|line| line.text.as_str())
        };
        let xanathar = Some("Xanathar’s Guide to Everything");
        assert!(text("Hex Warrior", &["Warlock"], "2014", xanathar).is_some());
        assert!(text("Hex Warrior", &["Warlock"], "2014", None).is_some());
        assert!(text("Hex Warrior", &["Warlock"], "2024", xanathar).is_some());
        assert_eq!(text("Hex Warrior", &["Warlock"], "2024", None), None);
        assert_eq!(
            text("Hex Warrior", &["Warlock"], "2014", Some("My Homebrew")),
            None
        );

        // Two subclasses, two races and two editions that use one name for different things.
        let death = |subclass| text("Touch of Death", &[subclass], "2014", None).unwrap();
        assert_ne!(death("Death Domain"), death("Way of the Long Death"));
        let breath = |race| text("Hold Breath", &[race], "2014", None).unwrap();
        assert_ne!(breath("Tortle"), breath("Lizardfolk"));
        assert_ne!(
            text("Alert", &[], "2014", None),
            text("Alert", &[], "2024", None)
        );
    }

    #[test]
    fn every_line_is_short_and_plain() {
        for (section, names) in free().lines.iter().chain(&books().lines) {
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
        for (text, keyed) in [(FREE, free()), (BOOKS, books())] {
            let file: File = serde_json::from_str(text).unwrap();
            for (section, names) in file.lines {
                assert_eq!(names.len(), keyed.lines[&section].len(), "{section}");
                for name in names.keys().filter(|_| text == BOOKS) {
                    assert!(
                        free().line(&section, &key(name)).is_none(),
                        "{name} is free"
                    );
                }
            }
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
                    && find(sections, &rule.name, &classes, Some(edition), Some("SRD")).is_none()
            })
            .map(|rule| format!("{} ({}, {})", rule.name, rule.sub, rule.src))
            .collect();
        assert!(missing.is_empty(), "{missing:#?}");
    }
}

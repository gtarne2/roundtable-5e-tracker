//! The free SRD rules the tracker already bundles, looked up by name. A character file from an
//! app often names a spell or an item without its text; the SRD fills that in where it can.

use std::{collections::HashMap, sync::OnceLock};

use serde::Deserialize;

use crate::combat::RULES_DB;

#[derive(Deserialize)]
struct Rules {
    entries: Vec<Entry>,
}

#[derive(Debug, Deserialize)]
pub(super) struct Entry {
    src: String,
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub sub: String,
    #[serde(default)]
    pub html: String,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    facts: Vec<(String, String)>,
    pub spell: Option<SpellFacts>,
}

#[derive(Debug, Deserialize)]
pub(super) struct SpellFacts {
    pub level: u8,
    pub school: String,
    pub concentration: bool,
    pub ritual: bool,
}

impl Entry {
    pub fn modern(&self) -> bool {
        self.src == "srd-5.2.1"
    }

    pub fn label(&self) -> &'static str {
        if self.modern() {
            "SRD 5.2.1 (2024 rules)"
        } else {
            "SRD 5.1 (2014 rules)"
        }
    }

    pub fn fact(&self, name: &str) -> Option<&str> {
        self.facts
            .iter()
            .find(|(label, _)| label == name)
            .map(|(_, value)| value.as_str())
    }
}

struct Library {
    entries: Vec<Entry>,
    names: HashMap<String, Vec<usize>>,
}

fn library() -> &'static Library {
    static LIBRARY: OnceLock<Library> = OnceLock::new();
    LIBRARY.get_or_init(|| {
        let entries = serde_json::from_str::<Rules>(RULES_DB)
            .expect("the bundled rules database is valid")
            .entries;
        let mut names = HashMap::<String, Vec<usize>>::new();
        for (index, entry) in entries.iter().enumerate() {
            names.entry(key(&entry.name)).or_default().push(index);
        }
        Library { entries, names }
    })
}

/// Lowercase letters and digits only, so apostrophes, commas and spacing never matter.
pub(super) fn key(name: &str) -> String {
    name.chars()
        .filter(|ch| ch.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// The entry with this name, from the wanted edition first and the other one next. `tag`
/// narrows a class feature to its own class.
fn find(name: &str, modern: bool, tag: Option<&str>, kinds: &[&str]) -> Option<&'static Entry> {
    let library = library();
    let found = library.names.get(&key(name))?;
    let named = || {
        found
            .iter()
            .map(|index| &library.entries[*index])
            .filter(|entry| {
                kinds.contains(&entry.kind.as_str())
                    && tag.is_none_or(|tag| entry.tags.iter().any(|value| value == tag))
            })
    };
    named()
        .find(|entry| entry.modern() == modern)
        .or_else(|| named().next())
}

pub(super) fn spell(name: &str, modern: bool) -> Option<&'static Entry> {
    find(name, modern, None, &["spell"])
}

pub(super) fn class_feature(name: &str, class: &str, modern: bool) -> Option<&'static Entry> {
    find(
        name,
        modern,
        Some(&class.to_ascii_lowercase()),
        &["feature"],
    )
}

pub(super) fn origin(name: &str, modern: bool) -> Option<&'static Entry> {
    find(name, modern, None, &["origin"])
}

/// An item by its name, then by the ways apps write the same thing: "Clothes, Fine",
/// "Longsword, +1", "+1 Longsword", "Potion of Healing (Greater)", "Arrows (20)", "Leather".
pub(super) fn item(name: &str, modern: bool) -> Option<&'static Entry> {
    const KINDS: [&str; 2] = ["magic-item", "item"];
    let base = without_bonus(name);
    let mut names = vec![name.to_owned(), base.clone()];
    if let Some((first, second)) = base.split_once(',') {
        names.push(format!("{} {}", second.trim(), first.trim()));
    }
    if let Some((first, _)) = base.split_once('(') {
        names.push(first.trim().to_owned());
    }
    names.push(format!("{base}s"));
    names.push(format!("{base} Armor"));
    if let Some(stem) = base.strip_suffix(" Armor") {
        names.push(stem.to_owned());
    }
    // The two editions name some things differently, so the wanted one gets every spelling first.
    let found = || {
        names
            .iter()
            .filter_map(|name| find(name, modern, None, &KINDS))
    };
    found()
        .find(|entry| entry.modern() == modern)
        .or_else(|| found().next())
}

/// "Longsword, +1" and "+1 Longsword" without the bonus.
pub(super) fn without_bonus(name: &str) -> String {
    let name = name.trim();
    let bonus = |text: &str| {
        text.strip_prefix('+')
            .is_some_and(|value| value.len() == 1 && value.as_bytes()[0].is_ascii_digit())
    };
    if let Some((head, tail)) = name.split_once(' ')
        && bonus(head)
    {
        return tail.trim().to_owned();
    }
    if let Some((head, tail)) = name.rsplit_once(' ')
        && bonus(tail)
    {
        return head.trim_end_matches([',', ' ']).to_owned();
    }
    name.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_match_the_way_other_apps_write_them() {
        assert_eq!(item("+1 Longsword", false).unwrap().name, "Longsword");
        assert_eq!(item("Longsword, +2", true).unwrap().name, "Longsword");
        assert_eq!(item("Leather Armor", false).unwrap().name, "Leather");
        assert_eq!(item("Leather", true).unwrap().name, "Leather Armor");
        assert_eq!(
            item("Potion of Healing", true).unwrap().name,
            "Potion of Healing"
        );
        assert!(item("Sword of a Thousand Made Up Truths", true).is_none());
    }

    #[test]
    fn the_wanted_edition_wins_and_the_other_one_fills_in() {
        assert!(spell("Fireball", true).unwrap().modern());
        assert!(!spell("Fireball", false).unwrap().modern());
        assert!(spell("Booming Blade", false).is_none());
        assert!(class_feature("Rage", "Barbarian", false).is_some());
        assert!(class_feature("Rage", "Wizard", false).is_none());
    }
}

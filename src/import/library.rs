//! The free SRD rules the tracker already bundles, looked up by name. A character file from an
//! app often names a spell or an item without its text; the SRD fills that in where it can.

use std::{collections::HashMap, sync::OnceLock};

use serde::Deserialize;

use super::{
    form::Trait,
    text::{element, paragraph},
};
use crate::{aurora::ContentNode, combat::RULES_DB};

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

    pub fn tagged(&self, tag: &str) -> bool {
        self.tags
            .iter()
            .any(|known| known.eq_ignore_ascii_case(tag))
    }

    pub fn tags(&self) -> &[String] {
        &self.tags
    }

    /// The line under a text that says which free rules it is from.
    pub fn credit(&self) -> ContentNode {
        let mut line = paragraph("");
        if let ContentNode::Element(line) = &mut line {
            let words = ContentNode::Text(format!("Text from the {}.", self.label()));
            line.children = vec![element("em", vec![words])];
        }
        line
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

pub(super) fn tool(name: &str) -> Option<&'static Entry> {
    find(name, true, None, &["item"]).filter(|entry| entry.modern())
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

/// Headings in the class tables that stand for a choice made elsewhere on the form.
const CHOICES: [&str; 15] = [
    "Primal Path",
    "Bard College",
    "Divine Domain",
    "Druid Circle",
    "Martial Archetype",
    "Monastic Tradition",
    "Sacred Oath",
    "Ranger Archetype",
    "Roguish Archetype",
    "Sorcerous Origin",
    "Otherworldly Patron",
    "Arcane Tradition",
    "Ability Score Improvement",
    "Epic Boon",
    "Dragon Ancestor",
];

/// Rules the SRD lists without a level, under the feature that brings them.
const TOGETHER: [(&str, &str, &[&str]); 4] = [
    ("monk", "Ki", &MONK),
    ("monk", "Monk’s Focus", &MONK),
    (
        "cleric",
        "Channel Divinity",
        &["Divine Spark", "Turn Undead"],
    ),
    (
        "paladin",
        "Tenets of Devotion",
        &[
            "Channel Divinity: Sacred Weapon",
            "Channel Divinity: Turn the Unholy",
        ],
    ),
];
const MONK: [&str; 3] = ["Flurry of Blows", "Patient Defense", "Step of the Wind"];

/// True for the ways people write a subclass: "Fiend" for "The Fiend" or "Fiend Patron",
/// "Devotion" for "Oath of Devotion", and the other edition's name for the same one.
fn same_subclass(typed: &str, known: &str, class: &str) -> bool {
    const FILLER: [&str; 17] = [
        "of",
        "the",
        "way",
        "warrior",
        "circle",
        "college",
        "oath",
        "path",
        "school",
        "domain",
        "patron",
        "sorcery",
        "bloodline",
        "origin",
        "tradition",
        "archetype",
        "subclass",
    ];
    let words = |name: &str| -> Vec<String> {
        let name = name.split('(').next().unwrap_or_default().to_lowercase();
        name.split(|ch: char| !ch.is_alphanumeric())
            .filter(|word| {
                !word.is_empty() && !FILLER.contains(word) && !word.eq_ignore_ascii_case(class)
            })
            .map(|word| if word == "evoker" { "evocation" } else { word }.to_owned())
            .collect()
    };
    let typed_words = words(typed);
    key(typed) == key(known) || !typed_words.is_empty() && typed_words == words(known)
}

/// The subclass of the free rules that was meant, if they have it.
pub(super) fn subclass(class: &str, typed: &str, modern: bool) -> Option<&'static str> {
    let names = names(modern);
    let (_, known) = names
        .classes
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(class))?;
    known
        .iter()
        .find(|known| same_subclass(typed, known, class))
        .copied()
}

/// Everything a class gives up to a level. The second value is true for the subclass's own.
pub(super) fn class_features(
    class: &str,
    subclass: Option<&str>,
    level: u32,
    modern: bool,
) -> Vec<(&'static Entry, bool)> {
    let tag = class.to_ascii_lowercase();
    let mut found: Vec<(&'static Entry, bool)> = Vec::new();
    let entries = library().entries.iter();
    for entry in entries.filter(|e| e.kind == "feature" && e.modern() == modern && e.tagged(&tag)) {
        // "Fighter (Champion) feature · level 3"
        let Some((owner, needed)) = entry.sub.split_once(" feature · level ") else {
            continue;
        };
        let from = owner
            .split_once('(')
            .map(|(_, name)| name.trim_end_matches(')'));
        let own =
            from.is_none_or(|from| subclass.is_some_and(|name| same_subclass(name, from, class)));
        let again = found.iter().any(|(known, _)| known.name == entry.name);
        if !own
            || again
            || needed.parse().map_or(true, |needed: u32| needed > level)
            || CHOICES.contains(&entry.name.as_str())
            || entry.name.ends_with(" Subclass")
        {
            continue;
        }
        found.push((entry, from.is_some()));
        for (owner, name, extra) in TOGETHER {
            if owner == tag && name == entry.name {
                let extra = extra
                    .iter()
                    .filter_map(|name| class_feature(name, class, modern));
                found.extend(
                    extra
                        .filter(|extra| extra.modern() == modern)
                        .map(|extra| (extra, from.is_some())),
                );
            }
        }
    }
    found
}

/// The traits of a species or race. A subrace or lineage brings those of the one it belongs to.
pub(super) fn ancestry(name: &str, modern: bool) -> Vec<Trait> {
    const HEADS: [&str; 2] = ["Race", "Species"];
    const BRANCHES: [&str; 2] = ["Subrace", "Species option"];
    let entries = &library().entries;
    let wanted = key(name);
    let within = |modern: bool| {
        entries.iter().position(|entry| {
            entry.kind == "origin"
                && entry.modern() == modern
                && key(&entry.name) == wanted
                && (HEADS.contains(&entry.sub.as_str()) || BRANCHES.contains(&entry.sub.as_str()))
        })
    };
    let Some(index) = within(modern).or_else(|| within(!modern)) else {
        return Vec::new();
    };
    // The database lists each one's traits right after it.
    let head = (0..=index)
        .rev()
        .find(|index| HEADS.contains(&entries[*index].sub.as_str()))
        .unwrap_or(index);
    let mut traits = Vec::new();
    let mut lines = |entry: &Entry| {
        // The 2014 text holds the traits: "<p><strong><em>Lucky.</em></strong> When you…</p>".
        for part in entry.html.split("<p><strong><em>").skip(1) {
            if let Some((name, text)) = part.split_once(".</em></strong>") {
                traits.push(Trait::new(name, &format!("<p>{}", text.trim()), entry));
            }
        }
    };
    if entries[head].sub == "Race" {
        lines(&entries[head]);
        if index != head {
            lines(&entries[index]);
        }
        return traits;
    }
    let mut size = Trait::new(&entries[head].name, &entries[head].html, &entries[head]);
    size.shown = false;
    traits.push(size);
    traits.extend(
        entries[head + 1..]
            .iter()
            .take_while(|entry| entry.sub.starts_with("Species "))
            .filter(|entry| entry.sub == "Species trait")
            .map(|entry| Trait::new(&entry.name, &entry.html, entry)),
    );
    if index != head {
        let entry = &entries[index];
        traits.push(Trait::new(&entry.name, &entry.html, entry));
    }
    traits
}

/// Names of one edition, for suggestions while typing.
#[derive(Default)]
pub(super) struct Names {
    /// Each class with its subclasses.
    pub classes: Vec<(&'static str, Vec<&'static str>)>,
    pub ancestries: Vec<&'static str>,
    pub backgrounds: Vec<&'static str>,
    pub weapons: Vec<&'static str>,
    pub items: Vec<&'static str>,
    /// Feats and the options a class picks from.
    pub features: Vec<&'static str>,
    pub spells: Vec<&'static Entry>,
}

pub(super) fn names(modern: bool) -> Names {
    let mut names = Names::default();
    let entries = || library().entries.iter().filter(|e| e.modern() == modern);
    for entry in entries() {
        let name = entry.name.as_str();
        match (entry.kind.as_str(), entry.sub.as_str()) {
            ("class", "Class") => names.classes.push((name, Vec::new())),
            ("spell", _) if entry.spell.is_some() => names.spells.push(entry),
            ("item", sub) if sub.ends_with("weapon") => names.weapons.push(name),
            ("item" | "magic-item", _) => names.items.push(name),
            ("origin", "Race" | "Species" | "Subrace" | "Species option") => {
                names.ancestries.push(name)
            }
            ("origin", "Background") => names.backgrounds.push(name),
            ("origin", sub) if sub.to_ascii_lowercase().ends_with("feat") => {
                names.features.push(name)
            }
            ("feature", sub) if !sub.contains(" · level ") => names.features.push(name),
            _ => {}
        }
    }
    for entry in entries().filter(|entry| entry.kind == "class") {
        if let Some(class) = entry.sub.strip_suffix(" subclass")
            && let Some((_, subclasses)) = names.classes.iter_mut().find(|(name, _)| *name == class)
        {
            subclasses.push(&entry.name);
        }
    }
    for list in [
        &mut names.ancestries,
        &mut names.weapons,
        &mut names.items,
        &mut names.features,
    ] {
        list.sort_unstable();
        list.dedup();
    }
    names.classes.sort_unstable();
    names
        .spells
        .sort_by_key(|entry| (entry.spell.as_ref().map(|facts| facts.level), &entry.name));
    names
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

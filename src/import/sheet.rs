//! One neutral character that every supported app's file is read into, and the step that turns
//! it into the `ImportedCharacter` the rest of the tracker already works with.

use std::{
    collections::{BTreeMap, BTreeSet},
    path::PathBuf,
};

use super::{
    library, numbers,
    text::{element, paragraph, plain, plain_element, squeeze, summary},
};
use crate::aurora::{
    ABILITIES, AuroraCurrency, CharacterProfile, ContentDefinition, ContentElement, ContentNode,
    ImportedAttack, ImportedCharacter, ImportedReference, InventoryEntry, KeyStats, ProfileField,
    ProfileSection, RollBonuses, RollModifier, RollProficiency, SKILLS, SpellSlots,
    SpellcastingStats, ToolProficiency,
};

#[derive(Debug, Default)]
pub(super) struct Sheet {
    /// The file's name, shown as the source of its definitions.
    pub file: String,
    pub name: String,
    /// True when the character uses the 2024 rules.
    pub modern: bool,
    pub classes: Vec<Class>,
    pub race: Option<String>,
    pub background: Option<String>,
    pub scores: [Option<i32>; 6],
    /// Only for a file that prints a modifier without its score.
    pub modifiers: [Option<i32>; 6],
    pub proficiency: Option<i32>,
    pub saves: [Check; 6],
    pub skills: [Check; 18],
    /// Half proficiency on other ability checks, such as Jack of All Trades.
    pub general_training: RollProficiency,
    pub initiative: Option<i32>,
    pub armor_class: Option<i32>,
    pub max_hp: Option<i32>,
    pub speed: Option<String>,
    /// Perception, Investigation and Insight.
    pub passive: [Option<i32>; 3],
    pub senses: Vec<String>,
    pub languages: Vec<String>,
    pub tools: Vec<(String, RollProficiency)>,
    pub attacks: Vec<Attack>,
    pub items: Vec<Item>,
    pub spells: Vec<Spell>,
    pub features: Vec<Feature>,
    /// `None` works the slots out from the classes.
    pub slots: Option<SpellSlots>,
    pub casting: Vec<Caster>,
    /// Copper, silver, electrum, gold and platinum.
    pub coins: [u32; 5],
    pub fields: Vec<(ProfileSection, &'static str, String)>,
}

#[derive(Debug, Default, Clone)]
pub(super) struct Class {
    pub name: String,
    pub subclass: Option<String>,
    pub level: u32,
    pub hit_die: Option<u32>,
}

/// A saving throw or skill. With only a total, the training is worked out from it.
#[derive(Debug, Default, Clone, Copy)]
pub(super) struct Check {
    pub training: Option<RollProficiency>,
    pub total: Option<i32>,
}

#[derive(Debug, Default, Clone)]
pub(super) struct Caster {
    pub class: String,
    /// "Wisdom".
    pub ability: Option<String>,
    pub attack: Option<i32>,
    pub dc: Option<i32>,
}

#[derive(Debug, Default, Clone)]
pub(super) struct Attack {
    pub name: String,
    pub range: Option<String>,
    pub bonus: Option<i32>,
    pub damage: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(super) enum ItemKind {
    /// Worked out from the name and the SRD.
    #[default]
    Unknown,
    Gear,
    Weapon,
    Armor,
    Potion,
    Scroll,
    Ammunition,
    Consumable,
}

#[derive(Debug, Default, Clone)]
pub(super) struct Item {
    pub name: String,
    pub kind: ItemKind,
    pub quantity: Option<u32>,
    pub equipped: bool,
    pub attuned: bool,
    pub requires_attunement: bool,
    pub text: Vec<ContentNode>,
    pub source: Option<String>,
    pub damage: Option<String>,
    pub range: Option<String>,
    pub activity: Activity,
}

/// What using something costs and asks for, as far as the file says.
#[derive(Debug, Default, Clone)]
pub(super) struct Activity {
    /// "Action", "Bonus Action", "Reaction", or a longer time.
    pub action: Option<String>,
    pub uses: Option<(u32, &'static str)>,
    pub save_dc: Option<i32>,
    pub attack: Option<i32>,
    pub damage: Option<String>,
}

#[derive(Debug, Default, Clone)]
pub(super) struct Spell {
    pub name: String,
    pub level: Option<u8>,
    pub school: Option<String>,
    pub time: Option<String>,
    pub range: Option<String>,
    pub duration: Option<String>,
    /// Verbal, somatic, material. `None` when the file does not say.
    pub components: Option<[bool; 3]>,
    pub material: Option<String>,
    pub concentration: Option<bool>,
    pub ritual: Option<bool>,
    /// `None` for a spell that needs no preparing.
    pub prepared: Option<bool>,
    /// The class or trait that grants it.
    pub caster: Option<String>,
    pub text: Vec<ContentNode>,
    pub source: Option<String>,
    /// The page to look the spell up on, such as "XGtE 164".
    pub page: Option<String>,
    /// The ability a target saves with, such as "Wisdom".
    pub save: Option<String>,
    pub attack: Option<i32>,
    pub damage: Option<String>,
    /// Other facts for a spell without its text, such as "20 ft. Sphere".
    pub notes: Option<String>,
    /// The feat, item or trait that grants it, when that is not the caster's class.
    pub granted_by: Option<String>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) enum Origin {
    /// The class with this name.
    Class(String),
    Subclass(String),
    Race,
    Feat,
    Background,
    #[default]
    Other,
}

#[derive(Debug, Default, Clone)]
pub(super) struct Feature {
    pub name: String,
    pub origin: Origin,
    pub text: Vec<ContentNode>,
    pub source: Option<String>,
    pub activity: Activity,
}

impl Sheet {
    pub(super) fn modifier(&self, ability: usize) -> Option<i32> {
        self.scores[ability]
            .map(|score| (score - 10).div_euclid(2))
            .or(self.modifiers[ability])
    }

    pub(super) fn level(&self) -> u32 {
        self.classes.iter().map(|class| class.level).sum()
    }

    pub(super) fn feature_named(&self, name: &str) -> bool {
        let wanted = library::key(name);
        self.features
            .iter()
            .any(|feature| library::key(&feature.name) == wanted)
    }

    pub(super) fn into_character(self) -> ImportedCharacter {
        Builder::new(self).build()
    }
}

/// Rows an app lists as features that only repeat what the sheet already shows elsewhere.
const BOOKKEEPING: [&str; 17] = [
    "abilityscoreimprovement",
    "abilityscoreimprovements",
    "abilityscoreincrease",
    "abilityscoreincreases",
    "abilityscores",
    "hitpoints",
    "proficiencies",
    "startingproficiencies",
    "skills",
    "equipment",
    "languages",
    "age",
    "alignment",
    "size",
    "speed",
    "creaturetype",
    "feat",
];

struct Builder {
    sheet: Sheet,
    proficiency: Option<i32>,
    definitions: BTreeMap<String, Option<ContentDefinition>>,
    active: BTreeSet<String>,
}

/// A definition before it gets its place in the catalogue.
struct Draft {
    id: String,
    name: String,
    kind: &'static str,
    source: Option<String>,
    origin: String,
    setters: Vec<(&'static str, String)>,
    children: Vec<ContentNode>,
}

impl Builder {
    fn new(sheet: Sheet) -> Self {
        let level = sheet.level();
        let proficiency = sheet
            .proficiency
            .or_else(|| (level > 0).then(|| 2 + (level.min(20) as i32 - 1) / 4));
        Self {
            sheet,
            proficiency,
            definitions: BTreeMap::new(),
            active: BTreeSet::new(),
        }
    }

    fn build(mut self) -> ImportedCharacter {
        let features = std::mem::take(&mut self.sheet.features);
        let mut build_elements = Vec::new();
        let mut granted = BTreeMap::<String, Vec<String>>::new();
        for feature in features {
            if BOOKKEEPING.contains(&library::key(&feature.name).as_str()) {
                continue;
            }
            let class = match &feature.origin {
                Origin::Class(class) | Origin::Subclass(class) => Some(class.clone()),
                _ => None,
            };
            let reference = self.feature(feature);
            if let Some(class) = class {
                granted
                    .entry(class)
                    .or_default()
                    .push(reference.content_id.clone());
            }
            build_elements.push(reference);
        }
        let class_levels = self.classes(&granted, &mut build_elements);
        let casting = self.casting();
        let spells = std::mem::take(&mut self.sheet.spells)
            .into_iter()
            .map(|spell| self.spell(spell, &casting))
            .collect();
        let attacks = attacks(std::mem::take(&mut self.sheet.attacks));
        let rows: BTreeSet<_> = attacks
            .iter()
            .map(|attack| attack.name.to_lowercase())
            .collect();
        let equipment = std::mem::take(&mut self.sheet.items)
            .into_iter()
            .map(|item| {
                let listed = rows.contains(&item.name.to_lowercase());
                self.item(item, listed)
            })
            .collect();
        let profile = self.profile();
        let level = self.sheet.level();
        let slots = self.sheet.slots.take().unwrap_or_else(|| {
            let classes: Vec<_> = self
                .sheet
                .classes
                .iter()
                .map(|class| {
                    let kind =
                        numbers::casting(&class.name, class.subclass.as_deref(), self.sheet.modern);
                    (kind, class.level)
                })
                .collect();
            numbers::slots(&classes)
        });
        ImportedCharacter {
            name: Some(self.sheet.name.clone()).filter(|name| !name.is_empty()),
            level: (level > 0).then_some(level),
            currency: Some(AuroraCurrency::balances_only(self.sheet.coins)),
            profile,
            spell_slots: slots,
            spellcasting: casting,
            attacks,
            equipment,
            spells,
            build_elements,
            companions: Vec::new(),
            class_levels,
            active_ids: self.active,
            infusions: Vec::new(),
            definitions: self.definitions,
            companion_definitions: BTreeMap::new(),
            generated_scroll_spells: BTreeMap::new(),
        }
    }

    /// Adds the definition under its ID. Two different texts never share one.
    fn add(&mut self, mut draft: Draft) -> (String, ContentDefinition) {
        let base = draft.id.clone();
        let mut copy = 1;
        loop {
            let definition = draft.definition();
            match self.definitions.get(&draft.id) {
                Some(Some(existing)) if *existing != definition => {
                    copy += 1;
                    draft.id = format!("{base}_{copy}");
                }
                _ => {
                    self.definitions
                        .insert(draft.id.clone(), Some(definition.clone()));
                    self.active.insert(draft.id.clone());
                    return (draft.id, definition);
                }
            }
        }
    }

    /// The text to show, and where it came from: the file's own, or the free SRD's.
    fn text(
        &self,
        own: Vec<ContentNode>,
        srd: Option<&library::Entry>,
    ) -> (Vec<ContentNode>, String) {
        if !plain(&own).is_empty() {
            return (own, self.sheet.file.clone());
        }
        match srd.filter(|entry| !entry.html.is_empty()) {
            Some(entry) => {
                let mut nodes = super::text::html(&entry.html);
                nodes.push(entry.credit());
                (
                    nodes,
                    format!("{}, included with the tracker", entry.label()),
                )
            }
            None => (Vec::new(), self.sheet.file.clone()),
        }
    }

    fn feature(&mut self, feature: Feature) -> ImportedReference {
        let book = feature.source.as_deref().and_then(numbers::book);
        let modern = book.as_ref().map_or(self.sheet.modern, |(_, modern)| {
            *modern || (self.sheet.modern && !matches_2014_book(feature.source.as_deref()))
        });
        let (kind, id, srd) = match &feature.origin {
            Origin::Class(class) => (
                "Class Feature",
                format!("CLASS_FEATURE_{}_{}", slug(class), slug(&feature.name)),
                library::class_feature(&feature.name, class, modern),
            ),
            Origin::Subclass(class) => (
                "Archetype Feature",
                format!("ARCHETYPE_FEATURE_{}_{}", slug(class), slug(&feature.name)),
                library::class_feature(&feature.name, class, modern),
            ),
            Origin::Race => (
                "Racial Trait",
                format!("RACIAL_TRAIT_{}", slug(&feature.name)),
                library::origin(&feature.name, modern),
            ),
            Origin::Feat => (
                "Feat",
                format!("FEAT_{}", slug(&feature.name)),
                library::origin(&feature.name, modern),
            ),
            Origin::Background => (
                "Background Feature",
                format!("BACKGROUND_FEATURE_{}", slug(&feature.name)),
                library::origin(&feature.name, modern),
            ),
            Origin::Other => ("Feature", format!("FEATURE_{}", slug(&feature.name)), None),
        };
        let numbers = match &feature.origin {
            Origin::Class(class) | Origin::Subclass(class) => self
                .sheet
                .classes
                .iter()
                .find(|entry| entry.name.eq_ignore_ascii_case(class))
                .map(|entry| {
                    numbers::feature(
                        &feature.name,
                        &numbers::Build {
                            class,
                            level: entry.level,
                            modern,
                            proficiency: self.proficiency.unwrap_or(2),
                            modifiers: std::array::from_fn(|i| self.sheet.modifier(i).unwrap_or(0)),
                        },
                    )
                })
                .unwrap_or_default(),
            _ => Default::default(),
        };
        let source = book
            .map(|(name, _)| name)
            .or_else(|| srd.map(|entry| phb(entry.modern()).to_owned()));
        let (text, origin) = self.text(feature.text, srd);
        let mut sheet = plain_element("sheet", Vec::new());
        let action = feature
            .activity
            .action
            .clone()
            .or_else(|| numbers.action.map(str::to_owned));
        if let Some(action) = action {
            sheet.attributes.insert("action".into(), action);
        }
        // A pool the combat sheet spends in parts reads its size from the rule below it.
        let mut stats = numbers.stats;
        // A counter kept by hand can lag behind the class table after a new level.
        let uses = match (feature.activity.uses, numbers.uses) {
            (Some((own, period)), Some((table, same))) if period == same => {
                Some((own.max(table), period))
            }
            (own, table) => own.or(table),
        };
        if let Some((amount, period)) = uses {
            let pool = stats.iter_mut().find(|(name, _)| {
                name.ends_with(":count")
                    || name.ends_with(":points")
                    || name.ends_with(":amount")
                    || name.ends_with(":hp pool")
                    || *name == "sorcery-points"
            });
            if let Some((_, value)) = pool {
                *value = amount as i32;
            }
            let amount = if stats
                .iter()
                .any(|(name, _)| *name == "lay on hands:hp pool")
            {
                "{{lay on hands:hp pool}}".to_owned()
            } else {
                amount.to_string()
            };
            sheet
                .attributes
                .insert("usage".into(), format!("{amount}/{period}"));
        }
        if let Some(summary) = summary(&text) {
            // Only the start of the text, so the Character page doesn't take it for a written line.
            let mut opening = plain_element("description", vec![ContentNode::Text(summary)]);
            opening.attributes.insert("opening".into(), "true".into());
            sheet.children.push(ContentNode::Element(opening));
        }
        let mut children = vec![ContentNode::Element(sheet)];
        if !stats.is_empty() {
            children.push(rules(stats.into_iter().map(|(name, value)| {
                rule("stat", [("name", name), ("value", &value.to_string())])
            })));
        }
        children.push(element("description", text));
        let mut setters = Vec::new();
        push(&mut setters, "damage", feature.activity.damage);
        push(
            &mut setters,
            "attackBonus",
            feature.activity.attack.map(|bonus| format!("{bonus:+}")),
        );
        push(
            &mut setters,
            "saveDC",
            feature.activity.save_dc.map(|dc| dc.to_string()),
        );
        let (content_id, definition) = self.add(Draft {
            id: format!("ID_IMPORT_{id}"),
            name: feature.name.clone(),
            kind,
            source,
            origin,
            setters,
            children,
        });
        reference(content_id, feature.name, definition)
    }

    /// Adds a definition for each class that grants the features found for it.
    fn classes(
        &mut self,
        granted: &BTreeMap<String, Vec<String>>,
        build: &mut Vec<ImportedReference>,
    ) -> BTreeMap<String, u32> {
        let mut levels = BTreeMap::new();
        for class in self.sheet.classes.clone() {
            let grants = granted
                .iter()
                .filter(|(name, _)| name.eq_ignore_ascii_case(&class.name))
                .flat_map(|(_, ids)| ids)
                .map(|id| {
                    let kind = if id.contains("_ARCHETYPE_FEATURE_") {
                        "Archetype Feature"
                    } else {
                        "Class Feature"
                    };
                    rule("grant", [("type", kind), ("id", id)])
                });
            let children = vec![rules(grants)];
            let (id, definition) = self.add(Draft {
                id: format!("ID_IMPORT_CLASS_{}", slug(&class.name)),
                name: class.name.clone(),
                kind: "Class",
                // The sheet reads the character's rules edition from here (R178).
                source: Some(phb(self.sheet.modern).to_owned()),
                origin: self.sheet.file.clone(),
                setters: Vec::new(),
                children,
            });
            *levels.entry(id.clone()).or_insert(0) += class.level;
            build.push(reference(id, class.name.clone(), definition));
        }
        levels
    }

    fn casting(&self) -> Vec<SpellcastingStats> {
        self.sheet
            .casting
            .iter()
            .map(|caster| {
                let ability = caster.ability.clone().filter(|name| !name.is_empty());
                let known = ability
                    .as_deref()
                    .and_then(ability_index)
                    .and_then(|index| self.sheet.modifier(index))
                    .zip(self.proficiency)
                    .map(|(modifier, proficiency)| modifier + proficiency);
                SpellcastingStats {
                    name: Some(caster.class.clone()),
                    source_id: Some(format!("ID_IMPORT_CLASS_{}", slug(&caster.class))),
                    ability,
                    attack_bonus: caster
                        .attack
                        .or(known)
                        .and_then(|bonus| i16::try_from(bonus).ok()),
                    save_dc: caster
                        .dc
                        .or(known.map(|bonus| 8 + bonus))
                        .and_then(|dc| u16::try_from(dc).ok()),
                }
            })
            .collect()
    }

    fn spell(&mut self, spell: Spell, casting: &[SpellcastingStats]) -> ImportedReference {
        let book = spell.source.as_deref().and_then(numbers::book);
        let modern = book
            .as_ref()
            .map_or(self.sheet.modern, |(_, modern)| *modern);
        let srd = library::spell(&spell.name, modern);
        let facts = srd.and_then(|entry| entry.spell.as_ref());
        let fact = |name: &str| srd.and_then(|entry| entry.fact(name)).map(str::to_owned);
        let source = book
            .map(|(name, _)| name)
            .or_else(|| srd.map(|entry| phb(entry.modern()).to_owned()));

        let printed = fact("Components");
        let components = spell.components.or_else(|| {
            let letters = printed.as_deref()?.split('(').next()?.to_owned();
            Some(["V", "S", "M"].map(|letter| letters.contains(letter)))
        });
        let material = spell.material.clone().or_else(|| {
            let (_, tail) = printed.as_deref()?.split_once('(')?;
            Some(tail.trim_end_matches(')').to_owned())
        });
        let duration = spell.duration.clone().or_else(|| fact("Duration"));
        let concentration = spell
            .concentration
            .or(facts.map(|facts| facts.concentration))
            .unwrap_or_else(|| {
                duration
                    .as_deref()
                    .is_some_and(|text| text.to_ascii_lowercase().starts_with("concentration"))
            });
        let ritual = spell
            .ritual
            .or(facts.map(|facts| facts.ritual))
            .unwrap_or(false);
        let level = spell.level.or(facts.map(|facts| facts.level));
        let mut setters = Vec::new();
        push(&mut setters, "level", level.map(|level| level.to_string()));
        push(
            &mut setters,
            "school",
            spell
                .school
                .clone()
                .or_else(|| facts.map(|facts| facts.school.clone())),
        );
        push(
            &mut setters,
            "time",
            spell.time.clone().or_else(|| fact("Casting time")),
        );
        push(
            &mut setters,
            "range",
            spell.range.clone().or_else(|| fact("Range")),
        );
        push(&mut setters, "duration", duration);
        push(
            &mut setters,
            "isConcentration",
            Some(concentration.to_string()),
        );
        push(&mut setters, "isRitual", Some(ritual.to_string()));
        if let Some(present) = components {
            for (name, present) in [
                "hasVerbalComponent",
                "hasSomaticComponent",
                "hasMaterialComponent",
            ]
            .into_iter()
            .zip(present)
            {
                push(&mut setters, name, Some(present.to_string()));
            }
            if present[2] {
                push(&mut setters, "materialComponent", material);
            }
        }
        push(&mut setters, "damage", spell.damage.clone());

        let own = spell.text.clone();
        let (mut text, origin) = self.text(own, srd);
        if text.is_empty() {
            text = without_text(&spell);
        }
        if let Some(origin) = &spell.granted_by {
            let limit = spell
                .notes
                .iter()
                .flat_map(|notes| notes.split(", "))
                .find(|note| note.contains("/LR") || note.contains("/SR"))
                .map(|note| {
                    let note = note
                        .replace("/LR", " per long rest")
                        .replace("/SR", " per short rest");
                    format!(", {note} without a spell slot")
                })
                .unwrap_or_default();
            text.push(paragraph(&format!("From {origin}{limit}.")));
        }
        let caster = spell.caster.as_deref().or_else(|| {
            // With one caster on the sheet there is no doubt which numbers apply.
            (casting.len() == 1).then(|| casting[0].name.as_deref())?
        });
        let stats = caster.map(|name| {
            casting
                .iter()
                .find(|stats| {
                    stats
                        .name
                        .as_deref()
                        .is_some_and(|known| known.eq_ignore_ascii_case(name))
                })
                .cloned()
                .unwrap_or_else(|| SpellcastingStats {
                    name: Some(name.to_owned()),
                    source_id: None,
                    ability: None,
                    attack_bonus: spell.attack.and_then(|bonus| i16::try_from(bonus).ok()),
                    save_dc: None,
                })
        });
        let (id, definition) = self.add(Draft {
            id: format!("ID_IMPORT_SPELL_{}", slug(&spell.name)),
            name: spell.name.clone(),
            kind: "Spell",
            source,
            origin,
            setters,
            children: vec![element("description", text)],
        });
        ImportedReference {
            saved_spell_level: level,
            preparation: spell.prepared.filter(|_| level != Some(0)),
            spellcasting: stats,
            ..reference(id, spell.name, definition)
        }
    }

    /// `listed` is true for a weapon that has an attack row with the character's own numbers.
    fn item(&mut self, item: Item, listed: bool) -> ImportedReference {
        let book = item.source.as_deref().and_then(numbers::book);
        let modern = book
            .as_ref()
            .map_or(self.sheet.modern, |(_, modern)| *modern);
        let srd = library::item(&item.name, modern);
        let kind = match item.kind {
            ItemKind::Unknown => item_kind(&item.name, srd),
            known => known,
        };
        let (definition_kind, setting) = match kind {
            // A second row in the attack list would only show the bare die.
            ItemKind::Weapon if listed => ("Item", "Gear"),
            ItemKind::Weapon => ("Weapon", "Weapon"),
            ItemKind::Armor => ("Armor", "Armor"),
            ItemKind::Potion => ("Item", "Potion"),
            ItemKind::Scroll => ("Item", "Scroll"),
            ItemKind::Ammunition => ("Item", "Ammunition"),
            ItemKind::Consumable => ("Item", "Consumable"),
            ItemKind::Unknown | ItemKind::Gear => ("Item", "Gear"),
        };
        let mut setters = vec![("type", setting.to_owned())];
        if kind == ItemKind::Weapon {
            // The attack row carries the character's own numbers, so this is the plain die.
            push(
                &mut setters,
                "damage",
                item.damage
                    .clone()
                    .or_else(|| srd?.fact("Damage").map(str::to_owned)),
            );
            push(&mut setters, "range", item.range.clone());
        } else {
            push(
                &mut setters,
                "damage",
                item.damage.clone().or(item.activity.damage.clone()),
            );
        }
        push(&mut setters, "time", item.activity.action.clone());
        push(
            &mut setters,
            "saveDC",
            item.activity.save_dc.map(|dc| dc.to_string()),
        );
        if item.requires_attunement
            || item.attuned
            || srd.is_some_and(|entry| {
                entry.kind == "magic-item" && entry.sub.contains("requires attunement")
            })
        {
            push(&mut setters, "attunement", Some("true".into()));
        }
        let mut children = Vec::new();
        if let Some((amount, period)) = item.activity.uses {
            push(&mut setters, "charges", Some(amount.to_string()));
            let mut sheet = plain_element("sheet", Vec::new());
            sheet
                .attributes
                .insert("usage".into(), format!("{amount}/{period}"));
            children.push(ContentNode::Element(sheet));
        }
        let (mut text, origin) = self.text(item.text, srd);
        if let Some(facts) = srd
            .map(|entry| {
                [
                    "Damage",
                    "Versatile",
                    "Armor Class",
                    "Properties",
                    "Mastery",
                    "Stealth",
                ]
                .into_iter()
                .filter_map(|name| Some(format!("{name}: {}", entry.fact(name)?)))
                .collect::<Vec<_>>()
            })
            .filter(|facts| text.is_empty() && !facts.is_empty())
        {
            text.push(paragraph(&format!("{}.", facts.join(". "))));
        }
        children.push(element("description", text));
        let source = book
            .map(|(name, _)| name)
            .or_else(|| srd.map(|entry| entry.label().to_owned()));
        let prefix = if kind == ItemKind::Scroll {
            "ID_IMPORT_ITEM_SPELL_SCROLL_"
        } else {
            "ID_IMPORT_ITEM_"
        };
        let (id, mut definition) = self.add(Draft {
            id: format!("{prefix}{}", slug(&item.name)),
            name: item.name.clone(),
            kind: definition_kind,
            source,
            origin,
            setters,
            children,
        });
        if kind == ItemKind::Scroll
            && let Some(spell) = self.scroll_spell(&item.name, modern)
        {
            definition.referenced_ids.insert(spell);
            self.definitions
                .insert(id.clone(), Some(definition.clone()));
        }
        ImportedReference {
            inventory: Some(InventoryEntry {
                identifier: None,
                equipped: item.equipped,
                attuned: item.attuned,
                notes: None,
                quantity: item.quantity,
            }),
            ..reference(id, item.name, definition)
        }
    }

    /// The spell on "Spell Scroll (Fireball)", "Scroll of Fireball" or "Spell Scroll: Fireball".
    fn scroll_spell(&mut self, name: &str, modern: bool) -> Option<String> {
        let lower = name.to_ascii_lowercase();
        let start = ["spell scroll", "scroll of the", "scroll of", "scroll"]
            .into_iter()
            .find_map(|prefix| Some(lower.find(prefix)? + prefix.len()))?;
        let spell = name
            .get(start..)?
            .trim_matches(|ch: char| !ch.is_alphanumeric());
        let entry = library::spell(spell, modern)?;
        let id = format!("ID_IMPORT_SPELL_{}", slug(&entry.name));
        if !self.definitions.contains_key(&id) {
            self.spell(
                Spell {
                    name: entry.name.clone(),
                    source: Some(if entry.modern() { "PHB-2024" } else { "PHB" }.into()),
                    ..Default::default()
                },
                &[],
            );
        }
        Some(id)
    }

    fn profile(&mut self) -> CharacterProfile {
        let sheet = &self.sheet;
        let modifiers: [Option<i32>; 6] = std::array::from_fn(|i| sheet.modifier(i));
        let proficiency = self.proficiency;
        let roll = |ability: usize, check: Check, general: RollProficiency| {
            let modifier = modifiers[ability];
            let training = check
                .training
                .unwrap_or_else(|| worked_out(check.total, modifier, proficiency))
                .max(general);
            let trained = training.bonus(proficiency);
            RollModifier {
                ability: modifier,
                training,
                proficiency: trained,
                other: match (check.total, modifier, trained) {
                    (Some(total), Some(modifier), Some(trained)) => {
                        Some(total - modifier - trained)
                    }
                    _ => Some(0),
                },
            }
        };
        let general = sheet.general_training;
        let saves: [RollModifier; 6] =
            std::array::from_fn(|i| roll(i, sheet.saves[i], RollProficiency::None));
        let skills: [RollModifier; 18] =
            std::array::from_fn(|i| roll(SKILLS[i].1, sheet.skills[i], general));
        let checks: [RollModifier; 6] =
            std::array::from_fn(|i| roll(i, Check::default_total(), general));
        let initiative = roll(
            1,
            Check {
                training: Some(RollProficiency::None),
                total: sheet.initiative,
            },
            RollProficiency::None,
        );
        let skill = |name: &str| {
            let index = SKILLS.iter().position(|(skill, _)| *skill == name)?;
            Some(10 + skills[index].total()?)
        };
        let passive = [
            sheet.passive[0].or_else(|| skill("Perception")),
            sheet.passive[1].or_else(|| skill("Investigation")),
            sheet.passive[2].or_else(|| skill("Insight")),
        ];
        let mut hit_dice = BTreeMap::<u32, u32>::new();
        for class in &sheet.classes {
            if let Some(die) = class.hit_die.or_else(|| numbers::hit_die(&class.name)) {
                *hit_dice.entry(die).or_default() += class.level;
            }
        }
        let mut fields = Vec::new();
        let mut field = |section, label, value: String| {
            let value = value.trim().to_owned();
            if !value.is_empty() {
                fields.push(ProfileField {
                    section,
                    label,
                    value,
                });
            }
        };
        let join = |values: Vec<String>| values.join(" / ");
        use ProfileSection::{Background, Identity};
        field(Identity, "Ancestry", sheet.race.clone().unwrap_or_default());
        field(
            Identity,
            "Class",
            if sheet.classes.len() == 1 {
                sheet.classes[0].name.clone()
            } else {
                join(
                    sheet
                        .classes
                        .iter()
                        .map(|class| format!("{} {}", class.name, class.level))
                        .collect(),
                )
            },
        );
        field(
            Identity,
            "Archetype",
            join(
                sheet
                    .classes
                    .iter()
                    .filter_map(|class| class.subclass.clone())
                    .collect(),
            ),
        );
        if sheet.level() > 0 {
            field(Identity, "Level", sheet.level().to_string());
        }
        field(
            Background,
            "Background",
            sheet.background.clone().unwrap_or_default(),
        );
        for (section, label, value) in &sheet.fields {
            field(*section, label, value.clone());
        }
        let tools = sheet
            .tools
            .iter()
            .map(|(name, training)| ToolProficiency {
                name: name.clone(),
                training: *training,
                bonus: training.bonus(proficiency),
            })
            .collect();
        CharacterProfile {
            stats: KeyStats {
                max_hp: sheet.max_hp,
                armor_class: sheet.armor_class,
                speed: sheet.speed.clone(),
                scores: sheet.scores,
                modifiers,
                saves: saves.map(RollModifier::total),
                checks: checks.map(RollModifier::total),
                hit_dice: hit_dice.into_iter().rev().collect(),
            },
            fields,
            rolls: RollBonuses {
                proficiency_bonus: proficiency,
                skills,
                saves,
                checks,
                initiative,
                passive,
                tools,
            },
            senses: sheet.senses.clone(),
            languages: sheet.languages.clone(),
        }
    }
}

impl Check {
    /// No training and no printed total: the plain ability modifier.
    fn default_total() -> Self {
        Self {
            training: Some(RollProficiency::None),
            total: None,
        }
    }
}

/// The attack rows, each with a key that stays the same when the file is read again. A file
/// lists a weapon once for each copy carried; one row is enough.
fn attacks(rows: Vec<Attack>) -> Vec<ImportedAttack> {
    let mut attacks: Vec<ImportedAttack> = Vec::new();
    for row in rows {
        let mut attack = ImportedAttack {
            identifier: None,
            item_id: None,
            name: row.name,
            range: row.range,
            attack: row.bonus.map(|bonus| format!("{bonus:+}")),
            damage: row.damage,
            description: row.notes,
        };
        let same = |known: &&ImportedAttack| {
            known.name == attack.name
                && known.range == attack.range
                && known.attack == attack.attack
                && known.damage == attack.damage
        };
        if attacks.iter().any(|known| same(&known)) {
            continue;
        }
        let copies = attacks
            .iter()
            .filter(|known| known.name == attack.name)
            .count();
        attack.identifier = Some(match copies {
            0 => format!("IMPORT_{}", slug(&attack.name)),
            _ => format!("IMPORT_{}_{}", slug(&attack.name), copies + 1),
        });
        attacks.push(attack);
    }
    attacks
}

/// The training that explains a printed total, when it is exactly proficiency or expertise.
fn worked_out(
    total: Option<i32>,
    modifier: Option<i32>,
    proficiency: Option<i32>,
) -> RollProficiency {
    let (Some(total), Some(modifier), Some(proficiency)) = (total, modifier, proficiency) else {
        return RollProficiency::None;
    };
    match total - modifier {
        extra if extra == proficiency => RollProficiency::Full,
        extra if extra == 2 * proficiency => RollProficiency::Expertise,
        _ => RollProficiency::None,
    }
}

/// What the tracker can say about a spell whose text is in neither the file nor the SRD.
fn without_text(spell: &Spell) -> Vec<ContentNode> {
    let mut nodes = Vec::new();
    if let Some(notes) = spell.notes.as_deref().filter(|notes| !notes.is_empty()) {
        nodes.push(paragraph(&format!("Notes: {notes}.")));
    }
    if let Some(save) = &spell.save {
        nodes.push(paragraph(&format!(
            "Each target makes a {save} saving throw."
        )));
    } else if spell.attack.is_some() {
        nodes.push(paragraph("Make a spell attack against the target."));
    }
    let place = spell
        .page
        .as_deref()
        .map_or_else(|| "your rulebook".to_owned(), str::to_owned);
    nodes.push(element(
        "p",
        vec![element(
            "em",
            vec![ContentNode::Text(format!(
                "The free rules don't have this spell's full text. Look it up in {place}."
            ))],
        )],
    ));
    nodes
}

fn matches_2014_book(source: Option<&str>) -> bool {
    source
        .and_then(numbers::book)
        .is_some_and(|(name, modern)| !modern && name == "Player's Handbook")
}

fn phb(modern: bool) -> &'static str {
    if modern {
        "Player's Handbook (2024)"
    } else {
        "Player's Handbook"
    }
}

fn item_kind(name: &str, srd: Option<&library::Entry>) -> ItemKind {
    let lower = name.to_ascii_lowercase();
    let ends = |words: &[&str]| words.iter().any(|word| lower.ends_with(word));
    if lower.starts_with("potion") || lower.starts_with("elixir") || lower.starts_with("philter") {
        return ItemKind::Potion;
    }
    if lower.starts_with("spell scroll") || lower.starts_with("scroll of") {
        return ItemKind::Scroll;
    }
    if [
        "acid (vial)",
        "acid",
        "alchemist's fire",
        "alchemist's fire (flask)",
        "antitoxin",
        "antitoxin (vial)",
        "holy water",
        "holy water (flask)",
        "oil (flask)",
        "rations",
        "rations (1 day)",
        "torch",
        "candle",
    ]
    .contains(&lower.as_str())
    {
        return ItemKind::Consumable;
    }
    if let Some(entry) = srd {
        let sub = entry.sub.to_ascii_lowercase();
        return if sub.starts_with("potion") {
            ItemKind::Potion
        } else if sub.starts_with("scroll") {
            ItemKind::Scroll
        } else if sub == "ammunition" {
            ItemKind::Ammunition
        } else if sub.contains("weapon") {
            ItemKind::Weapon
        } else if sub.contains("armor") {
            ItemKind::Armor
        } else {
            ItemKind::Gear
        };
    }
    if ends(&["arrows", "bolts", "sling bullets", "blowgun needles"]) {
        ItemKind::Ammunition
    } else {
        ItemKind::Gear
    }
}

pub(super) fn ability_index(name: &str) -> Option<usize> {
    let short: String = name.trim().chars().take(3).collect();
    (short.len() == 3)
        .then(|| {
            ABILITIES
                .iter()
                .position(|ability| ability[..3].eq_ignore_ascii_case(&short))
        })
        .flatten()
}

fn reference(id: String, name: String, definition: ContentDefinition) -> ImportedReference {
    ImportedReference {
        content_id: id,
        saved_name: Some(name),
        saved_kind: definition.kind.clone(),
        saved_spell_level: None,
        preparation: None,
        spellcasting: None,
        inventory: None,
        definition: Some(definition),
    }
}

fn push(setters: &mut Vec<(&'static str, String)>, name: &'static str, value: Option<String>) {
    if let Some(value) = value
        .map(|value| squeeze(&value))
        .filter(|value| !value.is_empty())
    {
        setters.push((name, value));
    }
}

fn rule<'a>(tag: &str, attributes: impl IntoIterator<Item = (&'a str, &'a str)>) -> ContentElement {
    ContentElement {
        attributes: attributes
            .into_iter()
            .map(|(name, value)| (name.to_owned(), value.to_owned()))
            .collect(),
        ..plain_element(tag, Vec::new())
    }
}

fn rules(rules: impl Iterator<Item = ContentElement>) -> ContentNode {
    element("rules", rules.map(ContentNode::Element).collect())
}

/// Uppercase letters and digits with underscores between words, the shape of a content ID.
fn slug(name: &str) -> String {
    let mut slug = String::new();
    for ch in name.chars().filter(|ch| !matches!(ch, '\'' | '’')) {
        if ch.is_alphanumeric() {
            slug.extend(ch.to_uppercase());
        } else if !slug.is_empty() && !slug.ends_with('_') {
            slug.push('_');
        }
    }
    let slug = slug.trim_end_matches('_');
    if slug.is_empty() {
        "UNNAMED".into()
    } else {
        slug.into()
    }
}

impl Draft {
    fn definition(&self) -> ContentDefinition {
        let mut root = plain_element("element", Vec::new());
        root.attributes.insert("id".into(), self.id.clone());
        root.attributes.insert("name".into(), self.name.clone());
        root.attributes.insert("type".into(), self.kind.into());
        if let Some(source) = &self.source {
            root.attributes.insert("source".into(), source.clone());
        }
        if !self.setters.is_empty() {
            let sets = self
                .setters
                .iter()
                .map(|(name, value)| {
                    let mut set = rule("set", [("name", *name)]);
                    set.children.push(ContentNode::Text(value.clone()));
                    ContentNode::Element(set)
                })
                .collect();
            root.children.push(element("setters", sets));
        }
        root.children.extend(self.children.iter().cloned());
        ContentDefinition {
            name: Some(self.name.clone()),
            kind: Some(self.kind.into()),
            source: self.source.clone(),
            source_path: PathBuf::from(&self.origin),
            file_version: None,
            element: root,
            referenced_ids: BTreeSet::new(),
        }
    }
}

//! A character exported from Fight Club 5e (Lion's Den). The file holds the choices and the
//! rules text but few totals, and it names many things by number: abilities run from 0 in the
//! usual order, skills from 0 in alphabetical order, and proficiency 100 is the first skill.

use roxmltree::Node;

use super::{
    library,
    numbers::{self, Casting},
    sheet::{Attack, Caster, Check, Class, Feature, Item, ItemKind, Origin, Sheet, Spell},
    text::{paragraphs, plain, squeeze},
    xml::{child, children, document, line, number, text, whole},
};
use crate::aurora::{ABILITIES, ContentNode, ProfileSection, RollProficiency, SpellSlots};

const SCHOOLS: [&str; 8] = [
    "Abjuration",
    "Conjuration",
    "Divination",
    "Enchantment",
    "Evocation",
    "Illusion",
    "Necromancy",
    "Transmutation",
];
/// The feat that names a subclass reads "Bard College: College of Lore".
const SUBCLASS_LABELS: [&str; 13] = [
    "artificer specialist",
    "primal path",
    "bard college",
    "divine domain",
    "druid circle",
    "martial archetype",
    "monastic tradition",
    "sacred oath",
    "ranger archetype",
    "roguish archetype",
    "sorcerous origin",
    "otherworldly patron",
    "arcane tradition",
];
/// Choices written the same way that are not a subclass.
const OTHER_LABELS: [&str; 14] = [
    "fighting style",
    "eldritch invocation",
    "eldritch invocations",
    "invocation",
    "metamagic",
    "maneuver",
    "maneuvers",
    "pact boon",
    "infusion",
    "feature",
    "elemental discipline",
    "divine order",
    "primal order",
    "weapon mastery",
];

mod property {
    pub const FINESSE: i32 = 2;
    pub const TWO_HANDED: i32 = 256;
    pub const MARTIAL: i32 = 1024;
    /// The ones whose meaning is certain, for the notes beside an attack.
    pub const NAMES: [(i32, &str); 6] = [
        (1, "Ammunition"),
        (FINESSE, "Finesse"),
        (8, "Light"),
        (16, "Loading"),
        (128, "Thrown"),
        (TWO_HANDED, "Two-Handed"),
    ];
}

pub(super) fn read(source: &str) -> Result<Sheet, String> {
    let document = document(source)?;
    let root = document.root_element();
    let Some(character) = child(root, "character") else {
        return Err(
            "this Fight Club 5e file has no character in it. In Fight Club 5e, open the character \
             and export it"
                .into(),
        );
    };
    if root
        .attribute("version")
        .is_some_and(|version| version.trim() != "5")
    {
        return Err(
            "this character is from another edition's Fight Club. Only Fight Club 5e characters \
             can be imported"
                .into(),
        );
    }
    let abilities = text(character, "abilities");
    if child(character, "class").is_none() && abilities.is_none() {
        return Err(
            "this is Game Master 5e's shortened copy of a character. Export the character from \
             Fight Club 5e itself, which keeps the class, spells and items"
                .into(),
        );
    }
    Ok(Reader::new(character).sheet())
}

struct Reader<'a, 'doc> {
    character: Node<'a, 'doc>,
    scores: [Option<i32>; 6],
    proficiency: i32,
    /// Ability and skill numbers from every class, background and trait.
    trained: Vec<i32>,
    sheet: Sheet,
}

/// True for the part of a class that lists what later levels will bring.
fn upcoming(node: Node<'_, '_>) -> bool {
    node.ancestors()
        .any(|parent| parent.has_tag_name("autolevel"))
}

impl<'a, 'doc: 'a> Reader<'a, 'doc> {
    fn new(character: Node<'a, 'doc>) -> Self {
        Self {
            character,
            scores: [None; 6],
            proficiency: 2,
            trained: Vec::new(),
            sheet: Sheet::default(),
        }
    }

    fn sheet(mut self) -> Sheet {
        let character = self.character;
        self.sheet.name = line(character, "name").unwrap_or_default();
        self.classes();
        let level = self.sheet.level().clamp(1, 20) as i32;
        self.proficiency = 2 + (level - 1) / 4;
        self.trained = character
            .descendants()
            .filter(|node| node.has_tag_name("proficiency") && !upcoming(*node))
            .filter_map(|node| whole(node.text()?))
            .collect();
        self.abilities();
        self.checks();
        self.sheet.max_hp = number(character, "hpMax").filter(|points| *points > 0);
        self.origins();
        self.items();
        self.armor();
        for class in children(character, "class") {
            self.spells(class);
        }
        self.slots();
        self.attacks();
        self.trackers();
        self.notes();
        self.sheet
    }

    fn modifier(&self, ability: usize) -> i32 {
        (self.scores[ability].unwrap_or(10) - 10).div_euclid(2)
    }

    fn classes(&mut self) {
        let mut recent = 0;
        let nodes: Vec<_> = children(self.character, "class").collect();
        for node in &nodes {
            let written = line(*node, "name").unwrap_or_else(|| "Class".into());
            let (name, bracket) = split_bracket(&written);
            let edition = bracket.as_deref().is_some_and(is_edition);
            let from_book = children(*node, "feat")
                .filter_map(|feat| described(text(feat, "text")?).1)
                .any(|book| numbers::book(&book).is_some_and(|(_, modern)| modern));
            recent += usize::from(edition || from_book);
            let subclass = line(*node, "subclass")
                .or_else(|| bracket.filter(|_| !edition))
                .or_else(|| subclass(*node));
            let level = number(*node, "level").unwrap_or(1);
            self.sheet.classes.push(Class {
                name,
                subclass,
                level: u32::try_from(level).unwrap_or(0),
                hit_die: None,
            });
        }
        self.sheet.modern = recent > 0 && recent * 2 >= nodes.len();
        for (index, node) in nodes.into_iter().enumerate() {
            let class = self.sheet.classes[index].clone();
            for feat in children(node, "feat") {
                let Some(mut feature) = feature(feat) else {
                    continue;
                };
                let (label, rest) = feature
                    .name
                    .split_once(": ")
                    .map_or((String::new(), String::new()), |(label, rest)| {
                        (label.to_owned(), rest.to_owned())
                    });
                let names_subclass = class
                    .subclass
                    .as_ref()
                    .is_some_and(|name| label.eq_ignore_ascii_case(name));
                // Rows that only say a choice was made, or how to take the class later.
                if SUBCLASS_LABELS.contains(&feature.name.to_ascii_lowercase().as_str())
                    || feature.name.ends_with(" feature")
                    || feature.name.starts_with("Multiclass ")
                    || feature.name.starts_with("Starting ")
                {
                    continue;
                }
                feature.origin = if names_subclass
                    || SUBCLASS_LABELS.contains(&label.to_ascii_lowercase().as_str())
                {
                    feature.name = rest;
                    Origin::Subclass(class.name.clone())
                } else {
                    Origin::Class(class.name.clone())
                };
                self.add(feature);
            }
        }
    }

    /// Adds a feature once, however many times the file repeats it.
    fn add(&mut self, feature: Feature) {
        // "Bardic Inspiration (d8)" only says that the die of "Bardic Inspiration" grew.
        let (plain, bracket) = split_bracket(&feature.name);
        let grown = bracket.is_some_and(|text| text.starts_with('d') && text.len() <= 3);
        let known = self.sheet.features.iter().any(|known| {
            known.origin == feature.origin
                && (known.name.eq_ignore_ascii_case(&feature.name)
                    || grown && known.name.eq_ignore_ascii_case(&plain))
        });
        if !known {
            self.sheet.features.push(feature);
        }
    }

    /// Every `<mod>` that counts now: `(kind, target, value)`, where a missing number is 0.
    fn mods(&self, category: i32) -> Vec<(usize, Option<i32>)> {
        self.character
            .descendants()
            .filter(|node| node.has_tag_name("mod") && !upcoming(*node))
            .filter(|node| {
                // Gear only helps while it is worn.
                node.parent().is_none_or(|parent| {
                    !parent.has_tag_name("item") || child(parent, "slot").is_some()
                })
            })
            .filter(|node| number(*node, "category") == Some(category))
            .map(|node| {
                let target = number(node, "type").unwrap_or(0);
                (
                    usize::try_from(target).unwrap_or(usize::MAX),
                    number(node, "value"),
                )
            })
            .collect()
    }

    fn abilities(&mut self) {
        let base = text(self.character, "abilities").unwrap_or_default();
        for (score, value) in self.scores.iter_mut().zip(base.split(',')) {
            *score = whole(value);
        }
        for (ability, value) in self.mods(1) {
            if let Some(score) = self.scores.get_mut(ability).and_then(Option::as_mut) {
                *score += value.unwrap_or(0);
            }
        }
        self.sheet.scores = self.scores;
    }

    fn checks(&mut self) {
        for ability in 0..6 {
            self.sheet.saves[ability].training =
                Some(full(self.trained.contains(&(ability as i32))));
        }
        let mut training: [RollProficiency; 18] =
            std::array::from_fn(|skill| full(self.trained.contains(&(100 + skill as i32))));
        for (skill, value) in self.mods(4) {
            let Some(skill) = training.get_mut(skill) else {
                continue;
            };
            *skill = match (*skill, value) {
                (RollProficiency::None, Some(1)) => RollProficiency::Half,
                (known, Some(1)) => known,
                (RollProficiency::None | RollProficiency::Half, _) => RollProficiency::Full,
                _ => RollProficiency::Expertise,
            };
        }
        self.sheet.skills = training.map(|training| Check {
            training: Some(training),
            total: None,
        });
        if self.sheet.feature_named("Jack of All Trades") {
            self.sheet.general_training = RollProficiency::Half;
        }
    }

    fn origins(&mut self) {
        let character = self.character;
        if let Some(race) = child(character, "race") {
            self.sheet.race = line(race, "name").map(|name| without_edition(&name));
            for feat in children(race, "feat") {
                let Some(mut feature) = feature(feat) else {
                    continue;
                };
                if feature.name.ends_with("arkvision") {
                    let words = plain(&feature.text);
                    if let Some(distance) = words
                        .split(" feet")
                        .next()
                        .and_then(|head| head.rsplit(' ').next())
                        .and_then(|word| word.parse::<u32>().ok())
                    {
                        self.sheet.senses.push(format!("Darkvision {distance} ft."));
                    }
                }
                feature.origin = Origin::Race;
                self.add(feature);
            }
        }
        if let Some(background) = child(character, "background") {
            self.sheet.background = line(background, "name").map(|name| without_edition(&name));
            for feat in children(background, "feat") {
                let Some(mut feature) = feature(feat) else {
                    continue;
                };
                if let Some(name) = feature.name.strip_prefix("Feature: ") {
                    feature.name = name.to_owned();
                }
                feature.origin = Origin::Background;
                self.add(feature);
            }
            use ProfileSection::{Identity, Personality};
            for (section, label, tag) in [
                (Identity, "Alignment", "align"),
                (Personality, "Traits", "personality"),
                (Personality, "Ideals", "ideals"),
                (Personality, "Bonds", "bonds"),
                (Personality, "Flaws", "flaws"),
            ] {
                let value = line(background, tag).unwrap_or_default();
                self.sheet.fields.push((section, label, value));
            }
        }
        for feat in children(character, "feat") {
            if let Some(mut feature) = feature(feat) {
                feature.origin = Origin::Feat;
                self.add(feature);
            }
        }
        let alert = if self.sheet.feature_named("Alert") {
            if self.sheet.modern {
                self.proficiency
            } else {
                5
            }
        } else {
            0
        };
        self.sheet.initiative = Some(self.modifier(1) + alert);
    }

    /// The items the character carries, those inside bags included.
    fn inventory(&self) -> Vec<Node<'a, 'doc>> {
        let mut found = Vec::new();
        for node in self.character.children() {
            if node.has_tag_name("item") {
                found.push(node);
            } else if node.has_tag_name("container") {
                found.extend(children(node, "item"));
            }
        }
        found
    }

    fn items(&mut self) {
        if let Some(money) = text(self.character, "money")
            && let Ok(gold) = money.parse::<f64>()
        {
            let copper = (gold.clamp(0.0, 1e7) * 100.0).round() as u32;
            self.sheet.coins[3] += copper / 100;
            self.sheet.coins[1] += copper % 100 / 10;
            self.sheet.coins[0] += copper % 10;
        }
        for node in self.inventory() {
            let Some(name) = line(node, "name") else {
                continue;
            };
            let quantity = number(node, "quantity").map_or(1, |count| count.max(0) as u32);
            if let Some(coin) = coin(&name) {
                self.sheet.coins[coin] = self.sheet.coins[coin].saturating_add(quantity);
                continue;
            }
            let detail = line(node, "detail")
                .unwrap_or_default()
                .to_ascii_lowercase();
            let (text, source) = text(node, "text").map(described).unwrap_or_default();
            let attunement = detail.contains("requires attunement");
            self.sheet.items.push(Item {
                kind: match number(node, "type") {
                    Some(1) => ItemKind::Armor,
                    Some(5 | 6) => ItemKind::Weapon,
                    Some(7) => ItemKind::Ammunition,
                    Some(13) => ItemKind::Scroll,
                    _ => ItemKind::Unknown,
                },
                name,
                quantity: Some(quantity),
                equipped: child(node, "slot").is_some(),
                attuned: number(node, "attuned").is_some_and(|on| on > 0),
                requires_attunement: attunement,
                text,
                source,
                damage: damage(node, "damage1H", 0),
                ..Default::default()
            });
        }
        // A bag is an item too. One without weight or price is only a heading.
        for bag in children(self.character, "container") {
            let worth = child(bag, "value").is_some() || child(bag, "weight").is_some();
            let Some(name) = line(bag, "name").filter(|_| worth) else {
                continue;
            };
            let (text, source) = text(bag, "text").map(described).unwrap_or_default();
            self.sheet.items.push(Item {
                name,
                kind: ItemKind::Gear,
                quantity: Some(1),
                text,
                source,
                ..Default::default()
            });
        }
    }

    /// Armor Class from what is worn. The app works it out each time and does not save it.
    fn armor(&mut self) {
        let armor: Vec<_> = self
            .inventory()
            .into_iter()
            .filter(|node| number(*node, "type") == Some(1))
            .collect();
        // Older files do not say what is worn; then all of it counts.
        let marked = self
            .inventory()
            .iter()
            .any(|node| child(*node, "slot").is_some());
        let dexterity = self.modifier(1);
        let mut suit: Option<(i32, bool)> = None;
        let mut shield = 0;
        for node in armor {
            if marked && child(node, "slot").is_none() {
                continue;
            }
            let name = line(node, "name").unwrap_or_default();
            let detail = line(node, "detail")
                .unwrap_or_default()
                .to_ascii_lowercase();
            let entry = library::item(&name, self.sheet.modern);
            let kind = entry.map_or_else(String::new, |entry| entry.sub.to_ascii_lowercase());
            let mut value = number(node, "ac").unwrap_or(0);
            let base = library::without_bonus(&name);
            if base != name
                && entry
                    .and_then(|entry| entry.fact("Armor Class"))
                    .is_some_and(|plain| {
                        plain
                            .trim_start_matches('+')
                            .starts_with(&value.to_string())
                    })
            {
                // The file keeps the plain armor's value beside a "+1" in the name.
                value += name
                    .split('+')
                    .nth(1)
                    .and_then(|tail| tail.chars().next()?.to_digit(10))
                    .unwrap_or(0) as i32;
            }
            if name.to_ascii_lowercase().contains("shield") || detail.contains("shield") {
                shield = shield.max(if value > 0 { value } else { 2 });
                continue;
            }
            let is = |word: &str| detail.contains(word) || kind.contains(word);
            let heavy = is("heavy") || !is("light") && !is("medium") && value >= 16;
            let total = value
                + if heavy {
                    0
                } else if is("medium") || !is("light") && value >= 13 {
                    dexterity.min(2)
                } else {
                    dexterity
                };
            if suit.is_none_or(|(known, _)| total > known) {
                suit = Some((total, heavy));
            }
        }
        let has = |class: &str| {
            self.sheet
                .classes
                .iter()
                .any(|entry| entry.name.eq_ignore_ascii_case(class))
        };
        let bare = 10 + dexterity;
        let base = match suit {
            Some((total, _)) => {
                total + i32::from(self.sheet.feature_named("Fighting Style: Defense"))
            }
            None if has("Barbarian") => bare + self.modifier(2),
            None if has("Monk") && shield == 0 => bare + self.modifier(4),
            None if self.sheet.feature_named("Draconic Resilience") => bare + 3,
            None => bare,
        };
        self.sheet.armor_class = Some(base + shield);
        if let Some(speed) = child(self.character, "race").and_then(|race| number(race, "speed")) {
            let faster: i32 = self
                .sheet
                .classes
                .iter()
                .filter(|class| match suit {
                    Some((_, heavy)) => !heavy && !class.name.eq_ignore_ascii_case("monk"),
                    None => shield == 0 || !class.name.eq_ignore_ascii_case("monk"),
                })
                .map(|class| numbers::extra_speed(&class.name, class.level))
                .sum();
            self.sheet.speed = Some(format!("{} ft.", speed + faster));
        }
    }

    fn spells(&mut self, class: Node<'a, 'doc>) {
        let nodes: Vec<_> = children(class, "spell").collect();
        if nodes.is_empty() {
            return;
        }
        let name = split_bracket(&line(class, "name").unwrap_or_default()).0;
        let ability = number(class, "spellAbility")
            .and_then(|index| ABILITIES.get(usize::try_from(index).ok()?).copied())
            .or_else(|| numbers::spell_ability(&name));
        self.sheet.casting.push(Caster {
            class: name.clone(),
            ability: ability.map(str::to_owned),
            ..Default::default()
        });
        let ready = |node: Node<'_, '_>| number(node, "prepared").is_some_and(|on| on > 0);
        // A class that knows its spells never marks one as prepared.
        let prepares = nodes.iter().any(|node| ready(*node));
        for node in nodes {
            let Some(written) = line(node, "name") else {
                continue;
            };
            let (text, source) = text(node, "text").map(described).unwrap_or_default();
            let has = |tag| number(node, tag).is_some_and(|on| on > 0);
            let duration = line(node, "duration");
            // A file made by hand can name a spell and nothing else.
            let detailed = duration.is_some() || child(node, "range").is_some();
            self.sheet.spells.push(Spell {
                name: without_edition(&written),
                level: number(node, "level")
                    .map_or(Some(0), |level| u8::try_from(level).ok())
                    .filter(|level| *level <= 9),
                school: number(node, "school")
                    .and_then(|school| SCHOOLS.get(usize::try_from(school).ok()?.checked_sub(1)?))
                    .map(|school| (*school).to_owned()),
                time: line(node, "time"),
                range: line(node, "range"),
                components: detailed.then(|| ["v", "s", "m"].map(has)),
                material: line(node, "materials"),
                concentration: duration
                    .as_ref()
                    .map(|text| text.to_ascii_lowercase().starts_with("concentration")),
                duration,
                ritual: detailed.then(|| has("ritual")),
                prepared: prepares.then(|| ready(node)),
                caster: Some(name.clone()),
                text,
                source,
                ..Default::default()
            });
        }
    }

    /// The file's own slots, unless a warlock's are among them: those come back sooner, and the
    /// file does not say which are which.
    fn slots(&mut self) {
        let pact = self.sheet.classes.iter().any(|class| {
            let subclass = class.subclass.as_deref();
            numbers::casting(&class.name, subclass, self.sheet.modern) == Casting::Pact
        });
        let written = text(self.character, "slots").or_else(|| {
            let class = child(self.character, "class")?;
            text(class, "slots")
        });
        let Some(written) = written.filter(|_| !pact) else {
            return;
        };
        let mut slots = SpellSlots::default();
        for (slot, count) in slots.standard.iter_mut().zip(written.split(',').skip(1)) {
            *slot = whole(count)
                .and_then(|count| u16::try_from(count).ok())
                .unwrap_or(0);
        }
        self.sheet.slots = Some(slots);
    }

    fn attacks(&mut self) {
        let skilled: String = children(self.character, "class")
            .filter_map(|class| text(class, "weapons"))
            .chain(children(self.character, "note").filter_map(|note| {
                text(note, "name")
                    .filter(|name| name.to_ascii_lowercase().contains("proficienc"))
                    .and(text(note, "text"))
            }))
            .collect::<Vec<_>>()
            .join("\n")
            .to_ascii_lowercase();
        let monk = self
            .sheet
            .classes
            .iter()
            .find(|class| class.name.eq_ignore_ascii_case("monk"))
            .map(|class| numbers::martial_arts(class.level, self.sheet.modern));
        for node in self.inventory() {
            let Some(name) = line(node, "name") else {
                continue;
            };
            let kind = number(node, "type").unwrap_or(0);
            if !matches!(kind, 5 | 6) {
                continue;
            }
            let Some((dice, damage_type)) = weapon_damage(node, &name, self.sheet.modern) else {
                continue;
            };
            let ranged = kind == 6;
            let properties = number(node, "weaponProperty").unwrap_or(0);
            let has = |bit: i32| properties & bit != 0;
            let detail = line(node, "detail")
                .unwrap_or_default()
                .to_ascii_lowercase();
            let martial = has(property::MARTIAL) || detail.contains("martial");
            let base = library::without_bonus(&name).to_ascii_lowercase();
            let nimble = has(property::FINESSE)
                || monk.is_some()
                    && (!martial || base == "shortsword")
                    && !has(property::TWO_HANDED);
            let ability = if ranged || nimble && self.modifier(1) > self.modifier(0) {
                1
            } else {
                0
            };
            let trained = skilled.is_empty()
                || skilled.contains(if martial { "martial" } else { "simple" })
                || skilled
                    .split([',', '\n', ';'])
                    .map(|word| word.trim().trim_end_matches('s'))
                    .any(|word| {
                        !word.is_empty()
                            && (base.contains(word) || library::key(word) == library::key(&base))
                    });
            let named = name
                .split_once('+')
                .and_then(|(_, tail)| tail.chars().next()?.to_digit(10))
                .unwrap_or(0) as i32;
            let magic: i32 = children(node, "mod")
                .filter(|node| number(*node, "type") == Some(3))
                .filter_map(|node| number(node, "value"))
                .sum();
            let modifier = self.modifier(ability);
            let bonus = modifier + if trained { self.proficiency } else { 0 } + magic.max(named);
            let mut notes: Vec<String> = property::NAMES
                .iter()
                .filter(|(bit, _)| has(*bit))
                .map(|(_, name)| (*name).to_owned())
                .collect();
            notes.extend(
                damage(node, "damage2H", modifier + named)
                    .map(|damage| format!("{damage} with two hands")),
            );
            let range = match (number(node, "weaponRange"), number(node, "weaponLongRange")) {
                (Some(near), Some(far)) if far > near => format!("{near}/{far} ft."),
                (Some(near), _) if near > 0 => format!("{near} ft."),
                _ => "5 ft.".into(),
            };
            self.sheet.attacks.push(Attack {
                name,
                range: Some(range),
                bonus: Some(bonus),
                damage: Some(with_bonus(&dice, modifier + named, &damage_type)),
                notes: (!notes.is_empty()).then(|| notes.join(", ")),
            });
        }
        if let Some(die) = monk {
            let modifier = self.modifier(0).max(self.modifier(1));
            self.sheet.attacks.push(Attack {
                name: "Unarmed Strike".into(),
                range: Some("5 ft.".into()),
                bonus: Some(modifier + self.proficiency),
                damage: Some(with_bonus(&format!("1d{die}"), modifier, "bludgeoning")),
                notes: None,
            });
        }
        // Rows the player typed in already hold their final numbers.
        for node in children(self.character, "attack") {
            let Some(name) = line(node, "name") else {
                continue;
            };
            if self.sheet.attacks.iter().any(|known| known.name == name) {
                continue;
            }
            self.sheet.attacks.push(Attack {
                name,
                range: None,
                bonus: number(node, "attackBonus").filter(|bonus| *bonus != 0),
                damage: damage(node, "damage", 0),
                notes: line(node, "text"),
            });
        }
    }

    /// Counters the player keeps in the app, such as "Luck" or "Bardic Inspiration (d8)".
    fn trackers(&mut self) {
        let nodes: Vec<_> = self
            .character
            .descendants()
            .filter(|node| node.has_tag_name("tracker") && !upcoming(*node))
            .collect();
        for node in nodes {
            let Some(label) = line(node, "label") else {
                continue;
            };
            let Some(count) = number(node, "formula")
                .or_else(|| number(node, "value"))
                .and_then(|count| u32::try_from(count).ok())
                .filter(|count| *count > 0)
            else {
                continue;
            };
            let period = match number(node, "resetType") {
                Some(1) => "Short Rest",
                Some(2) => "Long Rest",
                _ => "Charges",
            };
            let wanted = library::key(&split_bracket(&label).0);
            let matching = |feature: &&mut Feature| {
                let name = library::key(&split_bracket(&feature.name).0);
                let (short, long) = if name.len() < wanted.len() {
                    (&name, &wanted)
                } else {
                    (&wanted, &name)
                };
                short.len() >= 2
                    && (short == long || short.len() >= 4 && long.starts_with(short.as_str()))
            };
            match self.sheet.features.iter_mut().find(matching) {
                Some(feature) => feature.activity.uses = Some((count, period)),
                None => {
                    let mut feature = Feature {
                        name: label,
                        ..Default::default()
                    };
                    feature.activity.uses = Some((count, period));
                    self.add(feature);
                }
            }
        }
    }

    fn notes(&mut self) {
        let mut tools = Vec::new();
        for class in children(self.character, "class") {
            tools.extend(line(class, "tools"));
        }
        for note in children(self.character, "note") {
            let name = text(note, "name").unwrap_or_default().to_ascii_lowercase();
            let lines = text(note, "text").unwrap_or_default().lines();
            if name.contains("language") {
                self.sheet
                    .languages
                    .extend(lines.map(squeeze).filter(|line| !line.is_empty()));
            } else if name.contains("proficienc") || name.contains("tool") {
                tools.extend(lines.map(squeeze));
            }
        }
        for tool in tools.iter().flat_map(|line| line.split([',', ';'])) {
            let tool = tool.trim();
            if is_tool(tool) && !self.sheet.tools.iter().any(|(known, _)| known == tool) {
                self.sheet
                    .tools
                    .push((tool.to_owned(), RollProficiency::Full));
            }
        }
    }
}

fn full(trained: bool) -> RollProficiency {
    if trained {
        RollProficiency::Full
    } else {
        RollProficiency::None
    }
}

/// "Gnome (Rock)" as "Gnome" and "Rock"; also "Fighter [2024]".
fn split_bracket(name: &str) -> (String, Option<String>) {
    let Some((head, tail)) = name.split_once(['(', '[']) else {
        return (name.trim().to_owned(), None);
    };
    let inside = tail.trim_end().trim_end_matches([')', ']']).trim();
    (head.trim().to_owned(), Some(inside.to_owned()))
}

fn is_edition(text: &str) -> bool {
    text.contains("2024") || text.contains("5.5") || text.contains("2014")
}

fn without_edition(name: &str) -> String {
    match split_bracket(name) {
        (head, Some(bracket)) if is_edition(&bracket) => head,
        _ => name.to_owned(),
    }
}

/// The subclass, from the choice that names it or from the prefix its features share.
fn subclass(class: Node<'_, '_>) -> Option<String> {
    let names: Vec<_> = children(class, "feat")
        .filter_map(|feat| line(feat, "name"))
        .collect();
    let split = || names.iter().filter_map(|name| name.split_once(": "));
    split()
        .find(|(label, _)| SUBCLASS_LABELS.contains(&label.to_ascii_lowercase().as_str()))
        .map(|(_, name)| name)
        .or_else(|| {
            split()
                .map(|(label, _)| label)
                .find(|label| !OTHER_LABELS.contains(&label.to_ascii_lowercase().as_str()))
        })
        .map(without_edition)
}

/// A trait, class feature or feat, without the rows that only describe the character.
fn feature(node: Node<'_, '_>) -> Option<Feature> {
    let name = without_edition(&line(node, "name")?);
    if matches!(name.as_str(), "Description" | "Suggested Characteristics") {
        return None;
    }
    let (text, source) = text(node, "text").map(described).unwrap_or_default();
    Some(Feature {
        name,
        text,
        source,
        ..Default::default()
    })
}

/// The app ends a text with "Source: Player's Handbook, p. 211". This takes that line off.
fn described(text: &str) -> (Vec<ContentNode>, Option<String>) {
    let mut kept = Vec::new();
    let mut book = None;
    let mut lines = text.lines().peekable();
    while let Some(line) = lines.next() {
        let Some(named) = line.trim().strip_prefix("Source:") else {
            kept.push(line);
            continue;
        };
        let named = if named.trim().is_empty() {
            lines.next().unwrap_or_default()
        } else {
            named
        };
        // "Player's Handbook (2024) p. 60, Another Book p. 3" names the first book.
        let named = named.split(" p.").next().unwrap_or_default();
        book = Some(squeeze(named.trim_end().trim_end_matches(',')));
        // Any books after the first are on lines of their own.
        while lines.next_if(|line| line.contains(" p.")).is_some() {}
    }
    let book = book.filter(|book| !book.is_empty());
    (paragraphs(&kept.join("\n")), book)
}

fn coin(name: &str) -> Option<usize> {
    let lower = name.to_ascii_lowercase();
    [
        "copper (cp)",
        "silver (sp)",
        "electrum (ep)",
        "gold (gp)",
        "platinum (pp)",
    ]
    .iter()
    .position(|coin| lower == *coin || lower == coin.split(' ').next().unwrap_or_default())
}

/// The damage in `tag` with `bonus` added, and the type when the app's number for it is known.
fn damage(node: Node<'_, '_>, tag: &str, bonus: i32) -> Option<String> {
    let kind = match number(node, "damageType") {
        Some(1) => "bludgeoning",
        Some(2) => "piercing",
        Some(3) => "slashing",
        Some(13) => "psychic",
        _ => "",
    };
    Some(with_bonus(&line(node, tag)?, bonus, kind))
}

/// A weapon's die and damage type: the file's, or the free rules' for a weapon it only names.
fn weapon_damage(node: Node<'_, '_>, name: &str, modern: bool) -> Option<(String, String)> {
    let written = damage(node, "damage1H", 0)
        .or_else(|| Some(library::item(name, modern)?.fact("Damage")?.to_owned()))?;
    let (dice, kind) = written.split_once(' ').unwrap_or((&written, ""));
    Some((dice.to_owned(), kind.to_owned()))
}

fn with_bonus(dice: &str, bonus: i32, kind: &str) -> String {
    let bonus = if bonus == 0 {
        String::new()
    } else {
        format!("{bonus:+}")
    };
    squeeze(&format!("{dice}{bonus} {kind}"))
}

fn is_tool(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    if lower.is_empty() || lower.contains("choice") || lower.contains("choose") {
        return false;
    }
    [
        "tools",
        "kit",
        "supplies",
        "utensils",
        "instrument",
        "vehicle",
        "gaming set",
        "dice set",
        "card set",
        "chess set",
    ]
    .iter()
    .any(|word| lower.contains(word))
        && !lower.ends_with(" tools:")
        && !matches!(
            lower.as_str(),
            "tools" | "artisan tools" | "artisan's tools"
        )
        || [
            "bagpipes",
            "drum",
            "dulcimer",
            "flute",
            "horn",
            "lute",
            "lyre",
            "pan flute",
            "shawm",
            "viol",
        ]
        .contains(&lower.as_str())
}

//! A character exported from Fantasy Grounds (the 5E ruleset). The file is a copy of the
//! character's database node, so most totals are in it already.

use roxmltree::Node;

use super::{
    library,
    numbers::{self, Casting},
    sheet::{
        Attack, Caster, Check, Class, Feature, Item, ItemKind, Origin, Sheet, Spell, ability_index,
    },
    text::{element, squeeze},
    xml::{child, document, line, number, text},
};
use crate::aurora::{ABILITIES, ContentNode, ProfileSection, RollProficiency, SKILLS, SpellSlots};

pub(super) fn read(source: &str) -> Result<Sheet, String> {
    let document = document(source)?;
    let Some(character) = child(document.root_element(), "character") else {
        return Err(
            "this Fantasy Grounds file has no character in it. In Fantasy Grounds, choose Export \
             in the character selection window"
                .into(),
        );
    };
    let strength = child(character, "abilities").and_then(|node| child(node, "strength"));
    if strength.is_none() || child(character, "classes").is_none() {
        return Err(
            "this Fantasy Grounds character does not use the Fifth Edition (5E) ruleset".into(),
        );
    }
    Ok(Reader::new(character).sheet())
}

struct Reader<'a, 'doc> {
    character: Node<'a, 'doc>,
    proficiency: i32,
    sheet: Sheet,
}

/// The rows of a list, which Fantasy Grounds names "id-00001" and so on.
fn rows<'a, 'doc: 'a>(node: Node<'a, 'doc>, tag: &str) -> impl Iterator<Item = Node<'a, 'doc>> {
    child(node, tag)
        .into_iter()
        .flat_map(|list| list.children().filter(Node::is_element))
}

fn inside(node: Node<'_, '_>, path: [&str; 2]) -> Option<i32> {
    number(child(node, path[0])?, path[1])
}

impl<'a, 'doc: 'a> Reader<'a, 'doc> {
    fn new(character: Node<'a, 'doc>) -> Self {
        Self {
            character,
            proficiency: 2,
            sheet: Sheet::default(),
        }
    }

    fn sheet(mut self) -> Sheet {
        let character = self.character;
        self.sheet.name = line(character, "name").unwrap_or_default();
        self.classes();
        let level = self.sheet.level().clamp(1, 20) as i32;
        self.proficiency = number(character, "profbonus")
            .filter(|bonus| *bonus > 0)
            .unwrap_or(2 + (level - 1) / 4);
        self.sheet.proficiency = Some(self.proficiency);
        self.checks();
        self.sheet.max_hp = inside(character, ["hp", "total"]).filter(|points| *points > 0);
        self.sheet.armor_class = child(character, "defenses")
            .and_then(|defenses| inside(defenses, ["ac", "total"]))
            .filter(|total| *total > 0);
        self.sheet.initiative = inside(character, ["initiative", "total"]);
        self.sheet.speed = inside(character, ["speed", "total"]).map(|feet| format!("{feet} ft."));
        self.sheet.passive[0] = number(character, "perception").filter(|total| *total > 0);
        self.origins();
        self.features();
        self.attacks();
        self.items();
        self.powers();
        self.slots();
        self.sheet
    }

    fn modifier(&self, ability: usize) -> i32 {
        (self.sheet.scores[ability].unwrap_or(10) - 10).div_euclid(2)
    }

    fn classes(&mut self) {
        let mut recent = 0;
        for class in rows(self.character, "classes") {
            let Some(name) = line(class, "name") else {
                continue;
            };
            let record = child(class, "shortcut")
                .and_then(|link| text(link, "recordname"))
                .unwrap_or_default();
            let new = text(class, "version") == Some("2024") || record.contains("2024");
            recent += usize::from(new);
            self.sheet.classes.push(Class {
                name,
                subclass: line(class, "specialization"),
                level: number(class, "level").map_or(0, |level| level.max(0) as u32),
                hit_die: text(class, "hddie").and_then(|die| die.rsplit('d').next()?.parse().ok()),
            });
        }
        self.sheet.modern = recent > 0 && recent * 2 >= self.sheet.classes.len();
    }

    fn checks(&mut self) {
        let abilities = child(self.character, "abilities");
        for (index, name) in ABILITIES.iter().enumerate() {
            let Some(node) =
                abilities.and_then(|abilities| child(abilities, &name.to_ascii_lowercase()))
            else {
                continue;
            };
            self.sheet.scores[index] = number(node, "score");
            self.sheet.saves[index] = Check {
                training: Some(if number(node, "saveprof") == Some(1) {
                    RollProficiency::Full
                } else {
                    RollProficiency::None
                }),
                total: number(node, "save"),
            };
        }
        for skill in self.sheet.skills.iter_mut() {
            skill.training = Some(RollProficiency::None);
        }
        for node in rows(self.character, "skilllist") {
            let name = line(node, "name").unwrap_or_default();
            let Some(index) = SKILLS
                .iter()
                .position(|(skill, _)| skill.eq_ignore_ascii_case(&name))
            else {
                continue;
            };
            self.sheet.skills[index] = Check {
                training: Some(match number(node, "prof") {
                    Some(1) => RollProficiency::Full,
                    Some(2) => RollProficiency::Expertise,
                    Some(3) => RollProficiency::Half,
                    _ => RollProficiency::None,
                }),
                total: number(node, "total"),
            };
        }
    }

    fn origins(&mut self) {
        let character = self.character;
        self.sheet.race = line(character, "race");
        self.sheet.background = line(character, "background");
        self.sheet.senses = line(character, "senses")
            .unwrap_or_default()
            .split([',', ';'])
            .map(squeeze)
            .filter(|sense| !sense.is_empty())
            .collect();
        self.sheet.languages = rows(character, "languagelist")
            .filter_map(|node| line(node, "name"))
            .collect();
        for node in rows(character, "proficiencylist") {
            let name = line(node, "name").unwrap_or_default();
            let Some((kind, tools)) = name.split_once(':') else {
                continue;
            };
            if kind.trim().to_ascii_lowercase().starts_with("tool") {
                for tool in tools
                    .split(',')
                    .map(str::trim)
                    .filter(|tool| !tool.is_empty())
                {
                    self.sheet
                        .tools
                        .push((tool.to_owned(), RollProficiency::Full));
                }
            }
        }
        use ProfileSection::{Identity, Lore, Personality};
        for (section, label, tag) in [
            (Identity, "Alignment", "alignment"),
            (Personality, "Traits", "personalitytraits"),
            (Personality, "Ideals", "ideals"),
            (Personality, "Bonds", "bonds"),
            (Personality, "Flaws", "flaws"),
            (Lore, "Appearance", "appearance"),
        ] {
            let value = line(character, tag).unwrap_or_default();
            self.sheet.fields.push((section, label, value));
        }
        for node in rows(character, "coins") {
            let coin = line(node, "name").unwrap_or_default().to_ascii_lowercase();
            if let Some(index) = ["cp", "sp", "ep", "gp", "pp"]
                .iter()
                .position(|name| *name == coin)
            {
                let amount = number(node, "amount").unwrap_or(0).max(0) as u32;
                self.sheet.coins[index] = self.sheet.coins[index].saturating_add(amount);
            }
        }
    }

    fn features(&mut self) {
        for (tag, origin) in [("traitlist", Origin::Race), ("featlist", Origin::Feat)] {
            for node in rows(self.character, tag) {
                if let Some(feature) = feature(node, origin.clone()) {
                    self.sheet.features.push(feature);
                }
            }
        }
        let background = library::key(self.sheet.background.as_deref().unwrap_or_default());
        // The class whose features came last: a subclass feature often has no source.
        let mut last = (self.sheet.classes.len() == 1).then_some(0);
        for node in rows(self.character, "featurelist") {
            let source = library::key(&line(node, "source").unwrap_or_default());
            let class = self
                .sheet
                .classes
                .iter()
                .position(|class| library::key(&class.name) == source);
            let origin = if let Some(index) = class {
                last = Some(index);
                Origin::Class(self.sheet.classes[index].name.clone())
            } else if !source.is_empty() && source == background {
                Origin::Background
            } else if let Some(index) = last {
                Origin::Subclass(self.sheet.classes[index].name.clone())
            } else {
                Origin::Other
            };
            let Some(feature) = feature(node, origin) else {
                continue;
            };
            if let Some(index) = last
                && self.sheet.classes[index].subclass.is_none()
                && names_a_subclass(&feature.name)
            {
                self.sheet.classes[index].subclass = Some(feature.name.clone());
            }
            self.sheet.features.push(feature);
        }
    }

    fn attacks(&mut self) {
        for node in rows(self.character, "weaponlist") {
            let Some(name) = line(node, "name") else {
                continue;
            };
            let properties = line(node, "properties").unwrap_or_default();
            let lower = properties.to_ascii_lowercase();
            // 0 is melee, 1 is ranged and 2 is thrown.
            let ranged = number(node, "type") == Some(1);
            let nimble = lower.contains("finesse") && self.modifier(1) > self.modifier(0);
            let ability = line(node, "attackstat")
                .and_then(|name| ability_index(&name).filter(|_| name != "base"))
                .unwrap_or(usize::from(ranged || nimble));
            // Absent means the app has not been asked, and a character carries what they can use.
            let trained = number(node, "prof") != Some(0);
            let bonus = self.modifier(ability)
                + if trained { self.proficiency } else { 0 }
                + number(node, "attackbonus").unwrap_or(0);
            let mut parts = Vec::new();
            let mut magical = false;
            for part in rows(node, "damagelist") {
                let modifier = match line(part, "stat").as_deref() {
                    None => 0,
                    Some("base") => self.modifier(ability),
                    Some(name) => ability_index(name).map_or(0, |index| self.modifier(index)),
                };
                let flat = modifier + number(part, "bonus").unwrap_or(0);
                let mut kinds: Vec<_> = text(part, "type")
                    .unwrap_or_default()
                    .split(',')
                    .map(|kind| kind.trim().to_ascii_lowercase())
                    .filter(|kind| !kind.is_empty())
                    .collect();
                magical |= kinds.iter().any(|kind| kind == "magic");
                kinds.retain(|kind| kind != "magic");
                let mut dice = dice(text(part, "dice").unwrap_or_default());
                // Some exports lose the die; the free rules know it for a common weapon.
                if dice.is_empty() && parts.is_empty() {
                    dice = library::item(&name, self.sheet.modern)
                        .and_then(|entry| entry.fact("Damage")?.split(' ').next())
                        .unwrap_or_default()
                        .to_owned();
                }
                let amount = match (dice.is_empty(), flat) {
                    (true, 0) => continue,
                    (true, flat) => flat.to_string(),
                    (false, 0) => dice,
                    (false, flat) => format!("{dice}{flat:+}"),
                };
                parts.push(squeeze(&format!("{amount} {}", kinds.join(" and "))));
            }
            let mut notes: Vec<_> = [properties.clone()]
                .into_iter()
                .filter(|text| !text.is_empty())
                .collect();
            if magical {
                notes.push("Magical".into());
            }
            let attack = Attack {
                name,
                range: Some(distances(&lower).unwrap_or_else(|| {
                    if lower.contains("reach") {
                        "10 ft.".into()
                    } else {
                        "5 ft.".into()
                    }
                })),
                bonus: Some(bonus),
                damage: (!parts.is_empty()).then(|| parts.join(" + ")),
                notes: (!notes.is_empty()).then(|| notes.join(", ")),
            };
            // A thrown weapon has a row for each way to use it, with the same numbers.
            let known = self.sheet.attacks.iter().any(|known| {
                known.name == attack.name
                    && known.bonus == attack.bonus
                    && known.damage == attack.damage
            });
            if !known {
                self.sheet.attacks.push(attack);
            }
        }
    }

    fn items(&mut self) {
        for node in rows(self.character, "inventorylist") {
            // The GM has not told the player yet what an unidentified item is.
            let hidden = number(node, "isidentified") == Some(0);
            let name = if hidden {
                line(node, "nonid_name").or_else(|| Some("Unidentified item".into()))
            } else {
                line(node, "name")
            };
            let Some(name) = name else {
                continue;
            };
            let kind = line(node, "type").unwrap_or_default().to_ascii_lowercase();
            let subtype = line(node, "subtype")
                .unwrap_or_default()
                .to_ascii_lowercase();
            let attunement = line(node, "rarity")
                .is_some_and(|rarity| rarity.to_ascii_lowercase().contains("attunement"));
            self.sheet.items.push(Item {
                kind: if subtype.contains("ammunition") {
                    ItemKind::Ammunition
                } else if kind.contains("weapon") {
                    ItemKind::Weapon
                } else if kind.contains("armor") || kind.contains("shield") {
                    ItemKind::Armor
                } else if kind.contains("potion") {
                    ItemKind::Potion
                } else if kind.contains("scroll") {
                    ItemKind::Scroll
                } else {
                    ItemKind::Unknown
                },
                name,
                quantity: Some(number(node, "count").map_or(1, |count| count.max(0) as u32)),
                equipped: number(node, "carried") == Some(2),
                attuned: number(node, "attune").is_some_and(|on| on > 0),
                requires_attunement: attunement,
                text: if hidden {
                    Vec::new()
                } else {
                    formatted(node, "description")
                },
                damage: line(node, "damage").filter(|_| !hidden),
                ..Default::default()
            });
        }
    }

    /// The Actions tab: spells, and a row with uses for many traits and features.
    fn powers(&mut self) {
        let is_spell = |node: &Node<'_, '_>| {
            let group = line(*node, "group")
                .unwrap_or_default()
                .to_ascii_lowercase();
            group.contains("spell") || line(*node, "components").is_some()
        };
        let (spells, others): (Vec<_>, Vec<_>) = rows(self.character, "powers").partition(is_spell);
        let casters: Vec<_> = self
            .sheet
            .classes
            .iter()
            .filter(|class| {
                numbers::casting(&class.name, class.subclass.as_deref(), self.sheet.modern)
                    != Casting::None
            })
            .map(|class| class.name.clone())
            .collect();
        // "Spells (Cleric)" names its class. "Spells" belongs to the first that casts.
        let class_of = |group: &str| {
            let lower = group.to_ascii_lowercase();
            casters
                .iter()
                .find(|class| lower.contains(&class.to_ascii_lowercase()))
                .or(casters.first())
                .cloned()
        };
        for group in rows(self.character, "powergroup") {
            let name = line(group, "name").unwrap_or_default();
            if !name.to_ascii_lowercase().contains("spell") {
                continue;
            }
            let class = class_of(&name).unwrap_or(name);
            let ability = line(group, "stat").and_then(|stat| ability_index(&stat));
            if self.sheet.casting.iter().any(|known| known.class == class) {
                continue;
            }
            let extra = |tag| number(group, tag).unwrap_or(0);
            let base = ability.map(|ability| self.proficiency + self.modifier(ability));
            self.sheet.casting.push(Caster {
                class,
                ability: ability.map(|ability| ABILITIES[ability].to_owned()),
                attack: base.map(|base| base + extra("atkmod")),
                dc: base.map(|base| 8 + base + extra("savemod")),
            });
        }
        let ready = |node: &Node<'_, '_>| number(*node, "prepared").is_some_and(|count| count > 0);
        let prepares = spells.iter().any(ready);
        for node in spells {
            let Some(written) = line(node, "name") else {
                continue;
            };
            let group = line(node, "group").unwrap_or_default();
            let printed = line(node, "components").unwrap_or_default();
            let (letters, material) = printed.split_once('(').unwrap_or((&printed, ""));
            let duration = line(node, "duration");
            let level = number(node, "level").and_then(|level| u8::try_from(level).ok());
            // Players add reminders to the names: "Detect Magic (C) (RIT) =".
            let name = written
                .split(" (")
                .next()
                .unwrap_or_default()
                .trim_end_matches(['=', ' ', '*'])
                .to_owned();
            self.sheet.spells.push(Spell {
                name,
                level,
                school: line(node, "school")
                    .and_then(|school| Some(school.split(' ').next()?.to_owned())),
                time: line(node, "castingtime"),
                range: line(node, "range"),
                components: (!printed.is_empty())
                    .then(|| ['V', 'S', 'M'].map(|letter| letters.contains(letter))),
                material: Some(material.trim_end_matches(')').to_owned())
                    .filter(|text| !text.is_empty()),
                concentration: duration
                    .as_ref()
                    .map(|text| text.to_ascii_lowercase().starts_with("concentration")),
                duration,
                ritual: number(node, "ritual").map(|on| on > 0),
                prepared: prepares.then(|| ready(&node)),
                caster: class_of(&group),
                text: formatted(node, "description"),
                ..Default::default()
            });
        }
        for node in others {
            let Some(name) = line(node, "name") else {
                continue;
            };
            let count = number(node, "prepared").unwrap_or(0).max(0) as u32;
            let period = match text(node, "usesperiod") {
                Some("enc") => "Short Rest",
                // Something used up for good, such as a potion.
                Some("once") => continue,
                _ => "Long Rest",
            };
            let item = line(node, "group")
                .is_some_and(|group| group.to_ascii_lowercase().starts_with("item"));
            if count == 0 || item {
                continue;
            }
            let wanted = library::key(name.rsplit(": ").next().unwrap_or(&name));
            match self
                .sheet
                .features
                .iter_mut()
                .find(|feature| library::key(&feature.name) == wanted)
            {
                Some(feature) => feature.activity.uses = Some((count, period)),
                None => {
                    let mut feature = Feature {
                        name,
                        text: formatted(node, "description"),
                        ..Default::default()
                    };
                    feature.activity.uses = Some((count, period));
                    self.sheet.features.push(feature);
                }
            }
        }
    }

    fn slots(&mut self) {
        let Some(meta) = child(self.character, "powermeta") else {
            return;
        };
        let mut slots = SpellSlots::default();
        for (name, counts) in [
            ("spellslots", &mut slots.standard),
            ("pactmagicslots", &mut slots.pact),
        ] {
            for (index, count) in counts.iter_mut().enumerate() {
                *count = child(meta, &format!("{name}{}", index + 1))
                    .and_then(|node| number(node, "max"))
                    .and_then(|max| u16::try_from(max).ok())
                    .unwrap_or(0);
            }
        }
        if slots != SpellSlots::default() {
            self.sheet.slots = Some(slots);
        }
    }
}

fn feature(node: Node<'_, '_>, origin: Origin) -> Option<Feature> {
    let mut text = formatted(node, "text");
    if text.is_empty() {
        text = formatted(node, "description");
    }
    Some(Feature {
        name: line(node, "name")?,
        origin,
        text,
        ..Default::default()
    })
}

fn names_a_subclass(name: &str) -> bool {
    [
        "Path of ",
        "College of ",
        "Circle of ",
        "Way of ",
        "Warrior of ",
        "Oath of ",
        "School of ",
    ]
    .iter()
    .any(|start| name.starts_with(start))
}

/// "d6,d6" as "2d6". Newer versions already write "2d6".
fn dice(written: &str) -> String {
    let mut groups: Vec<(u32, &str)> = Vec::new();
    for die in written.split([',', '+']).map(str::trim) {
        let Some((count, faces)) = die.split_once('d') else {
            continue;
        };
        let count = if count.is_empty() {
            1
        } else {
            count.parse().unwrap_or(1)
        };
        match groups.iter_mut().find(|(_, known)| *known == faces) {
            Some((total, _)) => *total += count,
            None => groups.push((count, faces)),
        }
    }
    groups
        .iter()
        .map(|(count, faces)| format!("{count}d{faces}"))
        .collect::<Vec<_>>()
        .join("+")
}

/// "20/60 ft." out of "Finesse, light, thrown (range 20/60)".
fn distances(properties: &str) -> Option<String> {
    let (head, tail) = properties.split_once('/')?;
    let near: String = head
        .chars()
        .rev()
        .take_while(char::is_ascii_digit)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    let far: String = tail.chars().take_while(char::is_ascii_digit).collect();
    (!near.is_empty() && !far.is_empty()).then(|| format!("{near}/{far} ft."))
}

/// Fantasy Grounds' own small set of text tags, as description nodes.
fn formatted(node: Node<'_, '_>, tag: &str) -> Vec<ContentNode> {
    child(node, tag)
        .map(|node| content(node, 0))
        .unwrap_or_default()
}

fn content(node: Node<'_, '_>, depth: usize) -> Vec<ContentNode> {
    if depth > 40 {
        return Vec::new();
    }
    node.children()
        .filter_map(|child| {
            if child.is_text() {
                let text = child.text()?.replace(['\n', '\r', '\t'], " ");
                return (!text.trim().is_empty()).then_some(ContentNode::Text(text));
            }
            let inner = content(child, depth + 1);
            Some(match child.tag_name().name() {
                "h" => element("p", vec![element("strong", inner)]),
                "frame" => element("p", inner),
                "list" => element("ul", inner),
                "b" => element("strong", inner),
                "i" => element("em", inner),
                known @ ("p" | "li" | "u" | "table" | "tr" | "td") => element(known, inner),
                "linklist" => element("ul", inner),
                "link" => element("li", inner),
                _ => return None,
            })
        })
        .collect()
}

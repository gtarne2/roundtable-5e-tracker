//! Numbers from the class tables: spell slots, Hit Dice, and how often a class feature can be
//! used. An app's file is used first; these fill in what it leaves out.

use crate::aurora::SpellSlots;

/// How a class's spell slots grow.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Casting {
    None,
    Full,
    Half,
    /// Half of the level, rounded up, such as the Artificer and the 2024 Paladin and Ranger.
    HalfUp,
    Third,
    Pact,
}

pub(super) fn casting(class: &str, subclass: Option<&str>, modern: bool) -> Casting {
    match class.to_ascii_lowercase().as_str() {
        "bard" | "cleric" | "druid" | "sorcerer" | "wizard" => Casting::Full,
        "paladin" | "ranger" if modern => Casting::HalfUp,
        "paladin" | "ranger" => Casting::Half,
        "artificer" => Casting::HalfUp,
        "warlock" => Casting::Pact,
        "fighter" | "rogue"
            if subclass.is_some_and(|name| {
                let name = name.to_ascii_lowercase();
                name.contains("eldritch knight") || name.contains("arcane trickster")
            }) =>
        {
            Casting::Third
        }
        _ => Casting::None,
    }
}

pub(super) fn hit_die(class: &str) -> Option<u32> {
    Some(match class.to_ascii_lowercase().as_str() {
        "barbarian" => 12,
        "fighter" | "paladin" | "ranger" | "blood hunter" => 10,
        "artificer" | "bard" | "cleric" | "druid" | "monk" | "rogue" | "warlock" => 8,
        "sorcerer" | "wizard" => 6,
        _ => return None,
    })
}

/// The ability a class casts with, for a file that leaves it out.
pub(super) fn spell_ability(class: &str) -> Option<&'static str> {
    Some(match class.to_ascii_lowercase().as_str() {
        "bard" | "paladin" | "sorcerer" | "warlock" => "Charisma",
        "cleric" | "druid" | "ranger" => "Wisdom",
        "artificer" | "fighter" | "rogue" | "wizard" => "Intelligence",
        _ => return None,
    })
}

/// The two saves a class is proficient in, as places in `ABILITIES`.
pub(super) fn saves(class: &str) -> [usize; 2] {
    match class.to_ascii_lowercase().as_str() {
        "barbarian" | "fighter" => [0, 2],
        "monk" | "ranger" => [0, 1],
        "rogue" => [1, 3],
        "bard" => [1, 5],
        "sorcerer" => [2, 5],
        "artificer" => [2, 3],
        "druid" | "wizard" => [3, 4],
        "cleric" | "paladin" | "warlock" => [4, 5],
        // No such ability: a homebrew class gets none by itself.
        _ => [usize::MAX; 2],
    }
}

/// The class whose spell list this class picks from.
pub(super) fn spell_list<'a>(class: &'a str, subclass: Option<&str>) -> &'a str {
    match casting(class, subclass, false) {
        Casting::Third => "Wizard",
        _ => class,
    }
}

/// True for a class that readies its spells again each day.
pub(super) fn prepares(class: &str, modern: bool) -> bool {
    let class = class.to_ascii_lowercase();
    ["artificer", "cleric", "druid", "paladin", "wizard"].contains(&class.as_str())
        || modern && class == "ranger"
}

/// Feet a class adds to walking speed while no heavy armor (or, for a monk, no armor) is worn.
pub(super) fn extra_speed(class: &str, level: u32) -> i32 {
    match class.to_ascii_lowercase().as_str() {
        "barbarian" if level >= 5 => 10,
        "monk" if level >= 2 => 10 + 5 * ((level.min(20) as i32 - 2) / 4),
        _ => 0,
    }
}

/// The die a monk's fists and monk weapons use.
pub(super) fn martial_arts(level: u32, modern: bool) -> u32 {
    let step = [5, 11, 17].iter().filter(|need| level >= **need).count() as u32;
    (if modern { 6 } else { 4 }) + 2 * step
}

/// Slots of 1st to 9th level for a full caster, by level.
const FULL: [[u16; 9]; 20] = [
    [2, 0, 0, 0, 0, 0, 0, 0, 0],
    [3, 0, 0, 0, 0, 0, 0, 0, 0],
    [4, 2, 0, 0, 0, 0, 0, 0, 0],
    [4, 3, 0, 0, 0, 0, 0, 0, 0],
    [4, 3, 2, 0, 0, 0, 0, 0, 0],
    [4, 3, 3, 0, 0, 0, 0, 0, 0],
    [4, 3, 3, 1, 0, 0, 0, 0, 0],
    [4, 3, 3, 2, 0, 0, 0, 0, 0],
    [4, 3, 3, 3, 1, 0, 0, 0, 0],
    [4, 3, 3, 3, 2, 0, 0, 0, 0],
    [4, 3, 3, 3, 2, 1, 0, 0, 0],
    [4, 3, 3, 3, 2, 1, 0, 0, 0],
    [4, 3, 3, 3, 2, 1, 1, 0, 0],
    [4, 3, 3, 3, 2, 1, 1, 0, 0],
    [4, 3, 3, 3, 2, 1, 1, 1, 0],
    [4, 3, 3, 3, 2, 1, 1, 1, 0],
    [4, 3, 3, 3, 2, 1, 1, 1, 1],
    [4, 3, 3, 3, 3, 1, 1, 1, 1],
    [4, 3, 3, 3, 3, 2, 1, 1, 1],
    [4, 3, 3, 3, 3, 2, 2, 1, 1],
];

pub(super) fn slots(classes: &[(Casting, u32)]) -> SpellSlots {
    let mut result = SpellSlots::default();
    let casters: Vec<_> = classes
        .iter()
        .filter(|(kind, _)| !matches!(kind, Casting::None | Casting::Pact))
        .collect();
    let single = casters.len() == 1;
    let level: u32 = casters
        .iter()
        .map(|(kind, level)| match kind {
            Casting::Full => *level,
            Casting::HalfUp => level.div_ceil(2),
            // One class on its own reads its own table, which rounds up once it can cast.
            Casting::Half if single && *level >= 2 => level.div_ceil(2),
            Casting::Half if single => 0,
            Casting::Half => level / 2,
            Casting::Third if single && *level >= 3 => level.div_ceil(3),
            _ => level / 3,
        })
        .sum();
    if level > 0 {
        result.standard = FULL[level.min(20) as usize - 1];
    }
    let pact: u32 = classes
        .iter()
        .filter(|(kind, _)| *kind == Casting::Pact)
        .map(|(_, level)| level)
        .sum();
    if pact > 0 {
        let slot = pact.div_ceil(2).min(5) as usize;
        result.pact[slot - 1] = match pact {
            1 => 1,
            2..=10 => 2,
            11..=16 => 3,
            _ => 4,
        };
    }
    result
}

/// What the class table says about a feature. `amount` is `None` for unlimited use.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct FeatureNumbers {
    pub uses: Option<(u32, &'static str)>,
    pub action: Option<&'static str>,
    /// Values the combat sheet already reads from class features, such as "ki:points".
    pub stats: Vec<(&'static str, i32)>,
}

const SHORT: &str = "Short Rest";
const LONG: &str = "Long Rest";

pub(super) struct Build<'a> {
    pub class: &'a str,
    pub level: u32,
    pub modern: bool,
    pub proficiency: i32,
    pub modifiers: [i32; 6],
}

pub(super) fn feature(name: &str, build: &Build<'_>) -> FeatureNumbers {
    let level = build.level;
    let steps = |first: u32, levels: &[u32]| {
        first + levels.iter().filter(|need| level >= **need).count() as u32
    };
    let [strength, dexterity, _, _, wisdom, charisma] = build.modifiers;
    let at_least_one = |value: i32| u32::try_from(value).unwrap_or(0).max(1);
    let modern = build.modern;
    let class = build.class.to_ascii_lowercase();
    let mut result = FeatureNumbers::default();
    let name = super::library::key(name);
    match (class.as_str(), name.as_str()) {
        ("barbarian", "rage") => {
            result.action = Some("Bonus Action");
            if modern || level < 20 {
                result.uses = Some((steps(2, &[3, 6, 12, 17]), LONG));
            }
        }
        ("bard", "bardicinspiration") => {
            result.action = Some("Bonus Action");
            result.uses = Some((
                at_least_one(charisma),
                if level >= 5 { SHORT } else { LONG },
            ));
        }
        ("cleric" | "paladin", "channeldivinity") => {
            let count = match (class.as_str(), modern) {
                ("cleric", false) => steps(1, &[6, 18]),
                ("cleric", true) => steps(2, &[6, 18]),
                (_, false) => 1,
                (_, true) => steps(2, &[11]),
            };
            // A 2024 short rest brings back one use, so only the long rest refills the pool. The sheet
            // reads the one use from the feature's own text (R182).
            result.uses = Some((count, if modern { LONG } else { SHORT }));
            if !modern {
                result.stats.push(("channel divinity:count", count as i32));
            }
        }
        ("druid", "wildshape") => {
            result.action = Some(if modern { "Bonus Action" } else { "Action" });
            let count = if modern { steps(2, &[6, 17]) } else { 2 };
            if modern || level < 20 {
                result.uses = Some((count, if modern { LONG } else { SHORT }));
            }
        }
        ("fighter", "secondwind") => {
            result.action = Some("Bonus Action");
            result.uses = Some(if modern {
                (steps(2, &[4, 10]), LONG)
            } else {
                (1, SHORT)
            });
        }
        ("fighter", "actionsurge") => result.uses = Some((steps(1, &[17]), SHORT)),
        ("fighter", "indomitable") => result.uses = Some((steps(1, &[13, 17]), LONG)),
        ("fighter", "combatsuperiority") => {
            let count = steps(4, &[7, 15]);
            result.uses = Some((count, SHORT));
            result.stats.push(("superiority dice:amount", count as i32));
            result.stats.push((
                "superiority dice:dc",
                8 + build.proficiency + strength.max(dexterity),
            ));
        }
        ("monk", "ki" | "monksfocus") => {
            result.uses = Some((level, SHORT));
            if !modern {
                result.stats.push(("ki:points", level as i32));
                result.stats.push(("ki:dc", 8 + build.proficiency + wisdom));
            }
        }
        ("paladin", "layonhands") => {
            result.action = Some(if modern { "Bonus Action" } else { "Action" });
            result.uses = Some((5 * level, LONG));
            result
                .stats
                .push(("lay on hands:hp pool", 5 * level as i32));
        }
        ("paladin", "divinesense") => {
            result.action = Some("Action");
            result.uses = Some((at_least_one(1 + charisma), LONG));
        }
        ("rogue", "sneakattack") => {
            result
                .stats
                .push(("sneak-attack:count", level.div_ceil(2) as i32));
            result.stats.push(("sneak-attack:die", 6));
        }
        ("sorcerer", "fontofmagic" | "sorcerypoints") => {
            result.uses = Some((level, LONG));
            result.stats.push(("sorcery-points", level as i32));
        }
        ("wizard", "arcanerecovery") => result.uses = Some((1, LONG)),
        ("fighter", "extraattack" | "twoextraattacks" | "threeextraattacks") => {
            result
                .stats
                .push(("extra attack:count", steps(1, &[5, 11, 20]) as i32));
        }
        (_, "extraattack") => result.stats.push(("extra attack:count", 2)),
        _ => {}
    }
    result
}

/// The "2/Long Rest" amount for a period an app names in its own way.
pub(super) fn period(text: &str) -> &'static str {
    let text = text.to_ascii_lowercase();
    match text.as_str() {
        "sr" => return SHORT,
        "lr" => return LONG,
        _ => {}
    }
    if text.contains("short") {
        SHORT
    } else if text.contains("long") {
        LONG
    } else if ["day", "dawn", "dusk"]
        .iter()
        .any(|word| text.contains(word))
    {
        "Day"
    } else {
        "Charges"
    }
}

/// A book name from the code or the short title an app prints beside a rule. The second value
/// is true for the 2024 rules.
pub(super) fn book(code: &str) -> Option<(String, bool)> {
    let trimmed = code.trim();
    if trimmed.is_empty() {
        return None;
    }
    let upper = trimmed.to_uppercase();
    let modern = upper.contains("2024")
        || upper.contains("'24")
        || upper.contains("’24")
        || upper.contains("5.2")
        || upper.starts_with("XPHB")
        || upper.starts_with("XDMG");
    let compact: String = upper
        .replace("2024", "")
        .replace("2014", "")
        .chars()
        .filter(char::is_ascii_alphabetic)
        .collect();
    let name = match compact.as_str() {
        "PHB"
        | "XPHB"
        | "PLAYERSHANDBOOK"
        | "SRD"
        | "BR"
        | "BASICRULES"
        | "FREERULES"
        | "DDBASICRULES"
        | "DDFREERULES"
        | "SYSTEMREFERENCEDOCUMENT" => {
            if modern {
                "Player's Handbook (2024)"
            } else {
                "Player's Handbook"
            }
        }
        "DMG" | "XDMG" | "DUNGEONMASTERSGUIDE" => {
            if modern {
                "Dungeon Master's Guide (2024)"
            } else {
                "Dungeon Master's Guide"
            }
        }
        "XGTE" | "XGE" => "Xanathar's Guide to Everything",
        "TCOE" | "TCE" => "Tasha's Cauldron of Everything",
        "SCAG" => "Sword Coast Adventurer's Guide",
        "EE" | "EEPC" => "Elemental Evil Player's Companion",
        "FTOD" | "FTD" => "Fizban's Treasury of Dragons",
        "MOTM" | "MMOTM" | "MPMM" => "Mordenkainen Presents: Monsters of the Multiverse",
        "VGTM" | "VGM" => "Volo's Guide to Monsters",
        "MTOF" | "MTF" => "Mordenkainen's Tome of Foes",
        "ERLW" | "EBERRON" => "Eberron: Rising from the Last War",
        "EFOTA" | "EFA" => "Eberron: Forge of the Artificer",
        "EGTW" | "EGW" => "Explorer's Guide to Wildemount",
        "GGTR" | "GGR" => "Guildmasters' Guide to Ravnica",
        "MOOT" | "MOT" => "Mythic Odysseys of Theros",
        "VRGTR" | "VRGR" => "Van Richten's Guide to Ravenloft",
        "BPGOTG" | "GOTG" | "BGG" => "Bigby Presents: Glory of the Giants",
        "TBOMT" | "BOMT" | "BMT" => "The Book of Many Things",
        "SACOC" | "SCC" => "Strixhaven: A Curriculum of Chaos",
        "SAIS" | "AAG" => "Astral Adventurer's Guide",
        "SOTDQ" | "DSOTDQ" => "Dragonlance: Shadow of the Dragon Queen",
        "FRHOF" => "Forgotten Realms: Heroes of Faerûn",
        "AI" => "Acquisitions Incorporated",
        _ => return Some((trimmed.to_owned(), modern)),
    };
    Some((name.to_owned(), modern))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slots_follow_the_class_tables() {
        let one = |kind, level| slots(&[(kind, level)]).standard;
        assert_eq!(one(Casting::Full, 5)[..4], [4, 3, 2, 0]);
        assert_eq!(one(Casting::Half, 1), [0; 9]);
        assert_eq!(one(Casting::Half, 5)[..3], [4, 2, 0]);
        assert_eq!(one(Casting::HalfUp, 1)[0], 2);
        assert_eq!(one(Casting::Third, 3)[..2], [2, 0]);
        assert_eq!(one(Casting::Third, 7)[..3], [4, 2, 0]);
        let mixed = slots(&[(Casting::Full, 3), (Casting::Half, 5), (Casting::Pact, 5)]);
        assert_eq!(mixed.standard[..4], [4, 3, 2, 0]);
        assert_eq!(mixed.pact, [0, 0, 2, 0, 0, 0, 0, 0, 0]);
    }

    #[test]
    fn books_are_named_the_way_the_overlay_knows_them() {
        for (code, name, modern) in [
            ("PHB", "Player's Handbook", false),
            ("PHB-2024", "Player's Handbook (2024)", true),
            ("PHB'24", "Player's Handbook (2024)", true),
            ("SRD 5.2", "Player's Handbook (2024)", true),
            ("XGtE", "Xanathar's Guide to Everything", false),
        ] {
            let found = book(code).unwrap();
            assert_eq!(found, (name.to_owned(), modern));
            assert!(crate::mechanics::overlay().book_code(&found.0).is_some());
        }
        assert_eq!(book("My Homebrew").unwrap().0, "My Homebrew");
        assert_eq!(book(" "), None);
    }

    #[test]
    fn feature_uses_follow_the_level_and_the_edition() {
        let build = |class, level, modern| Build {
            class,
            level,
            modern,
            proficiency: 3,
            modifiers: [1, 3, 2, 0, 2, 4],
        };
        assert_eq!(
            feature("Rage", &build("Barbarian", 6, false)).uses,
            Some((4, LONG))
        );
        assert_eq!(
            feature("Channel Divinity", &build("Cleric", 6, true)).uses,
            Some((3, LONG))
        );
        assert_eq!(
            feature("Sneak Attack", &build("Rogue", 5, false)).stats[0].1,
            3
        );
        assert_eq!(
            feature("Rage", &build("Wizard", 6, false)),
            Default::default()
        );
    }
}

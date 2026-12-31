//! Party protocol. Only explicitly shareable fields belong here.
use super::interruptions::{QuestionView, Reply, WindowRef};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, num::NonZeroU32};
use uuid::Uuid;

pub const VERSION: u16 = 2;

/// R230: the house rules a DM chose, such as `"crits": "full"`. What each one means, and its
/// default, is in `src/combat/table-rules.js`, so a new rule needs no change here unless the room
/// itself acts on it.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct TableRules(BTreeMap<String, String>);

impl TableRules {
    pub fn valid(&self) -> bool {
        let word = |text: &String| {
            (1..=40).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_alphanumeric())
        };
        self.0.len() <= 64 && self.0.iter().all(|(key, value)| word(key) && word(value))
    }

    /// Whether the DM chose this option. A rule left alone answers `false` for its house option.
    pub fn is(&self, key: &str, value: &str) -> bool {
        self.0.get(key).is_some_and(|chosen| chosen == value)
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Command {
    pub version: u16,
    pub room_id: Uuid,
    pub command_id: Uuid,
    pub command: Operation,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    content = "payload",
    rename_all = "snake_case",
    deny_unknown_fields
)]
pub enum Operation {
    Create {
        mode: HostMode,
        name: String,
    },
    Join {
        name: String,
    },
    Disconnect,
    Resume,
    Leave,
    /// The DM takes a player out of the room, such as a second copy of someone.
    RemoveMember {
        member_id: Uuid,
    },
    Close,
    Send {
        action_id: Uuid,
        recipient: Uuid,
        source: String,
        effect: Effect,
    },
    Claim {
        offer_id: Uuid,
    },
    Accept {
        offer_id: Uuid,
    },
    /// What accepted damage or healing really did to the player's HP, for the fight's history.
    Took {
        offer_id: Uuid,
        amount: u32,
    },
    Decline {
        offer_id: Uuid,
    },
    Withdraw {
        offer_id: Uuid,
    },
    RequestReversal {
        offer_id: Uuid,
    },
    EndGrant {
        grant_id: Uuid,
    },
    Expire {
        offer_id: Uuid,
    },
    Initiative(super::initiative::FightEdit),
    /// R230: the DM's house rules, for every sheet in the room.
    SetRules {
        rules: TableRules,
    },
    WindowReply {
        window: WindowRef,
        reply: Reply,
    },
    SetRound {
        encounter_id: Uuid,
        expected_revision: u64,
        round: NonZeroU32,
    },
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HostMode {
    Party,
    Dm,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    content = "amount",
    rename_all = "snake_case",
    deny_unknown_fields
)]
pub enum Effect {
    Healing(NonZeroU32),
    TemporaryHp(NonZeroU32),
    Damage(NonZeroU32),
    Grant(AttackGrant),
    /// A spell or effect another player puts on this player, such as Longstrider or Bless,
    /// with the stat changes the recipient's sheet applies while it lasts (R79).
    Buff(StatBuff),
    /// The DM calls a short or long rest for the party. Each sheet takes it with its own
    /// choices (Hit Dice, prepared spells) and then accepts the offer (R90).
    Rest(RestKind),
    /// The DM awards Heroic Inspiration. The sheet marks it without asking (R117).
    Inspiration,
    /// R223: game seconds that pass outside a fight. Each sheet counts down its timed effects
    /// without asking.
    Time(NonZeroU32),
    /// R274: damage, healing or temporary HP from the DM for a companion on this player's sheet.
    /// A kind of its own, so a sheet that doesn't know it can't take the damage itself.
    Companion(CompanionHp),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CompanionHp {
    /// The companion's card on its owner's sheet.
    pub local_id: u32,
    pub change: HpKind,
    pub amount: NonZeroU32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HpKind {
    Healing,
    TemporaryHp,
    Damage,
}

/// The most time one [`Effect::Time`] can pass: a day.
pub const MAX_TIME: u32 = 86_400;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RestKind {
    Short,
    Long,
}

impl Effect {
    /// The lasting grant this offer belongs to, which its sender can end later.
    pub fn grant_id(&self) -> Option<Uuid> {
        match self {
            Self::Grant(grant) => Some(grant.grant_id),
            Self::Buff(buff) => Some(buff.grant_id),
            _ => None,
        }
    }

    /// The HP this offer moves, on a character or a companion.
    pub fn hp(&self) -> Option<(HpKind, NonZeroU32)> {
        match *self {
            Self::Healing(amount) => Some((HpKind::Healing, amount)),
            Self::TemporaryHp(amount) => Some((HpKind::TemporaryHp, amount)),
            Self::Damage(amount) => Some((HpKind::Damage, amount)),
            Self::Companion(hp) => Some((hp.change, hp.amount)),
            _ => None,
        }
    }
}

/// Stat changes a buff makes. Dice are a die size added once, such as 4 for +1d4.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StatBuff {
    pub grant_id: Uuid,
    #[serde(default)]
    pub speed: i16,
    #[serde(default)]
    pub ac: i16,
    #[serde(default)]
    pub attack: i16,
    #[serde(default)]
    pub attack_die: u8,
    #[serde(default)]
    pub damage: i16,
    #[serde(default)]
    pub save: i16,
    #[serde(default)]
    pub save_die: u8,
    /// Game seconds the buff lasts on its own; none while its source lasts.
    #[serde(default)]
    pub seconds: Option<NonZeroU32>,
    /// R104: a rules condition the spell puts on its target, such as Invisibility's invisible.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub condition: Option<BuffCondition>,
    /// R205: a named effect the recipient's sheet has to remember, such as a Bardic Inspiration
    /// die or Death Ward.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mark: Option<BuffMark>,
    /// R189: the DC to escape a condition the DM sent, such as a crocodile's grapple.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub escape_dc: Option<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BuffMark {
    pub kind: MarkKind,
    /// The Bardic Inspiration die's size, or the hit points Heroism and Aid give.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<u16>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MarkKind {
    BardicInspiration,
    DeathWard,
    /// Invisibility that ends when its target attacks or casts, unlike Greater Invisibility.
    Invisibility,
    Haste,
    Heroism,
    Aid,
}

/// Conditions one side can put on a player's sheet: a buff spell's invisible (R104), and any of
/// the rules' conditions from the DM (R189).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BuffCondition {
    Invisible,
    Blinded,
    Charmed,
    Deafened,
    Frightened,
    Grappled,
    Incapacitated,
    Paralyzed,
    Petrified,
    Poisoned,
    Prone,
    Restrained,
    Stunned,
    Unconscious,
}

impl StatBuff {
    pub fn valid(&self) -> bool {
        let dice = |die: u8| matches!(die, 0 | 4 | 6 | 8 | 10 | 12);
        [self.speed, self.ac, self.attack, self.damage, self.save]
            .iter()
            .all(|value| (-100..=100).contains(value))
            && dice(self.attack_die)
            && dice(self.save_die)
            && self.mark.is_none_or(|mark| match mark.kind {
                MarkKind::BardicInspiration => {
                    mark.value.is_some_and(|die| matches!(die, 6 | 8 | 10 | 12))
                }
                MarkKind::Heroism | MarkKind::Aid => {
                    mark.value.is_some_and(|hp| (1..=1000).contains(&hp))
                }
                _ => mark.value.is_none(),
            })
            && self.escape_dc.is_none_or(|dc| (1..=40).contains(&dc))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AttackGrant {
    pub grant_id: Uuid,
    pub category: AttackCategory,
    pub stacking: BonusStacking,
    pub attack: i16,
    pub damage: i16,
    pub end_rule: GrantEnd,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AttackCategory {
    Weapon,
    Spell,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BonusStacking {
    Infusion,
    Custom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GrantEnd {
    SourceEnds,
    ShortRest,
    LongRest,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Pending,
    Claimed,
    Accepted,
    Declined,
    Withdrawn,
    Expired,
    Ended,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Offer {
    pub offer_id: Uuid,
    pub action_id: Uuid,
    pub sender: Uuid,
    pub recipient: Uuid,
    pub source: String,
    pub effect: Effect,
    pub status: Status,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub reversal_requested: bool,
    /// The companion a [`Effect::Companion`] is for, by name (R274).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub companion: Option<String>,
    /// Who damage came from, when that isn't the sender: "the Giggling goblin" (R169). Only
    /// names the recipient may see.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    /// A recorded strike in words, before the amount: "The Giggling goblin's Scimitar hits you".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hit: Option<String>,
    /// The attacker's row, when `from` or `hit` names it, so the sheet can answer it (R203).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<Uuid>,
    /// Whether a recorded strike was a melee attack. Absent when nobody said.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub melee: Option<bool>,
    /// The damage by type, for the player's own resistances (R200). Empty when nobody said.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub types: Vec<DamageShare>,
    /// Types the damage may have had, when the DM only typed a number: what the attacker's stat
    /// block can deal (R243). Empty when the room can't tell.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub could: Vec<String>,
}

/// One damage type of an offer. The amount is absent when only the total is known.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DamageShare {
    pub damage_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub amount: Option<u32>,
}

/// What the room adds to a damage offer about where it came from.
#[derive(Default)]
pub(super) struct Credit {
    pub from: Option<String>,
    pub hit: Option<String>,
    pub by: Option<Uuid>,
    pub melee: Option<bool>,
    pub types: Vec<DamageShare>,
    pub could: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SharedRound {
    pub encounter_id: Uuid,
    pub revision: u64,
    pub round: NonZeroU32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Receipt {
    Membership { member_id: Uuid },
    Offer { offer_id: Uuid, status: Status },
    Encounter { encounter: SharedRound },
    Done,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Rejection {
    UnsupportedVersion,
    UnknownRoom,
    Closed,
    Forbidden,
    Disconnected,
    CommandConflict,
    RevisionConflict,
    InvalidTransition,
    InvalidInput,
    StaleWindow,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Event {
    Clock { tick: super::initiative::Clock },
    RosterChanged,
    WindowsChanged,
    OfferChanged { offer: Offer },
    EncounterChanged { encounter: SharedRound },
}

#[derive(Serialize, Deserialize)]
pub struct Delivery {
    pub cursor: u64,
    pub event: Event,
}

#[derive(Default, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Vitals {
    pub current_hp: Option<u32>,
    pub max_hp: Option<u32>,
    pub temporary_hp: Option<u32>,
    pub effective_ac: Option<i32>,
    pub initiative: Option<i32>,
    /// The character's initiative modifier, so the DM can seat them with d20 plus it (R95).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub initiative_bonus: Option<i32>,
    pub conditions: Vec<String>,
    pub concentration: Option<String>,
    /// R243: Constitution saves the player still has to answer. Zero once they have, whichever way.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub concentration_checks: Option<u32>,
    /// Death saves while the character is at 0 HP. Absent otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub death_saves: Option<DeathSaves>,
    /// R117: the character has Heroic Inspiration. Left out when false.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub inspiration: bool,
    /// R221: what a DM checks in secret, so they needn't ask the table and give it away.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub passive_perception: Option<i32>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub saves: BTreeMap<String, i32>,
}

/// R89: a dying character's death saving throws, as the sheet counts them.
#[derive(Default, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct DeathSaves {
    pub successes: u8,
    pub failures: u8,
    pub stable: bool,
    pub dead: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RuleEntry {
    pub name: String,
    pub rules: String,
    /// R133: `false` for a spell the player hasn't prepared. Left out for everything else.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prepared: Option<bool>,
}

#[derive(Default, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct CharacterDetails {
    pub ability_scores: BTreeMap<String, i32>,
    pub saves: BTreeMap<String, i32>,
    pub skills: BTreeMap<String, i32>,
    pub attacks: Vec<RuleEntry>,
    pub spells: Vec<RuleEntry>,
    pub features: Vec<RuleEntry>,
    pub inventory: Vec<RuleEntry>,
    pub resources: BTreeMap<String, u32>,
}

/// How a player's map token looks: their class, for the default icon, and an optional small
/// portrait the sheet renders for the token. Kept apart from `Publication`, because the token is
/// shown to the whole table whatever the player shares with the DM.
#[derive(Default, Clone, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(default, deny_unknown_fields)]
pub struct TokenLook {
    pub class: String,
    /// A `data:image/webp` or `data:image/png` or `data:image/jpeg` URL, at most
    /// [`TokenLook::MAX_PORTRAIT`] bytes.
    pub portrait: Option<String>,
    /// R204: what a paladin's Aura of Protection adds to the saves of allies near them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub aura: Option<u8>,
    /// R266: how far they see in the dark, in feet, for the light on their token.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub darkvision: Option<u16>,
}

impl TokenLook {
    pub const MAX_PORTRAIT: usize = 48 * 1024;
    pub const MAX_CLASS: usize = 40;

    /// A short fingerprint of the portrait (FNV-1a), so players refetch it only when it changes.
    pub fn portrait_tag(&self) -> Option<String> {
        let url = self.portrait.as_ref()?;
        let hash = url.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| {
            (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
        });
        Some(format!("{hash:016x}"))
    }

    /// True when the look is small enough to relay and the portrait is an inline raster image.
    pub fn valid(&self) -> bool {
        self.class.chars().count() <= Self::MAX_CLASS
            && !self.class.chars().any(char::is_control)
            && self.aura.is_none_or(|bonus| (1..=20).contains(&bonus))
            && self
                .darkvision
                .is_none_or(|feet| (5..=1000).contains(&feet))
            && self.portrait.as_ref().is_none_or(|url| {
                url.len() <= Self::MAX_PORTRAIT
                    && [
                        "data:image/webp;base64,",
                        "data:image/png;base64,",
                        "data:image/jpeg;base64,",
                    ]
                    .iter()
                    .any(|prefix| url.starts_with(prefix))
                    && url.split_once(',').is_some_and(|(_, data)| {
                        data.bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b))
                    })
            })
    }
}

/// R264: how far an attack or spell reaches, while its player shows it on the map.
#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(deny_unknown_fields)]
pub struct Reach {
    pub name: String,
    pub feet: u32,
    /// A weapon's long range.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub long: Option<u32>,
}

impl Reach {
    pub const MAX_FEET: u32 = 2000;

    pub fn valid(&self) -> bool {
        (1..=120).contains(&self.name.chars().count())
            && !self.name.chars().any(char::is_control)
            && (1..=Self::MAX_FEET).contains(&self.feet)
            && self
                .long
                .is_none_or(|long| (self.feet..=Self::MAX_FEET).contains(&long))
    }
}

/// Each publication replaces the whole previous value, including on downgrade.
#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "sharing", rename_all = "snake_case", deny_unknown_fields)]
pub enum Publication {
    PartyNameOnly,
    Vitals {
        vitals: Vitals,
    },
    CharacterDetails {
        vitals: Vitals,
        details: Box<CharacterDetails>,
    },
}

#[derive(Serialize, Deserialize)]
pub struct MemberView {
    pub member_id: Uuid,
    pub name: String,
    pub online: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inspection: Option<Publication>,
    /// R110: the player's class and portrait, for portraits in turn lists. The DM gets the
    /// portrait itself; players get only `portrait_tag` and fetch changed portraits once with a
    /// `portraits` request, so the long poll stays small.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub look: Option<TokenLook>,
    /// R204: the player's Aura of Protection. It sits here and not in `look`, whose fields older
    /// sheets check strictly.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub aura: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub portrait_tag: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub struct RoomView {
    pub version: u16,
    pub room_id: Uuid,
    pub self_id: Uuid,
    pub mode: HostMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub combat: Option<serde_json::Value>,
    pub members: Vec<MemberView>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dm_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub publication_session: Option<Uuid>,
    pub encounter: Option<SharedRound>,
    pub offers: Vec<Offer>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub questions: Vec<QuestionView>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub announcements: Vec<String>,
    pub events: Vec<Delivery>,
    /// Pass this cursor back after processing the returned events in order.
    pub cursor: u64,
}

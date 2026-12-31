//! Table helpers beside shared initiative: reaction calls the DM sends to players (R82) and the
//! fight log behind the end-of-fight recap (R86).
//!
//! Both live on the `Fight`, so they share its revision, storage and privacy rules. Players see
//! only calls addressed to them, and the log names hidden enemies as "A hidden creature".

use super::initiative::Stance;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use uuid::Uuid;

/// What a creature is doing that a player may react to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CallTrigger {
    /// An opportunity attack chance.
    LeavesReach,
    /// A chance for Counterspell or a similar spell.
    CastsSpell,
    /// An attack against someone, for Shield, Protection and similar reactions.
    Attacks,
    Other,
}

/// The DM's question to one or more players: "Goblin 2 is leaving your reach".
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewCall {
    /// Chosen by the dashboard, so a retried request is refused rather than repeated.
    pub id: Uuid,
    /// The row doing it.
    pub source: Uuid,
    pub trigger: CallTrigger,
    /// A short detail such as the spell's name and level. Shown to the recipients.
    #[serde(default)]
    pub detail: String,
    /// Members asked.
    pub recipients: Vec<Uuid>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CallAnswer {
    pub reacted: bool,
    /// What the player uses, such as "Counterspell (3rd level)".
    #[serde(default)]
    pub note: String,
    /// Set when the sheet passed by itself because the player could not react, so the player
    /// was never prompted. The DM's form leaves them unticked for the same kind of call.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unable: Option<Unable>,
}

/// Why a sheet answered a call without asking its player.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Unable {
    /// The reaction is already spent this round.
    Used,
    /// The sheet has no reaction that answers this kind of call.
    NoReaction,
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct ReactionCall {
    pub call: NewCall,
    pub round: u32,
    #[serde(default)]
    pub answers: BTreeMap<Uuid, CallAnswer>,
}

/// Calls kept at once. The oldest goes first.
pub(super) const MAX_CALLS: usize = 8;
/// Players one call may ask.
pub(super) const MAX_CALL_RECIPIENTS: usize = 12;
/// Characters in a call detail or an answer note.
pub(super) const MAX_NOTE: usize = 80;

pub(super) fn short_text(value: &str) -> bool {
    value.chars().count() <= MAX_NOTE && !value.chars().any(char::is_control)
}

/// A creature as the log saw it. Enemies keep both names, so the DM's recap can name them and a
/// player's can use the alias they knew, or none for a creature that was hidden.
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Named {
    pub id: Uuid,
    pub name: String,
    /// The players' name for an enemy that was revealed at the time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,
    #[serde(default)]
    pub enemy: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub member: Option<Uuid>,
    /// R220: the name several enemies share when they acted together and nobody said which
    /// one did it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
}

impl Named {
    fn view(&self, dm: bool, revealed: &dyn Fn(Uuid) -> Option<String>) -> Value {
        let name = if !self.enemy {
            self.name.clone()
        } else if dm {
            revealed(self.id).unwrap_or_else(|| self.name.clone())
        } else {
            revealed(self.id)
                .or_else(|| self.alias.clone())
                .unwrap_or_else(|| "A hidden creature".into())
        };
        let known = dm || self.alias.is_some() || revealed(self.id).is_some();
        let name = self.group.clone().filter(|_| known).unwrap_or(name);
        let mut view = json!({"id": self.id, "name": name, "enemy": self.enemy});
        if let Some(member) = self.member {
            view["member_id"] = json!(member);
        }
        view
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(super) enum LogEvent {
    /// HP lost by an enemy, or damage offered to a player.
    Damage {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        by: Option<Named>,
        to: Named,
        amount: u32,
        /// The spell or monster action, when known.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        what: Option<String>,
    },
    /// HP an enemy regained, or healing a player received (R94). `temp` marks temporary HP
    /// one player gave another (R101).
    Heal {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        by: Option<Named>,
        to: Named,
        amount: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        what: Option<String>,
        #[serde(default, skip_serializing_if = "is_false")]
        temp: bool,
    },
    /// An enemy dropped to 0 HP.
    Down {
        who: Named,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        by: Option<Named>,
    },
    /// A player cast a spell during the fight, or the DM's dashboard heard an ability used (R240).
    Spell {
        by: Named,
        spell: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        to: Vec<Named>,
    },
    /// A player answered a reaction call by reacting.
    Reaction { by: Named, note: String },
    /// R111: the DM picked what a lair does on its turn.
    Lair { by: Named, action: String },
    /// R222: an enemy fled, surrendered or changed sides.
    Stance { who: Named, stance: Stance },
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct LogEntry {
    pub round: u32,
    /// R173: the DM's HP change this entry came from, so undoing it takes the entry back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub change: Option<Uuid>,
    #[serde(flatten)]
    pub event: LogEvent,
}

fn is_false(value: &bool) -> bool {
    !value
}

/// Entries kept for one fight.
pub(super) const MAX_LOG: usize = 600;

impl LogEntry {
    pub(super) fn view(&self, dm: bool, revealed: &dyn Fn(Uuid) -> Option<String>) -> Value {
        let named = |n: &Named| n.view(dm, revealed);
        let mut view = match &self.event {
            LogEvent::Damage {
                by,
                to,
                amount,
                what,
            } => json!({"kind": "damage", "by": by.as_ref().map(named), "to": named(to),
                "amount": amount, "what": what}),
            LogEvent::Heal {
                by,
                to,
                amount,
                what,
                temp,
            } => {
                let mut heal = json!({"kind": "heal", "by": by.as_ref().map(named), "to": named(to),
                    "amount": amount, "what": what});
                if *temp {
                    heal["temp"] = json!(true);
                }
                heal
            }
            LogEvent::Down { who, by } => {
                json!({"kind": "down", "who": named(who), "by": by.as_ref().map(named)})
            }
            LogEvent::Spell { by, spell, to } => {
                let mut cast = json!({"kind": "spell", "by": named(by), "spell": spell});
                if !to.is_empty() {
                    cast["to"] = to.iter().map(named).collect();
                }
                cast
            }
            LogEvent::Reaction { by, note } => {
                json!({"kind": "reaction", "by": named(by), "note": note})
            }
            LogEvent::Stance { who, stance } => {
                json!({"kind": "stance", "who": named(who), "stance": stance})
            }
            LogEvent::Lair { by, action } => {
                json!({"kind": "lair", "by": named(by), "action": action})
            }
        };
        view["round"] = json!(self.round);
        if let Some(change) = self.change.filter(|_| dm) {
            view["change"] = json!(change);
        }
        view
    }
}

/// R173: one HP change the DM made, kept so Undo can take back exactly that change. One press of
/// Damage, Heal, Set HP or Apply is one change, however many creatures it reached.
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct HpChange {
    pub id: Uuid,
    /// The spell or label, when there is one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub what: Option<String>,
    /// Enemies and players without the app, whose HP the room keeps.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<HpStep>,
    /// Damage and healing sent to players' own sheets.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sent: Vec<HpSent>,
    /// The queued area this settled, and the rows it settled there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub area: Option<(Uuid, Vec<Uuid>)>,
    /// The monster strike whose damage this was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strike: Option<Uuid>,
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct HpStep {
    pub row: Uuid,
    pub from: Option<u32>,
    pub to: Option<u32>,
    /// Damage a guest took who keeps their own HP, so there is no number to put back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub told: Option<u32>,
    /// The whole amount, damage above zero and healing below it, when the DM typed one. The HP
    /// alone can't say how much of a hit was left over at 0. None for an HP set by hand.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dealt: Option<i64>,
    /// Maximum HP before and after, when the same edit changed it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<(Option<u32>, Option<u32>)>,
    /// A guest's conditions before and after, when the change cleared Stable or Dead.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conditions: Option<(String, String)>,
}

impl HpStep {
    /// What this change leaves of `hp`, when it came at a different HP than it did (R243). An
    /// HP the DM set by hand is what they meant, whatever came before.
    pub(super) fn again(&self, hp: Option<u32>, max: Option<u32>) -> Option<u32> {
        let Some(dealt) = self.dealt else {
            return self.to;
        };
        hp.map(|hp| {
            let most = i64::from(max.unwrap_or(u32::MAX).max(hp));
            let left = i64::from(hp).saturating_sub(dealt).clamp(0, most);
            u32::try_from(left).unwrap_or(u32::MAX)
        })
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct HpSent {
    pub member: Uuid,
    pub offer: Uuid,
    pub amount: u32,
    #[serde(default, skip_serializing_if = "is_false")]
    pub healing: bool,
    /// R240: temporary HP, which is also `healing`.
    #[serde(default, skip_serializing_if = "is_false")]
    pub temp: bool,
    /// The member's companion it was for, by name (R274).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub companion: Option<String>,
}

/// HP changes the DM can take back from the fight's history.
pub(super) const MAX_HP_CHANGES: usize = 60;

impl HpChange {
    pub(super) fn new(id: Uuid, what: Option<String>) -> Self {
        Self {
            id,
            what,
            steps: vec![],
            sent: vec![],
            area: None,
            strike: None,
        }
    }

    pub(super) fn is_empty(&self) -> bool {
        self.steps.is_empty() && self.sent.is_empty()
    }

    /// What the dashboard's Undo button names. `then` says what undoing it leaves a row with.
    pub(super) fn view(&self, then: &dyn Fn(&HpStep) -> Option<u32>) -> Value {
        json!({"id": self.id, "what": self.what,
            "area": self.area.as_ref().map(|(area, _)| area), "strike": self.strike,
            "rows": self.steps.iter().map(|s| json!({"row": s.row, "from": s.from, "to": s.to,
                "told": s.told, "then": then(s)})).collect::<Vec<_>>(),
            "sent": self.sent.iter().map(|s| json!({"member_id": s.member, "amount": s.amount,
                "healing": s.healing, "temp": s.temp, "companion": s.companion})).collect::<Vec<_>>()})
    }
}

impl ReactionCall {
    /// The DM sees every answer; a player sees the call and their own answer.
    pub(super) fn view(&self, viewer: Uuid, dm: bool, source: String) -> Value {
        let call = &self.call;
        let mut view = json!({"id": call.id, "trigger": call.trigger, "detail": call.detail,
            "source": source, "round": self.round});
        if dm {
            view["source_id"] = json!(call.source);
            view["recipients"] = json!(call.recipients);
            view["answers"] = json!(self.answers);
        } else {
            view["answer"] = json!(self.answers.get(&viewer));
        }
        view
    }
}

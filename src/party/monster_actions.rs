use super::wire::Rejection;
use crate::monsters::{Action, Recharge, Snapshot, StrikeSwaps, Uses};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Cost {
    Action,
    Bonus,
    Reaction,
    Legendary,
    Manual,
}

#[derive(Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reset {
    #[default]
    Manual,
    Start,
    End,
    Round,
}

impl Reset {
    fn printed(reset: Option<&str>) -> Self {
        match reset
            .map(|text| text.trim().to_ascii_lowercase())
            .as_deref()
        {
            Some("start" | "start of turn" | "start of its turn" | "turn_start") => Self::Start,
            Some("end" | "end of turn" | "end of its turn" | "turn_end") => Self::End,
            Some("round" | "round start" | "round_start") => Self::Round,
            _ => Self::Manual,
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Policy {
    pub cost: Cost,
    pub legendary: u32,
    pub uses: Option<u32>,
    pub reset: Reset,
    pub recharge: Option<Recharge>,
}

/// The bracketed notes of a printed name, such as "Recharge 5–6" in "Fire Breath (Recharge 5–6)".
/// Most packs carry these counters only here, not as structured data.
fn notes(name: &str) -> impl Iterator<Item = &str> {
    name.split('(')
        .skip(1)
        .filter_map(|part| part.split_once(')'))
        .map(|(note, _)| note.trim())
}

fn leading_number(text: &str) -> Option<(u32, &str)> {
    let end = text
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(text.len());
    Some((text[..end].parse().ok()?, &text[end..]))
}

fn printed_recharge(name: &str) -> Option<Recharge> {
    notes(name).find_map(|note| {
        let (minimum, rest) = leading_number(note.strip_prefix("Recharge ")?)?;
        matches!(rest, "" | "–6" | "-6")
            .then_some(Recharge { die: 6, minimum })
            .filter(valid_die)
    })
}

/// "3/Day", and the first figure of "3/Day, or 4/Day in Lair".
fn printed_uses(name: &str) -> Option<u32> {
    notes(name).find_map(|note| {
        let (count, rest) = leading_number(note)?;
        rest.starts_with("/Day").then_some(count)
    })
}

fn printed_cost(name: &str) -> Option<u32> {
    notes(name).find_map(|note| {
        let (cost, rest) = leading_number(note.strip_prefix("Costs ")?)?;
        (cost > 0 && rest.starts_with(" Action")).then_some(cost)
    })
}

/// "Legendary Action Uses: 3 (4 in Lair)" or "can take 3 legendary actions".
fn printed_budget(preamble: &str) -> Option<u32> {
    let text = preamble.to_ascii_lowercase();
    let after = |marker: &str| {
        let (_, rest) = text.split_once(marker)?;
        leading_number(rest.trim_start())
    };
    if let Some((count, _)) = after("legendary action uses:") {
        return Some(count);
    }
    after("can take ")
        .filter(|(_, rest)| rest.starts_with(" legendary action"))
        .map(|(count, _)| count)
}

impl Policy {
    fn printed(action: &Action, cost: Cost) -> Self {
        let uses = action.uses.as_ref();
        Self {
            cost,
            legendary: if cost == Cost::Legendary {
                action
                    .resolution
                    .as_ref()
                    .and_then(|r| r.legendary_cost)
                    .or_else(|| printed_cost(&action.name))
                    .unwrap_or(1)
            } else {
                0
            },
            uses: uses
                .map(|Uses { count, .. }| *count)
                .or_else(|| printed_uses(&action.name)),
            reset: Reset::printed(uses.and_then(|u| u.reset.as_deref())),
            recharge: action
                .recharge
                .clone()
                .or_else(|| printed_recharge(&action.name)),
        }
    }

    fn valid(&self) -> bool {
        (self.legendary > 0) == (self.cost == Cost::Legendary)
            && self.recharge.as_ref().is_none_or(valid_die)
    }
}

fn valid_die(recharge: &Recharge) -> bool {
    recharge.minimum > 0 && recharge.minimum <= recharge.die && recharge.die <= 1000
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ManualRule {
    pub id: Uuid,
    pub name: String,
    pub text: String,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Counter {
    remaining: Option<u32>,
    spent: bool,
    queued: Option<u32>,
    last_roll: Option<u32>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ActionEdit {
    AddRule {
        rule: ManualRule,
    },
    CorrectRule {
        rule: String,
        policy: Policy,
        remaining: Option<u32>,
        ready: bool,
    },
    QueueRoll {
        rule: String,
        roll: Option<u32>,
    },
    CorrectBudget {
        action: bool,
        bonus: bool,
        reaction: bool,
        legendary_max: u32,
        legendary_left: u32,
        legendary_reset: Reset,
    },
    Record {
        action: ActionInput,
    },
    /// R185: how many uses of Legendary Resistance are gone. A number, so a click that is sent
    /// twice spends one.
    Resist {
        used: u32,
    },
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ActionInput {
    pub id: Uuid,
    pub rule: String,
    pub strikes: Vec<Strike>,
    pub note: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Strike {
    pub id: Uuid,
    pub rule: String,
    pub target: Option<Uuid>,
    pub target_note: String,
    pub total: Option<i32>,
    pub outcome: Outcome,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attack_roll: Option<AttackRoll>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub assist_damage: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AttackRoll {
    pub natural: u8,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub digital: bool,
    pub digital_total: Option<i32>,
}

impl AttackRoll {
    fn valid(self) -> bool {
        (1..=20).contains(&self.natural) && (self.digital || self.digital_total.is_none())
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StrikeReview {
    pub total: Option<i32>,
    pub outcome: Outcome,
    pub attack_roll: Option<AttackRoll>,
    pub assist_damage: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DamageRoll {
    pub normal: u32,
    pub critical: u32,
}

impl DamageRoll {
    pub(super) fn valid(self) -> bool {
        self.normal <= self.critical && self.critical <= 3_360_000
    }
}

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Hit,
    Miss,
    SaveSuccess,
    SaveFailure,
    Table,
}

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    content = "amount",
    rename_all = "snake_case",
    deny_unknown_fields
)]
pub enum DamageDecision {
    Final(u32),
    Handled,
}

#[derive(Clone, Serialize, Deserialize)]
struct Recorded {
    input: ActionInput,
    source: Policy,
    name: String,
    round: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    recipients: Option<BTreeMap<Uuid, Uuid>>,
}

const DAMAGE_TYPES: [&str; 13] = [
    "acid",
    "bludgeoning",
    "cold",
    "fire",
    "force",
    "lightning",
    "necrotic",
    "piercing",
    "poison",
    "psychic",
    "radiant",
    "slashing",
    "thunder",
];

/// The damage types in the first sentence that deals damage: "Hit: 5 (1d6 + 2) piercing damage
/// plus 3 (1d6) fire damage." An attack's hit comes before its other effects.
fn written_types(text: &str) -> Vec<String> {
    let text = text.to_ascii_lowercase();
    let hit = text
        .split_once("hit:")
        .map_or(text.as_str(), |(_, hit)| hit);
    let mut types: Vec<String> = vec![];
    for sentence in hit.split(". ") {
        let words: Vec<&str> = sentence
            .split(|c: char| !c.is_ascii_alphabetic())
            .filter(|word| !word.is_empty())
            .collect();
        for pair in words.windows(2) {
            if pair[1] == "damage"
                && DAMAGE_TYPES.contains(&pair[0])
                && !types.iter().any(|t| t == pair[0])
            {
                types.push(pair[0].into());
            }
        }
        if !types.is_empty() {
            break;
        }
    }
    types
}

struct Rule<'a> {
    id: String,
    name: &'a str,
    text: &'a str,
    policy: Policy,
    strikes: &'a [String],
    options: &'a [Vec<String>],
    swaps: Option<&'a StrikeSwaps>,
    mechanics: Option<&'a Action>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub(super) struct Actions {
    manual: Vec<ManualRule>,
    policies: BTreeMap<String, Policy>,
    counters: BTreeMap<String, Counter>,
    action: bool,
    bonus: bool,
    reaction: bool,
    legendary_max: u32,
    legendary_left: u32,
    legendary_reset: Reset,
    /// Uses of Legendary Resistance spent today.
    #[serde(skip_serializing_if = "is_zero")]
    resisted: u32,
    history: Vec<Recorded>,
}

fn is_zero(value: &u32) -> bool {
    *value == 0
}

/// "Legendary Resistance (3/Day)" or "(3/Day, or 4/Day in Lair)": the first number.
fn legendary_resistance(snapshot: Option<&Snapshot>) -> Option<u32> {
    let name = &snapshot?
        .monster
        .stats
        .traits
        .iter()
        .find(|entry| entry.name.starts_with("Legendary Resistance"))?
        .name;
    let count = name.split_once('(')?.1.split_once('/')?.0;
    count.trim().parse().ok().filter(|uses| *uses > 0)
}

impl Default for Actions {
    fn default() -> Self {
        Self {
            manual: vec![],
            policies: BTreeMap::new(),
            counters: BTreeMap::new(),
            action: true,
            bonus: true,
            reaction: true,
            legendary_max: 0,
            legendary_left: 0,
            legendary_reset: Reset::Start,
            resisted: 0,
            history: vec![],
        }
    }
}

impl Actions {
    /// A new enemy, with the legendary budget its stat block prints.
    pub(super) fn for_snapshot(snapshot: Option<&Snapshot>) -> Self {
        let mut actions = Self::default();
        actions.seed_legendary(snapshot);
        actions
    }
    /// Fills an unset legendary budget, such as on a fight prepared before budgets were read.
    pub(super) fn seed_legendary(&mut self, snapshot: Option<&Snapshot>) {
        if self.legendary_max > 0 {
            return;
        }
        let budget = snapshot
            .map(|snapshot| &snapshot.monster.stats)
            .filter(|stats| !stats.legendary_actions.is_empty())
            .and_then(|stats| stats.details.as_ref()?.legendary_preamble.as_deref())
            .and_then(printed_budget)
            .unwrap_or(0);
        (self.legendary_max, self.legendary_left) = (budget, budget);
    }
    pub(super) fn review(
        &mut self,
        action: Uuid,
        strike: Uuid,
        review: &StrikeReview,
    ) -> Result<bool, Rejection> {
        let Some(entry) = self
            .history
            .iter_mut()
            .find(|entry| entry.input.id == action)
        else {
            return Ok(false);
        };
        let strike = entry
            .input
            .strikes
            .iter_mut()
            .find(|s| s.id == strike)
            .ok_or(Rejection::InvalidInput)?;
        if review.attack_roll.is_some_and(|roll| !roll.valid())
            || strike
                .attack_roll
                .is_some_and(|roll| roll.digital && Some(roll) != review.attack_roll)
        {
            return Err(Rejection::InvalidInput);
        }
        strike.total = review.total;
        strike.outcome = review.outcome;
        strike.attack_roll = review.attack_roll;
        strike.assist_damage = review.assist_damage;
        Ok(true)
    }
    /// The name of a recorded action, such as "Multiattack".
    pub(super) fn action_name(&self, action: Uuid) -> Option<String> {
        self.history
            .iter()
            .find(|entry| entry.input.id == action)
            .map(|entry| entry.name.clone())
    }
    /// The attack a strike was made with, as a player reads it (R169): without "(Recharge 5-6)"
    /// or the like. `None` for a bare Multiattack, or a power that is gone from the stat block.
    pub(super) fn strike_name(
        &self,
        snapshot: Option<&Snapshot>,
        strike: &Strike,
    ) -> Option<String> {
        let rules = self.rules(snapshot, &self.manual);
        let name = rules.iter().find(|rule| rule.id == strike.rule)?.name;
        let name = name.split(" (").next().unwrap_or(name).trim();
        (!name.is_empty() && !name.starts_with("Multiattack")).then(|| name.to_string())
    }
    /// The damage types a strike's attack prints, and whether it is a melee attack (R200).
    /// Nothing for the DM's own powers, which are only words.
    pub(super) fn strike_damage(
        &self,
        snapshot: Option<&Snapshot>,
        strike: &Strike,
    ) -> (Vec<String>, Option<bool>) {
        let rules = self.rules(snapshot, &self.manual);
        let Some(printed) = rules
            .iter()
            .find(|rule| rule.id == strike.rule)
            .and_then(|rule| rule.mechanics)
        else {
            return (vec![], None);
        };
        let mut types: Vec<String> = vec![];
        for damage in &printed.damage {
            let kind = damage.damage_type.trim().to_ascii_lowercase();
            if !kind.is_empty() && !types.contains(&kind) {
                types.push(kind);
            }
        }
        // The bundled packs keep their attacks as the printed text alone.
        if types.is_empty() {
            types = written_types(&printed.text);
        }
        let text = printed.text.trim_start().to_ascii_lowercase();
        let melee = match (printed.reach_ft, &printed.range_ft) {
            (Some(_), None) => Some(true),
            (None, Some(_)) => Some(false),
            _ if text.starts_with("melee or ranged") => None,
            _ if text.starts_with("melee") => Some(true),
            _ if text.starts_with("ranged") => Some(false),
            _ => None,
        };
        (types, melee)
    }
    /// The damage types this creature's actions mention, for damage the DM typed without saying
    /// what it was (R243). A spellcaster's list doesn't say, so it could be any magical type.
    pub(super) fn possible_types(&self, snapshot: Option<&Snapshot>) -> Vec<String> {
        const WEAPON: [&str; 3] = ["bludgeoning", "piercing", "slashing"];
        let mut found = std::collections::BTreeSet::new();
        for rule in self.rules(snapshot, &self.manual) {
            let text = rule.text.to_ascii_lowercase();
            let casts = rule.name.to_ascii_lowercase().contains("spellcasting");
            let words: Vec<&str> = text.split(|c: char| !c.is_ascii_alphabetic()).collect();
            found.extend(DAMAGE_TYPES.into_iter().filter(|kind| {
                casts && !WEAPON.contains(kind)
                    || words.contains(&"damage") && words.contains(kind)
            }));
            if let Some(action) = rule.mechanics {
                found.extend(DAMAGE_TYPES.into_iter().filter(|kind| {
                    action
                        .damage
                        .iter()
                        .any(|damage| damage.damage_type.trim().eq_ignore_ascii_case(kind))
                }));
            }
        }
        found.into_iter().map(String::from).collect()
    }
    pub(super) fn strike(
        &self,
        action: Uuid,
        strike: Uuid,
    ) -> Option<(&Strike, Option<&BTreeMap<Uuid, Uuid>>)> {
        let entry = self.history.iter().find(|entry| entry.input.id == action)?;
        let strike = entry.input.strikes.iter().find(|s| s.id == strike)?;
        Some((strike, entry.recipients.as_ref()))
    }
    fn rules<'a>(&self, snapshot: Option<&'a Snapshot>, manual: &'a [ManualRule]) -> Vec<Rule<'a>> {
        let mut rules = vec![];
        if let Some(snapshot) = snapshot {
            let stats = &snapshot.monster.stats;
            for (list, cost) in [
                (&stats.actions, Cost::Action),
                (&stats.bonus_actions, Cost::Bonus),
                (&stats.reactions, Cost::Reaction),
                (&stats.legendary_actions, Cost::Legendary),
            ] {
                rules.extend(list.iter().map(|a| {
                    let id = format!("pack:{}", a.id);
                    Rule {
                        policy: self
                            .policies
                            .get(&id)
                            .cloned()
                            .unwrap_or_else(|| Policy::printed(a, cost)),
                        id,
                        name: &a.name,
                        text: &a.text,
                        strikes: &a.multiattack,
                        options: &a.strike_options,
                        swaps: a.strike_swaps.as_ref(),
                        mechanics: Some(a),
                    }
                }));
            }
        }
        rules.extend(manual.iter().map(|a| {
            let id = format!("manual:{}", a.id);
            Rule {
                policy: self.policies.get(&id).cloned().unwrap_or(Policy {
                    cost: Cost::Action,
                    legendary: 0,
                    uses: None,
                    reset: Reset::Manual,
                    recharge: None,
                }),
                id,
                name: &a.name,
                text: &a.text,
                strikes: &[],
                options: &[],
                swaps: None,
                mechanics: None,
            }
        }));
        rules
    }

    fn counter(&self, rule: &Rule<'_>) -> Counter {
        let mut counter = self.counters.get(&rule.id).cloned().unwrap_or_default();
        counter.remaining = counter.remaining.or(rule.policy.uses);
        counter
    }

    // V1 packs could contain nested references. Use one table-resolved strike for those.
    fn strikes(rule: &Rule<'_>, rules: &[Rule<'_>]) -> Vec<String> {
        let ids: Vec<_> = rule.strikes.iter().map(|id| format!("pack:{id}")).collect();
        if ids.is_empty()
            || ids.len() > 32
            || ids
                .iter()
                .any(|id| !rules.iter().any(|r| r.id == *id && r.strikes.is_empty()))
        {
            vec![rule.id.clone()]
        } else {
            ids
        }
    }

    /// R121: for each strike, the rules the DM may use there, the listed one first. Alternatives
    /// that are not individual rules of this stat block are left out.
    fn choices(rule: &Rule<'_>, rules: &[Rule<'_>]) -> Vec<Vec<String>> {
        let strikes = Self::strikes(rule, rules);
        if strikes == [rule.id.clone()] {
            return vec![strikes];
        }
        strikes
            .into_iter()
            .enumerate()
            .map(|(i, listed)| {
                let mut slot = vec![listed];
                for id in rule.options.get(i).into_iter().flatten() {
                    let id = format!("pack:{id}");
                    if !slot.contains(&id)
                        && rules.iter().any(|r| r.id == id && r.strikes.is_empty())
                    {
                        slot.push(id);
                    }
                }
                slot
            })
            .collect()
    }
    /// R121: how many strikes may swap in one of these alternatives, as rule IDs.
    fn swaps(rule: &Rule<'_>) -> Value {
        rule.swaps.map_or(Value::Null, |swaps| {
            json!({"rules":swaps.actions.iter().map(|id| format!("pack:{id}")).collect::<Vec<_>>(),
                "max":swaps.max})
        })
    }

    pub(super) fn view(&self, snapshot: Option<&Snapshot>) -> Value {
        let rules = self.rules(snapshot, &self.manual);
        json!({
            "rules": rules.iter().map(|rule| json!({
                "id":rule.id, "name":rule.name, "text":rule.text, "policy":rule.policy,
                "counter":self.counter(rule), "strikes":Self::strikes(rule, &rules),
                "choices":Self::choices(rule, &rules), "swaps":Self::swaps(rule),
                "mechanics":rule.mechanics.map(|action| json!({
                    "attack_bonus":action.attack_bonus, "damage":action.damage,
                    "save_dc":action.save_dc, "save":action.resolution.as_ref().and_then(|r| r.save.as_ref()),
                    "manual_note":action.resolution.as_ref().and_then(|r| r.manual_note.as_ref()),
                })),
            })).collect::<Vec<_>>(),
            "action":self.action, "bonus":self.bonus, "reaction":self.reaction,
            "legendary_max":self.legendary_max, "legendary_left":self.legendary_left,
            "legendary_reset":self.legendary_reset,
            "resistance":legendary_resistance(snapshot).map(|max| json!({
                "max":max, "left":max.saturating_sub(self.resisted)})),
            "history":self.history.iter().rev().take(20).collect::<Vec<_>>(),
        })
    }

    /// Enemy state for a portable encounter. Recorded strikes refer to room-owned
    /// reviews, windows and delivery ledgers, so the history stays with the room.
    pub(super) fn portable(&self) -> Self {
        Self {
            history: vec![],
            ..self.clone()
        }
    }

    /// Validate imported enemy state against its own snapshot before it replaces a position.
    pub(super) fn check_import(&self, snapshot: Option<&Snapshot>) -> Result<(), Rejection> {
        let invalid = Rejection::InvalidInput;
        let mut manual = BTreeSet::new();
        if !self.history.is_empty()
            || self.legendary_left > self.legendary_max
            || self.manual.len() > 100
            || self.manual.iter().any(|rule| {
                rule.id.is_nil()
                    || !manual.insert(rule.id)
                    || !super::initiative::label(&rule.name)
                    || rule.text.trim().is_empty()
                    || rule.text.len() > 16000
            })
        {
            return Err(invalid);
        }
        let rules = self.rules(snapshot, &self.manual);
        let known = |id: &String| rules.iter().any(|rule| rule.id == *id);
        if self
            .policies
            .iter()
            .any(|(id, policy)| !known(id) || !policy.valid())
        {
            return Err(invalid);
        }
        for (id, counter) in &self.counters {
            let rule = rules.iter().find(|rule| rule.id == *id).ok_or(invalid)?;
            let die = rule.policy.recharge.as_ref().map(|r| r.die);
            if counter
                .remaining
                .is_some_and(|left| rule.policy.uses.is_none_or(|max| left > max))
                || counter.queued.is_some_and(|roll| {
                    !counter.spent || die.is_none_or(|die| !(1..=die).contains(&roll))
                })
            {
                return Err(invalid);
            }
        }
        Ok(())
    }

    pub(super) fn without_history(mut self) -> Self {
        self.history.clear();
        self
    }

    /// R193: budgets and counters as they were, keeping what has been recorded or added since.
    pub(super) fn rewind(&mut self, was: &Self) {
        *self = Self {
            manual: std::mem::take(&mut self.manual),
            policies: std::mem::take(&mut self.policies),
            history: std::mem::take(&mut self.history),
            resisted: self.resisted,
            ..was.clone()
        };
    }

    pub(super) fn duplicate(&mut self) {
        self.resisted = 0;
        self.history.clear();
        for counter in self.counters.values_mut() {
            counter.queued = None;
        }
    }

    pub(super) fn boundary(&mut self, snapshot: Option<&Snapshot>, boundary: Reset) {
        if boundary == Reset::Start {
            self.action = true;
            self.bonus = true;
            self.reaction = true;
        }
        if self.legendary_reset == boundary {
            self.legendary_left = self.legendary_max;
        }
        let rules = self.rules(snapshot, &self.manual);
        for rule in rules {
            let Some(counter) = self.counters.get_mut(&rule.id) else {
                continue;
            };
            if rule.policy.reset == boundary {
                counter.remaining = rule.policy.uses;
            }
            if boundary == Reset::Start {
                if let Some((roll, recharge)) = counter.queued.take().zip(rule.policy.recharge) {
                    counter.last_roll = Some(roll);
                    counter.spent = roll < recharge.minimum;
                }
            }
        }
    }

    pub(super) fn edit(
        &mut self,
        snapshot: Option<&Snapshot>,
        edit: &ActionEdit,
        round: u32,
        current: bool,
        targets: &BTreeMap<Uuid, Option<Uuid>>,
    ) -> Result<(), Rejection> {
        let invalid = Rejection::InvalidInput;
        match edit {
            ActionEdit::AddRule { rule } => {
                if rule.id.is_nil()
                    || self.manual.len() >= 100
                    || !super::initiative::label(&rule.name)
                    || rule.text.trim().is_empty()
                    || rule.text.len() > 16000
                    || self.manual.iter().any(|existing| existing.id == rule.id)
                {
                    return Err(invalid);
                }
                self.manual.push(rule.clone());
            }
            ActionEdit::CorrectBudget {
                action,
                bonus,
                reaction,
                legendary_max,
                legendary_left,
                legendary_reset,
            } => {
                if legendary_left > legendary_max {
                    return Err(invalid);
                }
                (self.action, self.bonus, self.reaction) = (*action, *bonus, *reaction);
                (
                    self.legendary_max,
                    self.legendary_left,
                    self.legendary_reset,
                ) = (*legendary_max, *legendary_left, *legendary_reset);
            }
            ActionEdit::CorrectRule {
                rule,
                policy,
                remaining,
                ready,
            } => {
                if !policy.valid()
                    || remaining.is_some() != policy.uses.is_some()
                    || remaining
                        .zip(policy.uses)
                        .is_some_and(|(left, max)| left > max)
                    || !ready && policy.recharge.is_none()
                    || !self
                        .rules(snapshot, &self.manual)
                        .iter()
                        .any(|r| r.id == *rule)
                {
                    return Err(invalid);
                }
                self.policies.insert(rule.clone(), policy.clone());
                let counter = self.counters.entry(rule.clone()).or_default();
                counter.remaining = *remaining;
                counter.spent = !ready;
                counter.queued = counter.queued.filter(|roll| {
                    counter.spent && policy.recharge.as_ref().is_some_and(|r| *roll <= r.die)
                });
            }
            ActionEdit::QueueRoll { rule, roll } => {
                let rules = self.rules(snapshot, &self.manual);
                let charge = rules
                    .iter()
                    .find(|r| r.id == *rule)
                    .and_then(|r| r.policy.recharge.as_ref())
                    .filter(|r| valid_die(r))
                    .ok_or(invalid)?;
                let counter = self
                    .counters
                    .get_mut(rule)
                    .filter(|c| c.spent)
                    .ok_or(invalid)?;
                if roll.is_some_and(|value| !(1..=charge.die).contains(&value)) {
                    return Err(invalid);
                }
                counter.queued = *roll;
            }
            ActionEdit::Resist { used } => {
                if legendary_resistance(snapshot).is_none_or(|max| *used > max) {
                    return Err(invalid);
                }
                self.resisted = *used;
            }
            ActionEdit::Record { action } => {
                self.record(snapshot, action, round, current, targets)?
            }
        }
        Ok(())
    }

    fn record(
        &mut self,
        snapshot: Option<&Snapshot>,
        action: &ActionInput,
        round: u32,
        current: bool,
        targets: &BTreeMap<Uuid, Option<Uuid>>,
    ) -> Result<(), Rejection> {
        let invalid = Rejection::InvalidInput;
        let rules = self.rules(snapshot, &self.manual);
        let rule = rules.iter().find(|r| r.id == action.rule).ok_or(invalid)?;
        let mut ids = BTreeSet::from([action.id]);
        let strikes = Self::strikes(rule, &rules);
        let choices = Self::choices(rule, &rules);
        let manual = strikes == [rule.id.clone()];
        // A multiattack the pack gives no list for is recorded as the attacks it names.
        let named = |id: &String| {
            rule.name.starts_with("Multiattack")
                && rules.iter().any(|r| r.id == *id && r.strikes.is_empty())
        };
        // Alternatives used in place of a listed strike count toward the stat block's limit.
        let swapped = rule.swaps.map_or(0, |swaps| {
            action
                .strikes
                .iter()
                .enumerate()
                .filter(|(i, s)| {
                    strikes.get(*i) != Some(&s.rule)
                        && swaps
                            .actions
                            .iter()
                            .any(|id| format!("pack:{id}") == s.rule)
                })
                .count()
        });
        if action.note.len() > 4000
            || action.id.is_nil()
            || !(1..=32).contains(&action.strikes.len())
            || !manual && strikes.len() != action.strikes.len()
            || action.strikes.iter().enumerate().any(|(i, strike)| {
                (if manual {
                    rule.id != strike.rule && !named(&strike.rule)
                } else {
                    !choices[i].contains(&strike.rule)
                }) || strike.id.is_nil()
                    || !ids.insert(strike.id)
                    || strike.attack_roll.is_some_and(|roll| !roll.valid())
                    || strike.target_note.len() > 480
                    || strike.target.is_some_and(|id| !targets.contains_key(&id))
            })
            || rule.swaps.is_some_and(|swaps| swapped > swaps.max as usize)
            || self.history.iter().any(|prior| {
                ids.contains(&prior.input.id)
                    || prior.input.strikes.iter().any(|s| ids.contains(&s.id))
            })
        {
            return Err(invalid);
        }
        // A breath used in place of a strike spends its own counter, once per listed strike. In a
        // hand-built multiattack the same ability again is another target of the same use.
        let mut used = vec![rule];
        for strike in &action.strikes {
            if strike.rule != rule.id && !(manual && used.iter().any(|r| r.id == strike.rule)) {
                used.extend(rules.iter().find(|r| {
                    r.id == strike.rule && (r.policy.uses.is_some() || r.policy.recharge.is_some())
                }));
            }
        }
        let mut counters = BTreeMap::new();
        for used in used {
            let counter = counters
                .entry(used.id.clone())
                .or_insert_with(|| self.counter(used));
            if counter.remaining == Some(0) || counter.spent {
                return Err(Rejection::InvalidTransition);
            }
            counter.remaining = counter.remaining.map(|n| n - 1);
            counter.spent = used.policy.recharge.is_some();
        }
        let policy = &rule.policy;
        match policy.cost {
            Cost::Action if current && self.action => self.action = false,
            Cost::Bonus if current && self.bonus => self.bonus = false,
            Cost::Reaction if self.reaction => self.reaction = false,
            Cost::Legendary if self.legendary_left >= policy.legendary => {
                self.legendary_left -= policy.legendary
            }
            Cost::Manual => {}
            _ => return Err(Rejection::InvalidTransition),
        }
        self.counters.extend(counters);
        self.history.push(Recorded {
            input: action.clone(),
            source: policy.clone(),
            name: rule.name.into(),
            round,
            recipients: Some(
                action
                    .strikes
                    .iter()
                    .filter_map(|strike| {
                        let member = targets.get(&strike.target?)?.as_ref()?;
                        Some((strike.id, *member))
                    })
                    .collect(),
            ),
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::monsters::Pack;

    #[test]
    fn counters_are_read_from_printed_names() {
        for name in ["Breath (Recharge 5–6)", "Breath (Recharge 5-6)"] {
            assert_eq!(
                printed_recharge(name).map(|r| (r.die, r.minimum)),
                Some((6, 5))
            );
        }
        assert_eq!(
            printed_recharge("Web (Recharge 6)").map(|r| r.minimum),
            Some(6)
        );
        for name in [
            "Rest (Recharges after a Short or Long Rest)",
            "Rest (Recharge after a Short or Long Rest)",
            "Bite",
            "Odd (Recharge 9)",
        ] {
            assert!(printed_recharge(name).is_none(), "{name}");
        }
        assert_eq!(printed_uses("Charm (1/Day; Requires Soul Bag)"), Some(1));
        assert_eq!(printed_uses("Resist (3/Day, or 4/Day in Lair)"), Some(3));
        assert_eq!(printed_uses("Bite (2d6)"), None);
        assert_eq!(printed_cost("Wing Attack (Costs 2 Actions)"), Some(2));
        assert_eq!(
            printed_budget("Legendary Action Uses: 3 (4 in Lair)."),
            Some(3)
        );
        assert_eq!(
            printed_budget("The lich can take 3 legendary actions, choosing below."),
            Some(3)
        );
        assert_eq!(printed_budget("It can take two legendary actions."), None);
    }

    #[test]
    fn a_dms_correction_wins_over_the_printed_counters() {
        let action: Action = serde_json::from_value(json!(
            {"id":"a","name":"Breath (Recharge 5–6)","text":"Fire."}
        ))
        .unwrap();
        let printed = Policy::printed(&action, Cost::Action);
        assert_eq!(printed.recharge.as_ref().map(|r| r.minimum), Some(5));
        let mut actions = Actions::default();
        actions.policies.insert(
            "pack:a".into(),
            Policy {
                recharge: None,
                ..printed
            },
        );
        let manual: Actions =
            serde_json::from_value(serde_json::to_value(&actions).unwrap()).unwrap();
        assert!(manual.policies["pack:a"].recharge.is_none());
    }

    #[test]
    fn every_bundled_legendary_creature_gets_a_budget() {
        for text in [
            include_str!("../../content/monster-packs/srd-5.1-monsters.json"),
            include_str!("../../content/monster-packs/srd-5.2.1-monsters.json"),
        ] {
            let pack: Pack = serde_json::from_str(text).unwrap();
            let missing: Vec<_> = pack
                .monsters
                .iter()
                .filter(|m| !m.stats.legendary_actions.is_empty())
                .filter(|m| {
                    m.stats
                        .details
                        .as_ref()
                        .and_then(|d| d.legendary_preamble.as_deref())
                        .and_then(printed_budget)
                        .is_none()
                })
                .map(|m| m.name.as_str())
                .collect();
            assert!(missing.is_empty(), "{missing:?}");
        }
    }

    #[test]
    fn an_unlisted_multiattack_is_recorded_as_the_attacks_it_names() {
        let manual: Actions = serde_json::from_value(json!({"manual":[
            {"id":"00000000-0000-0000-0000-00000000000a","name":"Multiattack","text":"Two bites."},
            {"id":"00000000-0000-0000-0000-00000000000b","name":"Bite","text":"Hit."}
        ]}))
        .unwrap();
        let record = |rule: &str, strike: &str| {
            let input: ActionInput = serde_json::from_value(json!({
                "id":Uuid::from_u128(1), "rule":rule, "note":"",
                "strikes":[{"id":Uuid::from_u128(2), "rule":strike, "target":null,
                    "target_note":"", "total":null, "outcome":"hit"}]
            }))
            .unwrap();
            let mut actions = manual.clone();
            actions.action = true;
            actions
                .record(None, &input, 1, true, &BTreeMap::new())
                .is_ok()
        };
        assert!(record(
            "manual:00000000-0000-0000-0000-00000000000a",
            "manual:00000000-0000-0000-0000-00000000000b"
        ));
        // Any other action still records only itself.
        assert!(!record(
            "manual:00000000-0000-0000-0000-00000000000b",
            "manual:00000000-0000-0000-0000-00000000000a"
        ));
    }

    #[test]
    fn a_breath_in_place_of_a_strike_spends_the_breath() {
        let snapshot = |swaps: Value| -> Snapshot {
            let action = |id: &str, name: &str| json!({"id":id, "name":name, "text":"Text."});
            let mut multi = action("multi", "Multiattack");
            for (key, value) in swaps.as_object().unwrap() {
                multi[key] = value.clone();
            }
            serde_json::from_value(json!({
                "revision":Uuid::nil(), "pack":{"id":"test", "edition":"Test", "source":"Test", "attribution":"Test"},
                "monster":{"id":"beast", "name":"Beast", "stats":{"hp":10, "defenses":{"ac":10},
                    "actions":[multi, action("claw", "Claw"),
                        action("breath", "Breath (Recharge 5–6)"), action("roar", "Roar (2/Day)")]}}
            }))
            .unwrap()
        };
        let mut next = 0;
        let mut record = |actions: &mut Actions,
                          snapshot: &Snapshot,
                          rule: &str,
                          strikes: &[&str]| {
            let mut id = || {
                next += 1;
                Uuid::from_u128(next)
            };
            let input = serde_json::from_value(json!({
                "id":id(), "rule":format!("pack:{rule}"), "note":"",
                "strikes":strikes.iter().map(|strike| json!({"id":id(), "rule":format!("pack:{strike}"),
                    "target":null, "target_note":"", "total":null, "outcome":"table"})).collect::<Vec<_>>()
            }))
            .unwrap();
            actions.action = true;
            let edit = ActionEdit::Record { action: input };
            actions
                .edit(Some(snapshot), &edit, 1, true, &BTreeMap::new())
                .is_ok()
        };
        let counter = |actions: &Actions, id: &str| actions.counters[&format!("pack:{id}")].clone();

        let listed = snapshot(json!({"multiattack":["claw", "claw"],
            "strike_options":[["breath", "roar"], ["breath", "roar"]]}));
        let mut actions = Actions::default();
        // One recharge ability can't fill two strikes, and a refused record spends nothing.
        assert!(!record(
            &mut actions,
            &listed,
            "multi",
            &["breath", "breath"]
        ));
        assert!(actions.action && actions.counters.is_empty());
        assert!(record(&mut actions, &listed, "multi", &["claw", "breath"]));
        assert!(counter(&actions, "breath").spent);
        assert!(!record(&mut actions, &listed, "multi", &["claw", "breath"]));
        assert!(!record(&mut actions, &listed, "breath", &["breath"]));
        assert!(record(&mut actions, &listed, "multi", &["claw", "claw"]));
        // It recharges, or is corrected, like a breath used by itself.
        let roll = ActionEdit::QueueRoll {
            rule: "pack:breath".into(),
            roll: Some(5),
        };
        assert!(
            actions
                .edit(Some(&listed), &roll, 1, true, &BTreeMap::new())
                .is_ok()
        );
        actions.boundary(Some(&listed), Reset::Start);
        assert!(!counter(&actions, "breath").spent);
        assert!(record(&mut actions, &listed, "breath", &["breath"]));
        // Each strike takes one of the daily uses.
        assert!(record(&mut actions, &listed, "multi", &["roar", "claw"]));
        assert!(!record(&mut actions, &listed, "multi", &["roar", "roar"]));
        assert_eq!(counter(&actions, "roar").remaining, Some(1));
        let mut fresh = Actions::default();
        assert!(record(&mut fresh, &listed, "multi", &["roar", "roar"]));
        assert_eq!(counter(&fresh, "roar").remaining, Some(0));

        // Without a printed list, the same ability again is another target of one use.
        let unlisted = snapshot(json!({}));
        let mut actions = Actions::default();
        assert!(record(
            &mut actions,
            &unlisted,
            "multi",
            &["claw", "breath", "breath", "roar", "roar"]
        ));
        assert!(counter(&actions, "breath").spent);
        assert_eq!(counter(&actions, "roar").remaining, Some(1));
        assert!(!record(
            &mut actions,
            &unlisted,
            "multi",
            &["claw", "breath"]
        ));
        assert!(record(&mut actions, &unlisted, "roar", &["roar", "roar"]));
        assert_eq!(counter(&actions, "roar").remaining, Some(0));
    }
}

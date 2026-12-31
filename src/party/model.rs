use super::Principal;
use super::initiative::{AreaOffer, Edit, FightEdit};
use super::interruptions::{
    Answer, Question, QuestionView, Resolution, Window, WindowEdit, WindowRef,
};
use super::monster_actions::{DamageDecision, DamageRoll, Outcome};
use super::table::{HpChange, HpSent};
use super::wire::*;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use uuid::Uuid;

#[derive(Serialize, Deserialize)]
pub(super) struct Member {
    principal: Principal,
    pub name: String,
    pub active: bool,
}

impl Member {
    pub fn is_host(&self) -> bool {
        self.principal == Principal::LocalHost
    }
}

#[derive(Serialize, Deserialize)]
pub(super) struct Room {
    pub mode: HostMode,
    pub closed: bool,
    pub members: BTreeMap<Uuid, Member>,
    // The sheet shows the last three replies. Preserve the JSON map and its order across restarts.
    offers: IndexMap<Uuid, Offer>,
    #[serde(default)]
    damage: BTreeMap<Uuid, DamageResolution>,
    #[serde(default)]
    damage_rolls: BTreeMap<Uuid, DamageRoll>,
    #[serde(default)]
    windows: BTreeMap<Uuid, Window>,
    #[serde(default)]
    pub announcements: Vec<String>,
    #[serde(default)]
    ended_grants: std::collections::BTreeSet<(Uuid, Uuid)>,
    pub encounter: Option<SharedRound>,
    #[serde(default)]
    pub fight: super::initiative::Fight,
    /// R230: the house rules the DM chose. `None` until a dashboard has sent some.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rules: Option<TableRules>,
}

#[derive(Serialize, Deserialize)]
struct DamageResolution {
    action_id: Uuid,
    result: DamageResult,
    /// R155: what a guest took, applied to the DM's own record of them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    taken: Option<u32>,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", content = "offer_id", rename_all = "snake_case")]
enum DamageResult {
    Sent(Uuid),
    NoDamage,
    Handled,
}

#[derive(Default)]
pub(super) struct Presence {
    pub online: bool,
    pub inspection: Option<Publication>,
    pub publication_session: Uuid,
    pub publication_revision: u64,
    /// The player's map token look, while they are connected.
    pub token: Option<TokenLook>,
    /// R264: the range this player shows on the map, and the turn they pressed it in.
    pub reach: Option<(Reach, super::initiative::TurnMark)>,
}

// Indexed by (room, member). Ephemeral even when the SQLite database is durable.
pub(super) type Connections = HashMap<(Uuid, Uuid), Presence>;

pub(super) enum ConnectionChange {
    None,
    Online(Uuid),
    Offline(Uuid),
    Leave(Uuid),
    Close,
}

pub(super) struct Change {
    pub receipt: Receipt,
    pub connection: ConnectionChange,
    pub deliveries: Vec<(Uuid, Event)>,
}

impl Change {
    fn new(receipt: Receipt) -> Self {
        Self {
            receipt,
            connection: ConnectionChange::None,
            deliveries: Vec::new(),
        }
    }

    fn addressed(&mut self, offer: &Offer) {
        for id in [offer.sender, offer.recipient] {
            self.deliveries.push((
                id,
                Event::OfferChanged {
                    offer: offer.clone(),
                },
            ));
        }
    }

    fn window_changed(&mut self, dm: Uuid, recipient: Uuid) {
        self.deliveries
            .extend([dm, recipient].map(|id| (id, Event::WindowsChanged)));
    }
}

fn valid_label(value: &str) -> bool {
    !value.trim().is_empty() && value.chars().count() <= 120 && !value.chars().any(char::is_control)
}

impl Room {
    pub fn create(mode: HostMode, name: &str) -> Result<(Self, Change), Rejection> {
        let mut room = Self {
            mode,
            closed: false,
            members: BTreeMap::new(),
            offers: IndexMap::new(),
            damage: BTreeMap::new(),
            damage_rolls: BTreeMap::new(),
            windows: BTreeMap::new(),
            announcements: vec![],
            encounter: None,
            fight: super::initiative::Fight::new(),
            rules: None,
            ended_grants: Default::default(),
        };
        let change = room.admit(Principal::LocalHost, name)?;
        Ok((room, change))
    }

    pub fn identity(&self, principal: Principal) -> Result<Uuid, Rejection> {
        self.members
            .iter()
            .find(|(_, m)| m.principal == principal)
            .map(|(id, _)| *id)
            .ok_or(Rejection::Forbidden)
    }

    pub fn active(&self, principal: Principal) -> Result<Uuid, Rejection> {
        let id = self.identity(principal)?;
        if self.closed {
            return Err(Rejection::Closed);
        }
        if !self.members[&id].active {
            return Err(Rejection::Forbidden);
        }
        Ok(id)
    }

    // Every change, including expiry and bulk changes, already emits one event per side.
    // Use the sender's copy once. A retried command with no change keeps its place.
    pub fn order_offers(&mut self, change: &Change) {
        for (to, event) in &change.deliveries {
            if let Event::OfferChanged { offer } = event
                && *to == offer.sender
                && let Some(index) = self.offers.get_index_of(&offer.offer_id)
            {
                self.offers.move_index(index, self.offers.len() - 1);
            }
        }
    }

    pub fn addressed_offers(&self, id: Uuid) -> Vec<Offer> {
        self.offers
            .values()
            .filter(|o| o.sender == id || o.recipient == id)
            .cloned()
            .collect()
    }

    pub fn combat(&self, id: Uuid, dm: bool) -> serde_json::Value {
        let mut combat = self.fight.view(id, dm);
        if let Some(rules) = &self.rules {
            combat["rules"] = serde_json::json!(rules);
        }
        if dm {
            combat["damage"] = serde_json::json!(&self.damage);
            combat["damage_rolls"] = serde_json::json!(&self.damage_rolls);
            combat["windows"] = serde_json::json!(&self.windows);
        }
        combat
    }

    pub(super) fn questions(&self, player: Uuid) -> Vec<QuestionView> {
        self.windows
            .values()
            .filter(|w| w.recipient == player && matches!(w.resolution, Resolution::Pending))
            .map(Window::question_view)
            .collect()
    }

    pub(super) fn check_window(
        &self,
        actor: Uuid,
        reference: WindowRef,
    ) -> Result<QuestionView, Rejection> {
        self.windows
            .values()
            .find(|w| {
                w.reference == reference
                    && w.recipient == actor
                    && matches!(w.resolution, Resolution::Pending)
            })
            .map(Window::question_view)
            .ok_or(Rejection::StaleWindow)
    }

    fn broadcast(&self, change: &mut Change, event: Event) {
        change.deliveries.extend(
            self.members
                .iter()
                .filter(|(_, m)| m.active)
                .map(|(&id, _)| (id, event.clone())),
        );
    }

    fn admit(&mut self, principal: Principal, name: &str) -> Result<Change, Rejection> {
        if self.closed {
            return Err(Rejection::Closed);
        }
        if !valid_label(name) {
            return Err(Rejection::InvalidInput);
        }
        if self.identity(principal).is_ok() {
            return Err(Rejection::Forbidden);
        }
        let id = Uuid::new_v4();
        self.members.insert(
            id,
            Member {
                principal,
                name: name.to_owned(),
                active: true,
            },
        );
        let mut change = Change::new(Receipt::Membership { member_id: id });
        change.connection = ConnectionChange::Online(id);
        self.broadcast(&mut change, Event::RosterChanged);
        Ok(change)
    }

    pub fn apply(
        &mut self,
        principal: Principal,
        op: &Operation,
        room_id: Uuid,
        live: &Connections,
    ) -> Result<Change, Rejection> {
        use Operation::*;
        if let Join { name } = op {
            return self.admit(principal, name);
        }
        let id = self.identity(principal)?;
        if let WindowReply { window, .. } = op {
            self.check_window(id, *window)?;
        }
        // An authenticated recipient retains exactly the right to finish its own
        // claim after close/leave. Lost final acknowledgments are replayable too.
        if let Claim { offer_id } = op
            && self
                .offers
                .get(offer_id)
                .is_some_and(|offer| offer.recipient == id && offer.status == Status::Claimed)
        {
            return self.transition(id, *offer_id, op);
        }
        if let Accept { offer_id } | Decline { offer_id } = op
            && self.offers.get(offer_id).is_some_and(|o| {
                o.recipient == id
                    && matches!(
                        o.status,
                        Status::Claimed | Status::Accepted | Status::Declined
                    )
            })
        {
            return self.transition(id, *offer_id, op);
        }
        self.active(principal)?;
        let mut change = Change::new(Receipt::Done);
        if matches!(op, Resume) {
            change.connection = ConnectionChange::Online(id);
            change.receipt = Receipt::Membership { member_id: id };
            self.broadcast(&mut change, Event::RosterChanged);
            return Ok(change);
        }
        if !live.get(&(room_id, id)).is_some_and(|p| p.online) {
            return Err(Rejection::Disconnected);
        }
        match op {
            Disconnect => {
                change.connection = ConnectionChange::Offline(id);
                self.broadcast(&mut change, Event::RosterChanged);
            }
            Leave if principal != Principal::LocalHost => self.depart(id, &mut change)?,
            RemoveMember { member_id }
                if principal == Principal::LocalHost
                    && self.mode == HostMode::Dm
                    && *member_id != id
                    && self.members.get(member_id).is_some_and(|m| m.active) =>
            {
                self.depart(*member_id, &mut change)?;
            }
            Close if principal == Principal::LocalHost => {
                change.deliveries.extend(self.fight.close());
                self.closed = true;
                self.expire_pending(None, &mut change);
                self.stale_windows(true, false, None, &mut change)?;
                for member in self.members.values_mut() {
                    member.active = false;
                }
                change.connection = ConnectionChange::Close;
            }
            Send {
                recipient,
                action_id,
                source,
                effect,
            } => {
                // R274: only the DM reaches a companion, and only one that is in the fight.
                let companion = match effect {
                    Effect::Companion(hp) => {
                        if principal != Principal::LocalHost || self.mode != HostMode::Dm {
                            return Err(Rejection::Forbidden);
                        }
                        let found = self.fight.companion(*recipient, hp.local_id);
                        Some(found.ok_or(Rejection::InvalidInput)?)
                    }
                    _ => None,
                };
                let mut change = self.send(id, *recipient, *action_id, source, *effect)?;
                let Receipt::Offer { offer_id, .. } = change.receipt else {
                    unreachable!()
                };
                if let (Some(companion), Some((kind, amount))) = (&companion, effect.hp()) {
                    let from = self.fight.log_companion_offer(
                        *recipient,
                        companion,
                        kind,
                        amount.get(),
                        source,
                        offer_id,
                    );
                    if let Some(offer) = self.offers.get_mut(&offer_id) {
                        offer.companion = Some(companion.name.clone());
                    }
                    self.credit(
                        &mut change,
                        Credit {
                            from,
                            ..Credit::default()
                        },
                    );
                }
                // Healing one player gives another goes in the fight log (R94), and so does
                // temporary HP (R101).
                if let Effect::Healing(amount) | Effect::TemporaryHp(amount) = effect {
                    let temp = matches!(effect, Effect::TemporaryHp(_));
                    self.fight
                        .log_heal_offer(id, *recipient, amount.get(), source, temp, offer_id);
                }
                // Damage the DM sends outside an attack, such as from the map (R95).
                if let Effect::Damage(amount) = effect
                    && principal == Principal::LocalHost
                {
                    self.fight
                        .log_damage_offer(*recipient, amount.get(), source, offer_id);
                    if source == "DM" {
                        let credit = self.fight.typed_damage_from(*recipient);
                        self.credit(&mut change, credit);
                    }
                }
                // R173: the DM can take either back.
                if let Some((kind, amount)) = effect.hp()
                    && principal == Principal::LocalHost
                    && self.mode == HostMode::Dm
                {
                    let sent = HpSent {
                        member: *recipient,
                        offer: offer_id,
                        amount: amount.get(),
                        healing: kind != HpKind::Damage,
                        temp: kind == HpKind::TemporaryHp,
                        companion: companion.map(|companion| companion.name),
                    };
                    self.fight.keep_sent(sent, source, None);
                }
                return Ok(change);
            }
            RequestReversal { offer_id } => {
                let offer = self
                    .offers
                    .get_mut(offer_id)
                    .filter(|o| o.sender == id)
                    .ok_or(Rejection::Forbidden)?;
                if offer.status != Status::Accepted {
                    return Err(Rejection::InvalidTransition);
                }
                if !offer.reversal_requested {
                    offer.reversal_requested = true;
                    change.addressed(offer);
                }
            }
            EndGrant { grant_id } => {
                self.ended_grants.insert((id, *grant_id));
                for offer in self.offers.values_mut().filter(|o| {
                    o.sender == id
                        && o.effect.grant_id() == Some(*grant_id)
                        && matches!(
                            o.status,
                            Status::Pending | Status::Claimed | Status::Accepted
                        )
                }) {
                    offer.status = Status::Ended;
                    change.addressed(offer);
                }
            }
            Claim { offer_id }
            | Withdraw { offer_id }
            | Accept { offer_id }
            | Decline { offer_id } => {
                let change = self.transition(id, *offer_id, op)?;
                if matches!(op, Decline { .. }) {
                    self.fight.log_took(id, *offer_id, 0);
                }
                return Ok(change);
            }
            Took { offer_id, amount } => {
                let offer = (self.offers.get(offer_id))
                    .filter(|offer| offer.recipient == id && offer.status == Status::Accepted)
                    .ok_or(Rejection::Forbidden)?;
                let Some((_, sent)) = offer.effect.hp() else {
                    return Err(Rejection::InvalidInput);
                };
                self.fight
                    .log_took(id, *offer_id, (*amount).min(sent.get()));
            }
            Expire { offer_id } if principal == Principal::LocalHost => {
                // A maintenance acknowledgment exposes no status to an unaddressed host.
                if let Some(o) = self
                    .offers
                    .get_mut(offer_id)
                    .filter(|o| o.status == Status::Pending)
                {
                    o.status = Status::Expired;
                    change.addressed(o);
                }
            }
            Initiative(cmd) if self.mode == HostMode::Dm => {
                let dm = principal == Principal::LocalHost;
                match &cmd.edit {
                    Edit::ReviewStrike {
                        action_id,
                        strike_id,
                        review,
                    } => {
                        if !dm {
                            return Err(Rejection::Forbidden);
                        }
                        self.fight.check_revision(cmd)?;
                        if self.damage.contains_key(strike_id)
                            || self.windows.contains_key(strike_id)
                            || self.damage_rolls.contains_key(strike_id)
                        {
                            return Err(Rejection::InvalidTransition);
                        }
                        self.fight.review_strike(*action_id, *strike_id, review)?;
                        return Ok(change);
                    }
                    Edit::StoreDamageRoll {
                        action_id,
                        strike_id,
                        roll,
                    } => {
                        if !dm {
                            return Err(Rejection::Forbidden);
                        }
                        self.fight.check_revision(cmd)?;
                        self.damage_target(*action_id, *strike_id)?;
                        if !roll.valid() || self.damage_rolls.contains_key(strike_id) {
                            return Err(Rejection::InvalidInput);
                        }
                        self.damage_rolls.insert(*strike_id, *roll);
                        self.fight.revised();
                        return Ok(change);
                    }
                    _ => {}
                }
                if let Edit::StrikeWindow {
                    action_id,
                    strike_id,
                    ref edit,
                } = cmd.edit
                {
                    if !dm {
                        return Err(Rejection::Forbidden);
                    }
                    return self.edit_window(id, cmd, action_id, strike_id, edit);
                }
                if let Edit::ApplyArea { id: area, .. } | Edit::AnswerSave { id: area, .. } =
                    cmd.edit
                {
                    let mut kept = None;
                    let offers = match &cmd.edit {
                        Edit::ApplyArea { results, .. } if dm => {
                            let (hp, offers) = self.fight.apply_area(cmd, area, results)?;
                            kept = Some(hp);
                            offers
                        }
                        // R105: a player's own save. The offer comes from the DM, as for an
                        // area the DM applies.
                        Edit::AnswerSave {
                            outcome, amount, ..
                        } if !dm => self.fight.answer_save(cmd, id, area, outcome, *amount)?,
                        _ => return Err(Rejection::Forbidden),
                    };
                    let sender = self.identity(Principal::LocalHost)?;
                    for AreaOffer {
                        member,
                        amount,
                        source,
                        credit,
                    } in offers
                    {
                        let source: String = source.chars().take(120).collect();
                        // One offer per area and player, so a replay cannot send it twice.
                        let action_id = Uuid::from_u128(area.as_u128() ^ member.as_u128());
                        let Ok(amount) = std::num::NonZeroU32::try_from(amount) else {
                            continue;
                        };
                        // A player who left still has a row until the DM removes it; skip them.
                        if let Ok(mut sent) =
                            self.send(sender, member, action_id, &source, Effect::Damage(amount))
                        {
                            self.credit(&mut sent, credit);
                            change.deliveries.extend(sent.deliveries);
                            if let (Some(hp), Receipt::Offer { offer_id, .. }) =
                                (&mut kept, sent.receipt)
                            {
                                hp.sent.push(HpSent {
                                    member,
                                    offer: offer_id,
                                    amount: amount.get(),
                                    healing: false,
                                    temp: false,
                                    companion: None,
                                });
                            }
                        }
                    }
                    if let Some(hp) = kept {
                        self.fight.keep_change(hp);
                    }
                    return Ok(change);
                }
                if let Edit::UndoHp { id: undone } = cmd.edit {
                    if !dm {
                        return Err(Rejection::Forbidden);
                    }
                    let undone = self.fight.undo_hp(cmd, undone)?;
                    self.take_back(&undone, &mut change);
                    return Ok(change);
                }
                if let Edit::FinalizeDamage {
                    action_id,
                    strike_id,
                    decision,
                } = cmd.edit
                {
                    if !dm {
                        return Err(Rejection::Forbidden);
                    }
                    return self.finalize_damage(id, cmd, action_id, strike_id, decision);
                }
                let players = if dm
                    && matches!(
                        cmd.edit,
                        Edit::MonsterAction { .. } | Edit::Import { .. } | Edit::Seat { .. }
                    ) {
                    self.members
                        .iter()
                        .filter(|(_, member)| {
                            member.active && member.principal != Principal::LocalHost
                        })
                        .map(|(&id, member)| (id, member.name.clone()))
                        .collect()
                } else {
                    Default::default()
                };
                self.fight.roll_each_round =
                    (self.rules.as_ref()).is_some_and(|rules| rules.is("initiative", "round"));
                change.deliveries.extend(self.fight.edit(
                    id,
                    &self.members[&id].name,
                    dm,
                    cmd,
                    &players,
                )?);
                if matches!(cmd.edit, Edit::Start) {
                    self.close_rests(id, None, &mut change);
                }
                self.stale_windows(
                    matches!(cmd.edit, Edit::End | Edit::New | Edit::Import { .. })
                        || (matches!(cmd.edit, Edit::Load { .. } | Edit::Muster { .. })
                            && !self.fight.running()),
                    matches!(cmd.edit, Edit::Next | Edit::EndTurn { .. } | Edit::Start),
                    None,
                    &mut change,
                )?;
            }
            WindowReply { window, reply } => {
                let dm = self.identity(Principal::LocalHost)?;
                let current = self
                    .windows
                    .values_mut()
                    .find(|w| w.reference == *window && w.recipient == id)
                    .ok_or(Rejection::StaleWindow)?;
                if !current.question.accepts(reply.answer, reply.reacted) {
                    return Err(Rejection::InvalidInput);
                }
                current.reply = Some(*reply);
                current.resolution = Resolution::Answered;
                change.window_changed(dm, id);
                self.fight.revised();
            }
            SetRules { rules }
                if principal == Principal::LocalHost && self.mode == HostMode::Dm =>
            {
                if !rules.valid() {
                    return Err(Rejection::InvalidInput);
                }
                self.rules = Some(rules.clone());
            }
            SetRound {
                encounter_id,
                expected_revision,
                round,
            } if principal == Principal::LocalHost && self.mode == HostMode::Dm => {
                return self.set_round(*encounter_id, *expected_revision, *round);
            }
            _ => return Err(Rejection::Forbidden),
        }
        Ok(change)
    }

    fn depart(&mut self, id: Uuid, change: &mut Change) -> Result<(), Rejection> {
        change.deliveries.extend(self.fight.leave(id));
        self.members.get_mut(&id).unwrap().active = false;
        self.expire_pending(Some(id), change);
        self.stale_windows(false, false, Some(id), change)?;
        change.connection = ConnectionChange::Leave(id);
        self.broadcast(change, Event::RosterChanged);
        Ok(())
    }

    /// A rest nobody answered is over once a fight starts (R243), or for one player once the
    /// DM calls another.
    fn close_rests(&mut self, dm: Uuid, player: Option<Uuid>, change: &mut Change) {
        for offer in self.offers.values_mut().filter(|offer| {
            offer.sender == dm
                && player.is_none_or(|player| offer.recipient == player)
                && offer.status == Status::Pending
                && matches!(offer.effect, Effect::Rest(_))
        }) {
            offer.status = Status::Withdrawn;
            change.addressed(offer);
        }
    }

    fn stale_windows(
        &mut self,
        all: bool,
        boundary: bool,
        leaving: Option<Uuid>,
        change: &mut Change,
    ) -> Result<(), Rejection> {
        if self.windows.is_empty() {
            return Ok(());
        }
        let dm = self.identity(Principal::LocalHost)?;
        for (&strike, window) in &mut self.windows {
            if !matches!(
                window.resolution,
                Resolution::Pending | Resolution::Answered
            ) {
                continue;
            }
            let loses_trigger = boundary
                && window.question != Question::Save
                && matches!(window.resolution, Resolution::Pending);
            if all
                || loses_trigger
                || leaving == Some(window.recipient)
                || self.fight.recorded_strike(window.action, strike).is_err()
                || window.target != window.recipient && !self.fight.has_row(window.target)
            {
                window.resolution = Resolution::Stale;
                change.window_changed(dm, window.recipient);
            }
        }
        Ok(())
    }

    fn edit_window(
        &mut self,
        dm: Uuid,
        cmd: &FightEdit,
        action: Uuid,
        strike: Uuid,
        edit: &WindowEdit,
    ) -> Result<Change, Rejection> {
        self.fight.check_revision(cmd)?;
        // A hit's damage can be sent before the save its text asks for.
        let save = match edit {
            WindowEdit::Open { question, .. } => *question == Question::Save,
            _ => self
                .windows
                .get(&strike)
                .is_some_and(|w| w.question == Question::Save),
        };
        if !save && self.damage.contains_key(&strike) {
            return Err(Rejection::InvalidTransition);
        }
        let (_, recipient, target) = self.fight.recorded_strike(action, strike)?;
        let mut change = Change::new(Receipt::Done);
        if let WindowEdit::Open {
            id,
            question,
            announcement,
        } = edit
        {
            let recipient = recipient
                .filter(|r| self.members.get(r).is_some_and(|member| member.active))
                .ok_or(Rejection::InvalidInput)?;
            let target = target
                .filter(|&id| id == recipient || self.fight.has_row(id))
                .ok_or(Rejection::InvalidInput)?;
            if id.is_nil()
                || self.windows.values().any(|w| w.reference.id == *id)
                || !announcement.is_empty() && !valid_label(announcement)
            {
                return Err(Rejection::InvalidInput);
            }
            let prior = self.windows.get(&strike);
            if prior.is_some_and(|w| {
                w.action != action
                    || !matches!(w.resolution, Resolution::Canceled | Resolution::Stale)
            }) {
                return Err(Rejection::InvalidTransition);
            }
            let version = prior
                .map_or(Some(1), |w| w.reference.version.checked_add(1))
                .ok_or(Rejection::InvalidInput)?;
            self.windows.insert(
                strike,
                Window {
                    reference: WindowRef { id: *id, version },
                    question: *question,
                    action,
                    recipient,
                    target,
                    resolution: Resolution::Pending,
                    reply: None,
                },
            );
            change.window_changed(dm, recipient);
            if !announcement.is_empty() {
                self.announcements.push(announcement.clone());
                if self.announcements.len() > 20 {
                    self.announcements.remove(0);
                }
                self.broadcast(&mut change, Event::WindowsChanged);
            }
        } else {
            let current = self
                .windows
                .get_mut(&strike)
                .filter(|w| w.action == action)
                .ok_or(Rejection::StaleWindow)?;
            let (reference, resolution) = match edit {
                WindowEdit::Cancel { window }
                    if matches!(
                        current.resolution,
                        Resolution::Pending | Resolution::Answered
                    ) =>
                {
                    (*window, Resolution::Canceled)
                }
                WindowEdit::Resume { window }
                    if matches!(current.resolution, Resolution::Answered) =>
                {
                    let outcome = match current.reply.map(|reply| reply.answer) {
                        Some(Answer::Hit) => Outcome::Hit,
                        Some(Answer::Miss) => Outcome::Miss,
                        Some(Answer::SaveSuccess) => Outcome::SaveSuccess,
                        Some(Answer::SaveFailure) => Outcome::SaveFailure,
                        _ => return Err(Rejection::InvalidTransition),
                    };
                    (
                        *window,
                        Resolution::Final {
                            outcome,
                            override_note: None,
                        },
                    )
                }
                WindowEdit::Override {
                    window,
                    outcome,
                    note,
                } if !matches!(current.resolution, Resolution::Final { .. })
                    && !note.trim().is_empty()
                    && note.len() <= 4000 =>
                {
                    (
                        *window,
                        Resolution::Final {
                            outcome: *outcome,
                            override_note: Some(note.clone()),
                        },
                    )
                }
                _ => return Err(Rejection::InvalidTransition),
            };
            if current.reference != reference {
                return Err(Rejection::StaleWindow);
            }
            current.resolution = resolution;
            change.window_changed(dm, current.recipient);
        }
        self.fight.revised();
        Ok(change)
    }

    fn finalize_damage(
        &mut self,
        dm: Uuid,
        cmd: &FightEdit,
        action_id: Uuid,
        strike_id: Uuid,
        decision: DamageDecision,
    ) -> Result<Change, Rejection> {
        self.fight.check_revision(cmd)?;
        let recipient = self.damage_target(action_id, strike_id)?;
        let mut change = Change::new(Receipt::Done);
        let mut taken = None;
        let result = match decision {
            DamageDecision::Handled => DamageResult::Handled,
            DamageDecision::Final(0) => DamageResult::NoDamage,
            DamageDecision::Final(amount)
                if recipient.is_none()
                    && let Some(guest) = self.fight.struck_guest(action_id, strike_id) =>
            {
                if amount > 100_000 {
                    return Err(Rejection::InvalidInput);
                }
                let mut kept = HpChange::new(Uuid::new_v4(), None);
                kept.strike = Some(strike_id);
                kept.steps.extend(self.fight.hurt_guest(guest, amount));
                self.fight
                    .log_strike_damage(action_id, strike_id, amount, kept.id);
                self.fight.keep_change(kept);
                taken = Some(amount);
                DamageResult::Handled
            }
            DamageDecision::Final(amount) => {
                change = self.send(
                    dm,
                    recipient.ok_or(Rejection::InvalidInput)?,
                    strike_id,
                    "DM damage",
                    Effect::Damage(amount.try_into().map_err(|_| Rejection::InvalidInput)?),
                )?;
                let Receipt::Offer { offer_id, .. } = change.receipt else {
                    unreachable!()
                };
                let credit = self.fight.strike_credit(action_id, strike_id, amount);
                self.credit(&mut change, credit);
                self.fight
                    .log_strike_damage(action_id, strike_id, amount, offer_id);
                if let Some(member) = recipient {
                    let sent = HpSent {
                        member,
                        offer: offer_id,
                        amount,
                        healing: false,
                        temp: false,
                        companion: None,
                    };
                    self.fight.keep_sent(sent, "", Some(strike_id));
                }
                DamageResult::Sent(offer_id)
            }
        };
        self.damage.insert(
            strike_id,
            DamageResolution {
                action_id,
                result,
                taken,
            },
        );
        self.fight.revised();
        Ok(change)
    }

    /// R173: the players' side of an undone HP change. A sheet that hasn't taken an offer never
    /// will; one that has is asked to take it back. The strike it came from is open again.
    fn take_back(&mut self, undone: &HpChange, change: &mut Change) {
        if let Some(strike) = undone.strike {
            self.damage.remove(&strike);
        }
        for sent in &undone.sent {
            let Some(offer) = self.offers.get_mut(&sent.offer) else {
                continue;
            };
            match offer.status {
                Status::Pending => offer.status = Status::Withdrawn,
                Status::Claimed | Status::Accepted if !offer.reversal_requested => {
                    offer.reversal_requested = true;
                }
                _ => continue,
            }
            change.addressed(offer);
        }
    }

    fn damage_target(&self, action_id: Uuid, strike_id: Uuid) -> Result<Option<Uuid>, Rejection> {
        if self.damage.contains_key(&strike_id) {
            return Err(Rejection::InvalidTransition);
        }
        let (mut outcome, recipient, _) = self.fight.recorded_strike(action_id, strike_id)?;
        if let Some(window) = self.windows.get(&strike_id) {
            match window.resolution {
                Resolution::Final {
                    outcome: ruling, ..
                } if window.action == action_id => outcome = ruling,
                _ => return Err(Rejection::InvalidTransition),
            }
        }
        if matches!(outcome, Outcome::Miss) {
            return Err(Rejection::InvalidTransition);
        }
        Ok(recipient)
    }

    /// Say on a fresh offer who the damage came from (R169).
    fn credit(&mut self, change: &mut Change, credit: Credit) {
        if let Receipt::Offer { offer_id, .. } = change.receipt
            && let Some(offer) = self.offers.get_mut(&offer_id)
        {
            offer.from = credit.from;
            offer.hit = credit.hit;
            offer.by = credit.by;
            offer.melee = credit.melee;
            offer.types = credit.types;
            offer.could = credit.could;
            // The events were written before these words were known.
            change.deliveries.retain(
                |(_, event)| !matches!(event, Event::OfferChanged { offer } if offer.offer_id == offer_id),
            );
            change.addressed(offer);
        }
    }

    fn send(
        &mut self,
        sender: Uuid,
        recipient: Uuid,
        action_id: Uuid,
        source: &str,
        effect: Effect,
    ) -> Result<Change, Rejection> {
        if !valid_label(source)
            || matches!(effect, Effect::Buff(buff) if !buff.valid())
            || matches!(effect, Effect::Time(seconds) if seconds.get() > MAX_TIME)
            || (matches!(
                effect,
                Effect::Rest(_) | Effect::Inspiration | Effect::Time(_)
            ) && !self
                .members
                .get(&sender)
                .is_some_and(|m| m.principal == Principal::LocalHost))
            || recipient == sender
            || (self.mode == HostMode::Dm
                && self
                    .members
                    .get(&recipient)
                    .is_some_and(|m| m.principal == Principal::LocalHost))
            || !self.members.get(&recipient).is_some_and(|m| m.active)
        {
            return Err(Rejection::InvalidInput);
        }
        // An offer that was taken back no longer counts: the right amount may follow it (R173).
        if self.offers.values().any(|o| {
            (o.sender, o.recipient, o.action_id) == (sender, recipient, action_id)
                && o.status != Status::Withdrawn
                && !o.reversal_requested
        }) {
            return Err(Rejection::InvalidTransition);
        }
        let offer_id = Uuid::new_v4();
        let status = if effect
            .grant_id()
            .is_some_and(|grant| self.ended_grants.contains(&(sender, grant)))
        {
            Status::Ended
        } else {
            Status::Pending
        };
        let offer = Offer {
            sender,
            recipient,
            action_id,
            offer_id,
            source: source.into(),
            reversal_requested: false,
            companion: None,
            effect,
            status,
            from: None,
            hit: None,
            by: None,
            melee: None,
            types: vec![],
            could: vec![],
        };
        let mut change = Change::new(Receipt::Offer { offer_id, status });
        if matches!(effect, Effect::Rest(_)) {
            self.close_rests(sender, Some(recipient), &mut change);
        }
        change.addressed(&offer);
        self.offers.insert(offer_id, offer);
        Ok(change)
    }

    fn set_round(
        &mut self,
        encounter_id: Uuid,
        expected_revision: u64,
        round: std::num::NonZeroU32,
    ) -> Result<Change, Rejection> {
        let revision = match self.encounter {
            None => 0,
            Some(current) if current.encounter_id == encounter_id => current.revision,
            Some(_) => return Err(Rejection::RevisionConflict),
        };
        if revision != expected_revision {
            return Err(Rejection::RevisionConflict);
        }
        let encounter = SharedRound {
            encounter_id,
            revision: revision + 1,
            round,
        };
        self.encounter = Some(encounter);
        let mut change = Change::new(Receipt::Encounter { encounter });
        self.broadcast(&mut change, Event::EncounterChanged { encounter });
        Ok(change)
    }

    fn transition(
        &mut self,
        actor: Uuid,
        offer_id: Uuid,
        op: &Operation,
    ) -> Result<Change, Rejection> {
        let offer = self.offers.get_mut(&offer_id).ok_or(Rejection::Forbidden)?;
        let target = match op {
            Operation::Claim { .. } if actor == offer.recipient => Status::Claimed,
            Operation::Accept { .. } if actor == offer.recipient => Status::Accepted,
            Operation::Decline { .. } if actor == offer.recipient => Status::Declined,
            Operation::Withdraw { .. } if actor == offer.sender => Status::Withdrawn,
            _ => return Err(Rejection::Forbidden),
        };
        let mut change = Change::new(Receipt::Offer {
            offer_id,
            status: target,
        });
        if offer.status == target {
            return Ok(change);
        }
        match (offer.status, target) {
            (Status::Pending, Status::Claimed | Status::Declined | Status::Withdrawn)
            | (Status::Claimed, Status::Accepted | Status::Declined) => {
                offer.status = target;
                change.addressed(offer);
                Ok(change)
            }
            _ => Err(Rejection::InvalidTransition),
        }
    }

    fn expire_pending(&mut self, member: Option<Uuid>, change: &mut Change) {
        for o in self.offers.values_mut().filter(|o| {
            (o.status == Status::Pending
                || (o.effect.grant_id().is_some()
                    && matches!(o.status, Status::Accepted | Status::Claimed)))
                && member.is_none_or(|id| o.sender == id || o.recipient == id)
        }) {
            o.status = if o.effect.grant_id().is_some() {
                Status::Ended
            } else {
                Status::Expired
            };
            change.addressed(o);
        }
    }
}

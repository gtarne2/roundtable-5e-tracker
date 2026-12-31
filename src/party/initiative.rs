use super::interruptions::WindowEdit;
use super::monster_actions::{
    ActionEdit, Actions, DamageDecision, DamageRoll, Outcome, Reset, StrikeReview,
};
use super::table::{
    CallAnswer, HpChange, HpSent, HpStep, LogEntry, LogEvent, MAX_CALL_RECIPIENTS, MAX_CALLS,
    MAX_HP_CHANGES, MAX_LOG, Named, NewCall, ReactionCall, short_text,
};
use super::wire::{Credit, DamageShare, Event, HpKind, Rejection};
use crate::monsters::Snapshot;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Enemy {
    pub name: String,
    pub alias: String,
    pub revealed: bool,
    pub hp: Option<u32>,
    pub max_hp: Option<u32>,
    pub ac: Option<i32>,
    pub conditions: String,
    pub notes: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub template: Option<Box<Snapshot>>,
    /// Conditions that count down by turns, kept apart from the free-text conditions.
    /// The DM adds and removes them with their own edits, so Edit::Enemy keeps them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub timers: Vec<ConditionTimer>,
    /// R155: a player who isn't using the app, run by the DM. It is an ally on every screen,
    /// always shown, and shares this struct for its optional HP, its AC and its conditions.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guest: Option<Guest>,
    /// R222: how this enemy left the fight without falling, or that it changed sides. Set by
    /// its own edit, so Edit::Enemy keeps it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stance: Option<Stance>,
    /// R220: the DM split its group, so it takes a turn of its own. Kept by Edit::Enemy too.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub apart: bool,
    /// R265: hidden only until a player can see its token on the map. Until then players' turn
    /// lists leave it out and Next Turn passes it. Never set together with `revealed`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub when_seen: bool,
}

/// R222: an enemy that no longer fights the party. None is an ordinary enemy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stance {
    /// Out of the fight, and takes no turns.
    Fled,
    Surrendered,
    /// Fights beside the party: it keeps its turns and counts as a friend.
    Ally,
}

/// What the tracker knows about a player without the app beyond a combatant's own fields.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Guest {
    /// Picks their map token, such as "Wizard".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub class: Option<String>,
    /// R221: their passive Perception, for the DM's eyes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub passive_perception: Option<i32>,
}

/// A guest who is not in the current order. They keep their row ID, so their map token and
/// remembered art stay theirs from fight to fight, and their HP carries over like a sheet's.
#[derive(Clone, Serialize, Deserialize)]
struct Benched {
    id: Uuid,
    enemy: Enemy,
}

/// Guests one room remembers.
const MAX_GUESTS: usize = 20;
/// Words in a guest's conditions that say how they are at 0 HP.
const GUEST_DEAD: &str = "Dead";
const GUEST_STABLE: &str = "Stable";

impl Enemy {
    /// The one name this enemy goes by on every DM screen (R168): the players' name for it, or
    /// the DM's own when it has none. `name` stays in the record for the edit form.
    fn shown(&self) -> &str {
        if self.alias.trim().is_empty() {
            &self.name
        } else {
            &self.alias
        }
    }

    /// Fled or surrendered: no more turns, and nothing left to beat.
    fn gone(&self) -> bool {
        matches!(self.stance, Some(Stance::Fled | Stance::Surrendered))
    }

    /// R265: waiting for a player to see it.
    fn unseen(&self) -> bool {
        self.when_seen && !self.revealed
    }

    fn show(&mut self) {
        self.revealed = true;
        self.when_seen = false;
    }

    fn friend(&self) -> bool {
        self.guest.is_some() || self.stance == Some(Stance::Ally)
    }

    fn marked(&self, word: &str) -> bool {
        self.conditions
            .split([',', ';', '\n'])
            .any(|name| name.trim().eq_ignore_ascii_case(word))
    }

    /// Healing from 0 HP ends dying, stable and dead.
    fn risen(&mut self) {
        self.unmark(&[GUEST_DEAD, GUEST_STABLE]);
    }

    /// Take HP, when it is tracked. A stable guest hit again is dying again.
    fn hurt(&mut self, amount: u32) {
        if amount > 0 && self.guest.is_some() && self.hp == Some(0) {
            self.unmark(&[GUEST_STABLE]);
        }
        self.hp = self.hp.map(|hp| hp.saturating_sub(amount));
    }

    fn unmark(&mut self, words: &[&str]) {
        let kept: Vec<&str> = self
            .conditions
            .split([',', ';', '\n'])
            .map(str::trim)
            .filter(|name| {
                !name.is_empty() && !words.iter().any(|word| name.eq_ignore_ascii_case(word))
            })
            .collect();
        self.conditions = kept.join(", ");
    }

    /// What everyone may see on a guest, with the keys a player's shared sheet uses.
    fn guest_status(&self) -> serde_json::Map<String, Value> {
        let mut status = serde_json::Map::new();
        let down = self.hp == Some(0);
        let conditions: Vec<String> = self
            .marker_conditions()
            .into_iter()
            .filter(|name| {
                !down
                    || !name.eq_ignore_ascii_case(GUEST_DEAD)
                        && !name.eq_ignore_ascii_case(GUEST_STABLE)
            })
            .collect();
        if !conditions.is_empty() {
            status.insert("conditions".into(), json!(conditions));
        }
        if down {
            status.insert("down".into(), json!(true));
            if self.marked(GUEST_DEAD) {
                status.insert("dead".into(), json!(true));
            } else if self.marked(GUEST_STABLE) {
                status.insert("stable".into(), json!(true));
            }
        }
        status
    }

    /// At or below half HP and still up.
    fn bloodied(&self) -> bool {
        matches!((self.hp, self.max_hp),
            (Some(hp), Some(max)) if hp > 0 && u64::from(hp) * 2 <= u64::from(max))
    }

    /// R151: a creature at 0 HP that isn't dead yet, because it dies only if it starts its turn
    /// there and doesn't regenerate (a troll). It keeps its turn until the DM marks it Dead.
    fn may_regenerate(&self) -> bool {
        !self.marked("dead")
            && self.template.as_deref().is_some_and(|template| {
                template.monster.stats.traits.iter().any(|entry| {
                    entry
                        .text
                        .to_lowercase()
                        .contains("dies only if it starts its turn with 0 hit points")
                })
            })
    }

    /// Condition names for map markers: the free-text list (split on commas, semicolons and
    /// new lines) and the timers still running, without duplicates, in that order.
    pub fn marker_conditions(&self) -> Vec<String> {
        let mut names: Vec<String> = Vec::new();
        let free = self.conditions.split([',', ';', '\n']).map(str::trim);
        let timed = self
            .timers
            .iter()
            .filter(|timer| timer.remaining > 0)
            .map(|timer| timer.name.trim());
        for name in free.chain(timed) {
            if !name.is_empty() && !names.iter().any(|n| n.eq_ignore_ascii_case(name)) {
                names.push(name.to_string());
            }
        }
        names
    }
}

/// The initiative count a lair acts on. It loses ties, so it goes after every 20.
pub const LAIR_SCORE: i32 = 20;
const MAX_LAIR_USES: usize = 8;

/// R111: a lair's turn in the order. The DM picks what it does each round; the actions come
/// from the owner's stat block when the lair was added, so the card still works after the
/// owner's row changes.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Lair {
    /// The DM's name for it, such as "Adult Red Dragon's lair". Players see "Lair".
    pub name: String,
    /// The enemy whose lair it is. The lair's turn is skipped while that enemy is down, and
    /// the lair goes when it leaves. Players see "DM turn" while that enemy is hidden.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preamble: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub actions: Vec<crate::monsters::Action>,
    /// What the DM picked in recent rounds, newest last, so the card can say what it did last
    /// round (most lairs can't repeat an effect two rounds in a row).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub used: Vec<LairUse>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LairUse {
    pub round: u32,
    pub action: String,
}

impl Lair {
    fn from_template(template: &Snapshot, owner: Option<Uuid>) -> Self {
        let stats = &template.monster.stats;
        Lair {
            name: lair_label(&template.monster.name),
            owner,
            preamble: stats.details.as_ref().and_then(|d| d.lair_preamble.clone()),
            actions: stats.lair_actions.clone(),
            used: vec![],
        }
    }
    /// What the lair did in this round, if the DM picked something.
    fn this_round(&self, round: u32) -> Option<&str> {
        self.used
            .iter()
            .rev()
            .find(|u| u.round == round)
            .map(|u| u.action.as_str())
    }
    fn valid(&self) -> bool {
        label(&self.name)
            && self.preamble.as_ref().is_none_or(|p| p.len() <= 8000)
            && self.actions.len() <= 40
            && self
                .actions
                .iter()
                .all(|a| label(&a.name) && a.text.len() <= 16000)
            && self.used.len() <= MAX_LAIR_USES
            && self.used.iter().all(|u| label(&u.action))
    }
}

fn lair_label(owner: &str) -> String {
    let name = format!("{owner}'s lair");
    if label(&name) { name } else { "Lair".into() }
}

fn lair_row(lair: Lair) -> Row {
    Row {
        id: Uuid::new_v4(),
        score: LAIR_SCORE,
        actor: Participant::Lair(lair),
        actions: Actions::default(),
    }
}

fn guest_row(id: Uuid, score: i32, enemy: Enemy) -> Row {
    Row {
        id,
        score,
        actor: Participant::Enemy(enemy),
        actions: Actions::default(),
    }
}

fn is_lair(row: &Row) -> bool {
    matches!(row.actor, Participant::Lair(_))
}

/// Highest score first; a lair loses ties, so it acts after everyone else on 20.
fn turn_order(a: &Row, b: &Row) -> std::cmp::Ordering {
    b.score.cmp(&a.score).then(is_lair(a).cmp(&is_lair(b)))
}

/// A condition on an enemy that ends after a number of turn starts or ends, like the
/// player sheet's turn-start and turn-end effects.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ConditionTimer {
    /// Chosen by the dashboard, so a retried request replaces rather than repeats.
    pub id: Uuid,
    pub name: String,
    /// Matching turn boundaries left. Zero means it has ended and waits for the DM to clear it.
    pub remaining: u32,
    pub ends: TurnEdge,
    /// Row whose turn counts. None counts the enemy's own turn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<Uuid>,
    /// R216: goes by itself when it runs out, instead of waiting for the DM to clear it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub fades: bool,
}

/// R216: what a player's weapon mastery leaves on an enemy until that player's next turn starts.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EnemyMark {
    /// Disadvantage on its next attack roll.
    Sap,
    /// Its speed is 10 feet lower.
    Slow,
}

impl EnemyMark {
    fn label(self) -> &'static str {
        match self {
            EnemyMark::Sap => "Sapped",
            EnemyMark::Slow => "Slowed 10 ft",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnEdge {
    Start,
    End,
}

/// Timed conditions one enemy may carry.
const MAX_TIMERS: usize = 20;

fn valid_timer(timer: &ConditionTimer) -> bool {
    label(&timer.name) && timer.name.chars().count() <= 60 && timer.remaining <= 1000
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Companion {
    pub local_id: u32,
    pub name: String,
    pub initiative: Option<i32>,
}

/// A spell area a player asked to draw on the virtual tabletop (Owlbear Rodeo).
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AreaTemplate {
    /// Chosen by the sheet for this cast, so a retried request replaces rather than repeats.
    pub id: Uuid,
    pub spell: String,
    pub shape: TemplateShape,
    /// Feet: radius for spheres, cylinders and emanations, length for cones and lines, side
    /// for cubes.
    pub size: u32,
    /// Feet across, for lines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    pub lasts: Lasting,
    /// Row the cone or line points at. None points north.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub aim: Option<Uuid>,
    /// The sheet's concentration ID, so the sheet can clear the template when it ends.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus: Option<u32>,
    /// The spell's damage roll as the sheet shows it, such as "8d6".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub damage: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub damage_type: Option<String>,
    /// R112: a second damage roll with its own type, such as Ice Storm's "4d6" cold after its
    /// "2d8" bludgeoning. Both or neither, and only beside `damage`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extra_damage: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extra_damage_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub save: Option<AreaSave>,
    /// Fill colour as `#rrggbb`, from the sheet's mechanics overlay. The outline keeps the
    /// caster's colour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub colour: Option<String>,
    /// Outline colour as `#rrggbb`, the caster's pick in the sheet's Settings (R103). None
    /// lets the extension pick one from the caster's ID.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outline: Option<String>,
    /// Map look, such as "fire" or "mist", which picks the texture and outline style.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub look: Option<String>,
    /// The caster's companion the template is centred on, by its sheet ID, such as a
    /// Protector cannon's aura. None centres it on the caster.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<u32>,
    /// R240: a cube that sits on its aim, such as Web, instead of starting at the caster.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub centred: bool,
}

/// A stable map ID for a companion that acts on its owner's turn and so has no row of its
/// own. Owlbear tokens and inside reports use it like a row ID.
pub fn companion_map_id(owner_row: Uuid, local_id: u32) -> Uuid {
    let salt = (u128::from(local_id) + 1).wrapping_mul(0x9e37_79b9_7f4a_7c15_f39c_c060_5ced_c835);
    Uuid::from_u128(owner_row.as_u128() ^ salt)
}

/// The saving throw an area spell asks for.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AreaSave {
    /// Lowercase ability name, such as "dexterity".
    pub ability: String,
    pub dc: u32,
    /// Damage on a successful save.
    pub on_success: SaveBranch,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SaveBranch {
    Half,
    None,
}

/// A caster's request to apply an area spell's damage to the targets they confirmed.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AreaRequest {
    /// Chosen by the sheet for this application. A zone spell sends a new one each time.
    pub id: Uuid,
    pub template: Uuid,
    /// Damage rolled on the caster's sheet, before saves and defenses.
    pub amount: u32,
    pub targets: Vec<Uuid>,
    /// R112: the template's second damage roll, rolled on the sheet like `amount`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extra_amount: Option<u32>,
}

/// R112: the second part of a two-type damage roll, such as Flame Strike's radiant beside its
/// fire. Saves halve and damage defenses apply to each part separately.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DamagePart {
    pub amount: u32,
    pub damage_type: String,
}

fn damage_kind(kind: &str) -> bool {
    !kind.is_empty() && kind.len() <= 20 && kind.chars().all(|c| c.is_ascii_lowercase())
}

fn valid_part(part: Option<&DamagePart>, first: Option<&str>) -> bool {
    part.is_none_or(|part| {
        part.amount <= 100_000 && damage_kind(&part.damage_type) && first.is_some()
    })
}

/// A caster's request to resolve a save spell without a map template: the sheet names the
/// targets itself. It joins the same DM queue as area spells.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SpellRequest {
    pub id: Uuid,
    pub spell: String,
    /// Damage rolled on the caster's sheet, before saves and defenses.
    pub amount: u32,
    pub targets: Vec<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub damage_type: Option<String>,
    /// R112: a second damage type, rolled separately.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extra: Option<DamagePart>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub save: Option<AreaSave>,
}

/// R105: the DM's own damage for several creatures at once, such as a dragon's breath or a
/// trap, typed or rolled on the dashboard. It joins the same queue as players' area spells,
/// so saves and damage defenses are settled there.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DamageRequest {
    pub id: Uuid,
    /// What the damage is, such as "Fire breath". Shown in the queue, the log and players' offers.
    pub label: String,
    pub amount: u32,
    pub targets: Vec<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub damage_type: Option<String>,
    /// R112: a second damage type, rolled separately.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extra: Option<DamagePart>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub save: Option<AreaSave>,
    /// The row the fight log credits, usually the creature whose turn it is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<Uuid>,
    /// Damage that isn't magical, so "from nonmagical attacks" defenses apply.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub nonmagical: bool,
}

/// One target's final damage, decided on the DM dashboard.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AreaResult {
    pub row: Uuid,
    pub amount: u32,
    /// What the dashboard decided, for the record: "failed", "succeeded" or "table".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub save: Option<String>,
}

/// An area application waiting for, or resolved by, the DM.
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct QueuedArea {
    member: Uuid,
    spell: String,
    request: AreaRequest,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    damage_type: Option<String>,
    /// R112: a second damage roll with its own type. `request.amount` is the first part.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    extra: Option<DamagePart>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    save: Option<AreaSave>,
    round: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    results: Option<Vec<AreaResult>>,
    /// R105: queued by the DM, crediting this row in the log instead of a player.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    by: Option<Uuid>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    dm: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    nonmagical: bool,
    /// R105: targets already settled, by a player answering their own save or by the DM.
    /// The area resolves once every target is here.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    settled: Vec<AreaResult>,
}

/// Resolved applications kept for the record. Pending ones are always kept.
const KEEP_RESOLVED_AREAS: usize = 10;
const ABILITY_NAMES: [&str; 6] = [
    "strength",
    "dexterity",
    "constitution",
    "intelligence",
    "wisdom",
    "charisma",
];

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TemplateShape {
    Sphere,
    Cylinder,
    Cone,
    Cube,
    Line,
    Emanation,
}

/// How long a template stays on the map.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Lasting {
    /// Until the caster's turn ends, for instantaneous spells.
    Turn,
    /// Until the caster's sheet reports that concentration ended.
    Concentration,
    /// Until the caster removes it.
    Removed,
}

#[derive(Clone, Serialize, Deserialize)]
struct PlacedTemplate {
    member: Uuid,
    template: AreaTemplate,
    /// Rows the caster confirmed, for applying the effect.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    confirmed: Option<Vec<Uuid>>,
}

/// Most rows one template can name.
const MAX_TEMPLATE_TARGETS: usize = 100;

/// Templates one player may have on the map at once. Placing another drops the oldest.
pub const MAX_TEMPLATES: usize = 6;

fn hex_colour(colour: &str) -> bool {
    colour.len() == 7
        && colour.starts_with('#')
        && colour[1..].chars().all(|c| c.is_ascii_hexdigit())
}

fn valid_template(template: &AreaTemplate) -> bool {
    label(&template.spell)
        && template.spell.chars().count() <= 80
        && (1..=1000).contains(&template.size)
        && template
            .width
            .is_none_or(|width| template.shape == TemplateShape::Line && (1..=100).contains(&width))
        && template.damage.as_deref().is_none_or(|dice| {
            !dice.is_empty()
                && dice.len() <= 40
                && dice
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || " +-".contains(c))
        })
        && template.damage_type.as_deref().is_none_or(damage_kind)
        && template.extra_damage.is_some() == template.extra_damage_type.is_some()
        && template.extra_damage.as_deref().is_none_or(|dice| {
            template.damage.is_some()
                && !dice.is_empty()
                && dice.len() <= 40
                && dice
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || " +-".contains(c))
        })
        && template
            .extra_damage_type
            .as_deref()
            .is_none_or(damage_kind)
        && template.look.as_deref().is_none_or(|look| {
            !look.is_empty() && look.len() <= 20 && look.chars().all(|c| c.is_ascii_lowercase())
        })
        && template.colour.as_deref().is_none_or(hex_colour)
        && template.outline.as_deref().is_none_or(hex_colour)
        && template.save.as_ref().is_none_or(|save| {
            ABILITY_NAMES.contains(&save.ability.as_str()) && (1..=40).contains(&save.dc)
        })
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Edit {
    Submit {
        score: i32,
        companions: Vec<Companion>,
    },
    Leave,
    /// A player asks for a spell template on the map at their token.
    PlaceTemplate {
        template: AreaTemplate,
    },
    /// A player removes one of their templates.
    ClearTemplate {
        id: Uuid,
    },
    /// A player confirms which rows a template affects, after checking the map's suggestion.
    ConfirmTemplate {
        id: Uuid,
        targets: Vec<Uuid>,
    },
    /// A player sends rolled damage for their confirmed targets to the DM's queue.
    SendArea {
        request: AreaRequest,
    },
    /// A player sends a save spell's rolled damage for targets they picked on the sheet,
    /// with no map template.
    SendSpell {
        request: SpellRequest,
    },
    /// R216: a player's Sap or Slow lands on an enemy they can see. The DM is not asked.
    MarkEnemy {
        target: Uuid,
        mark: EnemyMark,
    },
    /// The DM applies an area: enemies lose HP, players get damage offers.
    ApplyArea {
        id: Uuid,
        results: Vec<AreaResult>,
    },
    /// R105: the DM queues one damage roll for several creatures.
    QueueDamage {
        request: DamageRequest,
    },
    /// R105: a player answers the save for their own row in a queued area. The damage reaches
    /// their sheet as an offer the sheet applies by itself; the DM is not asked.
    AnswerSave {
        id: Uuid,
        /// "failed" or "succeeded".
        outcome: String,
        /// What the player takes, after their own adjustments such as Evasion.
        amount: u32,
    },
    /// R173: the DM takes back one of their HP changes, the latest or an older one (R243). `id`
    /// names it, so a button for one change never reverses another.
    UndoHp {
        id: Uuid,
    },
    /// R193: the DM takes back the latest Next Turn. `to` is the row it went to, so a button
    /// for one turn never reverses a later one.
    UndoTurn {
        to: Uuid,
    },
    /// The DM drops an area from the queue without applying it.
    DismissArea {
        id: Uuid,
    },
    /// The DM queues a lasting template's damage for creatures that start a turn in it or
    /// enter it, such as Spirit Guardians (R84). It resolves like the caster's own send.
    QueueZone {
        id: Uuid,
        template: Uuid,
        targets: Vec<Uuid>,
        amount: u32,
        /// R112: the template's second damage roll.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        extra_amount: Option<u32>,
    },
    /// The DM asks players whether they react to a creature (R82).
    CallReaction {
        call: NewCall,
    },
    /// A player answers a reaction call addressed to them.
    AnswerCall {
        id: Uuid,
        answer: CallAnswer,
    },
    /// The DM closes a reaction call.
    DismissCall {
        id: Uuid,
    },
    /// A player tells the fight log they cast a spell (R86).
    Cast {
        spell: String,
        /// The DM's note this cast was heard as (R240), when its name came out differently.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        heard: Option<Uuid>,
    },
    /// A player tells the fight log about HP they changed on their own sheet: damage taken or
    /// healing received at the table (R94). It is credited to whoever's turn it is.
    LogHp {
        #[serde(default)]
        healing: bool,
        amount: u32,
    },
    /// The DM clears the fight log before the next fight.
    ClearLog,
    /// R240: the DM's dashboard heard a creature use a spell or ability. `id` names the note, so
    /// the DM can take it back.
    NoteAbility {
        id: Uuid,
        by: Uuid,
        name: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        to: Vec<Uuid>,
    },
    DropNote {
        id: Uuid,
    },
    /// The owner of the current row ends that turn. Same effect as the DM's Next.
    EndTurn {
        id: Uuid,
    },
    /// R239: the DM sends new rolls while the table rolls initiative for the next round.
    Reroll {
        scores: BTreeMap<Uuid, i32>,
    },
    /// The DM places a connected player in the order with a score they rolled
    /// at the table. The player can still resubmit their own score.
    Seat {
        member: Uuid,
        score: i32,
    },
    /// R155: the DM adds or edits a player who isn't using the app. Without a score a new one
    /// waits outside the order, like a connected player who hasn't rolled.
    Guest {
        #[serde(default)]
        id: Option<Uuid>,
        #[serde(default)]
        score: Option<i32>,
        name: String,
        #[serde(default)]
        class: Option<String>,
        #[serde(default)]
        hp: Option<u32>,
        #[serde(default)]
        max_hp: Option<u32>,
        #[serde(default)]
        ac: Option<i32>,
        #[serde(default)]
        passive_perception: Option<i32>,
    },
    /// Put a guest in the order, or change the initiative of one who is.
    SeatGuest {
        id: Uuid,
        score: i32,
    },
    /// Forget a guest altogether. `Remove` only takes them out of this encounter.
    ForgetGuest {
        id: Uuid,
    },
    /// A long rest: every guest whose HP is tracked is back to full.
    RestGuests,
    Enemy {
        id: Option<Uuid>,
        score: i32,
        enemy: Enemy,
        /// Who caused an HP loss, for the fight log: usually the row whose turn it is.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        source: Option<Uuid>,
        /// The whole amount behind a new HP, damage above zero and healing below it, so Undo can
        /// work out later hits again. Absent when the DM set the HP itself.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        dealt: Option<i64>,
    },
    AddMonsters {
        template: Box<Snapshot>,
        count: u32,
        score: i32,
        /// The name players see once revealed. Empty or absent means the monster's name.
        #[serde(default)]
        alias: Option<String>,
        /// Roll each monster's HP from its hit dice instead of using the average (R102).
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        roll_hp: bool,
        /// R111: the monster is in its lair, so the group gets a lair turn on 20.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        lair: bool,
    },
    Duplicate {
        id: Uuid,
    },
    /// The DM adds or replaces a timed condition on an enemy.
    AddTimer {
        id: Uuid,
        timer: ConditionTimer,
    },
    /// The DM clears a timed condition, ended or not.
    RemoveTimer {
        id: Uuid,
        timer: Uuid,
    },
    MonsterAction {
        id: Uuid,
        action: ActionEdit,
    },
    /// R111: the DM adds a lair turn on 20 for an enemy already in the order, with its stat
    /// block's lair actions, or a blank one without an owner.
    AddLair {
        #[serde(default)]
        owner: Option<Uuid>,
    },
    /// R111: the DM records what a lair does this round: one of its actions or a short note.
    /// Empty clears this round's pick.
    LairAction {
        id: Uuid,
        action: String,
    },
    FinalizeDamage {
        action_id: Uuid,
        strike_id: Uuid,
        decision: DamageDecision,
    },
    StrikeWindow {
        action_id: Uuid,
        strike_id: Uuid,
        edit: WindowEdit,
    },
    ReviewStrike {
        action_id: Uuid,
        strike_id: Uuid,
        review: StrikeReview,
    },
    StoreDamageRoll {
        action_id: Uuid,
        strike_id: Uuid,
        roll: DamageRoll,
    },
    Remove {
        id: Uuid,
    },
    Reveal {
        id: Uuid,
        revealed: bool,
        /// R265: with `revealed` false, hidden only until a player sees its token on the map.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        when_seen: bool,
    },
    /// R265: the DM's map shows that players can see these. Any that aren't waiting to be seen
    /// (the DM may have just hidden one) are left as they are.
    Seen {
        ids: Vec<Uuid>,
    },
    Group {
        id: Uuid,
    },
    /// R220: enemies of this one's kind on its initiative take one turn together, or one each.
    Together {
        id: Uuid,
        together: bool,
    },
    /// R222: enemies flee, surrender or change sides. None makes them ordinary enemies again.
    Stance {
        ids: Vec<Uuid>,
        #[serde(default)]
        stance: Option<Stance>,
    },
    MoveUp {
        id: Uuid,
    },
    Correct {
        id: Uuid,
    },
    Start,
    Next,
    End,
    Advance {
        amount: u32,
        rounds: bool,
    },
    /// Save the current order under a name. With `enemies_only` it becomes a prepared fight
    /// (R109): the enemies as they stand now, without players, and `spots` (from the DM's
    /// Owlbear map) say where their tokens stood.
    Save {
        name: String,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        enemies_only: bool,
        #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
        spots: BTreeMap<Uuid, MapSpot>,
    },
    /// Load a saved roster (stopped only), or a prepared fight: between fights its enemies
    /// replace the old ones and the players stay; during a fight they join it (R109).
    Load {
        name: String,
        /// R263: back on a map where nobody was fighting any more. Its enemies return as they
        /// were, dead ones too, and the players stay as they are now.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        settled: bool,
    },
    /// The DM adds a group of monsters to a prepared fight, creating it when new (R95). The
    /// current encounter is untouched, so this works mid-fight. Loading a prepared fight
    /// keeps the players already in the order.
    Prepare {
        name: String,
        template: Box<Snapshot>,
        count: u32,
        score: i32,
        #[serde(default)]
        alias: Option<String>,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        roll_hp: bool,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        lair: bool,
    },
    /// R263: the enemies of a planned fight, from the DM's own library of maps. Works like
    /// loading a prepared fight, without keeping a copy of it in the room.
    Muster {
        groups: Vec<MusterGroup>,
        /// Enemies that come later.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        waves: Vec<Wave>,
    },
    /// Reinforcements: the DM brings them in now, or calls them off.
    Wave {
        id: Uuid,
        arrive: bool,
    },
    /// The DM deletes a saved roster or prepared fight.
    Forget {
        name: String,
    },
    New,
    /// Replace the stopped position with a portable export. Each exported player
    /// seat is kept only when the DM pairs it with a current member of this room.
    Import {
        encounter: Box<PortableEncounter>,
        seats: BTreeMap<Uuid, Uuid>,
    },
}

/// One kind of monster in a planned fight (R263).
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MusterGroup {
    pub template: Box<Snapshot>,
    pub count: u32,
    pub score: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub roll_hp: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub lair: bool,
    /// Where each one starts on the map, in order. Missing ones have no place of their own.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub spots: Vec<Option<MapSpot>>,
    /// What the DM set for each one, in the same order. Missing ones are as printed, and hidden.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub each: Vec<Planned>,
}

/// How a planned enemy differs from its stat block.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Planned {
    #[serde(default)]
    pub start: Start,
    /// The name players see, when it has one of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hp: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ac: Option<i32>,
}

/// What players see of a planned enemy when it appears.
#[derive(Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Start {
    #[default]
    Hidden,
    /// Joins the map and the list once a player can see its token (R265).
    Seen,
    Visible,
}

/// Planned enemies that aren't here yet.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Wave {
    pub id: Uuid,
    /// They come by themselves when this round starts. None waits for the DM.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub round: Option<u32>,
    pub groups: Vec<MusterGroup>,
}

impl Wave {
    /// What the DM sees of it while it waits.
    fn view(&self) -> Value {
        let groups: Vec<Value> = (self.groups.iter())
            .map(|g| {
                let name = g.alias.as_deref().unwrap_or(&g.template.monster.name);
                json!({"name": name, "count": g.count})
            })
            .collect();
        json!({"id": self.id, "round": self.round, "groups": groups})
    }
}

/// Enemies still up and hostile.
fn standing(rows: &[Row]) -> usize {
    (rows.iter().filter_map(Row::foe))
        .filter(|e| e.hp != Some(0) && e.stance.is_none())
        .count()
}

/// Groups of reinforcements one fight can hold.
const MAX_WAVES: usize = 40;

/// Enemies that join a fight have their legendary actions ready.
fn seed(rows: &mut [Row]) {
    for row in rows {
        if let Participant::Enemy(enemy) = &row.actor {
            row.actions.seed_legendary(enemy.template.as_deref());
        }
    }
}

/// A stopped position with the enemies of a planned fight.
fn muster(groups: &[MusterGroup]) -> Result<Position, Rejection> {
    let mut fight = Position::empty();
    for group in groups {
        if group.spots.len().max(group.each.len()) > group.count as usize
            || !group.spots.iter().flatten().all(MapSpot::valid)
        {
            return Err(Rejection::InvalidInput);
        }
        let mut added = monster_rows(
            &group.template,
            group.count,
            group.score,
            group.alias.as_deref(),
            group.roll_hp,
        )?;
        for (row, spot) in added.iter().zip(&group.spots) {
            if let Some(spot) = spot {
                fight.spots.insert(row.id, spot.clone());
            }
        }
        for (row, planned) in added.iter_mut().zip(&group.each) {
            if let Participant::Enemy(enemy) = &mut row.actor {
                enemy.revealed = planned.start == Start::Visible;
                enemy.when_seen = planned.start == Start::Seen;
                if let Some(alias) = &planned.alias {
                    enemy.alias = alias.trim().to_string();
                }
                if planned.hp.is_some() {
                    (enemy.hp, enemy.max_hp) = (planned.hp, planned.hp);
                }
                enemy.ac = planned.ac.or(enemy.ac);
                if planned.hp == Some(0) || !label(&enemy.alias) || !valid_enemy(enemy) {
                    return Err(Rejection::InvalidInput);
                }
            }
        }
        if group.lair {
            let owner = added.first().map(|r| r.id);
            added.push(lair_row(Lair::from_template(&group.template, owner)));
        }
        if fight.rows.len() + added.len() > MAX_IMPORT_ROWS {
            return Err(Rejection::InvalidInput);
        }
        let start = fight.rows.len();
        fight.rows.extend(added);
        number_duplicates(&mut fight.rows, start);
    }
    fight.rows.sort_by(turn_order);
    Ok(fight)
}

/// Damage an area sends to a player's sheet.
pub(super) struct AreaOffer {
    pub member: Uuid,
    pub amount: u32,
    /// The spell, its damage type and the player's save, such as "Fireball (area, fire, saved)".
    pub source: String,
    /// Who it came from, when the player may know (R169), and its damage types (R200).
    pub credit: Credit,
}

/// What `Fight::map_hp` asks the room to do.
pub enum MapHp {
    Enemy(FightEdit),
    Player(Uuid),
    /// A companion on this member's sheet, by its card (R274).
    Companion(Uuid, u32),
}

/// A companion in the fight, whether it has a row or acts on its owner's turn (R274).
pub(super) struct Ally {
    row: Uuid,
    pub name: String,
}

pub const ENCOUNTER_FORMAT: &str = "aurora-encounter";
pub const ENCOUNTER_VERSION: u32 = 1;
const MAX_IMPORT_ROWS: usize = 500;
/// Saved rosters and prepared fights per room.
const MAX_SAVES: usize = 200;

/// Host-owned encounter file. It carries enemy snapshots and counters, the
/// roster shape and the turn pointer. It omits member identities, inspections,
/// credentials, recorded strikes, delivery ledgers and pending exchanges.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PortableEncounter {
    format: String,
    version: u32,
    running: bool,
    round: u32,
    current: Option<Uuid>,
    rows: Vec<PortableRow>,
}

#[derive(Clone, Serialize, Deserialize)]
struct PortableRow {
    id: Uuid,
    score: i32,
    actor: PortableActor,
    /// R164: where the enemy's Owlbear token stands. Older apps skip it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    spot: Option<MapSpot>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum PortableActor {
    Enemy {
        enemy: Enemy,
        #[serde(default)]
        actions: Actions,
    },
    /// A player seat. Its row ID is the seat ID the DM pairs on import.
    Player {
        name: String,
        companions: Vec<Companion>,
    },
    Companion {
        seat: Uuid,
        local_id: u32,
        name: String,
    },
    /// R111: a lair turn. Its owner is an enemy row ID in the same file.
    Lair { lair: Lair },
}

/// Enemy rows for a group of one monster, as the DM adds them from the library.
/// Rolls a hit dice formula such as "7d8 + 14" or "2d6-1" (R102). None when the text is not
/// one dice term with an optional flat bonus, so the caller keeps the printed average.
pub(super) fn roll_hit_dice(formula: &str, mut die: impl FnMut(u32) -> u32) -> Option<u32> {
    let text: String = formula.chars().filter(|c| !c.is_whitespace()).collect();
    let text = text.replace('\u{2212}', "-");
    if text.is_empty() || !text.is_ascii() {
        return None;
    }
    let split = text[1..]
        .find(['+', '-'])
        .map(|i| i + 1)
        .unwrap_or(text.len());
    let (dice, bonus) = text.split_at(split);
    let (count, sides) = dice.split_once(['d', 'D'])?;
    let count: u32 = count.parse().ok()?;
    let sides: u32 = sides.parse().ok()?;
    let bonus: i64 = if bonus.is_empty() {
        0
    } else {
        bonus.strip_prefix('+').unwrap_or(bonus).parse().ok()?
    };
    if !(1..=100).contains(&count) || !(2..=100).contains(&sides) || bonus.abs() > 10_000 {
        return None;
    }
    let total: i64 = (0..count).map(|_| i64::from(die(sides))).sum::<i64>() + bonus;
    Some(total.max(1) as u32)
}

/// A uniform roll of 1..=sides from the operating system's random source.
fn random_die(sides: u32) -> u32 {
    (Uuid::new_v4().as_u128() % u128::from(sides)) as u32 + 1
}

fn monster_rows(
    template: &Snapshot,
    count: u32,
    score: i32,
    alias: Option<&str>,
    roll_hp: bool,
) -> Result<Vec<Row>, Rejection> {
    let alias = alias
        .map(str::trim)
        .filter(|a| !a.is_empty())
        .unwrap_or(&template.monster.name)
        .to_string();
    if !(1..=100).contains(&count) || template.validate().is_err() || !label(&alias) {
        return Err(Rejection::InvalidInput);
    }
    let stats = &template.monster.stats;
    Ok((0..count)
        .map(|_| {
            let hp = if roll_hp {
                stats
                    .hit_dice
                    .as_deref()
                    .and_then(|f| roll_hit_dice(f, random_die))
                    .or(stats.hp)
            } else {
                stats.hp
            };
            Row {
                id: Uuid::new_v4(),
                score,
                actor: Participant::Enemy(Enemy {
                    name: template.monster.name.clone(),
                    alias: alias.clone(),
                    revealed: false,
                    hp,
                    max_hp: hp,
                    ac: stats.defenses.ac,
                    conditions: String::new(),
                    notes: String::new(),
                    template: Some(Box::new(template.clone())),
                    timers: vec![],
                    guest: None,
                    stance: None,
                    apart: false,
                    when_seen: false,
                }),
                actions: Actions::for_snapshot(Some(template)),
            }
        })
        .collect())
}

/// An enemy at 0 HP, or one that fled or surrendered (R222). Its turn is skipped (R102) unless it may regenerate (R151). Players, guests
/// (R155) and companions at 0 HP keep their turns, for death saves, until the DM marks a guest Dead.
fn defeated(rows: &[Row], row: &Row) -> bool {
    match &row.actor {
        Participant::Enemy(e) => {
            e.gone()
                || e.hp == Some(0)
                    && if e.guest.is_some() {
                        e.marked(GUEST_DEAD)
                    } else {
                        !e.may_regenerate()
                    }
        }
        // R111: a lair acts only while its creature is up.
        Participant::Lair(lair) => lair
            .owner
            .and_then(|owner| rows.iter().find(|r| r.id == owner))
            .is_some_and(|owner| matches!(&owner.actor, Participant::Enemy(e) if e.hp == Some(0) || e.gone())),
        _ => false,
    }
}

/// R265: an enemy no player has seen yet, or its lair.
fn unseen(rows: &[Row], row: &Row) -> bool {
    match &row.actor {
        Participant::Lair(lair) => lair
            .owner
            .and_then(|owner| rows.iter().find(|r| r.id == owner))
            .and_then(Row::foe)
            .is_some_and(Enemy::unseen),
        _ => row.foe().is_some_and(Enemy::unseen),
    }
}

/// A row Next Turn passes: defeated, or not in the fight as far as the players know.
fn passes(rows: &[Row], row: &Row) -> bool {
    defeated(rows, row) || unseen(rows, row)
}

/// Two enemies of one kind: the same monster, or the same name without its number.
fn same_kind(a: &Enemy, b: &Enemy) -> bool {
    match (&a.template, &b.template) {
        (Some(a), Some(b)) => a.same_template(b),
        // Numbered copies (Bandit 1, Bandit 2) group together.
        (None, None) => name_stem(&a.name).0 == name_stem(&b.name).0,
        _ => false,
    }
}

/// R220: the rows that share row `i`'s turn. Neighbouring enemies of one kind on one side with
/// one initiative act together, unless the DM split them; anyone else acts alone.
fn turn_rows(rows: &[Row], i: usize) -> std::ops::Range<usize> {
    let together = |a: &Row, b: &Row| match (a.foe(), b.foe()) {
        (Some(x), Some(y)) => {
            a.score == b.score
                && !x.apart
                && !y.apart
                && x.friend() == y.friend()
                && same_kind(x, y)
        }
        _ => false,
    };
    let (mut start, mut end) = (i, i + 1);
    while start > 0 && together(&rows[start - 1], &rows[i]) {
        start -= 1;
    }
    while end < rows.len() && together(&rows[end], &rows[i]) {
        end += 1;
    }
    start..end
}

/// R235: rows added at `from` or later go beside others of their kind with the same number, so
/// they share a turn (R220) even when somebody else tied with the group.
fn join_kin(rows: &mut Vec<Row>, from: usize) {
    for i in from..rows.len() {
        let kin = |row: &Row| {
            let (new, old) = (rows[i].foe()?, row.foe()?);
            let joins = row.score == rows[i].score
                && !old.apart
                && old.friend() == new.friend()
                && same_kind(old, new);
            joins.then_some(())
        };
        if let Some(at) = rows[..i].iter().rposition(|row| kin(row).is_some()) {
            let row = rows.remove(i);
            rows.insert(at + 1, row);
        }
    }
}

/// Every row whose turn it is while `current` has it.
/// The fight, whether it runs, the round and whose turn it is.
pub(super) type TurnMark = (Uuid, bool, u32, Option<Uuid>);

fn acting(rows: &[Row], current: Option<Uuid>) -> BTreeSet<Uuid> {
    rows.iter()
        .position(|r| Some(r.id) == current)
        .map(|i| rows[turn_rows(rows, i)].iter().map(|r| r.id).collect())
        .unwrap_or_default()
}

/// The row whose turn follows row `i` and everyone who shares it, skipping defeated enemies,
/// and those no player has seen (R265), and whether the order wrapped to a new round on the way. When everyone else is defeated it
/// is the next row. A group's turn stands on one row, which players can see when any can be.
fn next_turn(rows: &[Row], i: usize) -> (usize, bool) {
    let n = rows.len();
    let last = turn_rows(rows, i).end - 1;
    let step = (1..=n)
        .find(|k| !passes(rows, &rows[(last + k) % n]))
        .unwrap_or(1);
    (turn_lead(rows, (last + step) % n), last + step >= n)
}

/// The row the turn stands on when it reaches row `to`: one players can see, if its group has any.
fn turn_lead(rows: &[Row], to: usize) -> usize {
    turn_rows(rows, to)
        .find(|&k| !passes(rows, &rows[k]) && rows[k].foe().is_some_and(|e| e.revealed))
        .unwrap_or(to)
}

/// R239: the row that opens a round after new rolls, and the fallen creatures passed since the
/// last turn of the round before.
fn first_turn(rows: &[Row], ended: Option<RoundEnd>) -> (usize, Vec<Uuid>) {
    let (to, _) = next_turn(rows, rows.len() - 1);
    let taking = turn_rows(rows, to);
    let mut passed = ended.map(|end| end.past).unwrap_or_default();
    passed.extend(rows[..taking.start].iter().map(|r| r.id));
    (to, passed)
}

/// One of a group nobody told apart: "a Goblin", "an Ogre".
fn one_of(stem: &str) -> String {
    let vowel = stem.starts_with(|c: char| "aeiou".contains(c.to_ascii_lowercase()));
    format!("{} {stem}", if vowel { "an" } else { "a" })
}

/// The name a group's members share: "Goblin" for Goblin 1 and Goblin 2.
fn shared_stem(names: &[&str]) -> Option<String> {
    let stem = name_stem(names.first()?).0;
    names
        .iter()
        .all(|name| name_stem(name).0 == stem)
        .then(|| stem.to_string())
}

/// R220: tell a screen which rows act together. The row that holds the turn, or will, gets
/// `group: {name, count}`; the others get `with`, that row's ID. Fallen members are left out.
/// `all` is for the DM. Anyone else never learns which hidden enemies belong with the ones
/// they can see: an entirely hidden group is marked only for a `map` or a table screen, without
/// a name.
fn mark_groups(rows: &[Row], current: Option<Uuid>, views: &mut [Value], all: bool, map: bool) {
    let mut at = 0;
    while at < rows.len() {
        let run = turn_rows(rows, at);
        at = run.end;
        let holds = |k: usize| Some(rows[k].id) == current;
        let mut members: Vec<usize> = run
            .filter(|&k| holds(k) || !passes(rows, &rows[k]))
            .collect();
        let shown = |k: usize| rows[k].foe().is_some_and(|e| e.revealed);
        let any_shown = members.iter().any(|&k| shown(k));
        let hidden = !all && !any_shown;
        if hidden && !map {
            continue;
        }
        if !all && any_shown {
            members.retain(|&k| shown(k) || holds(k));
        }
        let Some(lead) = members
            .iter()
            .copied()
            .find(|&k| holds(k))
            .or_else(|| members.iter().copied().find(|&k| shown(k)))
            .or_else(|| members.first().copied())
            .filter(|_| members.len() > 1)
        else {
            continue;
        };
        let names: Vec<&str> = members
            .iter()
            .filter(|&&k| !defeated(rows, &rows[k]) && (all || hidden || shown(k)))
            .filter_map(|&k| rows[k].foe().map(Enemy::shown))
            .collect();
        for &k in members.iter().filter(|&&k| k != lead) {
            views[k]["with"] = json!(rows[lead].id);
        }
        let count = names.len();
        if !hidden && count > 1 && (all || shown(lead)) {
            let name = match shared_stem(&names) {
                Some(stem) => format!("{stem} × {count}"),
                None => format!("{} and {} more", names[0], count - 1),
            };
            views[lead]["group"] = json!({"name": name, "count": count});
        }
    }
}

fn valid_enemy(enemy: &Enemy) -> bool {
    label(&enemy.name)
        && (enemy.alias.is_empty() || label(&enemy.alias))
        && (!(enemy.revealed || enemy.when_seen) || label(&enemy.alias))
        && !(enemy.revealed && enemy.when_seen)
        && enemy.notes.len() <= 16000
        && enemy.conditions.len() <= 2000
        && enemy.timers.len() <= MAX_TIMERS
        && enemy.timers.iter().all(valid_timer)
        && !enemy.hp.zip(enemy.max_hp).is_some_and(|(hp, max)| hp > max)
        && enemy.guest.as_ref().is_none_or(|guest| {
            enemy.revealed
                && enemy.alias == enemy.name
                && enemy.template.is_none()
                && guest
                    .class
                    .as_ref()
                    .is_none_or(|c| label(c) && c.chars().count() <= 60)
        })
}

fn valid_companions(companions: &[Companion]) -> bool {
    let ids: BTreeSet<_> = companions.iter().map(|c| c.local_id).collect();
    ids.len() == companions.len()
        && companions.len() <= 100
        && companions.iter().all(|c| label(&c.name))
}

impl PortableEncounter {
    fn position(
        &self,
        seats: &BTreeMap<Uuid, Uuid>,
        players: &BTreeMap<Uuid, String>,
    ) -> Result<Position, Rejection> {
        let invalid = Rejection::InvalidInput;
        if self.format != ENCOUNTER_FORMAT {
            return Err(invalid);
        }
        if self.version != ENCOUNTER_VERSION {
            return Err(Rejection::UnsupportedVersion);
        }
        let ids: BTreeSet<_> = self.rows.iter().map(|r| r.id).collect();
        if self.round == 0
            || self.rows.len() > MAX_IMPORT_ROWS
            || ids.len() != self.rows.len()
            || ids.contains(&Uuid::nil())
            || self.current.is_some_and(|id| !ids.contains(&id))
        {
            return Err(invalid);
        }
        let seat_companions: BTreeMap<Uuid, &Vec<Companion>> = self
            .rows
            .iter()
            .filter_map(|r| match &r.actor {
                PortableActor::Player { companions, .. } => Some((r.id, companions)),
                _ => None,
            })
            .collect();
        let paired: BTreeSet<_> = seats.values().collect();
        if paired.len() != seats.len()
            || seats.keys().any(|seat| !seat_companions.contains_key(seat))
            || seats.values().any(|member| !players.contains_key(member))
        {
            return Err(invalid);
        }
        let mut separate = BTreeSet::new();
        let mut rows = vec![];
        let mut spots = BTreeMap::new();
        for row in &self.rows {
            if let Some(spot) = &row.spot {
                if !matches!(&row.actor, PortableActor::Enemy { enemy, .. } if enemy.guest.is_none())
                    || !spot.valid()
                {
                    return Err(invalid);
                }
                spots.insert(row.id, spot.clone());
            }
            let actor = match &row.actor {
                PortableActor::Enemy { enemy, actions } => {
                    if !valid_enemy(enemy)
                        || enemy
                            .template
                            .as_ref()
                            .is_some_and(|t| t.validate().is_err())
                    {
                        return Err(invalid);
                    }
                    actions.check_import(enemy.template.as_deref())?;
                    Some((Participant::Enemy(enemy.clone()), actions.clone()))
                }
                PortableActor::Player { name, companions } => {
                    if !label(name) || !valid_companions(companions) {
                        return Err(invalid);
                    }
                    seats.get(&row.id).map(|&member| {
                        (
                            Participant::Player {
                                member,
                                name: players[&member].clone(),
                                companions: companions.clone(),
                            },
                            Actions::default(),
                        )
                    })
                }
                PortableActor::Lair { lair } => {
                    let owned = lair.owner.is_none_or(|owner| {
                        self.rows.iter().any(|r| {
                            r.id == owner && matches!(r.actor, PortableActor::Enemy { .. })
                        })
                    });
                    if !lair.valid() || !owned {
                        return Err(invalid);
                    }
                    Some((Participant::Lair(lair.clone()), Actions::default()))
                }
                PortableActor::Companion {
                    seat,
                    local_id,
                    name,
                } => {
                    let owner = seat_companions.get(seat).ok_or(invalid)?;
                    if !label(name)
                        || !separate.insert((*seat, *local_id))
                        || !owner
                            .iter()
                            .any(|c| c.local_id == *local_id && c.initiative.is_some())
                    {
                        return Err(invalid);
                    }
                    seats.get(seat).map(|&member| {
                        (
                            Participant::Companion {
                                member,
                                local_id: *local_id,
                                name: name.clone(),
                            },
                            Actions::default(),
                        )
                    })
                }
            };
            rows.push(actor.map(|(actor, actions)| Row {
                id: row.id,
                score: row.score,
                actor,
                actions,
            }));
        }
        // An unpaired seat leaves the order. A pointer on it moves to the next kept row.
        let current = self.current.and_then(|id| {
            let start = self.rows.iter().position(|r| r.id == id)?;
            (0..rows.len())
                .map(|offset| (start + offset) % rows.len())
                .find_map(|i| rows[i].as_ref().map(|r| r.id))
        });
        let placed: BTreeSet<Uuid> = spots.keys().copied().collect();
        let mut position = Position {
            rows: rows.into_iter().flatten().collect(),
            round: self.round,
            current,
            waves: vec![],
            spots,
        };
        // The extension places each row once, so an enemy with a spot comes in as a new row.
        // Importing the same file again then puts its token back where the file has it.
        position.assign_fresh_ids(|row| placed.contains(&row.id));
        Ok(position)
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct FightEdit {
    pub encounter_id: Uuid,
    pub expected_revision: u64,
    pub edit: Edit,
}

#[derive(Clone, Serialize, Deserialize)]
enum Participant {
    Enemy(Enemy),
    Player {
        member: Uuid,
        name: String,
        companions: Vec<Companion>,
    },
    Companion {
        member: Uuid,
        local_id: u32,
        name: String,
    },
    /// R111: a lair's turn on initiative count 20.
    Lair(Lair),
}

#[derive(Clone, Serialize, Deserialize)]
struct Row {
    id: Uuid,
    score: i32,
    actor: Participant,
    #[serde(default)]
    actions: Actions,
}

impl Row {
    fn player(&self) -> Option<Uuid> {
        match self.actor {
            Participant::Player { member, .. } => Some(member),
            _ => None,
        }
    }
    fn member(&self) -> Option<Uuid> {
        match self.actor {
            Participant::Player { member, .. } | Participant::Companion { member, .. } => {
                Some(member)
            }
            _ => None,
        }
    }
    /// A player without the app (R155).
    fn guest(&self) -> Option<&Enemy> {
        match &self.actor {
            Participant::Enemy(enemy) if enemy.guest.is_some() => Some(enemy),
            _ => None,
        }
    }
    /// An enemy, not a guest.
    fn foe(&self) -> Option<&Enemy> {
        match &self.actor {
            Participant::Enemy(enemy) if enemy.guest.is_none() => Some(enemy),
            _ => None,
        }
    }
    fn key(&self, viewer: Uuid) -> String {
        match self.actor {
            Participant::Player { member, .. } if member == viewer => "owner".into(),
            Participant::Companion {
                member, local_id, ..
            } if member == viewer => format!("companion:{local_id}"),
            _ => format!("party:{}", self.id),
        }
    }
    fn view(&self, viewer: Uuid, dm: bool) -> Value {
        let mut row = json!({"id":self.id,"key":self.key(viewer),"score":self.score});
        match &self.actor {
            Participant::Enemy(enemy) => {
                row["name"] = json!(if dm {
                    enemy.shown()
                } else if enemy.revealed {
                    enemy.alias.as_str()
                } else {
                    "DM turn"
                });
                if enemy.guest.is_some() {
                    row["guest"] = json!(true);
                    // A list here is how every sheet tells a player's row from an enemy's.
                    row["shared"] = json!([]);
                    row["look"] =
                        json!({"class": enemy.guest.as_ref().and_then(|g| g.class.as_ref())});
                    if dm {
                        row["enemy"] = json!(enemy);
                    }
                    return row;
                }
                if let Some(stance) = enemy.stance.filter(|_| dm || enemy.revealed) {
                    row["stance"] = json!(stance);
                }
                if dm {
                    row["enemy"] = json!(enemy);
                    row["actions"] = self.actions.view(enemy.template.as_deref());
                }
                if !dm && !enemy.revealed {
                    row["score"] = Value::Null;
                }
            }
            Participant::Player {
                name, companions, ..
            } => {
                row["name"] = json!(name);
                row["member_id"] = json!(self.player());
                if self.member() == Some(viewer) {
                    row["companions"] = json!(companions);
                    row["companion_rows"] = json!(
                        companions
                            .iter()
                            .filter(|c| c.initiative.is_none())
                            .map(|c| (
                                c.local_id.to_string(),
                                companion_map_id(self.id, c.local_id)
                            ))
                            .collect::<BTreeMap<_, _>>()
                    );
                }
                if dm {
                    row["damage_recipient"] = json!(self.player());
                    // R274: the ones without a row, so the DM can reach them too.
                    let riders: Vec<Value> = companions
                        .iter()
                        .filter(|c| c.initiative.is_none())
                        .map(|c| {
                            json!({"id": companion_map_id(self.id, c.local_id), "name": c.name})
                        })
                        .collect();
                    if !riders.is_empty() {
                        row["riders"] = json!(riders);
                    }
                }
                row["shared"] = json!(
                    companions
                        .iter()
                        .filter(|c| c.initiative.is_none())
                        .map(|c| &c.name)
                        .collect::<Vec<_>>()
                );
            }
            // Whose companion it is, so a scene can stand it beside its owner (R127).
            Participant::Companion { name, member, .. } => {
                row["name"] = json!(name);
                row["member_id"] = json!(member);
            }
            Participant::Lair(lair) => {
                row["name"] = json!(if dm { lair.name.as_str() } else { "Lair" });
                if dm {
                    row["lair"] = json!(lair);
                }
            }
        }
        row
    }
}

#[derive(Clone, Serialize, Deserialize)]
struct Position {
    rows: Vec<Row>,
    round: u32,
    current: Option<Uuid>,
    /// Owlbear spots by row (R109): kept in a prepared fight, and after loading one until the
    /// rows leave, so the DM's extension places each new token where it stood.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    spots: BTreeMap<Uuid, MapSpot>,
    /// R263: reinforcements still to come.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    waves: Vec<Wave>,
}

impl Position {
    fn empty() -> Self {
        Self {
            rows: vec![],
            round: 1,
            current: None,
            spots: BTreeMap::new(),
            waves: vec![],
        }
    }

    /// Enemies that join a fight. Returns their rows.
    fn join(&mut self, mut new: Position) -> Result<BTreeSet<Uuid>, Rejection> {
        if self.rows.len() + new.rows.len() > MAX_IMPORT_ROWS {
            return Err(Rejection::InvalidInput);
        }
        seed(&mut new.rows);
        let ids = new.rows.iter().map(|r| r.id).collect();
        let start = self.rows.len();
        self.rows.extend(new.rows);
        number_duplicates(&mut self.rows, start);
        self.spots.extend(new.spots);
        Ok(ids)
    }

    /// The reinforcements `due` picks arrive. Returns them and their rows, for taking it back.
    fn arrive(
        &mut self,
        due: impl Fn(&Wave) -> bool,
    ) -> Result<(Vec<Wave>, BTreeSet<Uuid>), Rejection> {
        let (come, wait) = self.waves.drain(..).partition(due);
        self.waves = wait;
        let mut ids = BTreeSet::new();
        for wave in &come {
            ids.extend(self.join(muster(&wave.groups)?)?);
        }
        self.rows.sort_by(turn_order);
        Ok((come, ids))
    }

    /// The row that acts once `gone` has left `order`, whether that starts a new round, and the
    /// defeated rows skipped on the way. None when nobody is left.
    fn turn_after(&self, order: &[Uuid], gone: Uuid) -> Option<(Uuid, bool, Vec<Uuid>)> {
        let at = order.iter().position(|id| *id == gone)?;
        let left: Vec<(&Row, bool)> = (at + 1..at + order.len())
            .filter_map(|i| {
                let id = order[i % order.len()];
                Some((self.rows.iter().find(|r| r.id == id)?, i >= order.len()))
            })
            .collect();
        let to = left
            .iter()
            .position(|(row, _)| !passes(&self.rows, row))
            .unwrap_or(0);
        let (row, wrapped) = left.get(to)?;
        let at = self.rows.iter().position(|r| r.id == row.id)?;
        Some((
            self.rows[turn_lead(&self.rows, at)].id,
            *wrapped,
            left[..to].iter().map(|(row, _)| row.id).collect(),
        ))
    }

    /// Timers that counted the turns of a row no longer here count the start of the turn after
    /// its place in the order, which comes when that row's turn would have ended.
    fn move_anchors(
        &mut self,
        order: &[Uuid],
        current: Option<Uuid>,
        mates: &BTreeMap<Uuid, BTreeSet<Uuid>>,
    ) {
        let present: BTreeSet<Uuid> = self.rows.iter().map(|r| r.id).collect();
        let next = |gone: Uuid| {
            let at = order.iter().position(|id| *id == gone)?;
            (1..order.len())
                .map(|k| order[(at + k) % order.len()])
                .find(|id| present.contains(id))
        };
        for row in &mut self.rows {
            let own = row.id;
            let Participant::Enemy(enemy) = &mut row.actor else {
                continue;
            };
            for timer in &mut enemy.timers {
                let Some(gone) = timer.anchor.filter(|a| !present.contains(a)) else {
                    continue;
                };
                // R220: the rest of its group still takes the same turn.
                let mate = mates
                    .get(&gone)
                    .and_then(|mates| mates.iter().find(|id| present.contains(id)));
                if let Some(mate) = mate {
                    timer.anchor = Some(*mate).filter(|id| *id != own);
                    continue;
                }
                let Some(next) = next(gone) else { continue };
                // The start of the turn that is under way has been counted already.
                if current == Some(gone) && timer.ends == TurnEdge::Start && timer.remaining > 0 {
                    timer.remaining = timer.remaining.saturating_add(1);
                }
                timer.anchor = Some(next).filter(|id| *id != own);
                timer.ends = TurnEdge::Start;
            }
        }
    }

    // A prepared group or a file can arrive more than once. Give the chosen rows new IDs and
    // move every internal reference with them.
    fn assign_fresh_ids(&mut self, renew: impl Fn(&Row) -> bool) {
        let fresh: BTreeMap<_, _> = self
            .rows
            .iter()
            .map(|r| (r.id, if renew(r) { Uuid::new_v4() } else { r.id }))
            .collect();
        self.current = self.current.and_then(|id| fresh.get(&id).copied());
        for row in &mut self.rows {
            row.id = fresh[&row.id];
            match &mut row.actor {
                Participant::Enemy(enemy) => {
                    for timer in &mut enemy.timers {
                        if let Some(anchor) = timer.anchor.and_then(|a| fresh.get(&a)) {
                            timer.anchor = Some(*anchor);
                        }
                    }
                }
                Participant::Lair(lair) => {
                    lair.owner = lair.owner.and_then(|o| fresh.get(&o).copied());
                }
                Participant::Player { .. } | Participant::Companion { .. } => {}
            }
        }
        self.spots = std::mem::take(&mut self.spots)
            .into_iter()
            .filter_map(|(id, spot)| Some((*fresh.get(&id)?, spot)))
            .collect();
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum SaveKind {
    Roster,
    Prepared,
}

#[derive(Clone, Serialize)]
struct SavedFight {
    kind: SaveKind,
    #[serde(flatten)]
    position: Position,
}

impl<'de> Deserialize<'de> for SavedFight {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        struct Stored {
            kind: Option<SaveKind>,
            #[serde(flatten)]
            position: Position,
        }
        let Stored { kind, position } = Stored::deserialize(deserializer)?;
        // Older rooms stored just a position. A prepared group always started at round
        // one without a turn. Keep the old reuse behavior for ambiguous, unseated groups.
        let kind = kind.unwrap_or_else(|| {
            if position.current.is_some()
                || position.round != 1
                || position.rows.iter().any(|r| r.member().is_some())
            {
                SaveKind::Roster
            } else {
                SaveKind::Prepared
            }
        });
        Ok(Self { kind, position })
    }
}

/// Where a linked token stood on the DM's Owlbear map and the picture it showed (R109).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MapSpot {
    pub x: f64,
    pub y: f64,
    /// The extension's own tag for the Owlbear scene, so a spot is used only on the same map.
    pub scene: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub art: Option<SpotArt>,
    /// The same place in squares on the map picture (R164), for a scene with another tag.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub map: Option<MapSquare>,
}

/// A token's centre in squares from a map picture's top left corner (R164), and the picture's
/// size in squares and its name in Owlbear, which find the same map in another scene.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MapSquare {
    pub x: f64,
    pub y: f64,
    pub columns: f64,
    pub rows: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

/// An Owlbear token image: its URL, size, grid and scale, as `buildImage` takes them.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SpotArt {
    pub url: String,
    pub mime: String,
    pub width: f64,
    pub height: f64,
    pub dpi: f64,
    pub offset_x: f64,
    pub offset_y: f64,
    pub scale_x: f64,
    pub scale_y: f64,
    #[serde(default)]
    pub rotation: f64,
}

const MAX_COORDINATE: f64 = 1.0e7;

impl MapSpot {
    pub fn valid(&self) -> bool {
        let fine = |v: f64, limit: f64| v.is_finite() && v.abs() <= limit;
        fine(self.x, MAX_COORDINATE)
            && fine(self.y, MAX_COORDINATE)
            && !self.scene.is_empty()
            && self.scene.len() <= 64
            && self
                .scene
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-')
            && self.art.as_ref().is_none_or(|art| {
                art.url.starts_with("https://")
                    && art.url.len() <= 2048
                    && !art.url.chars().any(|c| c.is_control() || c.is_whitespace())
                    && art.mime.len() <= 64
                    && art.mime.starts_with("image/")
                    && [art.width, art.height, art.dpi]
                        .iter()
                        .all(|v| fine(*v, 100_000.0) && *v > 0.0)
                    && [art.offset_x, art.offset_y]
                        .iter()
                        .all(|v| fine(*v, 100_000.0))
                    && [art.scale_x, art.scale_y]
                        .iter()
                        .all(|v| fine(*v, 1000.0) && *v != 0.0)
                    && fine(art.rotation, 360_000.0)
            })
            && self.map.as_ref().is_none_or(|map| {
                [map.columns, map.rows]
                    .iter()
                    .all(|v| fine(*v, 10_000.0) && *v > 0.0)
                    && (0.0..=map.columns).contains(&map.x)
                    && (0.0..=map.rows).contains(&map.y)
                    && map.name.as_ref().is_none_or(|name| {
                        !name.is_empty() && name.len() <= 400 && !name.chars().any(char::is_control)
                    })
            })
    }
}

#[derive(Serialize, Deserialize)]
pub struct Fight {
    id: Uuid,
    revision: u64,
    running: bool,
    position: Position,
    saves: BTreeMap<String, SavedFight>,
    #[serde(default)]
    templates: Vec<PlacedTemplate>,
    #[serde(default)]
    areas: Vec<QueuedArea>,
    #[serde(default)]
    calls: Vec<ReactionCall>,
    #[serde(default)]
    log: Vec<LogEntry>,
    /// R173: the DM's latest HP changes, newest last.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    hp_changes: Vec<HpChange>,
    /// R155: players without the app who are not in the order right now.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    bench: Vec<Benched>,
    /// The DM ended this fight. The next Start begins a new one: round 1 from the top of the
    /// order, with a fresh fight log, instead of resuming where the last one stopped.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    ended: bool,
    /// R239: the round is over and the table is rolling initiative for the next one. Holds the
    /// rows that haven't rolled yet. The last creature keeps the turn until the next round starts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rolling: Option<BTreeSet<Uuid>>,
    /// How the round that waits in `rolling` ended, before the new rolls change the order.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    round_end: Option<RoundEnd>,
    /// The table rule behind `rolling`. The room sets it before each edit.
    #[serde(skip)]
    pub(super) roll_each_round: bool,
    /// R193: what the latest Next Turn changed, while the DM can still take it back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    turn_undo: Option<TurnUndo>,
}

/// R239: the last turn of a round, whose end counts once the next round starts.
#[derive(Clone, Serialize, Deserialize)]
struct RoundEnd {
    /// Everyone who shared the last turn (R220).
    acted: BTreeSet<Uuid>,
    /// Fallen creatures after it in the order, whose turns still count for timers (R176).
    past: Vec<Uuid>,
}

/// The board as it was before a turn ended. HP, conditions and anything recorded since stay.
#[derive(Clone, Serialize, Deserialize)]
struct TurnUndo {
    from: Uuid,
    to: Uuid,
    round: u32,
    actions: BTreeMap<Uuid, Actions>,
    /// Turns left on each enemy's timed conditions, by timer ID.
    timers: BTreeMap<Uuid, u32>,
    /// Spell areas that went with the turn.
    #[serde(default)]
    templates: Vec<PlacedTemplate>,
    /// Reinforcements that came with the new round, and their rows.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    waves: Vec<Wave>,
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    arrived: BTreeSet<Uuid>,
}

impl Default for Fight {
    fn default() -> Self {
        Self {
            id: Uuid::nil(),
            revision: 0,
            running: false,
            position: Position::empty(),
            saves: BTreeMap::new(),
            templates: Vec::new(),
            areas: Vec::new(),
            calls: Vec::new(),
            log: Vec::new(),
            hp_changes: Vec::new(),
            bench: Vec::new(),
            ended: false,
            rolling: None,
            round_end: None,
            roll_each_round: false,
            turn_undo: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Enter,
    Step,
    Position,
    Time,
    Exit,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Clock {
    pub encounter_id: Uuid,
    pub phase: Phase,
    pub separate: Vec<u32>,
    pub round: u32,
    pub from: Option<String>,
    pub to: Option<String>,
    pub wrap: bool,
    pub seconds: u32,
    pub rounds: u32,
    /// Defeated creatures whose turns were skipped on the way (R176), so an effect that ends on
    /// one of those turns still ends. Only creatures the player may know about.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub passed: Vec<String>,
    /// R193: the DM took back Next Turn. The sheet reverses what that turn changed there.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub undo: bool,
}

/// "Bandit 2" is ("Bandit", Some(2)); a name without a trailing number is itself.
fn name_stem(value: &str) -> (&str, Option<u32>) {
    match value.rsplit_once(' ') {
        Some((stem, digits))
            if !stem.trim().is_empty()
                && !digits.starts_with('0')
                && digits.bytes().all(|b| b.is_ascii_digit()) =>
        {
            match digits.parse::<u32>() {
                Ok(n) if n > 0 && n < 1000 => (stem, Some(n)),
                _ => (value, None),
            }
        }
        _ => (value, None),
    }
}
/// Give enemies added from index `added` onward a number when another enemy already uses
/// the same name, so "Bandit" becomes "Bandit 1" and the newcomers "Bandit 2", "Bandit 3".
/// Names (the DM's) and aliases (the players') are numbered separately. Existing numbers stay.
fn number_duplicates(rows: &mut [Row], added: usize) {
    for field in [0, 1] {
        for index in added..rows.len() {
            let pick = |row: &Row| match &row.actor {
                Participant::Enemy(enemy) if enemy.guest.is_none() => Some(if field == 0 {
                    enemy.name.clone()
                } else {
                    enemy.alias.clone()
                }),
                _ => None,
            };
            let Some(mine) = pick(&rows[index]) else {
                continue;
            };
            let stem = name_stem(&mine).0.to_string();
            if stem.trim().is_empty() {
                continue;
            }
            let others: Vec<usize> = (0..rows.len())
                .filter(|&i| i < index && pick(&rows[i]).is_some_and(|v| name_stem(&v).0 == stem))
                .collect();
            if others.is_empty() {
                continue;
            }
            let mut highest = 0;
            for &i in &others {
                let value = pick(&rows[i]).unwrap_or_default();
                match name_stem(&value).1 {
                    Some(n) => highest = highest.max(n),
                    None => {
                        highest = highest.max(1);
                        set(&mut rows[i], field, format!("{stem} 1"));
                    }
                }
            }
            set(&mut rows[index], field, format!("{stem} {}", highest + 1));
        }
    }
    fn set(row: &mut Row, field: u8, value: String) {
        if let Participant::Enemy(enemy) = &mut row.actor {
            if label(&value) {
                if field == 0 {
                    enemy.name = value;
                } else {
                    enemy.alias = value;
                }
            }
        }
    }
}

pub(super) fn label(value: &str) -> bool {
    !value.trim().is_empty() && value.chars().count() <= 120 && !value.chars().any(char::is_control)
}

/// A row as the fight log names it.
fn named(rows: &[Row], id: Uuid) -> Option<Named> {
    let row = rows.iter().find(|r| r.id == id)?;
    Some(match &row.actor {
        Participant::Enemy(enemy) if enemy.guest.is_some() => Named {
            id,
            name: enemy.name.clone(),
            alias: None,
            enemy: false,
            member: None,
            group: None,
        },
        Participant::Enemy(enemy) => Named {
            id,
            name: enemy.shown().into(),
            alias: enemy.revealed.then(|| enemy.alias.clone()),
            enemy: !(enemy.friend() && enemy.revealed),
            member: None,
            group: None,
        },
        Participant::Player { member, name, .. } | Participant::Companion { member, name, .. } => {
            Named {
                id,
                name: name.clone(),
                alias: None,
                enemy: false,
                member: Some(*member),
                group: None,
            }
        }
        Participant::Lair(lair) => Named {
            id,
            name: lair.name.clone(),
            alias: Some("Lair".into()),
            enemy: true,
            member: None,
            group: None,
        },
    })
}

/// A creature as a player's sheet speaks of it (R169): "Goblin 2", "the Giggling goblin", or
/// "a hidden creature" while the DM keeps it hidden.
fn spoken(rows: &[Row], id: Uuid) -> Option<String> {
    Some(match &rows.iter().find(|r| r.id == id)?.actor {
        Participant::Lair(_) => "the lair".into(),
        Participant::Enemy(enemy) if enemy.guest.is_some() => enemy.name.clone(),
        Participant::Enemy(enemy) if enemy.revealed => with_article(&enemy.alias),
        Participant::Enemy(_) => "a hidden creature".into(),
        Participant::Player { name, .. } | Participant::Companion { name, .. } => name.clone(),
    })
}

/// An enemy every player can see, so its row may be named to them.
fn shown_foe(rows: &[Row], id: Uuid) -> bool {
    rows.iter().any(|row| {
        row.id == id
            && matches!(&row.actor, Participant::Enemy(enemy) if enemy.guest.is_none() && enemy.revealed)
    })
}

/// "the" goes before a description such as "Giggling goblin". A name that ends in a number or
/// a capitalised word may be someone's own name, so it stands alone.
fn with_article(name: &str) -> String {
    let words: Vec<&str> = name.split_whitespace().collect();
    let described = words.len() > 1
        && words[words.len() - 1].starts_with(char::is_lowercase)
        && !words
            .iter()
            .any(|w| matches!(*w, "the" | "of" | "The" | "A" | "An"));
    if described {
        format!("the {name}")
    } else {
        name.into()
    }
}

/// The row of a member's own character.
fn player_row(rows: &[Row], member: Uuid) -> Option<Uuid> {
    rows.iter()
        .find(|r| r.player() == Some(member))
        .map(|r| r.id)
}

/// Who the log credits when nothing else names a source: the row whose turn it is (R94). A
/// creature hurt on its own turn is left uncredited (a trap, a hazard, its own spell). Healing
/// is credited only to a turn on the same side, so an enemy's regeneration on a player's turn
/// is not the player's.
fn turn_source(rows: &[Row], current: Option<Uuid>, target: Uuid, healing: bool) -> Option<Named> {
    let current = current?;
    if current == target && !healing {
        return None;
    }
    let mut by = named(rows, current)?;
    let group = acting(rows, Some(current));
    if group.contains(&target) && !healing {
        return None;
    }
    // R220: nobody said which goblin of six it was, so the log says "Goblin".
    let mates: Vec<&Enemy> = rows
        .iter()
        .filter(|r| group.contains(&r.id) && (r.id == current || !passes(rows, r)))
        .filter_map(Row::foe)
        .collect();
    if mates.len() > 1 {
        by.group = shared_stem(&mates.iter().map(|e| e.shown()).collect::<Vec<_>>());
    }
    if healing && named(rows, target).is_some_and(|to| to.enemy != by.enemy) {
        return None;
    }
    Some(by)
}

fn push_log(log: &mut Vec<LogEntry>, round: u32, event: LogEvent) {
    push_change(log, round, None, event);
}

/// Log part of an HP change the DM can undo (R173).
fn push_change(log: &mut Vec<LogEntry>, round: u32, change: Option<Uuid>, event: LogEvent) {
    if log.len() >= MAX_LOG {
        log.remove(0);
    }
    log.push(LogEntry {
        round,
        change,
        event,
    });
}

/// How one creature's HP moved, for Undo (R173). None when nothing did. `lost` is what a guest
/// who keeps their own HP was told.
fn hp_step(row: Uuid, was: &Enemy, now: &Enemy, lost: u32, dealt: Option<i64>) -> Option<HpStep> {
    let told =
        (was.guest.is_some() && was.hp.is_none() && now.hp.is_none() && lost > 0).then_some(lost);
    let step = HpStep {
        row,
        from: was.hp,
        to: now.hp,
        told,
        dealt,
        max: (was.max_hp != now.max_hp).then_some((was.max_hp, now.max_hp)),
        conditions: (was.guest.is_some() && was.conditions != now.conditions)
            .then(|| (was.conditions.clone(), now.conditions.clone())),
    };
    // An amount that doesn't lead to this HP says nothing about it.
    let fits = step.again(was.hp, now.max_hp) == now.hp;
    (was.hp != now.hp || told.is_some()).then(|| HpStep {
        dealt: dealt.filter(|_| fits),
        ..step
    })
}

impl Fight {
    pub(super) fn initialize_legacy(&mut self, room_id: Uuid) {
        if self.id.is_nil() {
            self.id = room_id;
        }
    }
    pub fn new() -> Self {
        Self {
            id: Uuid::new_v4(),
            ..Self::default()
        }
    }
    pub fn close(&mut self) -> Vec<(Uuid, Event)> {
        if !self.running {
            return vec![];
        }
        self.edit(
            Uuid::nil(),
            "",
            true,
            &FightEdit {
                encounter_id: self.id,
                expected_revision: self.revision,
                edit: Edit::End,
            },
            &BTreeMap::new(),
        )
        .unwrap_or_default()
    }
    /// `live` holds the enemy tokens' spots as the DM's Owlbear extension last reported them
    /// (R164). An enemy without one keeps the spot it was loaded with.
    pub fn export(&self, live: &BTreeMap<Uuid, MapSpot>) -> PortableEncounter {
        let seat = |member: Uuid| {
            self.position
                .rows
                .iter()
                .find(|r| r.player() == Some(member))
                .map(|r| r.id)
        };
        PortableEncounter {
            format: ENCOUNTER_FORMAT.into(),
            version: ENCOUNTER_VERSION,
            running: self.running,
            round: self.position.round,
            current: self.position.current,
            rows: self
                .position
                .rows
                .iter()
                .filter_map(|row| {
                    let actor = match &row.actor {
                        Participant::Enemy(enemy) => PortableActor::Enemy {
                            enemy: enemy.clone(),
                            actions: row.actions.portable(),
                        },
                        Participant::Player {
                            name, companions, ..
                        } => PortableActor::Player {
                            name: name.clone(),
                            companions: companions.clone(),
                        },
                        Participant::Companion {
                            member,
                            local_id,
                            name,
                        } => PortableActor::Companion {
                            seat: seat(*member)?,
                            local_id: *local_id,
                            name: name.clone(),
                        },
                        Participant::Lair(lair) => PortableActor::Lair { lair: lair.clone() },
                    };
                    Some(PortableRow {
                        id: row.id,
                        score: row.score,
                        actor,
                        spot: row
                            .foe()
                            .and_then(|_| live.get(&row.id).or(self.position.spots.get(&row.id)))
                            .cloned(),
                    })
                })
                .collect(),
        }
    }

    /// Whose turn comes after the current one, for "Up next" (R102). None outside a fight.
    fn upcoming(&self) -> Option<Uuid> {
        let rows = &self.position.rows;
        let i = rows
            .iter()
            .position(|r| self.running && Some(r.id) == self.position.current)?;
        let i = if self.rolling.is_some() {
            rows.len() - 1
        } else {
            i
        };
        Some(rows[next_turn(rows, i).0].id)
    }

    /// `mark_groups` for this fight.
    fn grouped(&self, mut views: Vec<Value>, all: bool, map: bool) -> Vec<Value> {
        let current = self.position.current.filter(|_| self.running);
        mark_groups(&self.position.rows, current, &mut views, all, map);
        views
    }

    /// R265: leaves out what no player has seen yet. An unseen creature the DM gave the turn by
    /// hand stays, as a hidden one, because somebody has to have the turn.
    fn known(&self, views: Vec<Value>) -> Vec<Value> {
        let rows = &self.position.rows;
        let current = self.position.current.filter(|_| self.running);
        (rows.iter().zip(views))
            .filter(|(row, _)| Some(row.id) == current || !unseen(rows, row))
            .map(|(_, view)| view)
            .collect()
    }

    pub fn view(&self, viewer: Uuid, dm: bool) -> Value {
        let mut view = json!({"id":self.id,"revision":self.revision,"running":self.running,"round":self.position.round,
            "current":self.position.current,"next":self.upcoming(),"joined":self.members().contains(&viewer),
            "rows":self.grouped(self.position.rows.iter().map(|r| {
                let mut view = r.view(viewer, dm);
                if let Participant::Lair(lair) = &r.actor {
                    // R111: what it does this round, for every screen; a lair whose creature
                    // is hidden reads as a DM turn to players.
                    if dm || self.lair_public(lair) {
                        view["lair_turn"] = json!(true);
                        if let Some(action) = lair.this_round(self.position.round) {
                            view["lair_action"] = json!(action);
                        }
                    } else {
                        view["name"] = json!("DM turn");
                        view["score"] = Value::Null;
                    }
                }
                view
            }).collect(), dm, false)});
        if !dm && let Some(rows) = view["rows"].as_array_mut() {
            let all = std::mem::take(rows);
            view["rows"] = json!(self.known(all));
        }
        if self.ended {
            view["ended"] = json!(true);
        }
        if let Some(due) = &self.rolling {
            // Players hear only about their own rows, so a hidden enemy stays hidden.
            view["rolling"] = json!(
                self.position
                    .rows
                    .iter()
                    .filter(|r| due.contains(&r.id) && (dm || r.member() == Some(viewer)))
                    .map(|r| r.id)
                    .collect::<Vec<_>>()
            );
        }
        if dm {
            // R155: guests waiting outside the order.
            view["guests"] = json!(&self.bench);
            let waves: Vec<Value> = self.position.waves.iter().map(Wave::view).collect();
            view["waves"] = json!(waves);
            view["turn_undo"] = json!(self.undoable_turn().map(|undo| undo.from));
            let changes: Vec<Value> = (self.hp_changes.iter().enumerate())
                .map(|(at, change)| change.view(&|step| self.without(at, step).1))
                .collect();
            view["hp_undo"] = json!(changes.last());
            // R243: everything the history can still take back, oldest first.
            view["hp_changes"] = json!(changes);
            // R95: what each saved fight holds, for its summary and difficulty.
            view["save_details"] = json!(
                self.saves
                    .iter()
                    .map(|(name, SavedFight {kind, position: saved})| {
                        let enemies: Vec<Value> = saved
                            .rows
                            .iter()
                            .filter_map(Row::foe)
                            .map(|e| {
                                let template = e.template.as_ref().map(|t| {
                                    json!({"pack": {"edition": t.pack.edition},
                                        "monster": {"name": t.monster.name, "stats": {
                                            "challenge": t.monster.stats.challenge,
                                            "details": {"xp": t.monster.stats.details.as_ref().and_then(|d| d.xp)}}}})
                                });
                                json!({"name": e.name, "alias": e.alias, "template": template})
                            })
                            .collect();
                        let players = saved.rows.iter().filter(|r| r.player().is_some() || r.guest().is_some()).count();
                        let turn = saved.current.and_then(|id| named(&saved.rows, id)).map(|actor| actor.name);
                        json!({"name": name, "kind": kind, "round": saved.round, "turn": turn,
                            "enemies": enemies, "standing": standing(&saved.rows), "coming": saved.waves.len(), "players": players, "spots": saved.spots.len()})
                    })
                    .collect::<Vec<_>>()
            );
        }
        view["templates"] = json!(
            self.templates
                .iter()
                .filter(|t| dm || t.member == viewer)
                .map(|t| {
                    let mut view = json!(&t.template);
                    if let Some(confirmed) = &t.confirmed {
                        view["confirmed"] = json!(confirmed);
                    }
                    if dm {
                        view["member_id"] = json!(t.member);
                    }
                    view
                })
                .collect::<Vec<_>>()
        );
        // The DM sees the whole queue; a caster sees their own applications and outcomes, except
        // for hidden enemies the DM chose to include.
        let unseen = |id: &Uuid| {
            !dm && self.position.rows.iter().any(|r| {
                r.id == *id && matches!(&r.actor, Participant::Enemy(enemy) if !enemy.revealed)
            })
        };
        view["areas"] = json!(
            self.areas
                .iter()
                .filter(|a| dm || a.member == viewer)
                .map(|a| {
                    let results = a.results.as_ref().map(|results| {
                        results
                            .iter()
                            .filter(|r| a.request.targets.contains(&r.row) || !unseen(&r.row))
                            .collect::<Vec<_>>()
                    });
                    let mut view = json!({
                        "id": a.request.id, "template": a.request.template, "spell": a.spell,
                        "amount": a.request.amount, "targets": a.request.targets,
                        "damage_type": a.damage_type, "save": a.save, "round": a.round,
                        "results": results,
                    });
                    if let Some(extra) = &a.extra {
                        view["extra"] = json!(extra);
                    }
                    let settled: Vec<_> = a
                        .settled
                        .iter()
                        .filter(|r| a.request.targets.contains(&r.row) || !unseen(&r.row))
                        .collect();
                    if !settled.is_empty() {
                        view["settled"] = json!(settled);
                    }
                    if dm {
                        view["member_id"] = json!(a.member);
                        if a.dm {
                            view["dm"] = json!(true);
                            view["by"] = json!(a.by);
                            view["nonmagical"] = json!(a.nonmagical);
                        }
                    }
                    view
                })
                .collect::<Vec<_>>()
        );
        // R105: saves this player rolls for themselves. Pending areas with a save that include
        // their row; answered ones stay until the area resolves, so the sheet can say so.
        if !dm {
            let mine = player_row(&self.position.rows, viewer);
            view["save_calls"] = json!(
                self.areas
                    .iter()
                    .filter(|a| a.results.is_none() && a.save.is_some())
                    .filter_map(|a| {
                        let row = mine.filter(|r| a.request.targets.contains(r))?;
                        let by = if a.dm {
                            a.by
                        } else {
                            player_row(&self.position.rows, a.member)
                        };
                        let source =
                            by.and_then(|id| {
                                self.position.rows.iter().find(|r| r.id == id).map(|r| {
                                    match &r.actor {
                                        Participant::Enemy(enemy) if enemy.revealed => {
                                            enemy.alias.clone()
                                        }
                                        Participant::Enemy(_) => "A hidden creature".to_string(),
                                        Participant::Player { name, .. }
                                        | Participant::Companion { name, .. } => name.clone(),
                                        Participant::Lair(_) => "The lair".to_string(),
                                    }
                                })
                            });
                        let answer = a.settled.iter().find(|r| r.row == row);
                        let mut call = json!({"id": a.request.id, "spell": a.spell, "source": source,
                            "amount": a.request.amount, "damage_type": a.damage_type,
                            "save": a.save, "answer": answer});
                        if let Some(extra) = &a.extra {
                            call["extra"] = json!(extra);
                        }
                        Some(call)
                    })
                    .collect::<Vec<_>>()
            );
        }
        let rows = &self.position.rows;
        let source_name = |id: Uuid| match rows.iter().find(|r| r.id == id).map(|r| &r.actor) {
            Some(Participant::Enemy(enemy)) if dm => enemy.shown().into(),
            Some(Participant::Enemy(enemy)) if enemy.revealed => enemy.alias.clone(),
            Some(Participant::Enemy(_)) | None => "A hidden creature".into(),
            Some(Participant::Lair(lair)) if dm => lair.name.clone(),
            Some(Participant::Lair(_)) => "The lair".into(),
            Some(Participant::Player { name, .. } | Participant::Companion { name, .. }) => {
                name.clone()
            }
        };
        view["calls"] = json!(
            self.calls
                .iter()
                .filter(|c| dm || c.call.recipients.contains(&viewer))
                .map(|c| c.view(viewer, dm, source_name(c.call.source)))
                .collect::<Vec<_>>()
        );
        // R240: what the DM's dashboard heard this player use, for their sheet to do.
        if !dm
            && self.running
            && let Some(own) = player_row(rows, viewer)
        {
            let hidden = |id: Uuid| {
                (rows.iter())
                    .any(|r| r.id == id && matches!(&r.actor, Participant::Enemy(e) if !e.revealed))
            };
            let heard: Vec<Value> = (self.log.iter())
                .filter(|entry| entry.round + 1 >= self.position.round)
                .filter_map(|entry| match (&entry.event, entry.change) {
                    (LogEvent::Spell { by, spell, to }, Some(id)) if by.id == own => {
                        let to: Vec<Uuid> = (to.iter().map(|t| t.id))
                            .filter(|id| !hidden(*id))
                            .collect();
                        Some(json!({"id": id, "name": spell, "to": to}))
                    }
                    _ => None,
                })
                .collect();
            if !heard.is_empty() {
                view["heard"] = json!(heard);
            }
        }
        // The DM follows the log live; players get the recap once the fight has ended.
        if dm || !self.running {
            let revealed = |id: Uuid| match rows.iter().find(|r| r.id == id).map(|r| &r.actor) {
                // The DM reads a renamed enemy's earlier entries under its new name too (R168).
                Some(Participant::Enemy(enemy)) if dm => Some(enemy.shown().into()),
                Some(Participant::Enemy(enemy)) if enemy.revealed => Some(enemy.alias.clone()),
                _ => None,
            };
            view["log"] = json!(
                self.log
                    .iter()
                    // R222: a hidden enemy's escape stays the DM's to tell.
                    .filter(|entry| dm || !matches!(&entry.event,
                        LogEvent::Stance { who, .. } if who.alias.is_none() && revealed(who.id).is_none()))
                    .map(|entry| entry.view(dm, &revealed))
                    .collect::<Vec<_>>()
            );
        }
        view
    }

    /// R113: who dropped an enemy and with what, from the fight log's latest `Down` entry for
    /// it and the damage just before. Only names players may see: a player or companion, or an
    /// enemy that is revealed now. A spell or action name is kept unless it is the generic
    /// "Damage" label. `None` when the log has no drop for it.
    fn felled(&self, id: Uuid) -> Option<Value> {
        let at = self
            .log
            .iter()
            .rposition(|e| matches!(&e.event, LogEvent::Down { who, .. } if who.id == id))?;
        let LogEvent::Down { by, .. } = &self.log[at].event else {
            return None;
        };
        let by_id = by.as_ref().map(|b| b.id);
        let what = self.log[..at].iter().rev().find_map(|e| match &e.event {
            LogEvent::Damage { by, to, what, .. } if to.id == id => {
                Some(what.clone().filter(|_| by.as_ref().map(|b| b.id) == by_id))
            }
            _ => None,
        });
        let what = what
            .flatten()
            .map(|w| w.trim().to_string())
            .filter(|w| !w.is_empty() && !w.eq_ignore_ascii_case("damage"));
        let name = by.as_ref().and_then(|b| {
            if !b.enemy {
                return Some(b.name.clone());
            }
            match self
                .position
                .rows
                .iter()
                .find(|r| r.id == b.id)
                .map(|r| &r.actor)
            {
                Some(Participant::Enemy(enemy)) if enemy.revealed => {
                    Some(b.group.clone().unwrap_or_else(|| enemy.alias.clone()))
                }
                _ => None,
            }
        });
        Some(json!({"by": name, "what": what}))
    }

    /// R135: what players may see on each revealed enemy, by row: conditions, down and, when the
    /// DM shows it, bloodied. Only what applies is present, and never a number.
    pub fn enemy_statuses(&self, bloodied: bool) -> BTreeMap<Uuid, serde_json::Map<String, Value>> {
        self.position
            .rows
            .iter()
            .filter_map(|row| match &row.actor {
                Participant::Enemy(enemy) if enemy.guest.is_some() => {
                    Some((row.id, enemy.guest_status()))
                }
                Participant::Enemy(enemy) if enemy.revealed => {
                    let mut status = serde_json::Map::new();
                    let conditions = enemy.marker_conditions();
                    if !conditions.is_empty() {
                        status.insert("conditions".into(), json!(conditions));
                    }
                    if enemy.hp == Some(0) {
                        status.insert("down".into(), json!(true));
                    }
                    if let Some(stance) = enemy.stance {
                        status.insert("stance".into(), json!(stance));
                    }
                    if bloodied && enemy.bloodied() {
                        status.insert("bloodied".into(), json!(true));
                    }
                    Some((row.id, status))
                }
                _ => None,
            })
            .collect()
    }

    /// R153: the table screen's view, in initiative order. It is shown to the players, so it
    /// holds only what their own turn lists do: a hidden enemy reads "DM turn" and carries no
    /// alias, condition or status, and no HP number, score or stat block is included. Player
    /// rows carry `member_id` for the caller to add shared sheet statuses and then remove.
    pub fn screen_view(&self, bloodied: bool) -> Value {
        let statuses = self.enemy_statuses(bloodied);
        let rows: Vec<Value> = self
            .position
            .rows
            .iter()
            .map(|row| match &row.actor {
                Participant::Enemy(enemy) if enemy.guest.is_some() => {
                    let mut view = json!({"id": row.id, "kind": "player", "name": enemy.name});
                    for (key, value) in enemy.guest_status() {
                        view[key] = value;
                    }
                    view
                }
                Participant::Enemy(enemy) => {
                    let mut view = json!({
                        "id": row.id, "kind": "enemy", "revealed": enemy.revealed,
                        "name": if enemy.revealed { enemy.alias.as_str() } else { "DM turn" },
                        // Skipped turns: the screen needs this even when hidden.
                        "down": enemy.hp == Some(0) || enemy.gone() && !enemy.revealed,
                    });
                    for (key, value) in statuses.get(&row.id).into_iter().flatten() {
                        view[key] = value.clone();
                    }
                    if enemy.revealed
                        && enemy.hp == Some(0)
                        && let Some(felled) = self.felled(row.id)
                    {
                        view["felled"] = felled;
                    }
                    view
                }
                Participant::Player { member, name, .. } => json!({
                    "id": row.id, "kind": "player", "member_id": member, "name": name,
                }),
                Participant::Companion { name, .. } => json!({
                    "id": row.id, "kind": "companion", "name": name,
                }),
                Participant::Lair(lair) => {
                    let public = self.lair_public(lair);
                    let mut view = json!({
                        "id": row.id, "kind": "lair", "revealed": public,
                        "name": if public { "Lair" } else { "DM turn" },
                        "down": defeated(&self.position.rows, row),
                    });
                    if public && let Some(action) = lair.this_round(self.position.round) {
                        view["action"] = json!(action);
                    }
                    view
                }
            })
            .collect();
        let rows = self.known(self.grouped(rows, false, true));
        json!({"fight": self.id, "running": self.running, "round": self.position.round,
            "current": self.position.current, "rolling": self.rolling.is_some(), "rows": rows})
    }

    /// Puts a fight's enemies on the field: beside the ones already fighting, or between fights in
    /// place of the old ones. Players stay either way.
    fn field(&mut self, mut saved: Position) -> Result<(), Rejection> {
        if self.running {
            let waves = std::mem::take(&mut saved.waves);
            self.position.join(saved)?;
            self.position.waves.extend(waves);
        } else {
            seed(&mut saved.rows);
            saved.rows.extend(
                (self.position.rows.iter())
                    .filter(|r| r.member().is_some() || r.guest().is_some())
                    .cloned(),
            );
            self.position = saved;
        }
        Ok(())
    }

    /// R264: a range on the map lasts until this changes.
    pub(super) fn turn_mark(&self) -> TurnMark {
        (
            self.id,
            self.running,
            self.position.round,
            self.position.current,
        )
    }

    /// Map-facing projection for the DM's virtual tabletop link (Owlbear Rodeo): row IDs,
    /// kinds, revealed names, the turn pointer, and for enemies whether they are down plus the
    /// monster template's key, name and size for token art, and whether it is bloodied. No HP
    /// numbers, AC, scores, notes or stat blocks. Enemies carry their player-facing alias, never the DM's name.
    pub fn table_view(&self) -> Value {
        let rows: Vec<Value> = self
            .position
            .rows
            .iter()
            .map(|row| match &row.actor {
                // R155: a player's token without a sheet behind it. The row ID stands in for a
                // member ID, so art and the Owlbear player match are remembered the same way.
                Participant::Enemy(enemy) if enemy.guest.is_some() => {
                    let class = enemy.guest.as_ref().and_then(|g| g.class.as_ref());
                    let mut view = json!({
                        "id": row.id, "kind": "player", "guest": true, "member_id": row.id,
                        "name": enemy.name, "look": {"class": class},
                    });
                    for (key, value) in enemy.guest_status() {
                        view[key] = value;
                    }
                    if let (Some(hp), Some(max)) = (enemy.hp, enemy.max_hp.filter(|m| *m > 0)) {
                        view["hp_fraction"] = json!(super::hp_fraction(hp, max));
                    }
                    if enemy.hp.is_none() {
                        view["no_hp"] = json!(true);
                    }
                    view
                }
                Participant::Enemy(enemy) => {
                    let mut view = json!({
                        "id": row.id,
                        "kind": "enemy",
                        "revealed": enemy.revealed,
                        // Hidden tokens keep the name players will see on reveal; Owlbear does not
                        // show hidden items to players.
                        "name": &enemy.alias,
                        "down": enemy.hp == Some(0),
                        // The extension shows it only when the DM turns Bloodied on (R91); never a number.
                        "bloodied": enemy.bloodied(),
                        // Markers on the token, for conditions applied during the fight.
                        "conditions": enemy.marker_conditions(),
                    });
                    // R265: the extension reports when a player can see it.
                    if enemy.unseen() {
                        view["when_seen"] = json!(true);
                    }
                    if let Some(stance) = enemy.stance {
                        view["stance"] = json!(stance);
                    }
                    // The map can't damage an enemy without tracked HP.
                    if enemy.hp.is_none() {
                        view["no_hp"] = json!(true);
                    }
                    // R113: who felled a downed enemy, for the kill moment on the map.
                    if enemy.hp == Some(0)
                        && let Some(felled) = self.felled(row.id)
                    {
                        view["felled"] = felled;
                    }
                    // R109: where a loaded prepared fight's token stood, for its first placement.
                    if let Some(spot) = self.position.spots.get(&row.id) {
                        view["spot"] = json!(spot);
                    }
                    // For the DM's own extension only: which art to use and how big the token is.
                    if let Some(template) = &enemy.template {
                        view["template"] = json!({
                            "key": format!("{}/{}", template.pack.id, template.monster.id),
                            "name": template.monster.name,
                            "size": template.monster.stats.size,
                            "type": template.monster.stats.creature_type,
                        });
                    }
                    view
                }
                Participant::Player { member, name, .. } => json!({
                    "id": row.id, "kind": "player", "member_id": member, "name": name,
                }),
                Participant::Companion {
                    member,
                    local_id,
                    name,
                } => json!({
                    "id": row.id, "kind": "companion", "member_id": member,
                    "local_id": local_id, "name": name,
                }),
                // R111: no token. The turn bar names it "Lair" (or "DM turn" while its
                // creature is hidden) and shows what it does this round.
                Participant::Lair(lair) => {
                    let mut view = json!({
                        "id": row.id, "kind": "lair", "name": "Lair",
                        "revealed": self.lair_public(lair),
                        "down": defeated(&self.position.rows, row),
                    });
                    if unseen(&self.position.rows, row) {
                        view["when_seen"] = json!(true);
                    }
                    if let Some(action) = lair.this_round(self.position.round) {
                        view["action"] = json!(action);
                    }
                    view
                }
            })
            .chain(
                self.shared_companions()
                    .map(|(id, member, local_id, name)| {
                        json!({
                            "id": id, "kind": "companion", "member_id": member,
                            "local_id": local_id, "name": name, "shared": true,
                        })
                    }),
            )
            .collect();
        // Templates name their caster's row so the extension can place them at its token.
        let templates: Vec<Value> = self
            .templates
            .iter()
            .filter_map(|t| {
                let template = &t.template;
                let caster = match template.anchor {
                    Some(local) => self.companion_spot(t.member, local)?,
                    None => {
                        self.position
                            .rows
                            .iter()
                            .find(|r| r.player() == Some(t.member))?
                            .id
                    }
                };
                let mut view = json!({
                    "id": template.id, "caster": caster, "member_id": t.member,
                    "spell": template.spell, "shape": template.shape, "size": template.size,
                    "width": template.width, "lasts": template.lasts, "aim": template.aim,
                });
                if let Some(colour) = &template.colour {
                    view["colour"] = json!(colour);
                }
                if let Some(outline) = &template.outline {
                    view["outline"] = json!(outline);
                }
                if let Some(look) = &template.look {
                    view["look"] = json!(look);
                }
                if template.centred {
                    view["centred"] = json!(true);
                }
                Some(view)
            })
            .collect();
        json!({"id":self.id,"revision":self.revision,"running":self.running,
            "round":self.position.round,"current":self.position.current,"rows":rows,
            "templates":templates,
            // Guests between fights: their tokens stay on the map (R155).
            "bench": self.bench.iter().map(|b| b.id).collect::<Vec<_>>()})
    }

    /// Names of the players without the app, for the table screen's list between fights.
    pub fn guest_names(&self) -> Vec<&str> {
        let seated = self.position.rows.iter().filter_map(Row::guest);
        seated
            .chain(self.bench.iter().map(|b| &b.enemy))
            .map(|enemy| enemy.name.as_str())
            .collect()
    }

    /// R155: the guest a recorded strike hit, whose HP the DM keeps here.
    pub(super) fn struck_guest(&self, action: Uuid, strike: Uuid) -> Option<Uuid> {
        let (_, _, target) = self.recorded_strike(action, strike).ok()?;
        self.position
            .rows
            .iter()
            .find(|r| Some(r.id) == target && r.guest().is_some())
            .map(|r| r.id)
    }

    /// Take HP from a guest, when it is tracked. The caller writes the log.
    pub(super) fn hurt_guest(&mut self, id: Uuid, amount: u32) -> Option<HpStep> {
        if let Some(Participant::Enemy(enemy)) = self
            .position
            .rows
            .iter_mut()
            .find(|r| r.id == id)
            .map(|r| &mut r.actor)
        {
            let was = enemy.clone();
            enemy.hurt(amount);
            let lost = was.hp.map_or(amount, |hp| hp.min(amount));
            return hp_step(id, &was, enemy, lost, Some(amount.into()));
        }
        None
    }

    /// R173: keep an HP change the DM made, for Undo.
    pub(super) fn keep_change(&mut self, change: HpChange) {
        if change.is_empty() {
            return;
        }
        if self.hp_changes.len() >= MAX_HP_CHANGES {
            self.hp_changes.remove(0);
        }
        self.hp_changes.push(change);
    }

    /// Damage or healing the DM sent one player's sheet.
    pub(super) fn keep_sent(&mut self, sent: HpSent, what: &str, strike: Option<Uuid>) {
        let what = Some(what.trim())
            .filter(|w| !w.is_empty() && !matches!(*w, "DM" | "DM damage"))
            .map(String::from);
        let mut change = HpChange::new(sent.offer, what);
        change.sent.push(sent);
        change.strike = strike;
        self.keep_change(change);
    }

    /// Forget what Undo can no longer put back: a creature that left, or whose HP was set some
    /// other way since, such as by a long rest.
    fn prune_changes(&mut self) {
        let mut now: BTreeMap<Uuid, Option<u32>> = (self.position.rows.iter())
            .filter_map(|r| match &r.actor {
                Participant::Enemy(enemy) => Some((r.id, enemy.hp)),
                _ => None,
            })
            .collect();
        for change in self.hp_changes.iter_mut().rev() {
            change.steps.retain(|step| {
                let fits = now.get(&step.row) == Some(&step.to);
                if fits {
                    now.insert(step.row, step.from);
                } else {
                    now.remove(&step.row);
                }
                fits
            });
        }
        self.hp_changes.retain(|change| !change.is_empty());
    }

    /// R243: a creature's HP had `step` of the change at `at` never happened: what each later
    /// change to it would have gone from and to, and the HP it would have now.
    #[allow(clippy::type_complexity)]
    fn without(
        &self,
        at: usize,
        step: &HpStep,
    ) -> (Vec<(usize, Option<u32>, Option<u32>)>, Option<u32>) {
        let later = || {
            (self.hp_changes.iter().enumerate().skip(at + 1)).filter_map(|(i, change)| {
                Some((i, change.steps.iter().find(|s| s.row == step.row)?))
            })
        };
        let max = match step.max {
            Some((from, _)) if later().all(|(_, s)| s.max.is_none()) => from,
            _ => (self.position.rows.iter())
                .find(|r| r.id == step.row)
                .and_then(|r| match &r.actor {
                    Participant::Enemy(enemy) => enemy.max_hp,
                    _ => None,
                }),
        };
        let mut hp = step.from;
        let mut moved = vec![];
        for (i, next) in later() {
            let from = hp;
            hp = next.again(from, max);
            moved.push((i, from, hp));
        }
        (moved, hp.map(|hp| hp.min(max.unwrap_or(hp))))
    }

    /// R243: a change now takes a creature from and to another HP, because an earlier one was
    /// undone. Its log entries say so: the amount, and whether the creature dropped.
    fn relog(&mut self, change: Uuid, row: Uuid, from: Option<u32>, to: Option<u32>) {
        let friend = (self.position.rows.iter())
            .find(|r| r.id == row)
            .is_some_and(|r| matches!(&r.actor, Participant::Enemy(e) if e.friend()));
        self.log.retain(|entry| {
            entry.change != Some(change)
                || !matches!(&entry.event, LogEvent::Down { who, .. } if who.id == row)
        });
        let (Some(from), Some(to)) = (from, to) else {
            return;
        };
        let Some(at) = self.log.iter().position(|entry| {
            entry.change == Some(change)
                && matches!(&entry.event,
                    LogEvent::Damage { to, .. } | LogEvent::Heal { to, .. } if to.id == row)
        }) else {
            return;
        };
        let entry = &mut self.log[at];
        let (LogEvent::Damage {
            by, to: who, what, ..
        }
        | LogEvent::Heal {
            by, to: who, what, ..
        }) = entry.event.clone()
        else {
            return;
        };
        let round = entry.round;
        let hurt = match &entry.event {
            LogEvent::Damage { .. } => to <= from,
            _ => to < from,
        };
        let amount = from.abs_diff(to);
        entry.event = if hurt {
            LogEvent::Damage {
                by: by.clone(),
                to: who.clone(),
                amount,
                what,
            }
        } else {
            LogEvent::Heal {
                by: by.clone(),
                to: who.clone(),
                amount,
                what,
                temp: false,
            }
        };
        if to == 0 && from > 0 && !friend {
            let down = LogEntry {
                round,
                change: Some(change),
                event: LogEvent::Down { who, by },
            };
            self.log.insert(at + 1, down);
        }
    }

    /// R173: take back one of the DM's HP changes: the creatures' HP, its fight log entries (so
    /// the recap and "Felled by" forget it), and the area it settled, which goes back to the
    /// queue unless it was plain damage with nothing to decide. The caller settles the offers.
    /// R243: it need not be the latest. What happened to a creature since is worked out again as
    /// if the change had never been made.
    pub(super) fn undo_hp(&mut self, cmd: &FightEdit, id: Uuid) -> Result<HpChange, Rejection> {
        // The change's ID already refuses a stale button, so a player's edit in between is fine.
        if self.id != cmd.encounter_id {
            return Err(Rejection::RevisionConflict);
        }
        let at = (self.hp_changes.iter())
            .position(|change| change.id == id)
            .ok_or(Rejection::RevisionConflict)?;
        let change = self.hp_changes[at].clone();
        let after: Vec<_> = (change.steps.iter())
            .map(|step| self.without(at, step))
            .collect();
        for (step, (moved, hp)) in change.steps.iter().zip(after) {
            let mut newer_max = false;
            for (i, from, to) in moved {
                let later = &mut self.hp_changes[i];
                let changed = later.id;
                for s in later.steps.iter_mut().filter(|s| s.row == step.row) {
                    (s.from, s.to) = (from, to);
                    if let (Some((from, _)), Some((max, _))) = (step.max, &mut s.max)
                        && !newer_max
                    {
                        *max = from;
                        newer_max = true;
                    }
                }
                self.relog(changed, step.row, from, to);
            }
            let Some(Participant::Enemy(enemy)) = self
                .position
                .rows
                .iter_mut()
                .find(|r| r.id == step.row)
                .map(|r| &mut r.actor)
            else {
                continue;
            };
            if let Some((from, to)) = step.max
                && enemy.max_hp == to
                && !newer_max
            {
                enemy.max_hp = from;
            }
            enemy.hp = hp;
            if let Some((from, to)) = &step.conditions
                && enemy.conditions == *to
            {
                enemy.conditions = from.clone();
            }
        }
        self.hp_changes.remove(at);
        self.log.retain(|entry| entry.change != Some(id));
        if let Some((area, rows)) = &change.area
            && let Some(at) = self.areas.iter().position(|a| a.request.id == *area)
        {
            let area = &mut self.areas[at];
            if area.dm && area.save.is_none() {
                self.areas.remove(at);
            } else {
                if let Some(results) = area.results.take() {
                    area.settled = results;
                }
                area.settled.retain(|s| !rows.contains(&s.row));
            }
        }
        self.revised();
        Ok(change)
    }

    /// Players may see a lair by name once its creature is revealed, or when it has none.
    fn lair_public(&self, lair: &Lair) -> bool {
        lair.owner.is_none_or(|owner| {
            self.position
                .rows
                .iter()
                .any(|r| r.id == owner && matches!(&r.actor, Participant::Enemy(e) if e.revealed))
        })
    }

    fn members(&self) -> BTreeSet<Uuid> {
        self.position.rows.iter().filter_map(Row::member).collect()
    }
    fn separate(&self, member: Uuid) -> Vec<u32> {
        self.position
            .rows
            .iter()
            .filter_map(|r| match r.actor {
                Participant::Companion {
                    member: m,
                    local_id,
                    ..
                } if m == member => Some(local_id),
                _ => None,
            })
            .collect()
    }
    /// The latest Next Turn, while nothing else has moved the turn.
    fn undoable_turn(&self) -> Option<&TurnUndo> {
        self.turn_undo.as_ref().filter(|undo| {
            self.running
                && self.position.current == Some(undo.to)
                && self.position.rows.iter().any(|r| r.id == undo.from)
        })
    }

    fn turn_snapshot(&self) -> Option<TurnUndo> {
        let from = self.position.current.filter(|_| self.running)?;
        let rows = &self.position.rows;
        Some(TurnUndo {
            from,
            to: from,
            round: self.position.round,
            actions: rows
                .iter()
                .filter(|r| r.foe().is_some())
                .map(|r| (r.id, r.actions.clone().without_history()))
                .collect(),
            timers: rows
                .iter()
                .filter_map(|r| match &r.actor {
                    Participant::Enemy(enemy) => Some(&enemy.timers),
                    _ => None,
                })
                .flatten()
                .map(|t| (t.id, t.remaining))
                .collect(),
            templates: vec![],
            waves: vec![],
            arrived: BTreeSet::new(),
        })
    }

    fn current(&self) -> Option<&Row> {
        self.position
            .rows
            .iter()
            .find(|r| Some(r.id) == self.position.current)
    }

    pub fn leave(&mut self, member: Uuid) -> Vec<(Uuid, Event)> {
        if !self.members().contains(&member)
            && !self
                .saves
                .values()
                .any(|s| s.position.rows.iter().any(|r| r.member() == Some(member)))
        {
            return vec![];
        }
        self.edit(
            member,
            "",
            false,
            &FightEdit {
                encounter_id: self.id,
                expected_revision: self.revision,
                edit: Edit::Leave,
            },
            &BTreeMap::new(),
        )
        .unwrap_or_default()
    }

    pub(super) fn check_revision(&self, cmd: &FightEdit) -> Result<(), Rejection> {
        if self.id != cmd.encounter_id || self.revision != cmd.expected_revision {
            return Err(Rejection::RevisionConflict);
        }
        Ok(())
    }

    pub(super) fn recorded_strike(
        &self,
        action: Uuid,
        strike: Uuid,
    ) -> Result<(Outcome, Option<Uuid>, Option<Uuid>), Rejection> {
        let (strike, recorded) = self
            .position
            .rows
            .iter()
            .find_map(|row| row.actions.strike(action, strike))
            .ok_or(Rejection::InvalidInput)?;
        let recipient = match recorded {
            Some(recipients) => recipients.get(&strike.id).copied(),
            None => strike
                .target
                .and_then(|id| self.position.rows.iter().find(|r| r.id == id)?.player()),
        };
        Ok((strike.outcome, recipient, strike.target))
    }

    pub(super) fn revised(&mut self) {
        self.revision += 1;
    }

    pub(super) fn review_strike(
        &mut self,
        action: Uuid,
        strike: Uuid,
        review: &StrikeReview,
    ) -> Result<(), Rejection> {
        for row in &mut self.position.rows {
            if row.actions.review(action, strike, review)? {
                self.revised();
                return Ok(());
            }
        }
        Err(Rejection::InvalidInput)
    }

    /// R105: a player settles their own save in a queued area. Returns the damage offer for
    /// their sheet, as `apply_area` does.
    pub(super) fn answer_save(
        &mut self,
        cmd: &FightEdit,
        member: Uuid,
        id: Uuid,
        outcome: &str,
        amount: u32,
    ) -> Result<Vec<AreaOffer>, Rejection> {
        // Players answer at once, so only the encounter must match, not the revision.
        if self.id != cmd.encounter_id {
            return Err(Rejection::RevisionConflict);
        }
        let row = player_row(&self.position.rows, member).ok_or(Rejection::InvalidInput)?;
        let area = self
            .areas
            .iter()
            .find(|a| a.request.id == id)
            .ok_or(Rejection::InvalidInput)?;
        if area.results.is_some() || area.settled.iter().any(|s| s.row == row) {
            return Err(Rejection::InvalidTransition);
        }
        if area.save.is_none()
            || !area.request.targets.contains(&row)
            || !matches!(outcome, "failed" | "succeeded")
            || amount > 100_000
        {
            return Err(Rejection::InvalidInput);
        }
        let result = AreaResult {
            row,
            amount,
            save: Some(outcome.to_string()),
        };
        // The player's own answer isn't the DM's to undo; their sheet has its own Undo.
        Ok(self.settle(id, &[result])?.1)
    }

    /// Record the DM's decision on a queued area and lower each enemy's HP. Returns the players
    /// to send damage offers to. An offer's source names the spell,
    /// its damage type and the player's save, such as "Fireball (area, fire, saved)".
    pub(super) fn apply_area(
        &mut self,
        cmd: &FightEdit,
        id: Uuid,
        results: &[AreaResult],
    ) -> Result<(HpChange, Vec<AreaOffer>), Rejection> {
        self.check_revision(cmd)?;
        let area = self
            .areas
            .iter()
            .find(|a| a.request.id == id)
            .ok_or(Rejection::InvalidInput)?;
        if area.results.is_some() {
            return Err(Rejection::InvalidTransition);
        }
        let unique: BTreeSet<Uuid> = results.iter().map(|r| r.row).collect();
        // The caster never sees hidden enemies, so the DM may add any that the area caught.
        let hidden = |row: Uuid| {
            self.position.rows.iter().any(|r| {
                r.id == row && matches!(&r.actor, Participant::Enemy(enemy) if !enemy.revealed)
            })
        };
        if results.is_empty()
            || unique.len() != results.len()
            || results.iter().any(|r| {
                !(area.request.targets.contains(&r.row) || hidden(r.row))
                    || area.settled.iter().any(|s| s.row == r.row)
                    || r.amount > 100_000
                    || r.save
                        .as_deref()
                        .is_some_and(|s| !matches!(s, "failed" | "succeeded" | "table"))
            })
        {
            return Err(Rejection::InvalidInput);
        }
        self.settle(id, results)
    }

    /// Settle these targets. Returns the HP change, for the caller to keep for Undo, and the
    /// offers to send.
    fn settle(
        &mut self,
        id: Uuid,
        results: &[AreaResult],
    ) -> Result<(HpChange, Vec<AreaOffer>), Rejection> {
        let area = self
            .areas
            .iter()
            .find(|a| a.request.id == id)
            .ok_or(Rejection::InvalidInput)?;
        // The offer's source on the player's sheet: an area from the map, or a spell aimed
        // from the sheet.
        let how = if area.dm {
            None
        } else if area.request.template.is_nil() {
            Some("spell")
        } else {
            Some("area")
        };
        // R112: two types read "fire + radiant".
        let damage_type = match (&area.damage_type, &area.extra) {
            (Some(first), Some(extra)) => Some(format!("{first} + {}", extra.damage_type)),
            (None, Some(extra)) => Some(extra.damage_type.clone()),
            (first, None) => first.clone(),
        };
        let spell_name = area.spell.clone();
        let source = |save: Option<&str>| {
            let mut parts: Vec<String> = how.map(String::from).into_iter().collect();
            parts.extend(damage_type.clone());
            match save {
                Some("succeeded") => parts.push("saved".into()),
                Some("failed") if area.save.is_some() => parts.push("failed save".into()),
                _ => {}
            }
            if parts.is_empty() {
                spell_name.clone()
            } else {
                format!("{} ({})", spell_name, parts.join(", "))
            }
        };
        let mut offers = Vec::new();
        let cast_by = if area.dm {
            area.by
        } else {
            player_row(&self.position.rows, area.member)
        };
        let caster = cast_by.and_then(|row| named(&self.position.rows, row));
        // R169: "by" on the DM's own areas starts as whoever's turn it is, so another player is
        // only blamed for an area their own sheet sent.
        let from = caster
            .as_ref()
            .filter(|by| !area.dm || by.enemy)
            .and_then(|by| spoken(&self.position.rows, by.id));
        let caster_known = cast_by.is_some_and(|by| shown_foe(&self.position.rows, by));
        // R200: each type's part of what the player takes. The DM may have typed another total,
        // so two types only split when the total is what the roll or its half adds up to.
        let parts: Vec<(u32, String)> = [
            area.damage_type
                .clone()
                .map(|kind| (area.request.amount, kind)),
            area.extra
                .clone()
                .map(|extra| (extra.amount, extra.damage_type)),
        ]
        .into_iter()
        .flatten()
        .collect();
        let shares = |total: u32| -> Vec<DamageShare> {
            let split = |cut: u32| parts.iter().map(|part| part.0 / cut).sum::<u32>() == total;
            let cut = [1, 2].into_iter().find(|cut| split(*cut));
            parts
                .iter()
                .map(|(amount, kind)| DamageShare {
                    damage_type: kind.clone(),
                    amount: if parts.len() == 1 {
                        Some(total)
                    } else {
                        cut.map(|cut| amount / cut)
                    },
                })
                .collect()
        };
        let what = Some(area.spell.clone());
        let round = self.position.round;
        let mut change = HpChange::new(Uuid::new_v4(), what.clone());
        change.area = Some((id, results.iter().map(|r| r.row).collect()));
        for result in results {
            let target = named(&self.position.rows, result.row);
            let Some(row) = self.position.rows.iter_mut().find(|r| r.id == result.row) else {
                continue;
            };
            let mut lost = 0;
            let mut downed = false;
            match &mut row.actor {
                Participant::Enemy(enemy) => {
                    let was = enemy.clone();
                    if let Some(before) = enemy.hp {
                        enemy.hurt(result.amount);
                        lost = before.min(result.amount);
                        downed = lost > 0 && enemy.hp == Some(0) && !enemy.friend();
                    } else if enemy.guest.is_some() {
                        // They keep their own HP; the log still knows.
                        lost = result.amount;
                    }
                    let dealt = Some(result.amount.into());
                    change
                        .steps
                        .extend(hp_step(result.row, &was, enemy, lost, dealt));
                }
                Participant::Player { member, .. } if result.amount > 0 => {
                    let from = from.clone().filter(|_| cast_by != Some(result.row));
                    offers.push(AreaOffer {
                        member: *member,
                        amount: result.amount,
                        source: source(result.save.as_deref()),
                        credit: Credit {
                            by: cast_by.filter(|_| from.is_some() && caster_known),
                            from,
                            types: shares(result.amount),
                            ..Credit::default()
                        },
                    });
                    lost = result.amount;
                }
                // Companions and zero damage are settled at the table.
                _ => {}
            }
            if let Some(to) = target.filter(|_| lost > 0) {
                push_change(
                    &mut self.log,
                    round,
                    Some(change.id),
                    LogEvent::Damage {
                        by: caster.clone(),
                        to: to.clone(),
                        amount: lost,
                        what: what.clone(),
                    },
                );
                if downed {
                    push_change(
                        &mut self.log,
                        round,
                        Some(change.id),
                        LogEvent::Down {
                            who: to,
                            by: caster.clone(),
                        },
                    );
                }
            }
        }
        let area = self
            .areas
            .iter_mut()
            .find(|a| a.request.id == id)
            .expect("found above");
        area.settled.extend(results.iter().cloned());
        if area
            .request
            .targets
            .iter()
            .all(|t| area.settled.iter().any(|s| s.row == *t))
        {
            area.results = Some(std::mem::take(&mut area.settled));
        }
        let resolved: Vec<usize> = self
            .areas
            .iter()
            .enumerate()
            .filter(|(_, a)| a.results.is_some())
            .map(|(i, _)| i)
            .collect();
        if resolved.len() > KEEP_RESOLVED_AREAS {
            let drop: BTreeSet<usize> = resolved[..resolved.len() - KEEP_RESOLVED_AREAS]
                .iter()
                .copied()
                .collect();
            let mut index = 0;
            self.areas.retain(|_| {
                let keep = !drop.contains(&index);
                index += 1;
                keep
            });
        }
        self.revised();
        Ok((change, offers))
    }

    /// Log damage the DM sent a player for a recorded monster strike.
    pub(super) fn log_strike_damage(
        &mut self,
        action: Uuid,
        strike: Uuid,
        amount: u32,
        change: Uuid,
    ) {
        let Some((source, target)) = self.position.rows.iter().find_map(|row| {
            let (strike, _) = row.actions.strike(action, strike)?;
            Some((row.id, strike.target))
        }) else {
            return;
        };
        let rows = &self.position.rows;
        let what = rows
            .iter()
            .find(|r| r.id == source)
            .and_then(|r| r.actions.action_name(action));
        let (Some(by), Some(to)) = (
            named(rows, source),
            target.and_then(|t| {
                named(rows, t).or_else(|| player_row(rows, t).and_then(|r| named(rows, r)))
            }),
        ) else {
            return;
        };
        push_change(
            &mut self.log,
            self.position.round,
            Some(change),
            LogEvent::Damage {
                by: Some(by),
                to,
                amount,
                what,
            },
        );
    }

    /// What a recorded strike's damage says on the player's sheet (R169), before the amount:
    /// "The Giggling goblin's Scimitar hits you". A hidden attacker keeps its weapon hidden too.
    pub(super) fn strike_words(&self, action: Uuid, strike: Uuid) -> Option<String> {
        let rows = &self.position.rows;
        let (row, strike) = rows
            .iter()
            .find_map(|row| Some((row, row.actions.strike(action, strike)?.0)))?;
        let mut who = spoken(rows, row.id)?;
        if let Some(first) = who.get(..1) {
            who.replace_range(..1, &first.to_uppercase());
        }
        let weapon = row
            .foe()
            .filter(|enemy| enemy.revealed)
            .and_then(|enemy| row.actions.strike_name(enemy.template.as_deref(), strike));
        Some(match weapon {
            // "Claws hit you", "Bite hits you".
            Some(weapon) if weapon.ends_with('s') && !weapon.ends_with("ss") => {
                format!("{who}'s {weapon} hit you")
            }
            Some(weapon) => format!("{who}'s {weapon} hits you"),
            None => format!("{who} hits you"),
        })
    }

    /// Everything a recorded strike's damage says on the player's sheet: the words, who to
    /// answer, and the damage types its stat block prints (R200).
    pub(super) fn strike_credit(&self, action: Uuid, strike: Uuid, amount: u32) -> Credit {
        let rows = &self.position.rows;
        let Some((row, struck)) = rows
            .iter()
            .find_map(|row| Some((row, row.actions.strike(action, strike)?.0)))
        else {
            return Credit::default();
        };
        let (types, melee) = row.actions.strike_damage(
            row.foe().and_then(|enemy| enemy.template.as_deref()),
            struck,
        );
        let only = types.len() == 1;
        Credit {
            hit: self.strike_words(action, strike),
            by: Some(row.id).filter(|by| shown_foe(rows, *by)),
            melee,
            types: types
                .into_iter()
                .map(|damage_type| DamageShare {
                    damage_type,
                    amount: only.then_some(amount),
                })
                .collect(),
            ..Credit::default()
        }
    }

    /// Who damage the DM typed for a player came from (R169): the enemy or lair whose turn it
    /// is, as in the fight log. Nobody on a player's turn, or while the enemy is hidden.
    pub(super) fn typed_damage_from(&self, recipient: Uuid) -> Credit {
        let Some(by) = self.typed_damage_source(recipient) else {
            return Credit::default();
        };
        let could = self
            .position
            .rows
            .iter()
            .find(|row| row.id == by.id)
            .and_then(|row| Some((row, row.foe()?.template.as_deref())))
            .map_or(vec![], |(row, block)| row.actions.possible_types(block));
        // R220: one of a group, and nobody said which, so there is no one row to answer.
        if let Some(stem) = by.group {
            return Credit {
                from: Some(one_of(&stem)),
                could,
                ..Credit::default()
            };
        }
        Credit {
            from: spoken(&self.position.rows, by.id),
            by: Some(by.id).filter(|by| shown_foe(&self.position.rows, *by)),
            could,
            ..Credit::default()
        }
    }

    fn typed_damage_source(&self, recipient: Uuid) -> Option<Named> {
        let rows = &self.position.rows;
        let to = player_row(rows, recipient).filter(|_| self.running)?;
        let by = turn_source(rows, self.position.current, to, false)?;
        let row = rows.iter().find(|r| r.id == by.id)?;
        let known = match &row.actor {
            Participant::Enemy(enemy) => enemy.guest.is_none() && enemy.revealed,
            Participant::Lair(lair) => self.lair_public(lair),
            _ => false,
        };
        Some(by).filter(|_| known)
    }

    /// Log healing a member offered another member, while the fight runs (R94). A player's
    /// healing is theirs; the DM's goes to whoever's turn it is.
    /// Damage or healing the DM gives a linked token on the map (R95). An enemy becomes the
    /// same HP edit as the dashboard's quick damage, at the current revision, so the fight log
    /// credits whoever's turn it is. A player becomes an offer to their sheet.
    pub fn map_hp(&self, row: Uuid, healing: bool, amount: u32) -> Result<MapHp, Rejection> {
        if !(1..=100_000).contains(&amount) {
            return Err(Rejection::InvalidInput);
        }
        if let Some((_, member, local, _)) = self.shared_companions().find(|(id, ..)| *id == row) {
            return Ok(MapHp::Companion(member, local));
        }
        let found = self
            .position
            .rows
            .iter()
            .find(|r| r.id == row)
            .ok_or(Rejection::InvalidInput)?;
        match &found.actor {
            Participant::Enemy(enemy) => {
                let hp = enemy.hp.ok_or(Rejection::InvalidInput)?;
                let mut next = enemy.clone();
                if healing {
                    let max = enemy.max_hp.unwrap_or(u32::MAX);
                    next.hp = Some(hp.saturating_add(amount).min(max));
                } else {
                    next.hurt(amount);
                }
                Ok(MapHp::Enemy(FightEdit {
                    encounter_id: self.id,
                    expected_revision: self.revision,
                    edit: Edit::Enemy {
                        id: Some(row),
                        score: found.score,
                        enemy: next,
                        source: None,
                        dealt: Some(i64::from(amount) * if healing { -1 } else { 1 }),
                    },
                }))
            }
            Participant::Player { member, .. } => Ok(MapHp::Player(*member)),
            Participant::Companion {
                member, local_id, ..
            } => Ok(MapHp::Companion(*member, *local_id)),
            Participant::Lair(_) => Err(Rejection::InvalidInput),
        }
    }

    /// An edit against the fight as it stands now.
    pub(super) fn edit_now(&self, edit: Edit) -> FightEdit {
        FightEdit {
            encounter_id: self.id,
            expected_revision: self.revision,
            edit,
        }
    }

    /// R165: one amount for creatures boxed on the map, as a Damage several request. Rows that
    /// can't take damage here (companions, lairs, creatures without tracked HP) refuse it.
    /// Credited like `map_hp`, to whoever's turn it is, unless they are one of the targets.
    pub fn map_hits(&self, hits: &[AreaResult]) -> Result<DamageRequest, Rejection> {
        let rows = &self.position.rows;
        let hittable = |hit: &AreaResult| {
            rows.iter()
                .find(|r| r.id == hit.row)
                .is_some_and(|r| match &r.actor {
                    Participant::Enemy(enemy) => enemy.hp.is_some(),
                    Participant::Player { .. } => true,
                    Participant::Companion { .. } | Participant::Lair(_) => false,
                })
        };
        let most = hits.iter().map(|hit| hit.amount).max().unwrap_or(0);
        if most == 0 || !hits.iter().all(hittable) {
            return Err(Rejection::InvalidInput);
        }
        Ok(DamageRequest {
            id: Uuid::new_v4(),
            label: "Area damage".into(),
            amount: most,
            targets: hits.iter().map(|hit| hit.row).collect(),
            damage_type: None,
            extra: None,
            save: None,
            by: self
                .position
                .current
                .filter(|id| self.running && !hits.iter().any(|hit| hit.row == *id)),
            nonmagical: false,
        })
    }

    /// Damage the DM sends a player outside an attack, such as from the map (R95), credited
    /// to whoever's turn it is unless it is the player's own.
    pub(super) fn log_damage_offer(
        &mut self,
        recipient: Uuid,
        amount: u32,
        source: &str,
        change: Uuid,
    ) {
        if !self.running {
            return;
        }
        let rows = &self.position.rows;
        let Some(to) = player_row(rows, recipient).and_then(|r| named(rows, r)) else {
            return;
        };
        let by = turn_source(rows, self.position.current, to.id, false);
        // "DM" says nothing the recap doesn't; a named source such as a trap is kept.
        let what = Some(source.trim().to_string()).filter(|s| !s.is_empty() && s != "DM");
        push_change(
            &mut self.log,
            self.position.round,
            Some(change),
            LogEvent::Damage {
                by,
                to,
                amount,
                what,
            },
        );
    }

    /// One of a member's companions in this fight, by its card (R274).
    pub(super) fn companion(&self, member: Uuid, local: u32) -> Option<Ally> {
        let row = self.companion_spot(member, local)?;
        let name = self
            .shared_companions()
            .find(|(id, ..)| *id == row)
            .map(|(.., name)| name.to_owned())
            .or_else(|| named(&self.position.rows, row).map(|named| named.name))?;
        Some(Ally { row, name })
    }

    /// HP the DM sends a companion (R274), in the fight log under its own name. Gives who damage
    /// came from, as its owner may read it.
    pub(super) fn log_companion_offer(
        &mut self,
        member: Uuid,
        companion: &Ally,
        kind: HpKind,
        amount: u32,
        source: &str,
        change: Uuid,
    ) -> Option<String> {
        if !self.running {
            return None;
        }
        let rows = &self.position.rows;
        let healing = kind != HpKind::Damage;
        // One that shares its owner's turn is hurt on "its own" turn then.
        let turn = if rows.iter().any(|row| row.id == companion.row) {
            companion.row
        } else {
            player_row(rows, member)?
        };
        let by = turn_source(rows, self.position.current, turn, healing);
        let from = by.as_ref().filter(|by| by.enemy && !healing);
        let from = from.and_then(|by| match &by.group {
            Some(stem) => Some(one_of(stem)),
            None => spoken(rows, by.id),
        });
        let to = Named {
            id: companion.row,
            name: companion.name.clone(),
            alias: None,
            enemy: false,
            // Without its owner, so the recap doesn't count this as the player's own.
            member: None,
            group: None,
        };
        let what = Some(source.trim().to_string()).filter(|s| !s.is_empty() && s != "DM");
        let event = if healing {
            LogEvent::Heal {
                by,
                to,
                amount,
                what,
                temp: kind == HpKind::TemporaryHp,
            }
        } else {
            LogEvent::Damage {
                by,
                to,
                amount,
                what,
            }
        };
        push_change(&mut self.log, self.position.round, Some(change), event);
        from
    }

    /// What an offer really did to a player's HP, once their sheet has counted resistance and
    /// the HP they had. Until then the log holds what was sent.
    pub(super) fn log_took(&mut self, member: Uuid, offer: Uuid, took: u32) {
        let found = (self.hp_changes.iter())
            .find_map(|change| Some((change, change.sent.iter().find(|s| s.offer == offer)?)));
        let change = found.map_or(offer, |(change, _)| change.id);
        // A companion's entry names no member (R274).
        let member = Some(member).filter(|_| found.is_none_or(|(_, s)| s.companion.is_none()));
        for entry in &mut self.log {
            if let LogEvent::Damage { to, amount, .. } | LogEvent::Heal { to, amount, .. } =
                &mut entry.event
                && entry.change == Some(change)
                && to.member == member
                && *amount != took
            {
                *amount = took;
                self.revision += 1;
            }
        }
    }

    /// Healing or temporary HP one player sends another (R94, R101).
    pub(super) fn log_heal_offer(
        &mut self,
        sender: Uuid,
        recipient: Uuid,
        amount: u32,
        source: &str,
        temp: bool,
        change: Uuid,
    ) {
        if !self.running {
            return;
        }
        let rows = &self.position.rows;
        let Some(to) = player_row(rows, recipient).and_then(|r| named(rows, r)) else {
            return;
        };
        let by = match player_row(rows, sender) {
            Some(row) => named(rows, row),
            None => turn_source(rows, self.position.current, to.id, true),
        };
        let what = Some(source.trim().to_string()).filter(|s| !s.is_empty());
        push_change(
            &mut self.log,
            self.position.round,
            Some(change),
            LogEvent::Heal {
                by,
                to,
                amount,
                what,
                temp,
            },
        );
    }

    /// IDs of the templates on the map.
    pub(super) fn template_ids(&self) -> BTreeSet<Uuid> {
        self.templates.iter().map(|t| t.template.id).collect()
    }

    /// False for an enemy the DM has not revealed. Players never learn such a row is in an area.
    pub(super) fn shown_to_players(&self, id: Uuid) -> bool {
        self.position.rows.iter().any(|row| {
            row.id == id && !matches!(&row.actor, Participant::Enemy(enemy) if !enemy.revealed)
        }) || self.shared_companions().any(|(map_id, ..)| map_id == id)
    }

    pub(super) fn running(&self) -> bool {
        self.running
    }

    /// The edit for the ones among `rows` that players see now for the first time (R265).
    pub(super) fn seen(&self, rows: &[Uuid]) -> Option<FightEdit> {
        let ids: Vec<Uuid> = (self.position.rows.iter())
            .filter(|r| rows.contains(&r.id) && r.foe().is_some_and(Enemy::unseen))
            .map(|r| r.id)
            .collect();
        (!ids.is_empty()).then(|| self.edit_now(Edit::Seen { ids }))
    }

    /// The edit for an enemy shown or hidden on the map (R267).
    pub(super) fn map_reveal(&self, id: Uuid, revealed: bool) -> FightEdit {
        self.edit_now(Edit::Reveal {
            id,
            revealed,
            when_seen: false,
        })
    }

    /// True for an enemy row in the current order (R109 map spots).
    pub(super) fn has_enemy(&self, id: Uuid) -> bool {
        self.position
            .rows
            .iter()
            .any(|r| r.id == id && r.foe().is_some())
    }

    pub(super) fn has_row(&self, id: Uuid) -> bool {
        self.position.rows.iter().any(|row| row.id == id)
            || self.shared_companions().any(|(map_id, ..)| map_id == id)
    }

    /// Companions that act on their owner's turn: (map ID, owner member, local ID, name).
    fn shared_companions(&self) -> impl Iterator<Item = (Uuid, Uuid, u32, &str)> {
        self.position.rows.iter().flat_map(|row| {
            let (member, companions) = match &row.actor {
                Participant::Player {
                    member, companions, ..
                } => (Some(*member), companions.as_slice()),
                _ => (None, &[][..]),
            };
            companions
                .iter()
                .filter(|c| c.initiative.is_none())
                .filter_map(move |c| {
                    Some((
                        companion_map_id(row.id, c.local_id),
                        member?,
                        c.local_id,
                        c.name.as_str(),
                    ))
                })
        })
    }

    /// The row or map ID a companion is drawn at.
    fn companion_spot(&self, member: Uuid, local: u32) -> Option<Uuid> {
        self.position
            .rows
            .iter()
            .find(|r| {
                matches!(&r.actor, Participant::Companion { member: m, local_id, .. }
                    if *m == member && *local_id == local)
            })
            .map(|r| r.id)
            .or_else(|| {
                self.shared_companions()
                    .find(|(_, m, l, _)| *m == member && *l == local)
                    .map(|(id, ..)| id)
            })
    }

    pub fn edit(
        &mut self,
        actor: Uuid,
        name: &str,
        dm: bool,
        cmd: &FightEdit,
        players: &BTreeMap<Uuid, String>,
    ) -> Result<Vec<(Uuid, Event)>, Rejection> {
        // A cast is logged against whatever revision the room is at (see below).
        let only_log = matches!(
            cmd.edit,
            Edit::Cast { .. }
                | Edit::LogHp { .. }
                | Edit::NoteAbility { .. }
                | Edit::DropNote { .. }
        );
        if only_log {
            if self.id != cmd.encounter_id {
                return Err(Rejection::RevisionConflict);
            }
        } else {
            self.check_revision(cmd)?;
        }
        if dm
            == matches!(
                cmd.edit,
                Edit::Submit { .. }
                    | Edit::Leave
                    | Edit::EndTurn { .. }
                    | Edit::PlaceTemplate { .. }
                    | Edit::ClearTemplate { .. }
                    | Edit::ConfirmTemplate { .. }
                    | Edit::SendArea { .. }
                    | Edit::SendSpell { .. }
                    | Edit::MarkEnemy { .. }
                    | Edit::AnswerCall { .. }
                    | Edit::Cast { .. }
                    | Edit::LogHp { .. }
                    | Edit::AnswerSave { .. }
            )
        {
            return Err(Rejection::Forbidden);
        }
        let before = self.members();
        let old_separate = self.separate(actor);
        let was_running = self.running;
        let previous = self.current().cloned();
        let order: Vec<Uuid> = self.position.rows.iter().map(|r| r.id).collect();
        // R220: who shares a turn with whom, before the edit.
        let shared: BTreeMap<Uuid, BTreeSet<Uuid>> = (order.iter())
            .map(|id| (*id, acting(&self.position.rows, Some(*id))))
            .filter(|(_, group)| group.len() > 1)
            .collect();
        // Rows whose turns were skipped between the old and the new current row.
        let mut passed: Vec<Uuid> = vec![];
        // R193: how the board stood, in case this ends a turn the DM wants back.
        let stepping = matches!(cmd.edit, Edit::Next | Edit::EndTurn { .. });
        let mut before_turn = stepping.then(|| self.turn_snapshot()).flatten();
        let mut undoing = false;
        // R220: everyone whose turn this was.
        let had_turn = match &self.round_end {
            // Its round is over and new rolls have changed the order since (R239).
            Some(end) => end.acted.clone(),
            None => acting(&self.position.rows, self.position.current),
        };
        let mut phase = Phase::Position;
        let mut wrap = false;
        let mut seconds = 0;
        let mut rounds = 0;
        let seated: Vec<Benched> = self
            .position
            .rows
            .iter()
            .filter_map(|r| {
                Some(Benched {
                    id: r.id,
                    enemy: r.guest()?.clone(),
                })
            })
            .collect();
        // R173: an HP change to one creature is something the DM can undo.
        let change = Uuid::new_v4();
        let touched = match &cmd.edit {
            Edit::Enemy { id, .. } | Edit::Guest { id, .. } => *id,
            _ => None,
        };
        let creature = |rows: &[Row]| {
            rows.iter()
                .find(|r| Some(r.id) == touched)
                .and_then(|r| match &r.actor {
                    Participant::Enemy(enemy) => Some(enemy.clone()),
                    _ => None,
                })
        };
        let was = creature(&self.position.rows);
        let rows = &mut self.position.rows;
        match &cmd.edit {
            Edit::Submit { score, companions } => {
                if !valid_companions(companions) {
                    return Err(Rejection::InvalidInput);
                }
                // Reuse row IDs across resubmission, including an active companion.
                let mut submitted = vec![(
                    None,
                    *score,
                    Participant::Player {
                        member: actor,
                        name: name.into(),
                        companions: companions.clone(),
                    },
                )];
                for c in companions {
                    if let Some(score) = c.initiative {
                        submitted.push((
                            Some(c.local_id),
                            score,
                            Participant::Companion {
                                member: actor,
                                local_id: c.local_id,
                                name: c.name.clone(),
                            },
                        ));
                    }
                }
                let mut retained = BTreeSet::new();
                for (local, score, participant) in submitted {
                    let row = rows.iter_mut().find(|r| {
                        r.member() == Some(actor)
                            && match r.actor {
                                Participant::Player { .. } => local.is_none(),
                                Participant::Companion { local_id, .. } => local == Some(local_id),
                                _ => false,
                            }
                    });
                    if let Some(row) = row {
                        row.score = score;
                        row.actor = participant;
                        retained.insert(row.id);
                    } else {
                        let id = Uuid::new_v4();
                        rows.push(Row {
                            id,
                            score,
                            actor: participant,
                            actions: Actions::default(),
                        });
                        retained.insert(id);
                    }
                }
                rows.retain(|r| r.member() != Some(actor) || retained.contains(&r.id));
                if let Some(due) = &mut self.rolling {
                    due.retain(|id| !retained.contains(id));
                }
            }
            Edit::Leave => {
                rows.retain(|r| r.member() != Some(actor));
                for SavedFight { position: save, .. } in self.saves.values_mut() {
                    save.rows.retain(|r| r.member() != Some(actor));
                    if !save.rows.iter().any(|r| Some(r.id) == save.current) {
                        save.current = None;
                    }
                }
            }
            Edit::PlaceTemplate { template } => {
                let anchored = template.anchor.is_none_or(|local| {
                    rows.iter().any(|r| match &r.actor {
                        Participant::Player {
                            member, companions, ..
                        } => *member == actor && companions.iter().any(|c| c.local_id == local),
                        _ => false,
                    })
                });
                if !valid_template(template)
                    || !anchored
                    || !rows.iter().any(|r| r.player() == Some(actor))
                    || template
                        .aim
                        .is_some_and(|aim| !rows.iter().any(|r| r.id == aim))
                {
                    return Err(Rejection::InvalidInput);
                }
                self.templates.retain(|t| t.template.id != template.id);
                let mine = self.templates.iter().filter(|t| t.member == actor).count();
                if mine >= MAX_TEMPLATES
                    && let Some(oldest) = self.templates.iter().position(|t| t.member == actor)
                {
                    self.templates.remove(oldest);
                }
                self.templates.push(PlacedTemplate {
                    member: actor,
                    template: template.clone(),
                    confirmed: None,
                });
            }
            Edit::SendArea { request } => {
                let unique: BTreeSet<Uuid> = request.targets.iter().copied().collect();
                if request.targets.is_empty()
                    || unique.len() != request.targets.len()
                    || request.targets.len() > MAX_TEMPLATE_TARGETS
                    || request.amount > 100_000
                    || !request
                        .targets
                        .iter()
                        .all(|t| rows.iter().any(|r| r.id == *t))
                    || self.areas.iter().any(|a| a.request.id == request.id)
                {
                    return Err(Rejection::InvalidInput);
                }
                let placed = self
                    .templates
                    .iter_mut()
                    .find(|t| t.member == actor && t.template.id == request.template)
                    .ok_or(Rejection::InvalidInput)?;
                if placed.template.damage.is_none()
                    || request.extra_amount.is_some_and(|extra| {
                        extra > 100_000 || placed.template.extra_damage.is_none()
                    })
                {
                    return Err(Rejection::InvalidInput);
                }
                // An older sheet that sends only the first part still queues it.
                let extra = request
                    .extra_amount
                    .zip(placed.template.extra_damage_type.clone())
                    .map(|(amount, damage_type)| DamagePart {
                        amount,
                        damage_type,
                    });
                placed.confirmed = Some(request.targets.clone());
                self.areas.push(QueuedArea {
                    member: actor,
                    spell: placed.template.spell.clone(),
                    request: request.clone(),
                    damage_type: placed.template.damage_type.clone(),
                    extra,
                    save: placed.template.save.clone(),
                    round: self.position.round,
                    results: None,
                    by: None,
                    dm: false,
                    nonmagical: false,
                    settled: Vec::new(),
                });
            }
            Edit::SendSpell { request } => {
                let unique: BTreeSet<Uuid> = request.targets.iter().copied().collect();
                if request.targets.is_empty()
                    || unique.len() != request.targets.len()
                    || request.targets.len() > MAX_TEMPLATE_TARGETS
                    || request.amount > 100_000
                    || !label(&request.spell)
                    || request.spell.chars().count() > 80
                    || request
                        .damage_type
                        .as_deref()
                        .is_some_and(|kind| !damage_kind(kind))
                    || !valid_part(request.extra.as_ref(), request.damage_type.as_deref())
                    || request.save.as_ref().is_some_and(|save| {
                        !ABILITY_NAMES.contains(&save.ability.as_str())
                            || !(1..=40).contains(&save.dc)
                    })
                    || !rows.iter().any(|r| r.player() == Some(actor))
                    || !request
                        .targets
                        .iter()
                        .all(|t| rows.iter().any(|r| r.id == *t))
                    || self.areas.iter().any(|a| a.request.id == request.id)
                {
                    return Err(Rejection::InvalidInput);
                }
                self.areas.push(QueuedArea {
                    member: actor,
                    spell: request.spell.clone(),
                    request: AreaRequest {
                        id: request.id,
                        template: Uuid::nil(),
                        amount: request.amount,
                        targets: request.targets.clone(),
                        extra_amount: None,
                    },
                    damage_type: request.damage_type.clone(),
                    extra: request.extra.clone(),
                    save: request.save.clone(),
                    round: self.position.round,
                    results: None,
                    by: None,
                    dm: false,
                    nonmagical: false,
                    settled: Vec::new(),
                });
            }
            Edit::MarkEnemy { target, mark } => {
                let anchor = rows
                    .iter()
                    .find(|r| r.player() == Some(actor))
                    .map(|r| r.id)
                    .filter(|_| self.running)
                    .ok_or(Rejection::InvalidInput)?;
                let enemy = rows
                    .iter_mut()
                    .find(|r| r.id == *target && r.guest().is_none())
                    .and_then(|r| match &mut r.actor {
                        Participant::Enemy(enemy) if enemy.revealed => Some(enemy),
                        _ => None,
                    })
                    .ok_or(Rejection::InvalidInput)?;
                // It doesn't add up: a second hit only starts the time again.
                enemy
                    .timers
                    .retain(|t| !(t.fades && t.anchor == Some(anchor) && t.name == mark.label()));
                if enemy.timers.len() >= MAX_TIMERS {
                    return Err(Rejection::InvalidInput);
                }
                enemy.timers.push(ConditionTimer {
                    id: Uuid::new_v4(),
                    name: mark.label().into(),
                    remaining: 1,
                    ends: TurnEdge::Start,
                    anchor: Some(anchor),
                    fades: true,
                });
            }
            Edit::QueueDamage { request } => {
                let unique: BTreeSet<Uuid> = request.targets.iter().copied().collect();
                if request.targets.is_empty()
                    || unique.len() != request.targets.len()
                    || request.targets.len() > MAX_TEMPLATE_TARGETS
                    || request.amount > 100_000
                    || !label(&request.label)
                    || request.label.chars().count() > 80
                    || request
                        .damage_type
                        .as_deref()
                        .is_some_and(|kind| !damage_kind(kind))
                    || !valid_part(request.extra.as_ref(), request.damage_type.as_deref())
                    || request.save.as_ref().is_some_and(|save| {
                        !ABILITY_NAMES.contains(&save.ability.as_str())
                            || !(1..=40).contains(&save.dc)
                    })
                    || request
                        .by
                        .is_some_and(|by| !rows.iter().any(|r| r.id == by))
                    || !request
                        .targets
                        .iter()
                        .all(|t| rows.iter().any(|r| r.id == *t))
                    || self.areas.iter().any(|a| a.request.id == request.id)
                {
                    return Err(Rejection::InvalidInput);
                }
                self.areas.push(QueuedArea {
                    member: actor,
                    spell: request.label.trim().to_string(),
                    request: AreaRequest {
                        id: request.id,
                        template: Uuid::nil(),
                        amount: request.amount,
                        targets: request.targets.clone(),
                        extra_amount: None,
                    },
                    damage_type: request.damage_type.clone(),
                    extra: request.extra.clone(),
                    save: request.save.clone(),
                    round: self.position.round,
                    results: None,
                    by: request.by,
                    dm: true,
                    nonmagical: request.nonmagical,
                    settled: Vec::new(),
                });
            }
            Edit::QueueZone {
                id,
                template,
                targets,
                amount,
                extra_amount,
            } => {
                let unique: BTreeSet<Uuid> = targets.iter().copied().collect();
                let placed = self
                    .templates
                    .iter()
                    .find(|t| t.template.id == *template)
                    .ok_or(Rejection::InvalidInput)?;
                if targets.is_empty()
                    || unique.len() != targets.len()
                    || targets.len() > MAX_TEMPLATE_TARGETS
                    || *amount > 100_000
                    || placed.template.damage.is_none()
                    || extra_amount.is_some_and(|extra| {
                        extra > 100_000 || placed.template.extra_damage.is_none()
                    })
                    || !targets.iter().all(|t| rows.iter().any(|r| r.id == *t))
                    || self.areas.iter().any(|a| a.request.id == *id)
                {
                    return Err(Rejection::InvalidInput);
                }
                self.areas.push(QueuedArea {
                    member: placed.member,
                    spell: placed.template.spell.clone(),
                    request: AreaRequest {
                        id: *id,
                        template: *template,
                        amount: *amount,
                        targets: targets.clone(),
                        extra_amount: *extra_amount,
                    },
                    damage_type: placed.template.damage_type.clone(),
                    extra: extra_amount
                        .zip(placed.template.extra_damage_type.clone())
                        .map(|(amount, damage_type)| DamagePart {
                            amount,
                            damage_type,
                        }),
                    save: placed.template.save.clone(),
                    round: self.position.round,
                    results: None,
                    by: None,
                    dm: false,
                    nonmagical: false,
                    settled: Vec::new(),
                });
            }
            Edit::CallReaction { call } if self.running => {
                let unique: BTreeSet<Uuid> = call.recipients.iter().copied().collect();
                let members: BTreeSet<Uuid> = rows.iter().filter_map(Row::player).collect();
                if call.recipients.is_empty()
                    || unique.len() != call.recipients.len()
                    || call.recipients.len() > MAX_CALL_RECIPIENTS
                    || !unique.is_subset(&members)
                    || !short_text(&call.detail)
                    || !rows.iter().any(|r| r.id == call.source)
                    || self.calls.iter().any(|c| c.call.id == call.id)
                {
                    return Err(Rejection::InvalidInput);
                }
                if self.calls.len() >= MAX_CALLS {
                    self.calls.remove(0);
                }
                let mut call = call.clone();
                call.detail = call.detail.trim().to_string();
                self.calls.push(ReactionCall {
                    call,
                    round: self.position.round,
                    answers: BTreeMap::new(),
                });
            }
            Edit::AnswerCall { id, answer } => {
                let call = self
                    .calls
                    .iter_mut()
                    .find(|c| c.call.id == *id && c.call.recipients.contains(&actor))
                    .ok_or(Rejection::StaleWindow)?;
                if !short_text(&answer.note)
                    || (answer.reacted && answer.unable.is_some())
                    || call.answers.contains_key(&actor)
                {
                    return Err(Rejection::InvalidInput);
                }
                let mut answer = answer.clone();
                answer.note = answer.note.trim().to_string();
                call.answers.insert(actor, answer.clone());
                if answer.reacted
                    && let Some(by) = player_row(rows, actor).and_then(|row| named(rows, row))
                {
                    let note = if answer.note.is_empty() {
                        "Reaction".to_string()
                    } else {
                        answer.note
                    };
                    push_log(
                        &mut self.log,
                        self.position.round,
                        LogEvent::Reaction { by, note },
                    );
                }
            }
            Edit::DismissCall { id } => {
                let before = self.calls.len();
                self.calls.retain(|c| c.call.id != *id);
                if self.calls.len() == before {
                    return Err(Rejection::InvalidInput);
                }
            }
            Edit::Cast { spell, heard } if self.running => {
                if !label(spell) || spell.chars().count() > 80 {
                    return Err(Rejection::InvalidInput);
                }
                let by = player_row(rows, actor)
                    .and_then(|row| named(rows, row))
                    .ok_or(Rejection::InvalidInput)?;
                // R240: the DM's dashboard may have heard it first. Then it is that entry.
                let round = self.position.round;
                let noted = self
                    .log
                    .iter_mut()
                    .find_map(|entry| match &mut entry.event {
                        LogEvent::Spell {
                            by: who,
                            spell: name,
                            ..
                        } if who.id == by.id
                            && entry.change.is_some()
                            && entry.round + 1 >= round
                            && (entry.change == *heard
                                || name.eq_ignore_ascii_case(spell.trim())) =>
                        {
                            Some((name, &mut entry.change))
                        }
                        _ => None,
                    });
                if let Some((name, change)) = noted {
                    *name = spell.trim().to_string();
                    *change = None;
                } else {
                    push_log(
                        &mut self.log,
                        round,
                        LogEvent::Spell {
                            by,
                            spell: spell.trim().to_string(),
                            to: vec![],
                        },
                    );
                }
            }
            Edit::NoteAbility { id, by, name, to } if self.running => {
                if !label(name) || name.chars().count() > 80 || to.len() > 40 {
                    return Err(Rejection::InvalidInput);
                }
                let find = |id: &Uuid| named(rows, *id).ok_or(Rejection::InvalidInput);
                let event = LogEvent::Spell {
                    by: find(by)?,
                    spell: name.trim().to_string(),
                    to: to.iter().map(find).collect::<Result<_, _>>()?,
                };
                push_change(&mut self.log, self.position.round, Some(*id), event);
            }
            // Not once the player has cast it on their own sheet.
            Edit::DropNote { id } => {
                let noted = |entry: &LogEntry| {
                    entry.change == Some(*id) && matches!(entry.event, LogEvent::Spell { .. })
                };
                if !self.log.iter().any(noted) {
                    return Err(Rejection::InvalidInput);
                }
                self.log.retain(|entry| !noted(entry));
            }
            Edit::LogHp { healing, amount } if self.running => {
                if !(1..=1_000_000).contains(amount) {
                    return Err(Rejection::InvalidInput);
                }
                let own = player_row(rows, actor).ok_or(Rejection::InvalidInput)?;
                let to = named(rows, own).ok_or(Rejection::InvalidInput)?;
                let by = turn_source(rows, self.position.current, own, *healing);
                let event = if *healing {
                    LogEvent::Heal {
                        by,
                        to,
                        amount: *amount,
                        what: None,
                        temp: false,
                    }
                } else {
                    LogEvent::Damage {
                        by,
                        to,
                        amount: *amount,
                        what: None,
                    }
                };
                push_log(&mut self.log, self.position.round, event);
            }
            Edit::ClearLog => self.log.clear(),
            Edit::AddTimer { id, timer } => {
                if !valid_timer(timer)
                    || timer.remaining == 0
                    || timer
                        .anchor
                        .is_some_and(|a| !rows.iter().any(|r| r.id == a))
                {
                    return Err(Rejection::InvalidInput);
                }
                let row = rows
                    .iter_mut()
                    .find(|r| r.id == *id)
                    .ok_or(Rejection::InvalidInput)?;
                let Participant::Enemy(enemy) = &mut row.actor else {
                    return Err(Rejection::InvalidInput);
                };
                let mut timer = timer.clone();
                timer.name = timer.name.trim().to_string();
                if timer.anchor == Some(*id) {
                    timer.anchor = None;
                }
                if let Some(old) = enemy.timers.iter_mut().find(|t| t.id == timer.id) {
                    *old = timer;
                } else if enemy.timers.len() >= MAX_TIMERS {
                    return Err(Rejection::InvalidInput);
                } else {
                    enemy.timers.push(timer);
                }
            }
            Edit::RemoveTimer { id, timer } => {
                let row = rows
                    .iter_mut()
                    .find(|r| r.id == *id)
                    .ok_or(Rejection::InvalidInput)?;
                let Participant::Enemy(enemy) = &mut row.actor else {
                    return Err(Rejection::InvalidInput);
                };
                let before = enemy.timers.len();
                enemy.timers.retain(|t| t.id != *timer);
                if enemy.timers.len() == before {
                    return Err(Rejection::InvalidInput);
                }
            }
            Edit::DismissArea { id } => {
                let before = self.areas.len();
                self.areas
                    .retain(|a| a.request.id != *id || a.results.is_some());
                if self.areas.len() == before {
                    return Err(Rejection::InvalidInput);
                }
            }
            Edit::ConfirmTemplate { id, targets } => {
                let unique: BTreeSet<Uuid> = targets.iter().copied().collect();
                if unique.len() != targets.len()
                    || targets.len() > MAX_TEMPLATE_TARGETS
                    || !targets.iter().all(|t| rows.iter().any(|r| r.id == *t))
                {
                    return Err(Rejection::InvalidInput);
                }
                let placed = self
                    .templates
                    .iter_mut()
                    .find(|t| t.member == actor && t.template.id == *id)
                    .ok_or(Rejection::InvalidInput)?;
                placed.confirmed = Some(targets.clone());
            }
            Edit::ClearTemplate { id } => {
                self.templates
                    .retain(|t| !(t.member == actor && t.template.id == *id));
            }
            Edit::Enemy {
                id,
                score,
                enemy,
                source,
                ..
            } => {
                if !valid_enemy(enemy) {
                    return Err(Rejection::InvalidInput);
                }
                let added = rows.len();
                if let Some(id) = id {
                    // Without a named source, HP changes go to whoever's turn it is (R94).
                    let healing = rows.iter().find(|r| r.id == *id).is_some_and(|r| {
                        matches!(&r.actor, Participant::Enemy(e) if matches!((e.hp, enemy.hp), (Some(b), Some(a)) if a > b))
                    });
                    let by = match source {
                        Some(s) if Some(*s) != self.position.current => named(rows, *s),
                        _ if self.running => turn_source(rows, self.position.current, *id, healing),
                        _ => None,
                    };
                    let old_hp = rows
                        .iter()
                        .find(|r| r.id == *id)
                        .and_then(|r| match &r.actor {
                            Participant::Enemy(e) => e.hp,
                            _ => None,
                        });
                    let row = rows
                        .iter_mut()
                        .find(|r| r.id == *id && r.member().is_none())
                        .ok_or(Rejection::InvalidInput)?;
                    let Participant::Enemy(previous) = &row.actor else {
                        return Err(Rejection::InvalidInput);
                    };
                    row.score = *score;
                    let mut updated = enemy.clone();
                    updated.template = previous.template.clone();
                    updated.timers = previous.timers.clone();
                    updated.stance = previous.stance;
                    updated.apart = previous.apart;
                    updated.when_seen = previous.when_seen && !updated.revealed;
                    // An HP or condition change never turns a guest into an enemy, or back.
                    updated.guest = previous.guest.clone();
                    if updated.guest.is_some() {
                        updated.revealed = true;
                        updated.alias = updated.name.clone();
                        if previous.hp == Some(0) && updated.hp.is_some_and(|hp| hp > 0) {
                            updated.risen();
                        }
                    }
                    let friend = updated.friend();
                    row.actor = Participant::Enemy(updated);
                    if let (Some(before), Some(after)) = (old_hp, enemy.hp)
                        && after < before
                        && let Some(to) = named(rows, *id)
                    {
                        let round = self.position.round;
                        push_change(
                            &mut self.log,
                            round,
                            Some(change),
                            LogEvent::Damage {
                                by: by.clone(),
                                to: to.clone(),
                                amount: before - after,
                                what: None,
                            },
                        );
                        if after == 0 && !friend {
                            push_change(
                                &mut self.log,
                                round,
                                Some(change),
                                LogEvent::Down { who: to, by },
                            );
                        }
                    } else if let (Some(before), Some(after)) = (old_hp, enemy.hp)
                        && after > before
                        && let Some(to) = named(rows, *id)
                    {
                        push_change(
                            &mut self.log,
                            self.position.round,
                            Some(change),
                            LogEvent::Heal {
                                by,
                                to,
                                amount: after - before,
                                what: None,
                                temp: false,
                            },
                        );
                    }
                } else {
                    rows.push(Row {
                        id: Uuid::new_v4(),
                        score: *score,
                        actor: Participant::Enemy(Enemy {
                            template: None,
                            timers: vec![],
                            guest: None,
                            stance: None,
                            apart: false,
                            ..enemy.clone()
                        }),
                        actions: Actions::default(),
                    });
                    number_duplicates(rows, added);
                    join_kin(rows, added);
                }
            }
            Edit::Guest {
                id,
                score,
                name,
                class,
                hp,
                max_hp,
                ac,
                passive_perception,
            } => {
                if passive_perception.is_some_and(|p| !(0..=99).contains(&p)) {
                    return Err(Rejection::InvalidInput);
                }
                let name = name.trim().to_string();
                let same = |id: Uuid, enemy: &Enemy, own: Option<Uuid>| {
                    Some(id) != own && enemy.name.to_lowercase() == name.to_lowercase()
                };
                // One row per person: two players of the same name need telling apart anyway.
                if seated
                    .iter()
                    .chain(&self.bench)
                    .any(|g| same(g.id, &g.enemy, *id))
                {
                    return Err(Rejection::InvalidInput);
                }
                let known = match id {
                    Some(id) => Some(
                        seated
                            .iter()
                            .chain(&self.bench)
                            .find(|g| g.id == *id)
                            .cloned()
                            .ok_or(Rejection::InvalidInput)?,
                    ),
                    None if seated.len() + self.bench.len() >= MAX_GUESTS => {
                        return Err(Rejection::InvalidInput);
                    }
                    None => None,
                };
                let mut enemy = Enemy {
                    name: name.clone(),
                    alias: name,
                    revealed: true,
                    hp: *hp,
                    max_hp: *max_hp,
                    ac: *ac,
                    conditions: String::new(),
                    notes: String::new(),
                    template: None,
                    timers: vec![],
                    guest: Some(Guest {
                        class: class
                            .as_ref()
                            .map(|c| c.trim().to_string())
                            .filter(|c| !c.is_empty()),
                        passive_perception: *passive_perception,
                    }),
                    stance: None,
                    apart: false,
                    when_seen: false,
                };
                if let Some(Benched { enemy: old, .. }) = &known {
                    enemy.conditions = old.conditions.clone();
                    enemy.notes = old.notes.clone();
                    enemy.timers = old.timers.clone();
                    if old.hp == Some(0) && enemy.hp != Some(0) {
                        enemy.risen();
                    }
                }
                if !valid_enemy(&enemy) {
                    return Err(Rejection::InvalidInput);
                }
                let id = known.map_or_else(Uuid::new_v4, |g| g.id);
                if let Some(row) = rows.iter_mut().find(|r| r.id == id) {
                    row.actor = Participant::Enemy(enemy);
                    row.score = score.unwrap_or(row.score);
                } else {
                    self.bench.retain(|g| g.id != id);
                    match score {
                        Some(score) => rows.push(guest_row(id, *score, enemy)),
                        None => self.bench.push(Benched { id, enemy }),
                    }
                }
            }
            Edit::SeatGuest { id, score } => {
                if let Some(row) = rows.iter_mut().find(|r| r.id == *id && r.guest().is_some()) {
                    row.score = *score;
                } else {
                    let at = self
                        .bench
                        .iter()
                        .position(|g| g.id == *id)
                        .ok_or(Rejection::InvalidInput)?;
                    let Benched { id, enemy } = self.bench.remove(at);
                    rows.push(guest_row(id, *score, enemy));
                }
            }
            Edit::ForgetGuest { id } => {
                let known = rows.len() + self.bench.len();
                rows.retain(|r| r.id != *id || r.guest().is_none());
                self.bench.retain(|g| g.id != *id);
                if rows.len() + self.bench.len() == known {
                    return Err(Rejection::InvalidInput);
                }
            }
            Edit::RestGuests => {
                let bench = self.bench.iter_mut().map(|g| &mut g.enemy);
                let guests = rows.iter_mut().filter_map(|r| match &mut r.actor {
                    Participant::Enemy(enemy) if enemy.guest.is_some() => Some(enemy),
                    _ => None,
                });
                for enemy in guests.chain(bench) {
                    // The dead don't rest.
                    if enemy.hp.is_some()
                        && let Some(max) = enemy.max_hp
                        && !(enemy.hp == Some(0) && enemy.marked(GUEST_DEAD))
                    {
                        if enemy.hp == Some(0) && max > 0 {
                            enemy.risen();
                        }
                        enemy.hp = Some(max);
                    }
                }
            }
            Edit::AddMonsters {
                template,
                count,
                score,
                alias,
                roll_hp,
                lair,
            } => {
                let added = rows.len();
                let new = monster_rows(template, *count, *score, alias.as_deref(), *roll_hp)?;
                let owner = new.first().map(|r| r.id);
                rows.extend(new);
                number_duplicates(rows, added);
                join_kin(rows, added);
                if *lair {
                    rows.push(lair_row(Lair::from_template(template, owner)));
                }
            }
            Edit::AddLair { owner } => {
                let lair = match owner {
                    Some(owner) => {
                        let row = rows
                            .iter()
                            .find(|r| r.id == *owner)
                            .ok_or(Rejection::InvalidInput)?;
                        let enemy = row.foe().ok_or(Rejection::InvalidInput)?;
                        let taken = rows.iter().any(
                            |r| matches!(&r.actor, Participant::Lair(l) if l.owner == Some(*owner)),
                        );
                        if taken {
                            return Err(Rejection::InvalidInput);
                        }
                        match &enemy.template {
                            Some(template) => Lair::from_template(template, Some(*owner)),
                            None => Lair {
                                name: lair_label(name_stem(enemy.shown()).0),
                                owner: Some(*owner),
                                preamble: None,
                                actions: vec![],
                                used: vec![],
                            },
                        }
                    }
                    None => Lair {
                        name: "Lair".into(),
                        owner: None,
                        preamble: None,
                        actions: vec![],
                        used: vec![],
                    },
                };
                if rows.len() >= MAX_IMPORT_ROWS {
                    return Err(Rejection::InvalidInput);
                }
                rows.push(lair_row(lair));
            }
            Edit::LairAction { id, action } => {
                let action = action.trim();
                if !action.is_empty() && !label(action) {
                    return Err(Rejection::InvalidInput);
                }
                let round = self.position.round;
                let by = named(rows, *id);
                let row = rows
                    .iter_mut()
                    .find(|r| r.id == *id)
                    .ok_or(Rejection::InvalidInput)?;
                let Participant::Lair(lair) = &mut row.actor else {
                    return Err(Rejection::InvalidInput);
                };
                lair.used.retain(|u| u.round != round);
                // A changed pick replaces this round's log line rather than adding another.
                if let Some(at) = self.log.iter().rposition(|entry| {
                    entry.round == round
                        && matches!(&entry.event, LogEvent::Lair { by, .. } if by.id == *id)
                }) {
                    self.log.remove(at);
                }
                if !action.is_empty() {
                    lair.used.push(LairUse {
                        round,
                        action: action.to_string(),
                    });
                    if lair.used.len() > MAX_LAIR_USES {
                        lair.used.remove(0);
                    }
                    if self.running
                        && let Some(by) = by
                    {
                        push_log(
                            &mut self.log,
                            round,
                            LogEvent::Lair {
                                by,
                                action: action.to_string(),
                            },
                        );
                    }
                }
            }
            Edit::Duplicate { id } => {
                let mut row = rows
                    .iter()
                    .find(|r| r.id == *id && r.foe().is_some())
                    .cloned()
                    .ok_or(Rejection::InvalidInput)?;
                row.id = Uuid::new_v4();
                row.actions.duplicate();
                if let Participant::Enemy(enemy) = &mut row.actor {
                    enemy.stance = None;
                }
                rows.push(row);
                let added = rows.len() - 1;
                number_duplicates(rows, added);
            }
            Edit::MonsterAction { id, action } => {
                let targets = rows
                    .iter()
                    .map(|row| (row.id, row.player()))
                    .chain(players.keys().map(|&member| (member, Some(member))))
                    .collect();
                let row = rows
                    .iter_mut()
                    .find(|row| row.id == *id)
                    .ok_or(Rejection::InvalidInput)?;
                let Participant::Enemy(enemy) = &row.actor else {
                    return Err(Rejection::InvalidInput);
                };
                if enemy.guest.is_some() {
                    return Err(Rejection::InvalidInput);
                }
                row.actions.edit(
                    enemy.template.as_deref(),
                    action,
                    self.position.round,
                    self.running && had_turn.contains(id),
                    &targets,
                )?;
            }
            Edit::Remove { id } => {
                let row = rows
                    .iter()
                    .find(|r| r.id == *id)
                    .ok_or(Rejection::InvalidInput)?;
                match &row.actor {
                    // The DM takes a player out of this encounter, with their companions. They
                    // can rejoin by submitting initiative from their sheet.
                    Participant::Player { member, .. } => {
                        let member = *member;
                        rows.retain(|r| r.member() != Some(member));
                    }
                    // R111: its lair goes with it.
                    Participant::Enemy(_) => rows.retain(|r| {
                        r.id != *id
                            && !matches!(&r.actor, Participant::Lair(l) if l.owner == Some(*id))
                    }),
                    Participant::Lair(_) => rows.retain(|r| r.id != *id),
                    Participant::Companion { .. } => return Err(Rejection::InvalidInput),
                }
            }
            Edit::Seen { ids } => {
                for row in rows.iter_mut().filter(|r| ids.contains(&r.id)) {
                    if let Participant::Enemy(e) = &mut row.actor
                        && e.unseen()
                    {
                        e.show();
                    }
                }
            }
            Edit::Reveal {
                id,
                revealed,
                when_seen,
            } => {
                let row = rows
                    .iter_mut()
                    .find(|r| r.id == *id)
                    .ok_or(Rejection::InvalidInput)?;
                let Participant::Enemy(e) = &mut row.actor else {
                    return Err(Rejection::InvalidInput);
                };
                if e.guest.is_some()
                    || *revealed && *when_seen
                    || (*revealed || *when_seen) && !label(&e.alias)
                {
                    return Err(Rejection::InvalidInput);
                }
                e.revealed = *revealed;
                e.when_seen = *when_seen;
            }
            Edit::Group { id } => {
                let row = rows
                    .iter()
                    .find(|r| r.id == *id)
                    .ok_or(Rejection::InvalidInput)?;
                let e = row.foe().ok_or(Rejection::InvalidInput)?;
                let (enemy, score) = (e.clone(), row.score);
                for r in rows {
                    if r.foe().is_some_and(|other| same_kind(&enemy, other)) {
                        r.score = score;
                    }
                }
            }
            Edit::Together { id, together } => {
                let enemy = rows
                    .iter()
                    .find(|r| r.id == *id)
                    .and_then(|r| Some((r.foe()?.clone(), r.score)))
                    .ok_or(Rejection::InvalidInput)?;
                for row in rows.iter_mut().filter(|r| r.score == enemy.1) {
                    if row.foe().is_some_and(|e| same_kind(e, &enemy.0))
                        && let Participant::Enemy(e) = &mut row.actor
                    {
                        e.apart = !together;
                    }
                }
            }
            Edit::Stance { ids, stance } => {
                if ids.is_empty() || ids.len() > MAX_IMPORT_ROWS {
                    return Err(Rejection::InvalidInput);
                }
                for id in ids {
                    let row = rows
                        .iter_mut()
                        .find(|r| r.id == *id && r.foe().is_some())
                        .ok_or(Rejection::InvalidInput)?;
                    if let Participant::Enemy(e) = &mut row.actor {
                        e.stance = *stance;
                        // A friend is no secret.
                        if *stance == Some(Stance::Ally) && label(&e.alias) {
                            e.show();
                        }
                    }
                }
                if self.running {
                    // The recap reads how each one ended, so only the last word stays.
                    self.log.retain(|entry| {
                        !matches!(&entry.event, LogEvent::Stance { who, .. } if ids.contains(&who.id))
                    });
                    if let Some(stance) = stance {
                        for who in ids.iter().filter_map(|id| named(rows, *id)) {
                            // Whichever side it is on now, it came as an enemy.
                            let who = Named { enemy: true, ..who };
                            let stance = *stance;
                            push_log(
                                &mut self.log,
                                self.position.round,
                                LogEvent::Stance { who, stance },
                            );
                        }
                    }
                }
            }
            Edit::MoveUp { id } => {
                let i = rows
                    .iter()
                    .position(|r| r.id == *id)
                    .ok_or(Rejection::InvalidInput)?;
                if i == 0 || rows[i - 1].score != rows[i].score {
                    return Err(Rejection::InvalidInput);
                }
                rows.swap(i - 1, i);
            }
            Edit::Correct { id } if self.running && rows.iter().any(|r| r.id == *id) => {
                self.position.current = Some(*id);
                self.turn_undo = None;
            }
            Edit::Start if !self.running && !rows.is_empty() => {
                self.running = true;
                if std::mem::take(&mut self.ended) {
                    self.position.round = 1;
                    self.position.current = None;
                }
                phase = if self.position.current.is_some() {
                    Phase::Position
                } else {
                    Phase::Enter
                };
            }
            Edit::End if self.running => {
                self.running = false;
                self.ended = true;
                phase = Phase::Exit;
            }
            Edit::Seat { member, score } => {
                let name = players.get(member).ok_or(Rejection::InvalidInput)?;
                if let Some(row) = rows.iter_mut().find(|r| r.player() == Some(*member)) {
                    row.score = *score;
                } else {
                    rows.push(Row {
                        id: Uuid::new_v4(),
                        score: *score,
                        actor: Participant::Player {
                            member: *member,
                            name: name.clone(),
                            companions: vec![],
                        },
                        actions: Actions::default(),
                    });
                }
            }
            Edit::Reroll { scores } if self.rolling.is_some() => {
                for row in rows.iter_mut() {
                    if let Some(score) = scores.get(&row.id) {
                        row.score = *score;
                    }
                }
                if let Some(due) = &mut self.rolling {
                    due.retain(|id| !scores.contains_key(id));
                }
            }
            Edit::Next | Edit::EndTurn { .. } if self.running && !rows.is_empty() => {
                if let Edit::EndTurn { id } = &cmd.edit {
                    if self.rolling.is_some() {
                        return Err(Rejection::InvalidTransition);
                    }
                    let own = rows
                        .iter()
                        .find(|r| Some(r.id) == self.position.current)
                        .is_some_and(|r| r.id == *id && r.member() == Some(actor));
                    if !own {
                        return Err(Rejection::Forbidden);
                    }
                }
                let i = rows
                    .iter()
                    .position(|r| Some(r.id) == self.position.current)
                    .ok_or(Rejection::InvalidTransition)?;
                let (mut to, wrapped) = next_turn(rows, i);
                // Neither group's own fallen are skipped: they count with their group (R220).
                let taking = acting(rows, Some(rows[to].id));
                passed.extend(
                    (1..rows.len())
                        .map(|k| (i + k) % rows.len())
                        .take_while(|k| *k != to)
                        .map(|k| rows[k].id)
                        .filter(|id| !had_turn.contains(id) && !taking.contains(id)),
                );
                wrap = wrapped;
                if self.rolling.take().is_some() {
                    // The new rolls are in: the round starts at the top of the new order. Anyone
                    // who didn't roll keeps their last number.
                    (to, passed) = first_turn(rows, self.round_end.take());
                    wrap = true;
                    // The order has changed, so there is no old round to go back into.
                    before_turn = None;
                } else if wrap && self.roll_each_round {
                    let due = rows.iter().filter(|r| !is_lair(r) && !defeated(rows, r));
                    self.rolling = Some(due.map(|r| r.id).collect());
                    self.round_end = Some(RoundEnd {
                        acted: had_turn.clone(),
                        past: rows[turn_rows(rows, i).end..]
                            .iter()
                            .map(|r| r.id)
                            .collect(),
                    });
                    passed.clear();
                    before_turn = None;
                    self.turn_undo = None;
                    wrap = false;
                }
                if self.rolling.is_none() {
                    if wrap {
                        self.position.round = self
                            .position
                            .round
                            .checked_add(1)
                            .ok_or(Rejection::InvalidInput)?;
                    }
                    self.position.current = Some(rows[to].id);
                    phase = Phase::Step;
                    if wrap {
                        let round = self.position.round;
                        let due = |wave: &Wave| wave.round.is_some_and(|at| at <= round);
                        let (waves, arrived) = self.position.arrive(due)?;
                        if !arrived.is_empty() {
                            // One of them may open the round.
                            let rows = &self.position.rows;
                            let top = next_turn(rows, rows.len() - 1).0;
                            self.position.current = Some(rows[top].id);
                        }
                        if let Some(undo) = &mut before_turn {
                            (undo.waves, undo.arrived) = (waves, arrived);
                        }
                    }
                }
            }
            Edit::UndoTurn { to } => {
                let undo = self
                    .undoable_turn()
                    .filter(|undo| undo.to == *to)
                    .cloned()
                    .ok_or(Rejection::InvalidTransition)?;
                self.position.round = undo.round;
                self.position.current = Some(undo.from);
                (self.position.rows).retain(|r| {
                    let owner = match &r.actor {
                        Participant::Lair(lair) => lair.owner,
                        _ => None,
                    };
                    ![Some(r.id), owner]
                        .iter()
                        .flatten()
                        .any(|id| undo.arrived.contains(id))
                });
                self.position.waves.extend(undo.waves);
                for row in &mut self.position.rows {
                    if let Some(actions) = undo.actions.get(&row.id) {
                        row.actions.rewind(actions);
                    }
                    if let Participant::Enemy(enemy) = &mut row.actor {
                        for timer in &mut enemy.timers {
                            if let Some(left) = undo.timers.get(&timer.id) {
                                timer.remaining = *left;
                            }
                        }
                    }
                }
                for placed in undo.templates {
                    if !self
                        .templates
                        .iter()
                        .any(|t| t.template.id == placed.template.id)
                    {
                        self.templates.push(placed);
                    }
                }
                self.turn_undo = None;
                undoing = true;
            }
            Edit::Advance {
                amount,
                rounds: as_rounds,
            } if *amount > 0 && (self.running || !*as_rounds) => {
                phase = Phase::Time;
                if !self.running {
                    // R223: between fights only the DM's own rows count it here. Players'
                    // sheets get it as an offer, so one who is away still does later.
                    rounds = *amount / 6;
                } else if *as_rounds {
                    rounds = *amount;
                    seconds = rounds.checked_mul(6).ok_or(Rejection::InvalidInput)?;
                } else {
                    seconds = *amount;
                }
            }
            Edit::Save {
                name,
                enemies_only,
                spots,
            } if label(name) => {
                if spots.len() > MAX_IMPORT_ROWS || !spots.values().all(MapSpot::valid) {
                    return Err(Rejection::InvalidInput);
                }
                if !self.saves.contains_key(name) && self.saves.len() >= MAX_SAVES {
                    return Err(Rejection::InvalidInput);
                }
                let mut saved = self.position.clone();
                if *enemies_only {
                    // A prepared fight (R109): the enemies as they are now, ready for a new
                    // fight. Players and their companions are never saved.
                    saved.rows.retain(|r| r.foe().is_some() || is_lair(r));
                    for row in &mut saved.rows {
                        row.actions = Actions::for_snapshot(match &row.actor {
                            Participant::Enemy(enemy) => enemy.template.as_deref(),
                            _ => None,
                        });
                        if let Participant::Lair(lair) = &mut row.actor {
                            lair.used.clear();
                        }
                    }
                    if !saved.rows.iter().any(|r| r.foe().is_some()) {
                        return Err(Rejection::InvalidInput);
                    }
                    saved.round = 1;
                    saved.current = None;
                }
                saved
                    .spots
                    .extend(spots.iter().map(|(id, spot)| (*id, spot.clone())));
                let enemies: BTreeSet<Uuid> = saved
                    .rows
                    .iter()
                    .filter(|r| r.foe().is_some())
                    .map(|r| r.id)
                    .collect();
                saved.spots.retain(|id, _| enemies.contains(id));
                let kind = if *enemies_only {
                    SaveKind::Prepared
                } else {
                    SaveKind::Roster
                };
                self.saves.insert(
                    name.clone(),
                    SavedFight {
                        kind,
                        position: saved,
                    },
                );
            }
            Edit::Load { name, settled } => {
                let SavedFight {
                    kind,
                    position: mut saved,
                } = self
                    .saves
                    .get(name)
                    .cloned()
                    .ok_or(Rejection::InvalidInput)?;
                match kind {
                    SaveKind::Roster if self.running => return Err(Rejection::InvalidTransition),
                    SaveKind::Roster if *settled => {
                        saved.rows.retain(|r| r.foe().is_some() || is_lair(r));
                        (saved.round, saved.current) = (1, None);
                        self.field(saved)?;
                    }
                    SaveKind::Roster => {
                        // A guest's HP is as it is now, like a player's own sheet.
                        for row in saved.rows.iter_mut().filter(|r| r.guest().is_some()) {
                            if let Some(now) =
                                seated.iter().chain(&self.bench).find(|g| g.id == row.id)
                            {
                                row.actor = Participant::Enemy(now.enemy.clone());
                            }
                        }
                        self.position = saved;
                    }
                    SaveKind::Prepared => {
                        saved.assign_fresh_ids(|_| true);
                        self.field(saved)?;
                    }
                }
            }
            Edit::Muster { groups, waves } => {
                let mut fight = muster(groups)?;
                // Checked now, so an arrival can't fail in the middle of a fight.
                let mut all = fight.rows.len();
                for wave in waves {
                    all += muster(&wave.groups)?.rows.len();
                }
                if all > MAX_IMPORT_ROWS || waves.len() > MAX_WAVES {
                    return Err(Rejection::InvalidInput);
                }
                fight.waves = waves.clone();
                self.field(fight)?;
            }
            Edit::Wave { id, arrive } => {
                let known = self.position.waves.iter().any(|w| w.id == *id);
                if !known {
                    return Err(Rejection::InvalidInput);
                }
                if *arrive {
                    self.position.arrive(|w| w.id == *id)?;
                } else {
                    self.position.waves.retain(|w| w.id != *id);
                }
            }
            Edit::Prepare {
                name,
                template,
                count,
                score,
                alias,
                roll_hp,
                lair,
            } if label(name) => {
                let mut added = monster_rows(template, *count, *score, alias.as_deref(), *roll_hp)?;
                if *lair {
                    let owner = added.first().map(|r| r.id);
                    added.push(lair_row(Lair::from_template(template, owner)));
                }
                if !self.saves.contains_key(name) && self.saves.len() >= MAX_SAVES {
                    return Err(Rejection::InvalidInput);
                }
                let saved = self
                    .saves
                    .entry(name.clone())
                    .or_insert_with(|| SavedFight {
                        kind: SaveKind::Prepared,
                        position: Position::empty(),
                    });
                if saved.kind != SaveKind::Prepared {
                    return Err(Rejection::InvalidTransition);
                }
                let fight = &mut saved.position;
                if fight.rows.len() + added.len() > MAX_IMPORT_ROWS {
                    return Err(Rejection::InvalidInput);
                }
                let start = fight.rows.len();
                fight.rows.extend(added);
                number_duplicates(&mut fight.rows, start);
                fight.rows.sort_by(turn_order);
            }
            Edit::Forget { name } => {
                self.saves.remove(name).ok_or(Rejection::InvalidInput)?;
            }
            Edit::Import { encounter, seats } if !self.running => {
                self.position = encounter.position(seats, players)?;
                self.id = Uuid::new_v4();
            }
            Edit::New if !self.running => {
                self.id = Uuid::new_v4();
                self.position = Position::empty();
            }
            _ => return Err(Rejection::InvalidTransition),
        }
        // R155: a guest who left the order, however that happened, waits for the next fight.
        if !matches!(cmd.edit, Edit::ForgetGuest { .. }) {
            self.bench.extend(seated);
        }
        let taken: Vec<(Uuid, String)> = (self.position.rows.iter())
            .filter_map(|r| Some((r.id, r.guest()?.name.to_lowercase())))
            .collect();
        self.bench.retain(|g| {
            let name = g.enemy.name.to_lowercase();
            !taken
                .iter()
                .any(|(id, known)| *id == g.id || *known == name)
        });
        for guest in &mut self.bench {
            guest.enemy.timers.clear();
        }
        self.position.rows.sort_by(turn_order);
        let present: BTreeSet<Uuid> = self.position.rows.iter().map(|r| r.id).collect();
        self.position.spots.retain(|id, _| present.contains(id));
        // R176: a creature that left the order. What counted its turns counts the turn after it.
        if matches!(
            cmd.edit,
            Edit::Remove { .. } | Edit::Leave | Edit::Submit { .. }
        ) {
            self.position.move_anchors(
                &order,
                previous.as_ref().filter(|_| was_running).map(|r| r.id),
                &shared,
            );
            // It had the turn. Others who share it carry on with it (R220); otherwise the order
            // goes on from its place, not from the top.
            if let Some(gone) = previous
                .as_ref()
                .filter(|r| was_running && !present.contains(&r.id))
            {
                let rows = &self.position.rows;
                let mates = || {
                    rows.iter()
                        .filter(|r| had_turn.contains(&r.id) && !passes(rows, r))
                };
                let mate = mates()
                    .find(|r| r.foe().is_some_and(|e| e.revealed))
                    .or_else(|| mates().next())
                    .map(|r| r.id);
                let next = if mate.is_some() {
                    None
                } else if self.rolling.take().is_some() && !rows.is_empty() {
                    // Its round was over and waiting for new rolls: start the next one.
                    let (to, passed) = first_turn(rows, self.round_end.take());
                    Some((rows[to].id, true, passed))
                } else {
                    self.position.turn_after(&order, gone.id)
                };
                if mate.is_some() {
                    self.position.current = mate;
                } else if let Some((to, over, skipped)) = next {
                    wrap = over;
                    if wrap {
                        self.position.round = self
                            .position
                            .round
                            .checked_add(1)
                            .ok_or(Rejection::InvalidInput)?;
                    }
                    self.position.current = Some(to);
                    passed = skipped;
                    let taking = acting(&self.position.rows, Some(to));
                    passed.retain(|id| !had_turn.contains(id) && !taking.contains(id));
                    phase = Phase::Step;
                }
            }
        }
        if self.current().is_none() {
            self.position.current = if self.running {
                let rows = &self.position.rows;
                (rows.iter().find(|r| !unseen(rows, r)))
                    .or_else(|| rows.first())
                    .map(|r| r.id)
            } else {
                None
            };
        }
        if self.position.rows.is_empty() {
            self.running = false;
        }
        // Ending the fight, or moving the turn by hand, calls the new rolls off.
        if !self.running
            || matches!(
                cmd.edit,
                Edit::Correct { .. } | Edit::Load { .. } | Edit::Muster { .. }
            )
        {
            self.rolling = None;
            self.round_end = None;
        }
        if let Some(due) = &mut self.rolling {
            due.retain(|id| present.contains(id));
        }
        let has_turn = acting(&self.position.rows, self.position.current);
        for row in &mut self.position.rows {
            if let Participant::Enemy(enemy) = &row.actor {
                let template = enemy.template.as_deref();
                if phase == Phase::Step && had_turn.contains(&row.id) {
                    row.actions.boundary(template, Reset::End);
                }
                if wrap || rounds > 0 {
                    row.actions.boundary(template, Reset::Round);
                }
                if matches!(phase, Phase::Enter | Phase::Step) && has_turn.contains(&row.id) {
                    row.actions.boundary(template, Reset::Start);
                }
            }
        }
        // Timed enemy conditions count the turn boundaries of their anchor row (the enemy itself
        // unless the DM picked another), and every round of advanced time.
        let ended = phase == Phase::Step;
        let started = matches!(phase, Phase::Enter | Phase::Step);
        let ids: BTreeSet<Uuid> = self.position.rows.iter().map(|r| r.id).collect();
        for row in &mut self.position.rows {
            let own = row.id;
            if let Participant::Enemy(enemy) = &mut row.actor {
                for timer in &mut enemy.timers {
                    let anchor = timer.anchor.filter(|a| ids.contains(a)).unwrap_or(own);
                    let edge = match timer.ends {
                        TurnEdge::Start => started && has_turn.contains(&anchor),
                        TurnEdge::End => ended && had_turn.contains(&anchor),
                    };
                    let mut spent = rounds;
                    // R176: a fallen creature's place in the order still counts for the others.
                    if edge || anchor != own && passed.contains(&anchor) {
                        spent = spent.saturating_add(1);
                    }
                    timer.remaining = timer.remaining.saturating_sub(spent);
                }
                enemy.timers.retain(|t| t.remaining > 0 || !t.fades);
            }
        }
        // Templates follow their caster: they go when the caster's row goes, when the
        // encounter ends, and, for instantaneous spells, when the caster's turn ends.
        let casters: BTreeSet<Uuid> = self.position.rows.iter().filter_map(Row::player).collect();
        let ended_turn = (phase == Phase::Step)
            .then(|| previous.as_ref().and_then(Row::player))
            .flatten();
        let stopped = was_running && !self.running;
        if matches!(cmd.edit, Edit::New | Edit::Import { .. })
            || (matches!(cmd.edit, Edit::Load { .. } | Edit::Muster { .. }) && !was_running)
        {
            self.areas.clear();
            self.log.clear();
            self.hp_changes.clear();
            // Back among the dead: that fight is over, so nobody is asked to roll for it.
            self.ended = matches!(cmd.edit, Edit::Load { settled: true, .. })
                && self.position.waves.is_empty()
                && self.position.rows.iter().any(|r| r.foe().is_some())
                && standing(&self.position.rows) == 0;
        }
        // A fresh start (not a resume) begins a new fight log.
        if phase == Phase::Enter && !was_running {
            self.log.clear();
            self.hp_changes.clear();
        }
        if let (Some(row), Some(was), Some(now)) = (touched, was, creature(&self.position.rows)) {
            let mut kept = HpChange::new(change, None);
            let dealt = match &cmd.edit {
                Edit::Enemy { dealt, .. } => *dealt,
                _ => None,
            };
            kept.steps.extend(hp_step(row, &was, &now, 0, dealt));
            self.keep_change(kept);
        }
        self.prune_changes();
        // Reaction calls are about the moment: they go when the turn moves on or the fight stops.
        if phase == Phase::Step || !self.running {
            self.calls.clear();
        }
        let gone_with_turn =
            |t: &PlacedTemplate| t.template.lasts == Lasting::Turn && ended_turn == Some(t.member);
        if let (Some(mut undo), Some(to)) = (before_turn, self.position.current) {
            undo.to = to;
            undo.templates = self
                .templates
                .iter()
                .filter(|t| gone_with_turn(t))
                .cloned()
                .collect();
            self.turn_undo = Some(undo);
        } else if phase != Phase::Position || stopped {
            self.turn_undo = None;
        }
        self.templates
            .retain(|t| casters.contains(&t.member) && !stopped && !gone_with_turn(t));
        // A cast only feeds the fight log, which nobody sees until the fight ends. Leaving the
        // revision alone keeps the DM's next click from colliding with every player's casts.
        if !only_log {
            self.revision += 1;
        }
        let after = self.members();
        let mut deliveries = vec![];
        for member in before.union(&after).copied() {
            let old = was_running && before.contains(&member);
            let new = self.running && after.contains(&member);
            if !old && !new {
                continue;
            }
            let event_phase = if !new {
                Phase::Exit
            } else if !old && (phase != Phase::Position || was_running) {
                Phase::Enter
            } else {
                phase.clone()
            };
            let to = self.current().map(|r| r.key(member));
            let from = previous.as_ref().map(|r| r.key(member));
            let skipped = (passed.iter())
                .filter_map(|id| self.position.rows.iter().find(|r| r.id == *id))
                .filter(|r| r.foe().is_some_and(|enemy| enemy.revealed))
                .map(|r| r.key(member))
                .collect();
            let separate = self.separate(member);
            if old
                && new
                && event_phase == Phase::Position
                && to == from
                && (member != actor || separate == old_separate)
            {
                continue;
            }
            deliveries.push((
                member,
                Event::Clock {
                    tick: Clock {
                        encounter_id: self.id,
                        phase: event_phase,
                        round: self.position.round,
                        from,
                        to,
                        wrap,
                        seconds,
                        rounds,
                        separate,
                        passed: skipped,
                        undo: undoing,
                    },
                },
            ));
        }
        Ok(deliveries)
    }
}

#[cfg(test)]
mod hit_dice_tests {
    use super::roll_hit_dice;

    #[test]
    fn hit_dice_formulas_roll_or_fall_back() {
        let max = |sides| sides;
        assert_eq!(roll_hit_dice("7d8 + 14", max), Some(70));
        assert_eq!(roll_hit_dice("2d6-1", |_| 1), Some(1));
        assert_eq!(roll_hit_dice("2d6 − 1", |_| 3), Some(5));
        assert_eq!(roll_hit_dice("4d10", max), Some(40));
        assert_eq!(roll_hit_dice("1d4-5", |_| 1), Some(1), "never below 1 HP");
        for bad in ["", "11", "d8", "2d", "2d8+x", "2d8+1d4", "500d8", "2d1"] {
            assert_eq!(roll_hit_dice(bad, max), None, "{bad}");
        }
    }
}

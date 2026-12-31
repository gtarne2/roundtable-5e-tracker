//! Host-side room authority shared by the native party helper and protocol tests.
pub mod initiative;
pub mod interruptions;
mod model;
mod monster_actions;
mod store;
mod table;
pub mod wire;

use model::{ConnectionChange, Connections, Presence, Room};
use rusqlite::{Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fmt,
    path::Path,
    time::{Duration, Instant},
};
use uuid::Uuid;
use wire::*;

/// Supplied by trusted native dispatch, never decoded from a peer's command.
/// Paired identifies a verified room/character binding; the ID is not a credential.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Principal {
    LocalHost,
    Paired(Uuid),
}

#[derive(Debug)]
pub enum PartyError {
    Rejected(Rejection),
    Schema(u32),
    Storage(rusqlite::Error),
    Encoding(serde_json::Error),
}

impl fmt::Display for PartyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected(reason) => write!(f, "Party command rejected ({reason:?})"),
            Self::Schema(version) => write!(f, "Unsupported party database version {version}"),
            Self::Storage(error) => write!(f, "Party database error: {error}"),
            Self::Encoding(error) => write!(f, "Party record encoding error: {error}"),
        }
    }
}
impl std::error::Error for PartyError {}
impl From<Rejection> for PartyError {
    fn from(e: Rejection) -> Self {
        Self::Rejected(e)
    }
}
impl From<rusqlite::Error> for PartyError {
    fn from(e: rusqlite::Error) -> Self {
        Self::Storage(e)
    }
}
impl From<serde_json::Error> for PartyError {
    fn from(e: serde_json::Error) -> Self {
        Self::Encoding(e)
    }
}

/// One service per host helper. Opening an existing DB starts with everyone offline.
pub struct RoomService {
    db: Connection,
    live: Connections,
    /// Rows the DM's tabletop reports inside each template, by room and template. Map positions
    /// change constantly, so these stay in memory and never enter the journal or revisions.
    inside: BTreeMap<Uuid, BTreeMap<Uuid, Vec<Uuid>>>,
    /// Where each enemy's token stands on the DM's tabletop, by room and row (R109). Like
    /// `inside`, memory only; the dashboard sends them along when it saves a prepared fight.
    spots: BTreeMap<Uuid, BTreeMap<Uuid, initiative::MapSpot>>,
    /// Where every token stands, in grid squares, by room (R244). Memory only, for the DM's own
    /// dashboard, which reads "the guy next to Lark" from it.
    places: BTreeMap<Uuid, Vec<Place>>,
    /// Rooms whose DM shows Bloodied (R135). The dashboard sends the choice again after a
    /// restart, so it stays in memory; until then nobody sees it.
    bloodied: BTreeSet<Uuid>,
    /// When the DM's map bridge last asked for each room's table (R140). Memory only.
    mapped: BTreeMap<Uuid, Instant>,
    /// The Owlbear room each DM's map is in (R167), so sheets can open it. The DM's
    /// helper keeps it between sessions (R251).
    map_rooms: BTreeMap<Uuid, String>,
}

/// A bridge that has not asked for this long is closed, matching the dashboard's "Linked".
const MAP_QUIET: Duration = Duration::from_secs(15);

/// One linked token's spot, from the DM's tabletop extension.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SpotReport {
    pub row: Uuid,
    pub spot: initiative::MapSpot,
}

/// Where one creature's token stands: its centre and width, in grid squares.
#[derive(Debug, Clone, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Place {
    pub row: Uuid,
    pub x: f64,
    pub y: f64,
    pub size: f64,
}

/// Rows a map template covers, from the DM's tabletop extension.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InsideReport {
    pub template: Uuid,
    pub rows: Vec<Uuid>,
}

/// Most templates one inside report may describe.
pub const MAX_INSIDE_REPORTS: usize = 64;
/// Most token spots one report may carry.
pub const MAX_SPOT_REPORTS: usize = 500;

/// R91: HP as a share of the maximum, rounded to a twentieth so no number can be read back.
fn hp_fraction(current: u32, max: u32) -> f64 {
    (f64::from(current.min(max)) / f64::from(max) * 20.0).round() / 20.0
}

/// The downed state and conditions a player's shared vitals put on their row, for the map and
/// for other players' turn lists.
fn add_sheet_status(row: &mut serde_json::Value, vitals: &Vitals) {
    // R104: a player at 0 HP is down, dying until stable or dead.
    if vitals.current_hp == Some(0) {
        let saves = vitals.death_saves.clone().unwrap_or_default();
        row["down"] = serde_json::json!(true);
        row["stable"] = serde_json::json!(saves.stable && !saves.dead);
        row["dead"] = serde_json::json!(saves.dead);
    }
    // R104: the conditions the sheet shows. Invisibility cast on a player reaches their sheet
    // as an Invisible condition, so it shows here.
    if !vitals.conditions.is_empty() {
        row["conditions"] = serde_json::json!(vitals.conditions);
    }
}

/// R263: what a player's token calls them between fights. Everyone in the Owlbear room can read a
/// token's notes, so it isn't the member's own ID.
fn seat(room: Uuid, member: Uuid) -> Uuid {
    let hash = Sha256::digest([room.as_bytes().as_slice(), member.as_bytes()].concat());
    uuid::Builder::from_random_bytes(hash[..16].try_into().unwrap()).into_uuid()
}

impl RoomService {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, PartyError> {
        Ok(Self {
            db: store::open(path.as_ref())?,
            live: Connections::new(),
            inside: BTreeMap::new(),
            spots: BTreeMap::new(),
            places: BTreeMap::new(),
            bloodied: BTreeSet::new(),
            mapped: BTreeMap::new(),
            map_rooms: BTreeMap::new(),
        })
    }

    pub fn execute(&mut self, principal: Principal, cmd: &Command) -> Result<Receipt, PartyError> {
        if cmd.version != VERSION {
            return Err(Rejection::UnsupportedVersion.into());
        }
        let request = serde_json::to_string(&cmd.command)?;
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if let Some(result) = store::replay(&tx, cmd, principal, &request)? {
            return Ok(result?);
        }
        let result = match (&cmd.command, store::load(&tx, cmd.room_id)?) {
            (Operation::Create { .. }, _) if principal != Principal::LocalHost => {
                Err(Rejection::Forbidden)
            }
            (Operation::Create { .. }, Some(_)) => Err(Rejection::InvalidTransition),
            (Operation::Create { mode, name }, None) => Room::create(*mode, name),
            (_, Some(mut room)) => room
                .apply(principal, &cmd.command, cmd.room_id, &self.live)
                .map(|change| (room, change)),
            (_, None) => Err(Rejection::UnknownRoom),
        };
        let (outcome, connection) = match result {
            Ok((mut room, change)) => {
                room.order_offers(&change);
                store::save(&tx, cmd.room_id, &room, &change)?;
                (Ok(change.receipt), change.connection)
            }
            // A lease may lapse between a guest's last roster poll and its next
            // outbox send. Resume must be able to retry the same delivery ID.
            Err(Rejection::Disconnected)
                if matches!(
                    cmd.command,
                    Operation::Send { .. }
                        | Operation::EndGrant { .. }
                        | Operation::Initiative(_)
                        | Operation::WindowReply { .. }
                ) =>
            {
                return Err(Rejection::Disconnected.into());
            }
            Err(reason) => (Err(reason), ConnectionChange::None),
        };
        store::remember(&tx, cmd, principal, &request, &outcome)?;
        tx.commit()?;
        match connection {
            ConnectionChange::None => (),
            ConnectionChange::Online(id) => {
                // The token look outlives a reconnect, so the map keeps the player's portrait.
                let token = self
                    .live
                    .get(&(cmd.room_id, id))
                    .and_then(|p| p.token.clone());
                self.live.insert(
                    (cmd.room_id, id),
                    Presence {
                        online: true,
                        inspection: None,
                        publication_session: Uuid::new_v4(),
                        publication_revision: 0,
                        token,
                        reach: None,
                    },
                );
            }
            ConnectionChange::Offline(id) => {
                self.live.entry((cmd.room_id, id)).or_default().online = false
            }
            ConnectionChange::Leave(id) => {
                self.live.remove(&(cmd.room_id, id));
            }
            ConnectionChange::Close => self.live.retain(|(room, _), _| room != &cmd.room_id),
        }
        Ok(outcome?)
    }

    /// Replace the owner's DM projection. Never enters the command journal or event stream.
    pub fn publish(
        &mut self,
        principal: Principal,
        room_id: Uuid,
        publication: Publication,
    ) -> Result<(), PartyError> {
        self.publish_ordered(principal, room_id, publication, None)
    }

    pub fn publish_ordered(
        &mut self,
        principal: Principal,
        room_id: Uuid,
        publication: Publication,
        order: Option<(Uuid, u64)>,
    ) -> Result<(), PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        let id = room.active(principal)?;
        if room.mode != HostMode::Dm {
            return Err(Rejection::Forbidden.into());
        }
        let presence = self
            .live
            .get_mut(&(room_id, id))
            .filter(|p| p.online)
            .ok_or(Rejection::Disconnected)?;
        if let Some((session, revision)) = order {
            if session != presence.publication_session {
                return Err(Rejection::Disconnected.into());
            }
            if revision <= presence.publication_revision {
                return Ok(());
            }
            presence.publication_revision = revision;
        }
        presence.inspection = match publication {
            Publication::PartyNameOnly => None,
            other => Some(other),
        };
        Ok(())
    }

    /// A connected player sets how their map token looks. Replaces the previous look.
    pub fn set_token_look(
        &mut self,
        principal: Principal,
        room_id: Uuid,
        look: TokenLook,
    ) -> Result<(), PartyError> {
        if !look.valid() {
            return Err(Rejection::InvalidInput.into());
        }
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        let id = room.active(principal)?;
        if room.mode != HostMode::Dm {
            return Err(Rejection::Forbidden.into());
        }
        let presence = self
            .live
            .get_mut(&(room_id, id))
            .filter(|p| p.online)
            .ok_or(Rejection::Disconnected)?;
        presence.token = Some(look);
        Ok(())
    }

    /// R264: show how far a player's attack or spell reaches on the DM's map, or stop showing it.
    /// Live only, like the token look: it is gone with the turn, the fight or the connection.
    pub fn show_reach(
        &mut self,
        principal: Principal,
        room_id: Uuid,
        reach: Option<Reach>,
    ) -> Result<(), PartyError> {
        if reach.as_ref().is_some_and(|reach| !reach.valid()) {
            return Err(Rejection::InvalidInput.into());
        }
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        let id = room.active(principal)?;
        if room.mode != HostMode::Dm {
            return Err(Rejection::Forbidden.into());
        }
        let presence = self
            .live
            .get_mut(&(room_id, id))
            .filter(|p| p.online)
            .ok_or(Rejection::Disconnected)?;
        presence.reach = reach.map(|reach| (reach, room.fight.turn_mark()));
        Ok(())
    }

    /// The range a connected member shows, unless the turn has changed since.
    fn reach(&self, room: &Room, room_id: Uuid, member: Uuid) -> Option<&Reach> {
        let presence = self.live.get(&(room_id, member)).filter(|p| p.online)?;
        let (reach, shown) = presence.reach.as_ref()?;
        (*shown == room.fight.turn_mark()).then_some(reach)
    }

    /// R110: the portraits of the room's active members, for a player's turn list. Any active
    /// member may ask; the same pictures already go on the shared map.
    pub fn portraits(
        &self,
        principal: Principal,
        room_id: Uuid,
    ) -> Result<BTreeMap<Uuid, String>, PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        room.active(principal)?;
        Ok(room
            .members
            .iter()
            .filter(|(_, m)| m.active)
            .filter_map(|(&id, _)| {
                let url = self
                    .live
                    .get(&(room_id, id))?
                    .token
                    .as_ref()?
                    .portrait
                    .clone()?;
                Some((id, url))
            })
            .collect())
    }

    /// Current display projection and one page of authorized events from the same DB snapshot.
    pub fn poll(
        &self,
        principal: Principal,
        room_id: Uuid,
        after: u64,
    ) -> Result<RoomView, PartyError> {
        let tx = self.db.unchecked_transaction()?;
        let room = store::load(&tx, room_id)?.ok_or(Rejection::UnknownRoom)?;
        let id = room.active(principal)?;
        if !self.live.get(&(room_id, id)).is_some_and(|p| p.online) {
            return Err(Rejection::Disconnected.into());
        }
        let dm = principal == Principal::LocalHost && room.mode == HostMode::Dm;
        let members = room
            .members
            .iter()
            .filter(|(_, m)| m.active)
            .map(|(&member_id, m)| {
                let presence = self.live.get(&(room_id, member_id));
                MemberView {
                    member_id,
                    name: m.name.clone(),
                    online: presence.is_some_and(|p| p.online),
                    inspection: if dm {
                        presence.and_then(|p| p.inspection.clone())
                    } else {
                        None
                    },
                    look: presence
                        .and_then(|p| p.token.as_ref())
                        .map(|look| TokenLook {
                            class: look.class.clone(),
                            portrait: if dm { look.portrait.clone() } else { None },
                            aura: None,
                            darkvision: None,
                        }),
                    aura: presence.and_then(|p| p.token.as_ref()?.aura),
                    portrait_tag: presence
                        .and_then(|p| p.token.as_ref())
                        .and_then(TokenLook::portrait_tag),
                }
            })
            .collect();
        let events = store::events(&tx, room_id, id, after)?;
        let cursor = events.last().map_or(after, |d| d.cursor);
        Ok(RoomView {
            version: VERSION,
            room_id,
            self_id: id,
            mode: room.mode,
            dm_id: if room.mode == HostMode::Dm {
                Some(room.identity(Principal::LocalHost)?)
            } else {
                None
            },
            members,
            publication_session: (room.mode == HostMode::Dm && !dm)
                .then(|| self.live[&(room_id, id)].publication_session),
            combat: (room.mode == HostMode::Dm).then(|| {
                let mut combat = room.combat(id, dm);
                // R140: sheets offer a map template by default only while a map is there.
                if self
                    .mapped
                    .get(&room_id)
                    .is_some_and(|at| at.elapsed() < MAP_QUIET)
                {
                    combat["map_linked"] = true.into();
                    // R264: always there with a map, so a sheet knows this helper can show one.
                    combat["reach"] = serde_json::json!(self.reach(&room, room_id, id));
                    // Old places would point at the wrong creature, so they go with the link.
                    if let Some(places) = self.places.get(&room_id).filter(|_| dm) {
                        combat["places"] = serde_json::json!(places);
                    }
                }
                // R167: kept when the bridge goes quiet, because the Owlbear room is still there.
                if let Some(map) = self.map_rooms.get(&room_id) {
                    combat["map_room"] = map.as_str().into();
                }
                if !dm {
                    self.add_statuses(&room, room_id, id, &mut combat);
                }
                self.add_inside(&room, room_id, dm, &mut combat);
                if dm {
                    let spots = self.spots.get(&room_id);
                    combat["spots"] = serde_json::json!(spots.cloned().unwrap_or_default());
                }
                combat
            }),
            encounter: room.encounter,
            offers: room.addressed_offers(id),
            questions: room.questions(id),
            announcements: room.announcements,
            events,
            cursor,
        })
    }

    /// DM-only, player-safe projection of the current encounter for a virtual tabletop link.
    /// See `initiative::Fight::table_view`.
    pub fn table_view(
        &self,
        principal: Principal,
        room_id: Uuid,
    ) -> Result<serde_json::Value, PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        room.active(principal)?;
        if principal != Principal::LocalHost || room.mode != HostMode::Dm {
            return Err(Rejection::Forbidden.into());
        }
        let mut encounter = room.fight.table_view();
        // R263: players in the room who aren't in the order, whose tokens are on the map anyway.
        let ordered = |member: &Uuid| {
            let rows = encounter["rows"].as_array().into_iter().flatten();
            rows.filter(|row| row["kind"] == "player")
                .any(|row| row["member_id"] == member.to_string())
        };
        let seats: Vec<serde_json::Value> = room
            .members
            .iter()
            .filter(|(id, m)| m.active && !m.is_host() && !ordered(id))
            .map(|(id, m)| {
                let look = self.live.get(&(room_id, *id)).and_then(|p| p.token.as_ref());
                serde_json::json!({"id": seat(room_id, *id), "kind": "player", "member_id": id, "name": m.name, "look": look})
            })
            .collect();
        encounter["seats"] = serde_json::json!(seats);
        // R264: ranges players are showing, each around its player's token.
        let reaches: Vec<serde_json::Value> = encounter["rows"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|row| row["kind"] == "player")
            .filter_map(|row| {
                let member = row["member_id"].as_str()?.parse().ok()?;
                let reach = self.reach(&room, room_id, member)?;
                Some(serde_json::json!({"row": row["id"], "member_id": member, "reach": reach}))
            })
            .collect();
        encounter["reaches"] = serde_json::json!(reaches);
        // Player tokens use the class and portrait each connected player's sheet sent.
        if let Some(rows) = encounter["rows"].as_array_mut() {
            for row in rows.iter_mut().filter(|row| row["kind"] == "player") {
                let member = row["member_id"].as_str().and_then(|id| id.parse().ok());
                if let Some(member) = member {
                    row["seat"] = serde_json::json!(seat(room_id, member));
                }
                let look = member
                    .and_then(|member| self.live.get(&(room_id, member)))
                    .and_then(|presence| presence.token.as_ref());
                // R155: a player without the app has no sheet, and carries its own look.
                if let Some(look) = look {
                    row["look"] = serde_json::json!(look);
                }
                // R91: a shared HP fraction (rounded to a twentieth) for the optional ally HP bar.
                let vitals = self.row_vitals(room_id, row);
                if let Some((current, max)) =
                    vitals.and_then(|v| Some((v.current_hp?, v.max_hp.filter(|m| *m > 0)?)))
                {
                    row["hp_fraction"] = serde_json::json!(hp_fraction(current, max));
                }
                if let Some(vitals) = vitals {
                    add_sheet_status(row, vitals);
                }
            }
        }
        Ok(serde_json::json!({"room_id": room_id, "encounter": encounter}))
    }

    /// R153: the DM's table screen, a page players read on a TV or projector. Only the DM's
    /// own helper may ask, and everything in the answer is safe to show the table.
    pub fn screen_view(
        &self,
        principal: Principal,
        room_id: Uuid,
    ) -> Result<serde_json::Value, PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        room.active(principal)?;
        if principal != Principal::LocalHost || room.mode != HostMode::Dm {
            return Err(Rejection::Forbidden.into());
        }
        let mut view = room.fight.screen_view(self.bloodied.contains(&room_id));
        if let Some(rows) = view["rows"].as_array_mut() {
            for row in rows.iter_mut().filter(|row| row["kind"] == "player") {
                if let Some(vitals) = self.row_vitals(room_id, row) {
                    add_sheet_status(row, vitals);
                }
                if let Some(row) = row.as_object_mut() {
                    row.remove("member_id");
                }
            }
        }
        // Who is at the table, for the screen between fights.
        let dm = room.identity(Principal::LocalHost)?;
        view["party"] = serde_json::json!(
            room.members
                .iter()
                .filter(|(id, m)| m.active && **id != dm)
                .map(|(_, m)| m.name.as_str())
                .chain(room.fight.guest_names())
                .collect::<Vec<_>>()
        );
        Ok(view)
    }

    /// The vitals the player in this row shares, if any.
    fn row_vitals(&self, room_id: Uuid, row: &serde_json::Value) -> Option<&Vitals> {
        let member = row["member_id"].as_str()?.parse::<Uuid>().ok()?;
        match self.live.get(&(room_id, member))?.inspection.as_ref()? {
            Publication::Vitals { vitals } | Publication::CharacterDetails { vitals, .. } => {
                Some(vitals)
            }
            Publication::PartyNameOnly => None,
        }
    }

    /// The DM's map bridge asked for this room's table just now (R140).
    pub fn saw_map(&mut self, room_id: Uuid) {
        self.mapped.insert(room_id, Instant::now());
    }

    /// The DM's Owlbear room, as its address names it (R167, R251). Players' sheets put this ID in a
    /// link, so anything that doesn't look like one is ignored.
    pub fn set_map_room(&mut self, room_id: Uuid, map: &str) {
        let valid = (1..=64).contains(&map.len())
            && map
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'));
        if valid {
            self.map_rooms.insert(room_id, map.into());
        }
    }

    pub fn map_room(&self, room_id: Uuid) -> Option<&str> {
        self.map_rooms.get(&room_id).map(String::as_str)
    }

    pub fn forget_map_room(&mut self, room_id: Uuid) {
        self.map_rooms.remove(&room_id);
    }

    /// The DM's Bloodied setting (R91), which also covers the players' turn lists (R135).
    pub fn show_bloodied(&mut self, room_id: Uuid, show: bool) {
        if show {
            self.bloodied.insert(room_id);
        } else {
            self.bloodied.remove(&room_id);
        }
    }

    /// R135: what the map shows on a token, for a player's turn list. A revealed enemy gets its
    /// conditions, whether it is down, and Bloodied when the DM shows that. Another player gets
    /// the conditions and downed state their sheet shares. Hidden enemies get nothing.
    fn add_statuses(
        &self,
        room: &Room,
        room_id: Uuid,
        viewer: Uuid,
        combat: &mut serde_json::Value,
    ) {
        let statuses = room.fight.enemy_statuses(self.bloodied.contains(&room_id));
        let Some(rows) = combat["rows"].as_array_mut() else {
            return;
        };
        for row in rows {
            let id = row["id"].as_str().and_then(|id| id.parse::<Uuid>().ok());
            if let Some(status) = id.and_then(|id| statuses.get(&id)) {
                for (key, value) in status {
                    row[key] = value.clone();
                }
            } else if row["shared"].is_array()
                && row["member_id"] != serde_json::json!(viewer)
                && let Some(vitals) = self.row_vitals(room_id, row)
            {
                add_sheet_status(row, vitals);
            }
        }
    }

    /// The command for damage or healing the DM gives a linked token on the map (R95): an
    /// enemy HP edit, or an offer to a player's sheet. The caller runs it like any DM command.
    pub fn map_hp(
        &self,
        principal: Principal,
        room_id: Uuid,
        row: Uuid,
        healing: bool,
        amount: u32,
    ) -> Result<Operation, PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        room.active(principal)?;
        if principal != Principal::LocalHost || room.mode != HostMode::Dm {
            return Err(Rejection::Forbidden.into());
        }
        Ok(match room.fight.map_hp(row, healing, amount)? {
            initiative::MapHp::Enemy(edit) => Operation::Initiative(edit),
            initiative::MapHp::Player(recipient) => {
                let amount = std::num::NonZeroU32::new(amount).ok_or(Rejection::InvalidInput)?;
                Operation::Send {
                    action_id: Uuid::new_v4(),
                    recipient,
                    source: "DM".into(),
                    effect: if healing {
                        Effect::Healing(amount)
                    } else {
                        Effect::Damage(amount)
                    },
                }
            }
            initiative::MapHp::Companion(recipient, local_id) => Operation::Send {
                action_id: Uuid::new_v4(),
                recipient,
                source: "DM".into(),
                effect: Effect::Companion(CompanionHp {
                    local_id,
                    change: if healing {
                        HpKind::Healing
                    } else {
                        HpKind::Damage
                    },
                    amount: std::num::NonZeroU32::new(amount).ok_or(Rejection::InvalidInput)?,
                }),
            },
        })
    }

    /// R265: the command that shows the enemies players can now see on the map, or none when
    /// none of these was waiting for that.
    pub fn map_seen(
        &self,
        principal: Principal,
        room_id: Uuid,
        rows: &[Uuid],
    ) -> Result<Option<Operation>, PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        room.active(principal)?;
        if principal != Principal::LocalHost || room.mode != HostMode::Dm {
            return Err(Rejection::Forbidden.into());
        }
        if rows.len() > MAX_SPOT_REPORTS {
            return Err(Rejection::InvalidInput.into());
        }
        Ok(room.fight.seen(rows).map(Operation::Initiative))
    }

    /// R267: the command that reveals or hides an enemy from its token on the map.
    pub fn map_reveal(
        &self,
        principal: Principal,
        room_id: Uuid,
        row: Uuid,
        revealed: bool,
    ) -> Result<Operation, PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        room.active(principal)?;
        if principal != Principal::LocalHost || room.mode != HostMode::Dm {
            return Err(Rejection::Forbidden.into());
        }
        Ok(Operation::Initiative(room.fight.map_reveal(row, revealed)))
    }

    /// R240: temporary HP from the DM, as an offer to a player's sheet. The dashboard tracks none
    /// for the creatures it keeps itself.
    pub fn temporary_hp(
        &self,
        principal: Principal,
        room_id: Uuid,
        row: Uuid,
        amount: u32,
    ) -> Result<Operation, PartyError> {
        let mut op = self.map_hp(principal, room_id, row, true, amount)?;
        match &mut op {
            Operation::Send { effect, .. } => {
                match effect {
                    Effect::Healing(amount) => *effect = Effect::TemporaryHp(*amount),
                    Effect::Companion(hp) => hp.change = HpKind::TemporaryHp,
                    _ => {}
                }
                Ok(op)
            }
            _ => Err(Rejection::InvalidInput.into()),
        }
    }

    /// R165: damage several linked tokens boxed on the map, each with its own amount. Goes
    /// through the Damage several queue and is applied at once, so enemies lose HP, players get
    /// damage on their sheets and the log reads the same as from the dashboard.
    pub fn map_hits(
        &mut self,
        principal: Principal,
        room_id: Uuid,
        hits: Vec<initiative::AreaResult>,
    ) -> Result<(), PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        room.active(principal)?;
        if principal != Principal::LocalHost || room.mode != HostMode::Dm {
            return Err(Rejection::Forbidden.into());
        }
        let request = room.fight.map_hits(&hits)?;
        let id = request.id;
        for edit in [
            initiative::Edit::QueueDamage { request },
            initiative::Edit::ApplyArea { id, results: hits },
        ] {
            // Each edit moves the fight's revision on.
            let fight = store::load(&self.db, room_id)?
                .ok_or(Rejection::UnknownRoom)?
                .fight;
            self.execute(
                principal,
                &Command {
                    version: VERSION,
                    room_id,
                    command_id: Uuid::new_v4(),
                    command: Operation::Initiative(fight.edit_now(edit)),
                },
            )?;
        }
        Ok(())
    }

    /// Replace the DM tabletop's record of who is inside each template. DM-only. Reports for
    /// templates that are gone are dropped, and rows that are not in the encounter are ignored.
    pub fn report_inside(
        &mut self,
        principal: Principal,
        room_id: Uuid,
        reports: Vec<InsideReport>,
    ) -> Result<(), PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        room.active(principal)?;
        if principal != Principal::LocalHost || room.mode != HostMode::Dm {
            return Err(Rejection::Forbidden.into());
        }
        if reports.len() > MAX_INSIDE_REPORTS {
            return Err(Rejection::InvalidInput.into());
        }
        let templates = room.fight.template_ids();
        let mut inside = BTreeMap::new();
        for report in reports {
            if !templates.contains(&report.template) {
                continue;
            }
            let mut rows: Vec<Uuid> = report
                .rows
                .into_iter()
                .filter(|row| room.fight.has_row(*row))
                .collect();
            rows.sort();
            rows.dedup();
            inside.insert(report.template, rows);
        }
        self.inside.insert(room_id, inside);
        Ok(())
    }

    /// Replace the DM tabletop's record of where enemy tokens stand (R109). DM-only. Spots
    /// for rows that are not enemies in the encounter, or that look wrong, are dropped.
    pub fn report_spots(
        &mut self,
        principal: Principal,
        room_id: Uuid,
        reports: Vec<SpotReport>,
    ) -> Result<(), PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        room.active(principal)?;
        if principal != Principal::LocalHost || room.mode != HostMode::Dm {
            return Err(Rejection::Forbidden.into());
        }
        if reports.len() > MAX_SPOT_REPORTS {
            return Err(Rejection::InvalidInput.into());
        }
        let spots = reports
            .into_iter()
            .filter(|r| r.spot.valid() && room.fight.has_enemy(r.row))
            .map(|r| (r.row, r.spot))
            .collect();
        self.spots.insert(room_id, spots);
        Ok(())
    }

    /// Replace the DM tabletop's record of where every token stands (R244). DM-only. Creatures
    /// that are not in the encounter, or numbers that look wrong, are dropped.
    pub fn report_places(
        &mut self,
        principal: Principal,
        room_id: Uuid,
        mut places: Vec<Place>,
    ) -> Result<(), PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        room.active(principal)?;
        if principal != Principal::LocalHost || room.mode != HostMode::Dm {
            return Err(Rejection::Forbidden.into());
        }
        if places.len() > MAX_SPOT_REPORTS {
            return Err(Rejection::InvalidInput.into());
        }
        places.retain(|p| {
            [p.x, p.y].iter().all(|n| n.is_finite() && n.abs() < 1e6)
                && (0.1..=100.0).contains(&p.size)
                && room.fight.has_row(p.row)
        });
        self.places.insert(room_id, places);
        Ok(())
    }

    fn add_inside(&self, room: &Room, room_id: Uuid, dm: bool, combat: &mut serde_json::Value) {
        let Some(reports) = self.inside.get(&room_id) else {
            return;
        };
        let Some(templates) = combat["templates"].as_array_mut() else {
            return;
        };
        for template in templates {
            let Some(rows) = template["id"]
                .as_str()
                .and_then(|id| id.parse::<Uuid>().ok())
                .and_then(|id| reports.get(&id))
            else {
                continue;
            };
            let shown: Vec<&Uuid> = rows
                .iter()
                .filter(|row| dm || room.fight.shown_to_players(**row))
                .collect();
            template["inside"] = serde_json::json!(shown);
        }
    }

    /// DM-only portable copy of the current encounter position. See `initiative::PortableEncounter`.
    pub fn export_encounter(
        &self,
        principal: Principal,
        room_id: Uuid,
    ) -> Result<initiative::PortableEncounter, PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        room.active(principal)?;
        if principal != Principal::LocalHost || room.mode != HostMode::Dm {
            return Err(Rejection::Forbidden.into());
        }
        let none = BTreeMap::new();
        Ok(room.fight.export(self.spots.get(&room_id).unwrap_or(&none)))
    }

    pub fn check_window(
        &self,
        principal: Principal,
        room_id: Uuid,
        window: interruptions::WindowRef,
    ) -> Result<interruptions::QuestionView, PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        Ok(room.check_window(room.identity(principal)?, window)?)
    }

    pub fn clock_page(
        &self,
        principal: Principal,
        room_id: Uuid,
        after: u64,
    ) -> Result<Vec<Delivery>, PartyError> {
        let id = self.member_id(principal, room_id)?;
        store::read_events(&self.db, room_id, id, after, true)
    }

    /// Restricted receipt recovery also works after leave or close, without restoring membership.
    pub fn reconcile(&self, principal: Principal, room_id: Uuid) -> Result<Vec<Offer>, PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        Ok(room.addressed_offers(room.identity(principal)?))
    }

    pub fn member_id(&self, principal: Principal, room_id: Uuid) -> Result<Uuid, PartyError> {
        let room = store::load(&self.db, room_id)?.ok_or(Rejection::UnknownRoom)?;
        Ok(room.identity(principal)?)
    }
}

pub mod character_form;
mod clipboard;
mod door;
mod finder;
#[cfg(not(windows))]
mod host;
mod lan;
mod map_window;
mod monster_library;
mod owlbear;
mod phone;
mod places;
pub mod player;
mod practice;
mod recording;
mod rules;
mod screen;
mod tv;
mod vault;
mod voice;
mod voice_engine;
use aurora_combat_tracker::party::initiative::FightEdit;
use aurora_combat_tracker::party::interruptions::{Reply, WindowRef};
use aurora_combat_tracker::party::{PartyError, Principal, RoomService, wire::*};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::{BufRead, Write},
    net::{Ipv4Addr, SocketAddr},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};
use uuid::Uuid;
use vault::Vault;
type Error = Box<dyn std::error::Error + Send + Sync>;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Invite {
    version: u16,
    room: Uuid,
    endpoint: SocketAddr,
    secret: Uuid,
    certificate: String,
    fingerprint: String,
}
impl Invite {
    fn der(&self) -> Result<Vec<u8>, Error> {
        let der = B64.decode(&self.certificate)?;
        if B64.encode(Sha256::digest(&der)) != self.fingerprint {
            return Err(join_problem("Host identity could not be verified".into()).into());
        }
        Ok(der)
    }
    fn encode(&self) -> String {
        format!(
            "aurora-party.{}",
            B64.encode(serde_json::to_vec(self).unwrap())
        )
    }
    fn decode(text: &str) -> Result<Self, Error> {
        // A chat app can wrap the line, and people copy the words around it.
        let read = |words: &[&str]| {
            let code = (words.concat().chars())
                .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
                .collect::<String>();
            serde_json::from_slice::<Self>(&B64.decode(code).ok()?).ok()
        };
        let invite = text
            .split_once("aurora-party.")
            .filter(|(_, rest)| rest.len() <= 8192)
            .and_then(|(_, rest)| {
                let words = rest.split_whitespace().take(200).collect::<Vec<_>>();
                (1..=words.len()).rev().find_map(|end| read(&words[..end]))
            })
            .ok_or(
                "That isn't the whole invitation. Ask your DM to press Copy invite again, and \
                 paste everything it copied.",
            )?;
        if invite.version != VERSION {
            return Err("Your DM has a different version of the app. Install the same one.".into());
        }
        invite.der()?;
        Ok(invite)
    }
}

#[derive(Clone, Serialize, Deserialize)]
struct Saved {
    role: String,
    name: String,
    invite: Invite,
    key: Option<String>,
    credential: Uuid,
    join_id: Uuid,
    invites_open: bool,
    /// R268: the DM's short invitation code.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    code: Option<finder::Key>,
    /// R152: the code phones join with while the DM has the phone page on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    phone_code: Option<String>,
    /// R158: the port smart TVs open the table screen on, while the DM has that on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tv_port: Option<u16>,
    /// R251: the DM's Owlbear room, from its invite link.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    map_link: Option<MapLink>,
    /// Every Owlbear room whose link is known, so a DM with several gives each only once.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    map_links: Vec<MapLink>,
}
impl Saved {
    /// A player who hasn't been in this room yet.
    fn guest(name: String, invite: Invite) -> Self {
        Self {
            role: "guest".into(),
            name,
            key: None,
            invite,
            credential: Uuid::new_v4(),
            join_id: Uuid::new_v4(),
            invites_open: false,
            code: None,
            phone_code: None,
            tv_port: None,
            map_link: None,
            map_links: Vec::new(),
        }
    }
}
#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct MapLink {
    /// The room's ID in Owlbear's address. Owlbear doesn't tell it to extensions.
    id: String,
    /// What Owlbear calls the same room towards extensions: a hash that opens nothing, but
    /// shows when the DM is in another room than the link's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tag: Option<String>,
}
#[derive(Deserialize)]
struct Launch {
    mode: String,
    profile: String,
    name: String,
    #[serde(default)]
    invite: String,
    bind: Option<Ipv4Addr>,
    /// R250: this computer's addresses, the likeliest first, for a session that asks nothing.
    #[serde(default)]
    binds: Vec<Ipv4Addr>,
    /// 5etools bestiary files and folders a DM room loads into its library on start.
    #[serde(default)]
    bestiary: Vec<String>,
    /// R156: the combat scenes for the practice sheet. Only the Windows launcher sends them,
    /// because its scenes are inside its own program.
    #[serde(default)]
    scenes: Option<std::path::PathBuf>,
    /// R156: the practice fight keeps its files away from the user's own.
    #[serde(skip)]
    directory: Option<std::path::PathBuf>,
}
#[derive(Clone)]
enum Side {
    Host(lan::Shared),
    Guest(Arc<lan::Peer>),
}
#[derive(Clone)]
struct Local {
    cap: String,
    side: Side,
    status: Arc<tokio::sync::Mutex<Value>>,
    room: Uuid,
    binding: Uuid,
    monster_library: Option<std::path::PathBuf>,
    /// The launcher's bestiary load: null with none listed, `done: false` while it runs.
    bestiary: Arc<std::sync::Mutex<Value>>,
    vault: Vault,
    detached: Arc<AtomicBool>,
    publication_revision: Arc<AtomicU64>,
    owlbear: Option<owlbear::Link>,
    /// R153: the read-only table screen's own key and address.
    screen_key: String,
    screen_url: String,
    phones: Option<phone::Door>,
    practice: Option<practice::Practice>,
    tv: Option<tv::Door>,
    voice: Option<voice::Voice>,
    recorder: Option<recording::Recorder>,
    /// R250: what the DM should know about the network a session started on.
    network: Option<&'static str>,
    /// R263: this dashboard only plans fights.
    planning: bool,
    /// R252: the players' map, in a browser window of its own.
    map_window: map_window::MapWindow,
    copied: clipboard::Copied,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LocalOffer {
    room_id: Uuid,
    command_id: Uuid,
    command: lan::OfferCommand,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LocalRowHp {
    room_id: Uuid,
    row: Uuid,
    healing: bool,
    /// Temporary HP instead of healing (R240).
    #[serde(default)]
    temp: bool,
    amount: u32,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LocalInitiative {
    room_id: Uuid,
    command_id: Uuid,
    command: FightEdit,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LocalWindow {
    room_id: Uuid,
    command_id: Uuid,
    command: lan::WindowCommand,
}

async fn local(
    State(s): State<Local>,
    Path((cap, action)): Path<(String, String)>,
    headers: HeaderMap,
    method: axum::http::Method,
    body: Bytes,
) -> Response {
    if cap != s.cap || headers.get("origin").and_then(|v| v.to_str().ok()) != Some("null") {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut response = if method == axum::http::Method::OPTIONS {
        StatusCode::NO_CONTENT.into_response()
    } else {
        match local_action(&s, &action, &body).await {
            Ok(value) => Json(value).into_response(),
            Err(error) => (StatusCode::CONFLICT, error.to_string()).into_response(),
        }
    };
    local_headers(&mut response);
    response
}

fn local_headers(response: &mut Response) {
    for (key, value) in [
        ("access-control-allow-origin", "null"),
        ("access-control-allow-methods", "POST, OPTIONS"),
        ("access-control-allow-headers", "content-type"),
        ("access-control-allow-private-network", "true"),
        ("cache-control", "no-store"),
    ] {
        response.headers_mut().insert(key, value.parse().unwrap());
    }
}

async fn local_action(s: &Local, action: &str, body: &[u8]) -> Result<Value, Error> {
    let mut status = s.status.lock().await;
    if action == "detach" {
        s.detached.store(true, Ordering::Relaxed);
        return Ok(json!({"detached":true}));
    }
    if s.detached.load(Ordering::Relaxed) {
        return if action == "state" {
            Ok(json!({"state":"Party detached. Resume from the launcher.","ended":true}))
        } else {
            Err("Resume the party from the launcher".into())
        };
    }
    // R153: the table screen is for DM rooms, which are the ones with a map link.
    if action == "screen" {
        return match s.owlbear {
            Some(_) => Ok(json!({"url": s.screen_url})),
            None => Err("The table screen is for DM rooms".into()),
        };
    }
    if action == "clock" {
        let after: u64 = serde_json::from_slice(body)?;
        return match &s.side {
            Side::Guest(peer) => Ok(peer
                .call(Uuid::new_v4(), lan::Request::Clock { after })
                .await?),
            Side::Host(_) => Err("Player operation unavailable".into()),
        };
    }
    if action == "initiative" {
        let edit: LocalInitiative = serde_json::from_slice(body)?;
        if edit.room_id != s.room {
            return Err("Party room changed".into());
        }
        return match &s.side {
            Side::Guest(peer) => Ok(peer
                .call(
                    edit.command_id,
                    lan::Request::Initiative {
                        command: edit.command,
                    },
                )
                .await?),
            Side::Host(host) => Ok(json!(host.lock().await.command(
                Principal::LocalHost,
                edit.command_id,
                Operation::Initiative(edit.command)
            )?)),
        };
    }
    // UX rework A: the DM's damage or healing for a player (or an enemy) from the dashboard,
    // the same as the Owlbear token menu (R95).
    if action == "row_hp" {
        let hp: LocalRowHp = serde_json::from_slice(body)?;
        if hp.room_id != s.room {
            return Err("Party room changed".into());
        }
        return match &s.side {
            Side::Host(host) => {
                let mut host = host.lock().await;
                let op = if hp.temp {
                    (host.service).temporary_hp(Principal::LocalHost, s.room, hp.row, hp.amount)?
                } else {
                    host.service.map_hp(
                        Principal::LocalHost,
                        s.room,
                        hp.row,
                        hp.healing,
                        hp.amount,
                    )?
                };
                Ok(json!(host.command(
                    Principal::LocalHost,
                    Uuid::new_v4(),
                    op
                )?))
            }
            Side::Guest(_) => Err("DM operation unavailable".into()),
        };
    }
    if action == "window" {
        let window: LocalWindow = serde_json::from_slice(body)?;
        if window.room_id != s.room {
            return Err("Party room changed".into());
        }
        return match &s.side {
            Side::Guest(peer) => Ok(peer
                .call(
                    window.command_id,
                    lan::Request::Window {
                        command: window.command,
                    },
                )
                .await?),
            Side::Host(_) => Err("Player operation unavailable".into()),
        };
    }
    if action == "offer" {
        let offer: LocalOffer = serde_json::from_slice(body)?;
        if offer.room_id != s.room {
            return Err("Party room changed".into());
        }
        return match &s.side {
            Side::Guest(peer) => Ok(peer
                .call(
                    offer.command_id,
                    lan::Request::Offer {
                        command: offer.command,
                    },
                )
                .await?),
            Side::Host(host) => {
                let op = offer.command.operation(offer.command_id)?;
                Ok(json!(host.lock().await.command(
                    Principal::LocalHost,
                    offer.command_id,
                    op
                )?))
            }
        };
    }
    // R152: the phone page, from the dashboard's Room menu.
    if matches!(action, "phones" | "phones_on" | "phones_off") {
        let door = s.phones.as_ref().ok_or("Phones join DM rooms")?;
        return match action {
            "phones_on" => door.open().await,
            "phones_off" => door.close().await,
            _ => Ok(door.status().await),
        };
    }
    // R156: the practice fight's own buttons.
    if matches!(action, "practice_sheet" | "practice_restart") {
        let practice = s.practice.as_ref().ok_or("This is not a practice fight")?;
        return match action {
            "practice_sheet" => practice.sheet(serde_json::from_slice(body)?).await,
            _ => practice.start_over().await,
        };
    }
    // R158: the table screen for a smart TV, from the same menu, and the dashboard's colours for it.
    if matches!(action, "tv" | "tv_on" | "tv_off" | "tv_colors") {
        let tv = s.tv.as_ref().ok_or("The table screen is for DM rooms")?;
        return match action {
            "tv_on" => tv.open().await,
            "tv_off" => tv.close().await,
            "tv_colors" => tv.paint(serde_json::from_slice(body)?),
            _ => Ok(tv.status().await),
        };
    }
    if status["ended"] == true {
        if action == "state" {
            let mut view = status.clone();
            if let Side::Guest(peer) = &s.side
                && view["state"] != door::REFUSED
            {
                let reconciliation = peer.call(Uuid::new_v4(), lan::Request::Reconcile).await?;
                view["offers"] = reconciliation["offers"].clone();
                view["self_id"] = reconciliation["self_id"].clone();
            }
            return Ok(view);
        }
        return Err("Membership ended".into());
    }
    match &s.side {
        Side::Guest(peer) => match action {
            "state" => return Ok(status.clone()),
            "publish" => {
                let session = serde_json::from_value(status["publication_session"].clone())
                    .map_err(|_| "Connect to a DM room before sharing")?;
                let publication =
                    serde_json::from_slice(body).map_err(|_| "Invalid character publication")?;
                let revision = s.publication_revision.fetch_add(1, Ordering::Relaxed) + 1;
                return Ok(peer
                    .call(
                        Uuid::new_v4(),
                        lan::Request::Publish {
                            session,
                            revision,
                            publication,
                        },
                    )
                    .await?);
            }
            "token" => {
                let look = serde_json::from_slice(body).map_err(|_| "Invalid token look")?;
                return Ok(peer
                    .call(Uuid::new_v4(), lan::Request::Token { look })
                    .await?);
            }
            "reach" => {
                let reach = serde_json::from_slice(body).map_err(|_| "Invalid range")?;
                return Ok(peer
                    .call(Uuid::new_v4(), lan::Request::Reach { reach })
                    .await?);
            }
            // Someone still at the door has no seat to give up.
            "leave"
                if (status["state"].as_str()).is_some_and(|s| s.starts_with(door::KNOCKING)) => {}
            "leave" => {
                peer.call(Uuid::new_v4(), lan::Request::Leave).await?;
            }
            _ => return Err("Player operation unavailable".into()),
        },
        Side::Host(host) => {
            let mut h = host.lock().await;
            match action {
                "state" => {
                    let view = match h.service.poll(Principal::LocalHost, s.room, 0) {
                        Ok(view) => view,
                        Err(PartyError::Rejected(Rejection::Closed)) => {
                            return Ok(json!({
                                "state":"Room closed","ended":true,"role":h.saved.role,"room_id":s.room,
                                "self_id":h.service.member_id(Principal::LocalHost,s.room)?,
                                "offers":h.service.reconcile(Principal::LocalHost,s.room)?
                            }));
                        }
                        Err(err) => return Err(err.into()),
                    };
                    // The practice heroes answer while they hold their own lock, so let go first.
                    let (role, open) = (h.saved.role.clone(), h.saved.invites_open);
                    let (knocks, short) = (h.door.waiting(), h.findable);
                    drop(h);
                    let (practice, offers) = match &s.practice {
                        Some(practice) => {
                            (practice.status().await, practice.current(view.offers).await)
                        }
                        None => (Value::Null, view.offers),
                    };
                    return Ok(
                        json!({"role":role,"practice":practice,"state":"Hosting","members":view.members,"self_id":view.self_id,"open":open,"knocks":knocks,"short_invite":short,"game":short.then(|| finder::game(s.room)),"room_id":s.room,"combat":view.combat,"offers":offers,"announcements":view.announcements,
                            "network":s.network,
                            "planning":s.planning,
                            "owlbear_selected":s.owlbear.as_ref().map(|link| link.selection()),
                            "owlbear_boxed":s.owlbear.as_ref().map(|link| link.boxed()),
                            "owlbear_sight":s.owlbear.as_ref().map(|link| link.sight())}),
                    );
                }
                "owlbear" | "owlbear_code" | "owlbear_disconnect" | "owlbear_select"
                | "owlbear_markers" | "owlbear_window" | "owlbear_link" => {
                    let link = s.owlbear.as_ref().ok_or("Owlbear link is for DM rooms")?;
                    match action {
                        "owlbear_disconnect" => h.forget_maps()?,
                        "owlbear_link" => {
                            #[derive(Deserialize)]
                            struct Pasted {
                                link: String,
                            }
                            let pasted: Pasted = serde_json::from_slice(body)?;
                            let id = aurora_combat_tracker::owlbear::room_in_link(&pasted.link)
                                .ok_or("That isn't an Owlbear room's link. In Owlbear, click Invite Players to copy it.")?;
                            h.remember_map(id)?;
                        }
                        // The dashboard shows its box for the link now, so copying it is enough.
                        "owlbear" if h.saved.map_link.is_none() && link.heard() => {
                            if let Some(id) = s.copied.room() {
                                h.remember_map(&id)?;
                            }
                        }
                        _ => {}
                    }
                    if h.saved.map_link.is_some() || !link.heard() {
                        s.copied.stop();
                    }
                    let map = h.saved.map_link.as_ref().map(|link| link.id.clone());
                    return Ok(match action {
                        "owlbear_window" => {
                            let map = map.ok_or("Click Invite Players in Owlbear first, so Roundtable knows the room.")?;
                            s.map_window.open(&map)?
                        }
                        "owlbear_code" => link.new_code(),
                        "owlbear_select" => {
                            #[derive(Deserialize)]
                            struct Pick {
                                row: Option<Uuid>,
                            }
                            let pick: Pick = serde_json::from_slice(body)?;
                            link.dashboard_select(pick.row)
                        }
                        "owlbear_markers" => {
                            let markers: owlbear::TokenMarkers = serde_json::from_slice(body)?;
                            let sent = link.set_markers(markers);
                            // R135: players' turn lists follow the same choice.
                            h.service.show_bloodied(s.room, markers.bloodied);
                            sent
                        }
                        "owlbear_disconnect" => link.disconnect(),
                        _ => {
                            let mut view = link.status();
                            view["map_room"] = json!(map);
                            view
                        }
                    });
                }
                "rules" => {
                    let rules = serde_json::from_slice(body)?;
                    return Ok(json!(h.command(
                        Principal::LocalHost,
                        Uuid::new_v4(),
                        Operation::SetRules { rules },
                    )?));
                }
                "export_encounter" => {
                    return Ok(json!(
                        h.service.export_encounter(Principal::LocalHost, s.room)?
                    ));
                }
                "invite" | "long_invite" if h.saved.invites_open => {
                    let short = match (h.saved.invite.endpoint, &h.saved.code) {
                        (SocketAddr::V4(at), Some(key)) if h.findable && action == "invite" => {
                            Some(finder::code(*at.ip(), key))
                        }
                        _ => None,
                    };
                    let invite = short.unwrap_or_else(|| h.saved.invite.encode());
                    return Ok(json!({"invite":invite}));
                }
                "answer_knock" => {
                    #[derive(Deserialize)]
                    struct Answer {
                        id: Uuid,
                        admit: bool,
                    }
                    let answer: Answer = serde_json::from_slice(body)?;
                    h.door.answer(answer.id, answer.admit)?;
                    return Ok(json!({"ok":true}));
                }
                "rotate" | "seal" => {
                    let mut next = h.saved.clone();
                    next.invites_open = action == "rotate";
                    next.invite.secret = Uuid::new_v4();
                    next.code = Some(finder::Key::new());
                    // The old phone code stops working with the old invitation.
                    next.phone_code = next.phone_code.map(|_| phone::new_code());
                    h.vault.save(&next)?;
                    h.saved = next;
                    return Ok(json!({"ok":true}));
                }
                "remove_member" => {
                    let member_id = serde_json::from_slice(body)?;
                    return Ok(json!(h.command(
                        Principal::LocalHost,
                        Uuid::new_v4(),
                        Operation::RemoveMember { member_id },
                    )?));
                }
                "end" => {
                    h.command(Principal::LocalHost, Uuid::new_v4(), Operation::Close)?;
                }
                _ => return Err("Host operation unavailable".into()),
            }
        }
    }
    if action == "leave" {
        *status = json!({"state":"Left party","ended":true,"room_id":s.room});
        s.vault.retire(s.room, s.binding)?;
    }
    Ok(status.clone())
}

fn join_request(saved: &Saved) -> lan::Request {
    lan::Request::Join {
        invite: saved.invite.secret.to_string(),
        name: saved.name.clone(),
    }
}

/// Takes this player's seat again, or the one whose first acknowledgment was lost. Without an
/// invitation (R268), joining asks the DM, which only a player's own click may do.
async fn rejoin(peer: &lan::Peer, saved: &Saved) -> Result<(), String> {
    match peer.call(Uuid::new_v4(), lan::Request::Resume).await {
        Err(e) if e == "Membership unavailable" && !saved.invite.secret.is_nil() => {
            peer.call(saved.join_id, join_request(saved)).await?;
            // The same answer comes back for a seat the DM has since taken away.
            peer.call(Uuid::new_v4(), lan::Request::Resume).await?;
        }
        result => {
            result?;
        }
    }
    Ok(())
}

/// What a player reads when the invitation doesn't get them in.
fn join_problem(error: String) -> String {
    match error.as_str() {
        "Host unreachable" => "Can't reach your DM's computer. Check that you're on the same \
            Wi-Fi and that the DM has the game open. If they started a new one, ask for a new \
            invitation."
            .into(),
        "Host identity could not be verified" | "Invitation closed or replaced" => {
            "This invitation no longer works. Ask your DM for a new one.".into()
        }
        "Membership unavailable" => {
            "You're no longer in this game. To come back, use Join a party.".into()
        }
        "Room closed" => "The DM has ended this game. Ask for a new invitation.".into(),
        "Incompatible party version" => {
            "Your DM has a different version of the app. Install the same one.".into()
        }
        _ => error,
    }
}

/// `aurora-party rooms`: the open games on this network as one line of JSON, for the launcher
/// (R268). Windows names this computer's addresses, as it does for a session.
pub fn rooms(own: Vec<Ipv4Addr>) -> Result<(), Error> {
    println!("{}", player::runtime()?.block_on(open_rooms(own)));
    Ok(())
}

async fn open_rooms(own: Vec<Ipv4Addr>) -> Value {
    #[cfg(not(windows))]
    let own = if own.is_empty() {
        host::interfaces().into_iter().map(|(_, ip)| ip).collect()
    } else {
        own
    };
    let found = finder::rooms(&own).await.into_iter();
    json!(
        found
            .map(|invite| json!({"game":finder::game(invite.room),"invite":invite.encode()}))
            .collect::<Vec<_>>()
    )
}

/// Tries the room at an address that answered for it. The certificate in the invitation has to
/// match there too, so an answer from anyone else changes nothing.
async fn peer_moved(peer: &lan::Peer, saved: &Saved, endpoint: SocketAddr) -> bool {
    if peer.follow(endpoint).is_err() {
        return false;
    }
    let back = rejoin(peer, saved).await.is_ok();
    if !back {
        let _ = peer.follow(saved.invite.endpoint);
    }
    back
}

async fn guest(
    saved: Saved,
    vault: &Vault,
    new: bool,
    resuming: bool,
    status: Arc<tokio::sync::Mutex<Value>>,
) -> Result<Side, Error> {
    let mut saved = saved;
    let peer = Arc::new(lan::Peer::new(saved.clone())?);
    let mut seated = true;
    // R268: a game from the list, where the DM lets the player in.
    let mut asking = (new && saved.invite.secret.is_nil()).then(door::Asking::default);
    if new {
        // Persist the identity before admission so a lost first acknowledgment is retryable. At a
        // game from the list the player asks anew, and a fake one must leave nothing behind.
        if asking.is_none() {
            vault.pending(&saved)?;
        }
        let answer = match &mut asking {
            Some(asking) => asking.step(&peer, &saved).await.map(|()| Value::Null),
            None => peer.call(saved.join_id, join_request(&saved)).await,
        };
        match answer {
            // The sheet opens and keeps asking until the DM answers.
            Err(e) if e == door::KNOCKING => {
                let state = asking.as_ref().map(door::Asking::status);
                *status.lock().await = json!({"state":state,"role":"guest"});
            }
            // R253: last week's invitation still works when only the DM's address changed.
            Err(e) if asking.is_none() && e == "Host unreachable" => {
                let Some(endpoint) = finder::find(&saved.invite).await else {
                    return Err(join_problem(e).into());
                };
                peer.follow(endpoint)?;
                peer.call(saved.join_id, join_request(&saved))
                    .await
                    .map_err(join_problem)?;
                saved.invite.endpoint = endpoint;
            }
            result => {
                result.map_err(join_problem)?;
                asking = None;
            }
        }
    } else {
        let mut back = rejoin(&peer, &saved).await;
        if back.as_ref().is_err_and(|e| e == "Host unreachable")
            && let Some(endpoint) = finder::find(&saved.invite).await
        {
            peer.follow(endpoint)?;
            back = rejoin(&peer, &saved).await;
            if back.is_ok() {
                saved.invite.endpoint = endpoint;
            } else {
                peer.follow(saved.invite.endpoint)?;
            }
        }
        match back {
            Ok(()) => {}
            Err(e) if e == "Room closed" => {
                *status.lock().await = json!({"state":e,"ended":true,"room_id":saved.invite.room});
                return Ok(Side::Guest(peer));
            }
            // R241: after a power cut the players may be back before the DM. The sheet opens and
            // keeps trying. A pasted invitation is different: that one may simply be wrong.
            Err(e) if resuming && e == "Host unreachable" => {
                seated = false;
                *status.lock().await =
                    json!({"state":format!("Reconnecting · {e}"),"role":"guest"});
            }
            Err(e) => return Err(join_problem(e).into()),
        }
    }
    // A player still at the door has no party to come back to yet.
    if asking.is_none() {
        vault.save(&saved)?;
    }
    let binding_vault = vault.clone();
    let client = peer.clone();
    tokio::spawn(async move {
        let mut cursor = 0;
        // R110: portraits by member, refetched only when a poll shows a different tag.
        let mut portraits: HashMap<Uuid, (String, String)> = HashMap::new();
        let mut unreachable = 0_u32;
        while let Some(door) = &mut asking {
            tokio::time::sleep(Duration::from_secs(1)).await;
            if status.lock().await["ended"] == true {
                return;
            }
            let answer = door.step(&client, &saved).await;
            let mut state = status.lock().await;
            if state["ended"] == true {
                return;
            }
            match answer {
                Ok(_) => {
                    let _ = binding_vault.save(&saved);
                    asking = None;
                }
                // The DM's computer may be back in a moment.
                Err(e) if e == door::KNOCKING || e == "Host unreachable" => {
                    *state = json!({"state":door.status(),"role":"guest"});
                }
                Err(e) => {
                    *state =
                        json!({"state":join_problem(e),"ended":true,"room_id":saved.invite.room});
                }
            }
        }
        loop {
            // R253: the DM may be back at another address, so look for the room now and then.
            if unreachable % 5 == 1
                && let Some(endpoint) = finder::find(&saved.invite).await
                && endpoint != saved.invite.endpoint
                && peer_moved(&client, &saved, endpoint).await
            {
                saved.invite.endpoint = endpoint;
                let _ = binding_vault.save(&saved);
                seated = true;
                unreachable = 0;
            }
            // The room only takes this helper's sharing updates after a resume of its own.
            if !seated {
                match rejoin(&client, &saved).await {
                    Err(e) if e == "Host unreachable" => {
                        unreachable += 1;
                        tokio::time::sleep(Duration::from_secs(1)).await;
                        continue;
                    }
                    _ => seated = true, // The poll below reports anything else.
                }
            }
            let result = client
                .call(Uuid::new_v4(), lan::Request::Poll { cursor })
                .await
                .and_then(|value| {
                    let view: RoomView = serde_json::from_value(value)
                        .map_err(|_| "Invalid room projection".to_owned())?;
                    if view.version != VERSION || view.room_id != saved.invite.room {
                        return Err("Incompatible room projection".to_owned());
                    }
                    Ok(view)
                });
            let mut state = status.lock().await;
            if state["ended"] == true {
                return;
            }
            match result {
                Ok(view) => {
                    unreachable = 0;
                    cursor = view.cursor;
                    let stale = view.members.iter().any(|member| {
                        member.portrait_tag.as_ref()
                            != portraits.get(&member.member_id).map(|(tag, _)| tag)
                    });
                    if stale {
                        drop(state);
                        let fetched = client.call(Uuid::new_v4(), lan::Request::Portraits).await;
                        state = status.lock().await;
                        if state["ended"] == true {
                            return;
                        }
                        // An older host without portraits answers with an error: show none.
                        let urls: HashMap<Uuid, String> = fetched
                            .ok()
                            .and_then(|value| serde_json::from_value(value).ok())
                            .unwrap_or_default();
                        portraits = view
                            .members
                            .iter()
                            .filter_map(|member| {
                                let tag = member.portrait_tag.clone()?;
                                let url = urls.get(&member.member_id)?.clone();
                                Some((member.member_id, (tag, url)))
                            })
                            .collect();
                    }
                    let members: Vec<_> = view.members.into_iter().map(|member| {
                        let mut row = json!({
                            "member_id": member.member_id, "name": member.name, "online": member.online
                        });
                        if let Some(mut look) = member.look {
                            look.portrait = portraits
                                .get(&member.member_id)
                                .filter(|(tag, _)| Some(tag) == member.portrait_tag.as_ref())
                                .map(|(_, url)| url.clone());
                            row["look"] = json!(look);
                        }
                        if let Some(aura) = member.aura {
                            row["aura"] = json!(aura);
                        }
                        row
                    }).collect();
                    *state = json!({"role":"guest","state":"Joined","members":members,"self_id":view.self_id,"dm_id":view.dm_id,"publication_session":view.publication_session,"combat":view.combat,"room_id":view.room_id,"offers":view.offers,"questions":view.questions,"announcements":view.announcements});
                }
                Err(e) => {
                    if e == "Room closed" || e == "Membership unavailable" {
                        if e != "Room closed" {
                            let _ = binding_vault.retire(saved.invite.room, saved.join_id);
                        }
                        *state = json!({"state":e,"ended":true,"room_id":saved.invite.room,"self_id":state["self_id"]});
                        return;
                    }
                    *state = json!({"state":format!("Reconnecting · {e}"),"role":"guest"});
                    drop(state);
                    if e == "Host unreachable" {
                        unreachable += 1;
                    }
                    if e == "Resume required" {
                        let _ = client.call(Uuid::new_v4(), lan::Request::Resume).await;
                    }
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
            }
        }
    });
    Ok(Side::Guest(peer))
}

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
pub async fn serve() -> Result<(), Error> {
    let mut line = String::new();
    std::io::stdin().lock().read_line(&mut line)?;
    let cfg: Launch = serde_json::from_str(&line)?;
    let (ready, server) = start(cfg).await?;
    println!("{ready}");
    std::io::stdout().flush()?;
    // A closed launcher pipe (including a launcher crash) releases both listeners.
    std::thread::spawn(|| {
        let mut stop = String::new();
        let _ = std::io::stdin().read_line(&mut stop);
        std::process::exit(0);
    });
    server.await
}

/// Opens the party binding and the loopback sheet service. Returns the launcher's ready line
/// (`{"url","role"}`) and the service, which runs until the process exits.
async fn start(
    cfg: Launch,
) -> Result<(Value, impl std::future::Future<Output = Result<(), Error>>), Error> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    if cfg.mode != "resume"
        && (cfg.name.trim().is_empty()
            || cfg.name.chars().count() > 120
            || cfg.name.chars().any(char::is_control))
    {
        return Err("Enter a display name of 1 to 120 characters".into());
    }
    let practising = cfg.mode == "practice";
    // R263: planning needs a dashboard but no room anyone sees, so it gets a throwaway one.
    let planning = cfg.mode == "plan";
    let directory = match cfg.directory {
        Some(directory) => directory,
        None if practising => practice::fresh_directory(&crate::app_data()?, "Practice")?,
        None if planning => practice::fresh_directory(&crate::app_data()?, "Planning")?,
        None => crate::app_data()?,
    };
    // The DM's own monsters, maps and Owlbear pairing.
    let shelf = if planning {
        crate::app_data()?
    } else {
        directory.clone()
    };
    let mut mode = if practising || planning {
        "dm".into()
    } else {
        cfg.mode
    };
    // Nobody joins a practice fight or a plan from another computer.
    let mut bind = if practising || planning {
        Some(Ipv4Addr::LOCALHOST)
    } else {
        cfg.bind
    };
    let vault = Vault::new(&directory, cfg.profile)?;
    let mut network = None;
    let (mut map_link, mut map_links) = (None, Vec::new());
    // R250: Start session. Last time's room, on whatever network this computer is on now, or a
    // new room when there is none or the DM ended it.
    if mode == "session" {
        let last = vault.load(None)?.filter(|saved| saved.role == "dm");
        let old = last.as_ref().map(|saved| saved.invite.endpoint.ip());
        let address = cfg.binds.iter().find(|ip| old == Some((**ip).into()));
        let address = *address
            .or(cfg.binds.first())
            .unwrap_or(&Ipv4Addr::LOCALHOST);
        let open = match &last {
            Some(saved) => !matches!(
                RoomService::open(directory.join("party.sqlite3"))?.poll(
                    Principal::LocalHost,
                    saved.invite.room,
                    0
                ),
                Err(PartyError::Rejected(Rejection::Closed))
            ),
            None => false,
        };
        network = if address.is_loopback() {
            Some("none")
        } else if open && old != Some(address.into()) {
            Some("moved")
        } else {
            None
        };
        mode = if open { "resume" } else { "dm" }.into();
        bind = Some(address);
        if let Some(saved) = last {
            (map_link, map_links) = (saved.map_link, saved.map_links);
        }
    }
    let resuming = mode == "resume";
    let (mut saved, new) = match mode.as_str() {
        "resume" => (
            vault.load(None)?.ok_or(
                "There's no party to go back to with this character. Use Join a party with \
                     the invitation from your DM.",
            )?,
            false,
        ),
        "join" => {
            let invite = match finder::read_code(&cfg.invite) {
                Some((address, key)) => finder::open(address, &key).await?,
                None => Invite::decode(&cfg.invite)?,
            };
            if invite.version != VERSION {
                return Err(join_problem("Incompatible party version".into()).into());
            }
            let mut old = vault.load(Some(invite.room))?;
            // A certificate taken from the list was only trusted. An invitation knows better.
            if let Some(known) = &old
                && known.invite.fingerprint != invite.fingerprint
                && known.invite.secret.is_nil()
                && !invite.secret.is_nil()
            {
                vault.retire(known.invite.room, known.join_id)?;
                old = None;
            }
            if let Some(mut old) = old {
                if old.invite.fingerprint != invite.fingerprint {
                    return Err(join_problem("Host identity could not be verified".into()).into());
                }
                if old.key.is_some() {
                    return Err("You are hosting this party with this character.".into());
                }
                old.invite = invite;
                // Someone who left or was removed comes back with the invitation as a new member.
                let peer = lan::Peer::new(old.clone())?;
                let gone =
                    matches!(rejoin(&peer, &old).await, Err(e) if e == "Membership unavailable");
                if gone {
                    vault.retire(old.invite.room, old.join_id)?;
                    old.name = cfg.name;
                    (old.credential, old.join_id) = (Uuid::new_v4(), Uuid::new_v4());
                }
                (old, gone)
            } else {
                (Saved::guest(cfg.name, invite), true)
            }
        }
        "host" | "dm" => {
            let bind = bind.ok_or("Select a network adapter")?;
            let pair = rcgen::generate_simple_self_signed(vec!["aurora-party.invalid".into()])?;
            let cert = pair.cert.der();
            let invite = Invite {
                version: VERSION,
                room: Uuid::new_v4(),
                endpoint: (bind, 0).into(),
                secret: Uuid::new_v4(),
                certificate: B64.encode(cert),
                fingerprint: B64.encode(Sha256::digest(cert)),
            };
            (
                Saved {
                    role: mode,
                    name: cfg.name,
                    invite,
                    key: Some(B64.encode(pair.key_pair.serialize_der())),
                    credential: Uuid::new_v4(),
                    join_id: Uuid::new_v4(),
                    invites_open: true,
                    code: None,
                    phone_code: None,
                    tv_port: None,
                    map_link,
                    map_links,
                },
                true,
            )
        }
        _ => return Err("Unknown party mode".into()),
    };
    saved.invite.version = VERSION;
    let room = saved.invite.room;
    let binding = saved.join_id;
    let role = saved.role.clone();
    let status = Arc::new(tokio::sync::Mutex::new(
        json!({"role":role,"state":"Connecting"}),
    ));
    let side = if saved.key.is_some() {
        let SocketAddr::V4(endpoint) = saved.invite.endpoint else {
            return Err("Select an IPv4 adapter".into());
        };
        let bind = bind.unwrap_or(*endpoint.ip());
        if bind.is_unspecified() || bind.is_multicast() {
            return Err("Select one adapter address".into());
        }
        Side::Host(
            lan::start(
                saved,
                vault.clone(),
                RoomService::open(directory.join("party.sqlite3"))?,
                new,
                bind,
            )
            .await?,
        )
    } else {
        guest(saved, &vault, new, resuming, status.clone()).await?
    };
    let owlbear = match &side {
        Side::Host(host) if role == "dm" => {
            // Practice leaves the port Owlbear looks for to a real room.
            let port = if practising {
                0
            } else {
                aurora_combat_tracker::owlbear::PREFERRED_PORT
            };
            let store = shelf.join("owlbear-sessions.bin");
            let places = places::Places::new(shelf.join("places.sqlite3"));
            Some(owlbear::start(host.clone(), room, store, port, places).await?)
        }
        _ => None,
    };
    let phones = match &side {
        Side::Host(host) if role == "dm" => {
            let door = phone::Door::new(host.clone());
            // A resumed room keeps its phones. The DM can still start without them.
            if host.lock().await.saved.phone_code.is_some()
                && let Err(error) = door.open().await
            {
                eprintln!("Phone page unavailable: {error}");
            }
            Some(door)
        }
        _ => None,
    };
    let practice = match &side {
        Side::Host(host) if practising => Some(
            practice::Practice::start(host.clone(), room, directory.clone(), cfg.scenes).await?,
        ),
        _ => None,
    };
    let detached = Arc::new(AtomicBool::new(false));
    let tv = match (&side, &owlbear) {
        (Side::Host(host), Some(link)) => {
            let door = tv::Door::new(host.clone(), room, link.clone(), detached.clone());
            // As with phones, a resumed room keeps it and can start without it.
            if host.lock().await.saved.tv_port.is_some()
                && let Err(error) = door.open().await
            {
                eprintln!("Smart TV page unavailable: {error}");
            }
            Some(door)
        }
        _ => None,
    };
    let cap = Uuid::new_v4().to_string();
    let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let url = format!("http://{}/{cap}", listener.local_addr()?);
    let screen_key = Uuid::new_v4().to_string();
    let screen_url = format!("http://{}/screen/{screen_key}/", listener.local_addr()?);
    // The recognizer and the voices are the computer's, so every room and practice fight shares them.
    let voice = (role == "dm").then(crate::app_data).transpose()?;
    let recorder = voice.as_deref().map(recording::Recorder::new);
    let voice = voice.map(|directory| voice::Voice::new(directory.join("voice")));
    let monster_library = (role == "dm").then(|| shelf.join("monster-library.sqlite3"));
    let bestiary = Arc::new(std::sync::Mutex::new(Value::Null));
    let sources = cfg.bestiary;
    if let Some(path) = monster_library.clone().filter(|_| !sources.is_empty()) {
        *bestiary.lock().unwrap() = json!({"done":false});
        let report = bestiary.clone();
        tokio::task::spawn_blocking(move || {
            let result = monster_library::load_bestiary(&path, &sources);
            *report.lock().unwrap() = result;
        });
    }
    let app = Router::new()
        .route("/{cap}/{action}", post(local).options(local))
        .layer(axum::extract::DefaultBodyLimit::max(1024 * 1024))
        .merge(monster_library::routes())
        .merge(places::routes())
        .merge(rules::routes())
        .merge(voice::routes())
        .merge(recording::routes())
        .merge(screen::routes())
        .with_state(Local {
            cap,
            side,
            status,
            room,
            binding,
            monster_library,
            bestiary,
            vault,
            detached,
            publication_revision: Arc::new(AtomicU64::new(0)),
            owlbear,
            screen_key,
            screen_url,
            phones,
            practice,
            tv,
            voice,
            recorder,
            network,
            planning,
            map_window: map_window::MapWindow::new(directory.join("Players map browser")),
            copied: clipboard::Copied::default(),
        });
    let server = async move {
        axum::serve(listener, app).await?;
        Ok(())
    };
    // The launcher treats a practice fight as its own kind of room: it ends with its pages.
    let role = match (practising, planning) {
        (true, _) => "practice",
        (_, true) => "plan",
        _ => &role,
    };
    Ok((json!({"url":url,"role":role}), server))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_invitation_survives_a_chat_app() {
        let certificate = b"synthetic certificate";
        let invite = Invite {
            version: VERSION,
            room: Uuid::from_u128(7),
            endpoint: "192.168.1.20:4000".parse().unwrap(),
            secret: Uuid::from_u128(8),
            certificate: B64.encode(certificate),
            fingerprint: B64.encode(Sha256::digest(certificate)),
        }
        .encode();
        let (start, end) = invite.split_at(70);
        for text in [
            invite.clone(),
            format!("Join here: \"{invite}\" see you!"),
            format!("{invite} see you at seven"),
            format!("{start}\r\n  {end}\n"),
        ] {
            assert_eq!(
                Invite::decode(&text).unwrap().room,
                Uuid::from_u128(7),
                "{text}"
            );
        }
        for text in ["", "GQKM7G", start, end] {
            let error = Invite::decode(text).err().unwrap().to_string();
            assert!(error.contains("Copy invite"), "{error}");
        }
    }
}

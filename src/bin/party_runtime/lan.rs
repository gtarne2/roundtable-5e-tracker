use super::*;
use axum::{
    Json, Router,
    extract::{ConnectInfo, State},
    http::StatusCode,
    routing::post,
};
use std::{collections::HashMap, net::IpAddr, time::Instant};
use tokio::sync::Mutex;

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Join {
        invite: String,
        name: String,
    },
    Resume,
    Poll {
        cursor: u64,
    },
    Leave,
    Offer {
        command: OfferCommand,
    },
    Reconcile,
    Clock {
        after: u64,
    },
    Initiative {
        command: FightEdit,
    },
    Window {
        command: WindowCommand,
    },
    Publish {
        session: Uuid,
        revision: u64,
        publication: Publication,
    },
    Token {
        look: TokenLook,
    },
    /// R264: show a range around the player's token, or nothing.
    Reach {
        reach: Option<Reach>,
    },
    /// R268: asks the DM to be let in. `commit` binds the number `Wait` shows (`door.rs`).
    Knock {
        name: String,
        commit: String,
    },
    Wait {
        nonce: String,
    },
    /// R268: the two steps from a short code to the long invitation.
    Code {
        message: String,
    },
    Prove {
        proof: String,
    },
    /// R110: every member's portrait, fetched when a poll shows a changed `portrait_tag`.
    Portraits,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum WindowCommand {
    Check { window: WindowRef },
    Reply { window: WindowRef, reply: Reply },
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum OfferCommand {
    RequestReversal {
        offer_id: Uuid,
    },
    EndGrant {
        grant_id: Uuid,
    },
    Send {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        action_id: Option<Uuid>,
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
}

impl OfferCommand {
    pub fn operation(self, command_id: Uuid) -> Result<Operation, &'static str> {
        Ok(match self {
            Self::RequestReversal { offer_id } => Operation::RequestReversal { offer_id },
            Self::EndGrant { grant_id } => Operation::EndGrant { grant_id },
            Self::Send {
                action_id,
                recipient,
                source,
                effect,
            } => {
                if matches!(effect, Effect::Damage(_)) {
                    return Err("Damage offers are unavailable");
                }
                Operation::Send {
                    action_id: action_id.unwrap_or(command_id),
                    recipient,
                    source,
                    effect,
                }
            }
            Self::Claim { offer_id } => Operation::Claim { offer_id },
            Self::Accept { offer_id } => Operation::Accept { offer_id },
            Self::Took { offer_id, amount } => Operation::Took { offer_id, amount },
            Self::Decline { offer_id } => Operation::Decline { offer_id },
            Self::Withdraw { offer_id } => Operation::Withdraw { offer_id },
        })
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Packet {
    version: u16,
    room: Uuid,
    command_id: Uuid,
    credential: Uuid,
    request: Request,
}

impl Packet {
    pub fn new(room: Uuid, command_id: Uuid, credential: Uuid, request: Request) -> Self {
        Self {
            version: VERSION,
            room,
            command_id,
            credential,
            request,
        }
    }
}

/// How many Owlbear rooms' links are kept. The oldest goes first.
const MAPS_KEPT: usize = 20;

fn known(links: &[super::MapLink], tag: &str) -> Option<super::MapLink> {
    let found = links.iter().find(|link| link.tag.as_deref() == Some(tag));
    found.cloned()
}

pub struct Host {
    pub service: RoomService,
    pub saved: Saved,
    pub vault: Vault,
    leases: HashMap<Uuid, Instant>,
    /// R268: players without a long invitation.
    pub door: super::door::Door,
    /// Whether this computer answers players who have the short code (R268).
    pub findable: bool,
}
pub type Shared = Arc<Mutex<Host>>;

impl Host {
    pub fn command(
        &mut self,
        who: Principal,
        id: Uuid,
        op: Operation,
    ) -> Result<Receipt, PartyError> {
        self.service.execute(
            who,
            &Command {
                version: VERSION,
                room_id: self.saved.invite.room,
                command_id: id,
                command: op,
            },
        )
    }
    /// Replaces the invitation, its short code and the phone code. Players already in the room stay: their own
    /// credentials let them back, not the invitation.
    pub fn renew_invite(&mut self, open: bool) -> Result<(), Error> {
        let mut next = self.saved.clone();
        next.invites_open = open;
        next.invite.secret = Uuid::new_v4();
        next.code = Some(super::finder::Key::new());
        next.phone_code = next.phone_code.map(|_| super::phone::new_code());
        self.vault.save(&next)?;
        self.saved = next;
        Ok(())
    }
    /// Keeps the Owlbear room of an invite link (R251).
    pub fn remember_map(&mut self, id: &str) -> Result<(), Error> {
        self.keep_maps(|saved| {
            saved.map_link = Some(super::MapLink {
                id: id.to_owned(),
                tag: None,
            });
        })
    }
    pub fn forget_maps(&mut self) -> Result<(), Error> {
        self.keep_maps(|saved| {
            saved.map_link = None;
            saved.map_links.clear();
        })
    }
    /// The extension names its room every two seconds, so only a change is written. A link to
    /// another room than the one the DM opened would send players to the wrong map.
    pub fn saw_map_tag(&mut self, tag: &str) -> Result<(), Error> {
        let current = self.saved.map_link.as_ref();
        if tag.len() > 64 || current.is_some_and(|link| link.tag.as_deref() == Some(tag)) {
            return Ok(());
        }
        self.keep_maps(|saved| {
            let Some(mut link) = saved.map_link.take() else {
                saved.map_link = known(&saved.map_links, tag);
                return;
            };
            // The first name heard after the link was given is that room's.
            let moved = link.tag.is_some();
            link.tag.get_or_insert_with(|| tag.to_owned());
            // A renamed room comes back under another tag, with the same ID.
            saved
                .map_links
                .retain(|old| old.id != link.id && old.tag != link.tag);
            saved.map_links.push(link.clone());
            if saved.map_links.len() > MAPS_KEPT {
                saved.map_links.remove(0);
            }
            saved.map_link = if moved {
                known(&saved.map_links, tag)
            } else {
                Some(link)
            };
        })
    }
    fn keep_maps(&mut self, change: impl FnOnce(&mut Saved)) -> Result<(), Error> {
        let mut next = self.saved.clone();
        change(&mut next);
        if next.map_link == self.saved.map_link && next.map_links == self.saved.map_links {
            return Ok(());
        }
        self.vault.save(&next)?;
        self.saved = next;
        let room = self.saved.invite.room;
        match &self.saved.map_link {
            Some(link) => self.service.set_map_room(room, &link.id),
            None => self.service.forget_map_room(room),
        }
        Ok(())
    }
    pub fn expire_connections(&mut self) {
        let stale: Vec<_> = self
            .leases
            .iter()
            .filter(|(_, t)| t.elapsed() > Duration::from_secs(10))
            .map(|(id, _)| *id)
            .collect();
        for id in stale {
            let result = self.command(Principal::Paired(id), Uuid::new_v4(), Operation::Disconnect);
            if matches!(result, Ok(_) | Err(PartyError::Rejected(_))) {
                self.leases.remove(&id);
            }
        }
    }
}

fn message(err: PartyError) -> &'static str {
    match err {
        PartyError::Rejected(Rejection::Closed) => "Room closed",
        PartyError::Rejected(Rejection::RevisionConflict) => {
            "Initiative changed. Review the updated order."
        }
        PartyError::Rejected(Rejection::Disconnected) => "Resume required",
        PartyError::Rejected(Rejection::Forbidden) => "Membership unavailable",
        PartyError::Rejected(Rejection::StaleWindow) => "Window no longer open",
        PartyError::Rejected(_) => "Party request rejected",
        _ => "Room storage unavailable",
    }
}
pub type Failure = (StatusCode, &'static str);
const CLOSED: &str = "Invitation closed or replaced";
async fn party(
    State(state): State<Shared>,
    ConnectInfo(from): ConnectInfo<SocketAddr>,
    Json(p): Json<Packet>,
) -> Result<Json<Value>, Failure> {
    if p.version != VERSION {
        return Err((StatusCode::BAD_REQUEST, "Incompatible party version"));
    }
    if p.room != state.lock().await.saved.invite.room {
        return Err((StatusCode::NOT_FOUND, "Room unavailable"));
    }
    match p.request {
        Request::Knock { .. }
        | Request::Wait { .. }
        | Request::Code { .. }
        | Request::Prove { .. } => door(state, from.ip(), p).await,
        _ => dispatch(state, p).await,
    }
}

/// Players who come without a long invitation (R268).
async fn door(state: Shared, from: IpAddr, p: Packet) -> Result<Json<Value>, Failure> {
    let mut host = state.lock().await;
    let host = &mut *host;
    let saved = &host.saved;
    if !saved.invites_open {
        return Err((StatusCode::FORBIDDEN, CLOSED));
    }
    let id = member_key(p.credential);
    let no = |why| (StatusCode::FORBIDDEN, why);
    Ok(Json(match p.request {
        Request::Knock { name, commit } => {
            let own = from.is_loopback() || from == saved.invite.endpoint.ip();
            let nonce = host.door.knock(id, from, own, &name, commit).map_err(no)?;
            json!({"nonce": nonce})
        }
        Request::Wait { nonce } => {
            let fingerprint = &saved.invite.fingerprint;
            let name = host
                .door
                .wait(id, p.command_id, &nonce, fingerprint)
                .map_err(no)?;
            host.command(
                Principal::Paired(id),
                p.command_id,
                Operation::Join { name },
            )
            .map_err(|e| (StatusCode::CONFLICT, message(e)))?;
            host.leases.insert(id, Instant::now());
            json!({"ok": true})
        }
        Request::Code { message } => {
            let code = saved.code.as_ref().ok_or(no(CLOSED))?;
            let reply = (host.door)
                .exchange(id, from, code.bytes(), &saved.invite, &message)
                .map_err(no)?;
            json!({"message": reply})
        }
        Request::Prove { proof } => host.door.prove(id, &proof).map_err(no)?,
        _ => return Err((StatusCode::BAD_REQUEST, "Party request rejected")),
    }))
}

/// The identity the room keeps for a credential, so the credential itself is never stored.
pub fn member_key(credential: Uuid) -> Uuid {
    let digest = Sha256::digest(credential.as_bytes());
    Uuid::from_slice(&digest[..16]).unwrap()
}

/// One authenticated player request, from a sheet's helper or a phone (`phone.rs`). The
/// credential is the only identity either of them has, so both get the same player authority.
pub async fn dispatch(state: Shared, p: Packet) -> Result<Json<Value>, Failure> {
    let mut host = state.lock().await;
    let id = member_key(p.credential);
    let who = Principal::Paired(id);
    let failed = |e| (StatusCode::CONFLICT, message(e));
    if matches!(
        p.request,
        Request::Resume | Request::Leave | Request::Offer { .. }
    ) {
        // Authenticate before reserving command IDs or writing the journal.
        host.service.reconcile(who, p.room).map_err(failed)?;
    }
    match p.request {
        Request::Join { invite, name } => {
            if !host.saved.invites_open || invite != host.saved.invite.secret.to_string() {
                return Err((StatusCode::FORBIDDEN, CLOSED));
            }
            host.command(who, p.command_id, Operation::Join { name })
                .map_err(failed)?;
        }
        // `door` answers these, which only a sheet's helper sends.
        Request::Knock { .. }
        | Request::Wait { .. }
        | Request::Code { .. }
        | Request::Prove { .. } => {
            return Err((StatusCode::BAD_REQUEST, "Party request rejected"));
        }
        Request::Resume => {
            host.command(who, p.command_id, Operation::Resume)
                .map_err(failed)?;
        }
        Request::Leave => {
            host.command(who, p.command_id, Operation::Leave)
                .map_err(failed)?;
            host.leases.remove(&id);
            return Ok(Json(json!({"left":true})));
        }
        Request::Poll { cursor } => {
            // Re-read the authorized projection after every wait. No database lock is held while idle.
            // Map reports (who is inside a template) are not events, so a changed view also
            // ends the wait. That keeps a dragged template's suggestion within a quarter second.
            let mut first = None;
            for attempt in 0..=8 {
                let view = host.service.poll(who, p.room, cursor).map_err(failed)?;
                host.leases.insert(id, Instant::now());
                let body = json!(view);
                let changed = first.as_ref().is_some_and(|seen| seen != &body);
                if !view.events.is_empty() || attempt == 8 || changed {
                    return Ok(Json(body));
                }
                first.get_or_insert(body);
                drop(host);
                tokio::time::sleep(Duration::from_millis(250)).await;
                host = state.lock().await;
            }
        }
        Request::Offer { command } => {
            let op = command
                .operation(p.command_id)
                .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
            return Ok(Json(json!(
                host.command(who, p.command_id, op).map_err(failed)?
            )));
        }
        Request::Publish {
            session,
            revision,
            publication,
        } => {
            host.service
                .publish_ordered(who, p.room, publication, Some((session, revision)))
                .map_err(failed)?;
        }
        Request::Token { look } => {
            host.service
                .set_token_look(who, p.room, look)
                .map_err(failed)?;
        }
        Request::Reach { reach } => {
            host.service
                .show_reach(who, p.room, reach)
                .map_err(failed)?;
        }
        Request::Portraits => {
            return Ok(Json(json!(
                host.service.portraits(who, p.room).map_err(failed)?
            )));
        }
        Request::Clock { after } => {
            return Ok(Json(json!(
                host.service
                    .clock_page(who, p.room, after)
                    .map_err(failed)?
            )));
        }
        Request::Initiative { command } => {
            host.service.reconcile(who, p.room).map_err(failed)?;
            return Ok(Json(json!(
                host.command(who, p.command_id, Operation::Initiative(command))
                    .map_err(failed)?
            )));
        }
        Request::Window { command } => {
            host.service.reconcile(who, p.room).map_err(failed)?;
            return Ok(Json(match command {
                WindowCommand::Check { window } => json!(
                    host.service
                        .check_window(who, p.room, window)
                        .map_err(failed)?
                ),
                WindowCommand::Reply { window, reply } => json!(
                    host.command(who, p.command_id, Operation::WindowReply { window, reply })
                        .map_err(failed)?
                ),
            }));
        }
        Request::Reconcile => {
            let offers = host.service.reconcile(who, p.room).map_err(failed)?;
            let self_id = host.service.member_id(who, p.room).map_err(failed)?;
            return Ok(Json(json!({"self_id":self_id,"offers":offers})));
        }
    }
    host.leases.insert(id, Instant::now());
    Ok(Json(json!({"ok":true})))
}

pub async fn start(
    mut saved: Saved,
    vault: Vault,
    mut service: RoomService,
    new: bool,
    bind: std::net::Ipv4Addr,
) -> Result<Shared, Error> {
    let listener = std::net::TcpListener::bind((bind, saved.invite.endpoint.port())).map_err(
        |error| -> Error {
            match error.kind() {
                std::io::ErrorKind::AddrNotAvailable => format!(
                    "This computer is no longer at {bind}, the network address the room used. \
                     Resume again and pick its current network, then send your players the new \
                     invitation."
                )
                .into(),
                std::io::ErrorKind::AddrInUse => {
                    "This room is already open on this computer.".into()
                }
                _ => error.into(),
            }
        },
    )?;
    listener.set_nonblocking(true)?;
    saved.invite.endpoint = listener.local_addr()?;
    saved.invite.version = VERSION;
    saved.code.get_or_insert_with(finder::Key::new);
    let tls = axum_server::tls_rustls::RustlsConfig::from_der(
        vec![saved.invite.der()?],
        B64.decode(saved.key.as_ref().ok_or("Missing host key")?)?,
    )
    .await?;
    // Save the host key and endpoint first. A crash between these two stores
    // replays the identical create command on the next explicit resume.
    if new {
        vault.save(&saved)?;
    }
    service.execute(
        Principal::LocalHost,
        &Command {
            version: VERSION,
            room_id: saved.invite.room,
            command_id: saved.join_id,
            command: Operation::Create {
                mode: if saved.role == "dm" {
                    HostMode::Dm
                } else {
                    HostMode::Party
                },
                name: saved.name.clone(),
            },
        },
    )?;
    if !new {
        let result = service.execute(
            Principal::LocalHost,
            &Command {
                version: VERSION,
                room_id: saved.invite.room,
                command_id: Uuid::new_v4(),
                command: Operation::Resume,
            },
        );
        if !matches!(result, Err(PartyError::Rejected(Rejection::Closed))) {
            result?;
        }
    }
    vault.save(&saved)?;
    if let Some(link) = &saved.map_link {
        service.set_map_room(saved.invite.room, &link.id);
    }
    let host = Arc::new(Mutex::new(Host {
        service,
        saved,
        vault,
        leases: HashMap::new(),
        door: Default::default(),
        findable: false,
    }));
    let findable = finder::answer(&host).await;
    host.lock().await.findable = findable;
    let app = Router::new()
        .route("/v1/party", post(party))
        .layer(axum::extract::DefaultBodyLimit::max(1024 * 1024))
        .with_state(host.clone());
    let server = axum_server::from_tcp_rustls(listener, tls)?;
    tokio::spawn(async move {
        if server
            .serve(app.into_make_service_with_connect_info::<SocketAddr>())
            .await
            .is_err()
        {
            std::process::exit(1);
        }
    });
    let lease_host = host.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            lease_host.lock().await.expire_connections();
        }
    });
    Ok(host)
}

pub struct Peer {
    /// The client and address in use. They change when the DM's address does (R253).
    route: std::sync::RwLock<(reqwest::Client, String)>,
    saved: Saved,
}
impl Peer {
    pub fn new(saved: Saved) -> Result<Self, Error> {
        Ok(Self {
            route: std::sync::RwLock::new(Self::route(&saved, saved.invite.endpoint)?),
            saved,
        })
    }
    /// Sends everything from now on to another address of the same room.
    pub fn follow(&self, endpoint: std::net::SocketAddr) -> Result<(), Error> {
        *self.route.write().unwrap() = Self::route(&self.saved, endpoint)?;
        Ok(())
    }
    fn route(
        saved: &Saved,
        endpoint: std::net::SocketAddr,
    ) -> Result<(reqwest::Client, String), Error> {
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .tls_built_in_root_certs(false)
            .add_root_certificate(reqwest::Certificate::from_der(&saved.invite.der()?)?)
            .resolve("aurora-party.invalid", endpoint)
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(6))
            .build()?;
        Ok((
            client,
            format!("https://aurora-party.invalid:{}/v1/party", endpoint.port()),
        ))
    }
    pub async fn call(&self, id: Uuid, request: Request) -> Result<Value, String> {
        let packet = Packet::new(self.saved.invite.room, id, self.saved.credential, request);
        let (client, url) = self.route.read().unwrap().clone();
        let response = client.post(&url).json(&packet).send().await.map_err(|e| {
            let mut cause = std::error::Error::source(&e);
            while let Some(err) = cause {
                if err.downcast_ref::<rustls::Error>().is_some()
                    || err.to_string().contains("certificate")
                {
                    return "Host identity could not be verified".to_string();
                }
                cause = err.source();
            }
            "Host unreachable".to_string()
        })?;
        if !response.status().is_success() {
            let text = response.text().await.unwrap_or_default();
            return Err(match text.as_str() {
                "Initiative changed. Review the updated order."
                | "Room closed"
                | "Room unavailable"
                | "Membership unavailable"
                | "Incompatible party version"
                | "Window no longer open"
                | "Invitation closed or replaced"
                | "Resume required" => text,
                answer if super::door::ANSWERS.contains(&answer) => text,
                _ => "Party request failed".into(),
            });
        }
        response
            .json()
            .await
            .map_err(|_| "Invalid host response".into())
    }
}

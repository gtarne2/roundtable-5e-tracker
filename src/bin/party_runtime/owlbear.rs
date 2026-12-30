//! Owlbear Rodeo bridge listener for the DM helper (stage O1).
//!
//! A second loopback listener, separate from the sheet capability, serves the bridge page
//! and a small token-gated API. See `aurora_combat_tracker::owlbear` for the reasoning and
//! the pairing rules. It never binds to a LAN address.
use aurora_combat_tracker::owlbear::{self, Pairing};
use aurora_combat_tracker::party::initiative::AreaResult;
use aurora_combat_tracker::party::{InsideReport, Place, Principal, RoomService, SpotReport};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    net::Ipv4Addr,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

use super::{Error, lan, places, vault};

#[derive(Clone)]
pub struct Link {
    pub port: u16,
    pairing: Arc<Mutex<Pairing>>,
    host: lan::Shared,
    room: Uuid,
    /// Saved session tokens (R93), protected like the party bindings: DPAPI on Windows, a
    /// file only this user can read elsewhere. A restarted helper keeps the extension paired.
    store: PathBuf,
    /// The row last selected on the map or on the dashboard (R95). Each side follows the
    /// other's changes by `seq` and ignores its own, so the two never chase each other.
    selection: Arc<Mutex<Selection>>,
    /// The creatures last boxed on the map (R165), which the dashboard ticks in its turn list.
    boxed: Arc<Mutex<Boxed>>,
    /// HP on tokens (R98), set in the DM dashboard's Settings and passed to the extension
    /// with the table. `None` until the dashboard sends them, so the extension keeps its own.
    markers: Arc<Mutex<Option<TokenMarkers>>>,
    /// R265: what the map last said about enemies that wait to be seen.
    sight: Arc<Mutex<Option<Sight>>>,
    /// R251: opens the page that lives inside the dashboard. Only the dashboard learns it.
    key: String,
    /// R263: the DM's maps, and which one is on its way to the open scene.
    pub(super) places: places::Places,
    pub(super) maps: Arc<Mutex<places::Table>>,
}

/// Which optional HP markers Owlbear tokens show. Neither shows a number. The projector
/// moments (R113) are on unless the DM turns them off: `kill_moments` flashes a felled enemy's
/// token and names who felled it on the turn bar, `victory` puts Victory on the turn bar when
/// the last enemy falls, and `dying_pulse` makes a dying player's token beat.
#[derive(Clone, Copy, PartialEq, Eq, Debug, serde::Serialize, Deserialize)]
pub struct TokenMarkers {
    #[serde(default)]
    pub bloodied: bool,
    #[serde(default)]
    pub hp_bars: bool,
    #[serde(default = "on")]
    pub kill_moments: bool,
    #[serde(default = "on")]
    pub victory: bool,
    #[serde(default = "on")]
    pub dying_pulse: bool,
    /// R266: players' tokens carry a light on maps with walls.
    #[serde(default = "on")]
    pub lights: bool,
    /// R273: revealed enemies' AC in the players' turn lists. Nothing on the map uses it.
    #[serde(default)]
    pub enemy_ac: bool,
}

fn on() -> bool {
    true
}

impl Default for TokenMarkers {
    fn default() -> Self {
        Self {
            bloodied: false,
            hp_bars: false,
            kill_moments: true,
            victory: true,
            dying_pulse: true,
            lights: true,
            enemy_ac: false,
        }
    }
}

/// R265: why enemies that wait to be seen may not show up by themselves.
#[derive(Default, Clone, serde::Serialize, Deserialize)]
struct Sight {
    /// Something covers the open map. Without fog, nobody can say when an enemy comes into view.
    #[serde(default)]
    fog: bool,
    /// Tokens still where they were put down, out in the open.
    #[serde(default)]
    open: Vec<Uuid>,
}

#[derive(Default, Clone, serde::Serialize)]
struct Selection {
    row: Option<Uuid>,
    seq: u64,
    by: &'static str,
}

#[derive(Default, Clone, serde::Serialize)]
struct Boxed {
    rows: Vec<Uuid>,
    seq: u64,
}

#[derive(serde::Serialize, Deserialize)]
struct Saved {
    saved: u64,
    tokens: Vec<String>,
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

fn load_sessions(store: &PathBuf) -> Vec<String> {
    let Ok(bytes) = std::fs::read(store) else {
        return Vec::new();
    };
    let Ok(plain) = vault::protect(&bytes, false) else {
        return Vec::new();
    };
    match serde_json::from_slice::<Saved>(&plain) {
        Ok(saved) if unix_now().saturating_sub(saved.saved) < owlbear::SESSION_IDLE.as_secs() => {
            saved.tokens
        }
        _ => Vec::new(),
    }
}

impl Link {
    /// Save the sessions when they changed, or about hourly while an extension uses them.
    /// A failed write only means the next restart asks for a code again.
    fn persist(&self) {
        let now = Instant::now();
        let tokens = {
            let mut pairing = self.pairing.lock().unwrap();
            if !pairing.needs_save(now) {
                return;
            }
            pairing.saved(now);
            pairing.tokens()
        };
        let write = || -> Result<(), Error> {
            if tokens.is_empty() {
                if self.store.exists() {
                    std::fs::remove_file(&self.store)?;
                }
                return Ok(());
            }
            let plain = serde_json::to_vec(&Saved {
                saved: unix_now(),
                tokens,
            })?;
            std::fs::write(&self.store, vault::protect(&plain, true)?)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&self.store, std::fs::Permissions::from_mode(0o600))?;
            }
            Ok(())
        };
        let _ = write();
    }
    /// What the DM dashboard shows: the port, the current code and whether an extension is connected.
    pub fn status(&self) -> Value {
        let pairing = self.pairing.lock().unwrap();
        let now = Instant::now();
        json!({"port":self.port,"code":pairing.code(),"map":format!("http://127.0.0.1:{}/obr/map/{}", self.port, self.key),"sessions":pairing.sessions(),
            "last_seen":pairing.last_seen(now),"markers":*self.markers.lock().unwrap()})
    }
    /// Whether a map is open: the extension asked for something in the last 15 seconds.
    pub fn heard(&self) -> bool {
        let pairing = self.pairing.lock().unwrap();
        pairing
            .last_seen(Instant::now())
            .is_some_and(|ago| ago < 15)
    }
    pub fn new_code(&self) -> Value {
        self.pairing.lock().unwrap().new_code();
        self.status()
    }
    /// The latest map or dashboard selection, for the dashboard's state.
    pub fn selection(&self) -> Value {
        json!(*self.selection.lock().unwrap())
    }
    /// The creatures last boxed on the map (R165), for the dashboard's state.
    pub fn boxed(&self) -> Value {
        json!(*self.boxed.lock().unwrap())
    }
    /// R265: the map's last word on enemies that wait to be seen, or null while no map is open.
    pub fn sight(&self) -> Value {
        let sight = self.sight.lock().unwrap().clone();
        json!(self.heard().then(|| json!({
            "fog": sight.as_ref().map(|s| s.fog),
            "open": sight.map(|s| s.open).unwrap_or_default(),
        })))
    }
    fn set_boxed(&self, rows: Vec<Uuid>) -> Value {
        let mut boxed = self.boxed.lock().unwrap();
        if boxed.rows != rows {
            boxed.rows = rows;
            boxed.seq += 1;
        }
        json!(*boxed)
    }
    /// Record a selection made on one side.
    fn select(&self, row: Option<Uuid>, by: &'static str) -> Value {
        let mut selection = self.selection.lock().unwrap();
        if selection.row != row || selection.by != by {
            selection.row = row;
            selection.seq += 1;
            selection.by = by;
        }
        json!(*selection)
    }
    /// The HP-on-tokens choice the dashboard last sent, for its own state check.
    pub fn markers(&self) -> Value {
        json!(*self.markers.lock().unwrap())
    }
    /// The same choices for the table screen (R153), with the defaults until they arrive.
    pub fn marker_settings(&self) -> TokenMarkers {
        self.markers.lock().unwrap().unwrap_or_default()
    }
    /// The dashboard's Settings changed (or it just opened): the extension follows on its next poll.
    pub fn set_markers(&self, markers: TokenMarkers) -> Value {
        *self.markers.lock().unwrap() = Some(markers);
        self.markers()
    }
    /// The dashboard selected a row: the extension selects its token.
    pub fn dashboard_select(&self, row: Option<Uuid>) -> Value {
        self.select(row, "dashboard")
    }
    pub fn disconnect(&self) -> Value {
        self.pairing.lock().unwrap().revoke_all();
        self.persist();
        self.status()
    }
}

/// Bind the bridge on 127.0.0.1, preferring the well-known port, and serve it in the background.
/// `port` is `PREFERRED_PORT`, which the extension knows, or 0 for a room no map pairs with.
pub async fn start(
    host: lan::Shared,
    room: Uuid,
    store: PathBuf,
    port: u16,
    places: places::Places,
) -> Result<Link, Error> {
    let listener = match tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await {
        Ok(listener) => listener,
        Err(_) => tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?,
    };
    let mut pairing = Pairing::new();
    pairing.restore(load_sessions(&store), Instant::now());
    let link = Link {
        port: listener.local_addr()?.port(),
        pairing: Arc::new(Mutex::new(pairing)),
        host,
        room,
        store,
        selection: Arc::default(),
        boxed: Arc::default(),
        markers: Arc::default(),
        sight: Arc::default(),
        key: Uuid::new_v4().simple().to_string(),
        places,
        maps: Arc::default(),
    };
    let app = Router::new()
        .route("/obr/bridge", get(bridge))
        .route("/obr/map/{key}", get(map))
        .route("/obr/map/{key}/code", post(map_code))
        .route("/obr/api/{action}", post(api))
        .layer(DefaultBodyLimit::max(places::SCENE_LIMIT))
        .with_state(link.clone());
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    Ok(link)
}

/// R251: the bridge as a part of the dashboard, with the Open map button. The dashboard is a
/// file, which a frame policy can't name, so the key in the address stands in for the policy.
async fn map(State(link): State<Link>, Path(key): Path<String>, headers: HeaderMap) -> Response {
    if key != link.key || !owlbear::host_allowed(header_text(&headers, header::HOST), link.port) {
        return refuse(StatusCode::FORBIDDEN, "Open the map from the DM dashboard.");
    }
    let page = owlbear::map_page();
    let mut response =
        hardened(([(header::CONTENT_TYPE, "text/html; charset=utf-8")], page).into_response());
    let headers = response.headers_mut();
    headers.remove("x-frame-options");
    let policy = PAGE_POLICY.replace("frame-ancestors 'none'", "font-src data:");
    headers.insert("content-security-policy", policy.parse().unwrap());
    response
}

/// The pairing code, for the dashboard's own page to hand to the extension in the map it opened.
async fn map_code(
    State(link): State<Link>,
    Path(key): Path<String>,
    headers: HeaderMap,
) -> Response {
    if key != link.key
        || !owlbear::host_allowed(header_text(&headers, header::HOST), link.port)
        || !owlbear::api_origin_allowed(header_text(&headers, header::ORIGIN), link.port)
    {
        return refuse(StatusCode::FORBIDDEN, "Open the map from the DM dashboard.");
    }
    let code = link.pairing.lock().unwrap().code().to_owned();
    hardened(Json(json!({"code": code})).into_response())
}

const PAGE_POLICY: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

fn hardened(mut response: Response) -> Response {
    for (key, value) in [
        ("cache-control", "no-store"),
        ("x-content-type-options", "nosniff"),
        ("x-frame-options", "DENY"),
        ("referrer-policy", "no-referrer"),
        ("content-security-policy", PAGE_POLICY),
    ] {
        response.headers_mut().insert(key, value.parse().unwrap());
    }
    response
}

fn header_text<'a>(headers: &'a HeaderMap, name: header::HeaderName) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

fn refuse(status: StatusCode, message: &str) -> Response {
    hardened((status, Json(json!({"error": message}))).into_response())
}

async fn bridge(State(link): State<Link>, headers: HeaderMap) -> Response {
    if !owlbear::host_allowed(header_text(&headers, header::HOST), link.port) {
        return refuse(StatusCode::FORBIDDEN, "Open the bridge at 127.0.0.1.");
    }
    hardened(
        (
            [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
            owlbear::bridge_page(),
        )
            .into_response(),
    )
}

#[derive(Deserialize)]
struct ApiRequest {
    #[serde(default)]
    token: String,
    #[serde(default)]
    code: String,
    #[serde(default)]
    reports: Vec<InsideReport>,
    #[serde(default)]
    spots: Vec<SpotReport>,
    #[serde(default)]
    places: Vec<Place>,
    #[serde(default)]
    row: Option<Uuid>,
    #[serde(default)]
    amount: u32,
    #[serde(default)]
    healing: bool,
    #[serde(default)]
    revealed: bool,
    #[serde(default)]
    rows: Vec<Uuid>,
    #[serde(default)]
    hits: Vec<AreaResult>,
    #[serde(default)]
    sight: Sight,
    /// What Owlbear calls the room towards extensions. Older extensions don't send it.
    #[serde(default)]
    map_room: String,
    /// R263: the place on the open scene. Extensions that don't know about places leave it out.
    #[serde(default, deserialize_with = "told")]
    showing: Option<Option<Uuid>>,
    /// R269: how light the open scene says it is, when it isn't a place.
    #[serde(default)]
    daylight: bool,
    #[serde(default)]
    place: Option<Uuid>,
    #[serde(default)]
    sent: Vec<places::Sent>,
    #[serde(default)]
    report: places::Report,
    #[serde(default)]
    ask: Option<Uuid>,
}

/// Tells an explicit null apart from a field that isn't there.
fn told<'de, D: serde::Deserializer<'de>>(value: D) -> Result<Option<Option<Uuid>>, D::Error> {
    Option::<Uuid>::deserialize(value).map(Some)
}

async fn api(
    State(link): State<Link>,
    Path(action): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if !owlbear::host_allowed(header_text(&headers, header::HOST), link.port)
        || !owlbear::api_origin_allowed(header_text(&headers, header::ORIGIN), link.port)
    {
        return refuse(
            StatusCode::FORBIDDEN,
            "Requests must come from the bridge window.",
        );
    }
    let Ok(request) = serde_json::from_slice::<ApiRequest>(&body) else {
        return refuse(StatusCode::BAD_REQUEST, "Invalid request.");
    };
    let now = Instant::now();
    if action == "pair" {
        let result = link.pairing.lock().unwrap().pair(&request.code, now);
        link.persist();
        return match result {
            Ok(token) => {
                hardened(Json(json!({"token": token, "room_id": link.room})).into_response())
            }
            Err(error) => refuse(StatusCode::UNAUTHORIZED, &error.to_string()),
        };
    }
    let allowed = link.pairing.lock().unwrap().check(&request.token, now);
    link.persist();
    if !allowed {
        return refuse(
            StatusCode::UNAUTHORIZED,
            "Not paired. Enter the code from the DM dashboard.",
        );
    }
    if action.starts_with("place_") {
        // Reading and writing whole scenes stays off the room's lock.
        let work = tokio::task::spawn_blocking(move || place(&link, &action, request));
        return match work.await {
            Ok(Ok(value)) => hardened(Json(value).into_response()),
            Ok(Err(error)) => refuse(StatusCode::CONFLICT, &error.to_string()),
            Err(_) => refuse(StatusCode::INTERNAL_SERVER_ERROR, "Maps unavailable."),
        };
    }
    let mut host = link.host.lock().await;
    // Older extensions don't name their room, which says nothing about the one that is known.
    if action == "table"
        && !request.map_room.is_empty()
        && let Err(error) = host.saw_map_tag(&request.map_room)
    {
        eprintln!("The map room was not saved: {error}");
    }
    let result = match action.as_str() {
        "status" => Ok(json!({"room_id": link.room, "role": "dm", "paired": true})),
        "table" => table(&host.service, link.room).map(|mut view| {
            host.service.saw_map(link.room);
            view["selected"] = link.selection();
            view["markers"] = link.markers();
            // R164: an older helper refuses a spot with a map square, so the extension asks first.
            view["map_squares"] = true.into();
            // R244: an older helper doesn't know the `places` request.
            view["places"] = true.into();
            // R267: showing or hiding a token in Owlbear may change the tracker.
            view["reveals"] = true.into();
            let mut maps = link.maps.lock().unwrap();
            view["maps"] = maps.poll(request.showing);
            // R269: which lights the players' tokens carry.
            view["daylight"] = match request.showing.flatten() {
                Some(place) => link.places.daylight(place).unwrap_or_default(),
                None => maps.open_scene(request.daylight),
            }
            .into();
            drop(maps);
            view
        }),
        "select" => Ok(link.select(request.row, "map")),
        // R95: damage or healing from a token's right-click menu. Enemies change HP like the
        // dashboard's quick damage; players get an offer on their sheet.
        "hp" => match request.row {
            None => Err("Pick a linked token.".into()),
            Some(row) => host
                .service
                .map_hp(
                    Principal::LocalHost,
                    link.room,
                    row,
                    request.healing,
                    request.amount,
                )
                .map_err(Error::from)
                .and_then(|op| {
                    host.command(Principal::LocalHost, Uuid::new_v4(), op)
                        .map_err(Error::from)
                })
                .map(|_| json!({"ok": true})),
        },
        // R165: several tokens boxed on the map. The dashboard ticks them, and the token menu
        // can damage them all at once.
        "box" => Ok(link.set_boxed(request.rows)),
        "hits" => host
            .service
            .map_hits(Principal::LocalHost, link.room, request.hits)
            .map(|()| json!({"ok": true}))
            .map_err(Error::from),
        // R265: enemies players can see on the map now. The token and the turn lists follow.
        "seen" => {
            *link.sight.lock().unwrap() = Some(request.sight);
            host.service
                .map_seen(Principal::LocalHost, link.room, &request.rows)
                .map_err(Error::from)
                .and_then(|op| match op {
                    Some(op) => (host.command(Principal::LocalHost, Uuid::new_v4(), op))
                        .map(|_| ())
                        .map_err(Error::from),
                    None => Ok(()),
                })
                .map(|()| json!({"ok": true}))
        }
        // R267: revealed or hidden on the map itself.
        "reveal" => {
            let rows = request.rows.iter().take(100);
            rows.map(|&row| {
                let op = host.service.map_reveal(
                    Principal::LocalHost,
                    link.room,
                    row,
                    request.revealed,
                )?;
                host.command(Principal::LocalHost, Uuid::new_v4(), op)
            })
            .collect::<Result<Vec<_>, _>>()
            .map(|_| json!({"ok": true}))
            .map_err(|_| "Only a named enemy in the turn order can be shown.".into())
        }
        "inside" => host
            .service
            .report_inside(Principal::LocalHost, link.room, request.reports)
            .map(|()| json!({"ok": true}))
            .map_err(Error::from),
        // R109: where enemy tokens stand, so the dashboard can save them with a prepared fight.
        "spots" => host
            .service
            .report_spots(Principal::LocalHost, link.room, request.spots)
            .map(|()| json!({"ok": true}))
            .map_err(Error::from),
        // R244: where every token stands, so the dashboard understands "the guy next to Lark".
        "places" => host
            .service
            .report_places(Principal::LocalHost, link.room, request.places)
            .map(|()| json!({"ok": true}))
            .map_err(Error::from),
        _ => return refuse(StatusCode::NOT_FOUND, "Unknown request."),
    };
    match result {
        Ok(value) => hardened(Json(value).into_response()),
        Err(error) => refuse(StatusCode::CONFLICT, &error.to_string()),
    }
}

/// R263: maps between the DM's library and the open scene.
fn place(link: &Link, action: &str, request: ApiRequest) -> Result<Value, Error> {
    let first = || request.sent.first().ok_or("No scene");
    match action {
        "place_scene" => link.places.scene(request.place.ok_or("No map")?),
        "place_keep" => link.places.keep(request.place, first()?),
        "place_report" => {
            link.maps.lock().unwrap().report(request.report);
            Ok(json!({"ok": true}))
        }
        // The picker opens in one tab only, and then tells what was picked.
        "place_ask" => {
            let ask = request.ask.ok_or("No question")?;
            Ok(json!({"mine": link.maps.lock().unwrap().take_ask(ask)}))
        }
        "place_picked" => {
            let ask = request.ask.ok_or("No question")?;
            let onto = link.maps.lock().unwrap().onto(ask);
            let added = link.places.add_picked(onto, &request.sent)?;
            let problem = &request.report.text;
            link.maps.lock().unwrap().picked(ask, &added, problem);
            Ok(json!({"places": added}))
        }
        _ => Err("Unknown request.".into()),
    }
}

fn table(service: &RoomService, room: Uuid) -> Result<Value, Error> {
    Ok(service.table_view(Principal::LocalHost, room)?)
}

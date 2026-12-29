//! R152: a small page for a player's phone or tablet, served from the DM's computer.
//!
//! A browser can't use the party's TLS port without a certificate warning, so phones get a
//! second listener with plain HTTP. It is off until the DM turns it on, binds the same single
//! adapter as the room, and offers the page and player requests only: a phone is an ordinary
//! room member, so `lan::dispatch` gives it the view and the authority of any player's sheet.
use super::{lan, *};
use axum::{
    extract::{ConnectInfo, DefaultBodyLimit},
    http::Request,
    middleware::{self, Next},
    routing::get,
};
use std::{collections::HashMap, net::IpAddr, time::Instant};
use tokio::{net::TcpListener, sync::Mutex, task::JoinHandle};

/// Kept the same between rooms, so a phone finds its saved character again at the same address.
const PORT: u16 = 47832;
/// No 0/O, 1/I/L or U, because people type it.
const ALPHABET: &[u8] = b"23456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LENGTH: usize = 6;
/// Wrong codes one address may send in a minute.
const MAX_WRONG: u32 = 10;
const WRONG_WINDOW: Duration = Duration::from_secs(60);

const PAGE: &str = include_str!("../../phone/phone.html");
const SCRIPT: &str = include_str!("../../phone/phone.js");
const RULES: &str = include_str!("../../combat/rule-words.js");
const STYLE: &str = include_str!("../../phone/phone.css");
const FONTS: &str = include_str!("../../combat/fonts.css");
const ICON_APPLE: &[u8] = include_bytes!("../../phone/icon-180.png");
const ICON: &[u8] = include_bytes!("../../phone/icon-192.png");

pub fn new_code() -> String {
    let mut code = String::new();
    while code.len() < CODE_LENGTH {
        // Bytes past the last whole multiple would favour the first letters.
        for byte in Uuid::new_v4().as_bytes() {
            let fair = 256 / ALPHABET.len() * ALPHABET.len();
            if code.len() < CODE_LENGTH && usize::from(*byte) < fair {
                code.push(char::from(ALPHABET[usize::from(*byte) % ALPHABET.len()]));
            }
        }
    }
    code
}

/// What a phone may ask for. Everything else a sheet's helper sends stays on the TLS port.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum PhoneRequest {
    Join {
        code: String,
        name: String,
        copy: Uuid,
    },
    Resume {
        copy: Uuid,
    },
    Poll {
        cursor: u64,
    },
    Leave,
    Offer {
        command: lan::OfferCommand,
    },
    Initiative {
        command: FightEdit,
    },
    Window {
        command: lan::WindowCommand,
    },
    Publish {
        session: Uuid,
        revision: u64,
        vitals: Vitals,
        copy: Uuid,
    },
    /// The class for the player's map token. Phones send no portrait.
    Token {
        class: String,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PhonePacket {
    credential: Uuid,
    command_id: Uuid,
    request: PhoneRequest,
}

type Listening = (SocketAddr, JoinHandle<()>);

/// Which copy of a player's page is in use (R159). A page saved to an iPhone's home screen has
/// storage of its own, so one player can have two: the browser tab and the icon. The room sees
/// one member; this keeps the copies from both answering for it, and hands the character over.
struct Holder {
    copy: Uuid,
    /// The HP last shared, and the copy that shared it.
    shared: Option<(Uuid, Vitals)>,
}

/// The DM's switch for the phone page.
#[derive(Clone)]
pub struct Door {
    host: lan::Shared,
    running: Arc<Mutex<Option<Listening>>>,
}

#[derive(Clone)]
struct Served {
    host: lan::Shared,
    address: SocketAddr,
    /// This computer's own name on the network with the port, such as `den-pc.local:47832`.
    name: Option<String>,
    /// Lets a page make sure the name leads to this same listener.
    id: Uuid,
    wrong: Arc<std::sync::Mutex<HashMap<IpAddr, (u32, Instant)>>>,
    holders: Arc<std::sync::Mutex<HashMap<Uuid, Holder>>>,
}

/// The name this computer answers to on the local network. Windows 10 and later and macOS
/// announce it themselves (mDNS). Unlike the address, it stays the same from night to night.
fn local_name() -> Option<String> {
    let name = computer_name()?.trim().to_ascii_lowercase();
    let name = name.split('.').next()?;
    let plain = (1..=63).contains(&name.len())
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    (plain && name != "localhost").then(|| format!("{name}.local"))
}

#[cfg(windows)]
pub(super) fn computer_name() -> Option<String> {
    use windows_sys::Win32::System::SystemInformation::{
        ComputerNameDnsHostname, GetComputerNameExW,
    };
    let mut buffer = [0u16; 256];
    let mut length = buffer.len() as u32;
    // SAFETY: the buffer is writable for `length` UTF-16 units, and Windows sets `length` to
    // the units it wrote.
    let ok =
        unsafe { GetComputerNameExW(ComputerNameDnsHostname, buffer.as_mut_ptr(), &mut length) };
    (ok != 0)
        .then(|| String::from_utf16(&buffer[..length as usize]).ok())
        .flatten()
}

#[cfg(target_os = "macos")]
pub(super) fn computer_name() -> Option<String> {
    // The Bonjour name, which can differ from the host name.
    let output = std::process::Command::new("/usr/sbin/scutil")
        .args(["--get", "LocalHostName"])
        .output()
        .ok()?;
    String::from_utf8(output.stdout).ok()
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(super) fn computer_name() -> Option<String> {
    std::fs::read_to_string("/proc/sys/kernel/hostname").ok()
}

impl Door {
    pub fn new(host: lan::Shared) -> Self {
        Self {
            host,
            running: Arc::default(),
        }
    }

    pub async fn status(&self) -> Value {
        let running = self.running.lock().await;
        let host = self.host.lock().await;
        let (Some((address, _)), Some(code)) = (running.as_ref(), &host.saved.phone_code) else {
            return json!({"on": false});
        };
        // The code sits after the #, which browsers never send, so it stays out of any log.
        let link = format!("http://{address}/#{code}");
        let name = local_name().map(|name| format!("{name}:{}", address.port()));
        json!({"on": true, "address": address.to_string(), "name": name, "code": code, "link": link,
            "qr": qr(&link), "invites_open": host.saved.invites_open})
    }

    pub async fn open(&self) -> Result<Value, Error> {
        {
            let mut running = self.running.lock().await;
            if running.is_none() {
                let ip = self.host.lock().await.saved.invite.endpoint.ip();
                let listener = match TcpListener::bind((ip, PORT)).await {
                    Ok(listener) => listener,
                    // Another copy of the app has the usual port.
                    Err(_) => TcpListener::bind((ip, 0)).await?,
                };
                let address = listener.local_addr()?;
                let app = routes(Served {
                    host: self.host.clone(),
                    address,
                    name: local_name().map(|name| format!("{name}:{}", address.port())),
                    id: Uuid::new_v4(),
                    wrong: Arc::default(),
                    holders: Arc::default(),
                });
                let server = tokio::spawn(async move {
                    let app = app.into_make_service_with_connect_info::<SocketAddr>();
                    let _ = axum::serve(listener, app).await;
                });
                let mut host = self.host.lock().await;
                if host.saved.phone_code.is_none() {
                    let mut next = host.saved.clone();
                    next.phone_code = Some(new_code());
                    if let Err(error) = host.vault.save(&next) {
                        server.abort();
                        return Err(error);
                    }
                    host.saved = next;
                }
                *running = Some((address, server));
            }
        }
        Ok(self.status().await)
    }

    pub async fn close(&self) -> Result<Value, Error> {
        if let Some((_, server)) = self.running.lock().await.take() {
            server.abort();
        }
        // Connections already open outlive the listener; without a code they get nothing.
        let mut host = self.host.lock().await;
        let mut next = host.saved.clone();
        next.phone_code = None;
        host.vault.save(&next)?;
        host.saved = next;
        Ok(json!({"on": false}))
    }
}

/// The link's QR code as SVG path data over a grid of `size` modules, quiet zone included.
fn qr(link: &str) -> Value {
    const QUIET: usize = 4;
    let Ok(code) = qrcode::QrCode::new(link) else {
        return Value::Null;
    };
    let width = code.width();
    let path: String = code
        .to_colors()
        .iter()
        .enumerate()
        .filter(|(_, colour)| **colour == qrcode::Color::Dark)
        .map(|(i, _)| format!("M{} {}h1v1h-1z", i % width + QUIET, i / width + QUIET))
        .collect();
    json!({"size": width + 2 * QUIET, "path": path})
}

fn routes(served: Served) -> Router {
    let file = |kind: &'static str, body: &'static str| {
        get(move || async move { ([("content-type", kind)], body) })
    };
    let icon =
        |body: &'static [u8]| get(move || async move { ([("content-type", "image/png")], body) });
    Router::new()
        .route("/", file("text/html; charset=utf-8", PAGE))
        .route("/phone.js", file("text/javascript; charset=utf-8", SCRIPT))
        .route(
            "/rule-words.js",
            file("text/javascript; charset=utf-8", RULES),
        )
        .route("/phone.css", file("text/css; charset=utf-8", STYLE))
        .route("/fonts.css", file("text/css; charset=utf-8", FONTS))
        .route("/icon-180.png", icon(ICON_APPLE))
        .route("/icon-192.png", icon(ICON))
        .route("/here", get(here))
        .route("/api", post(api))
        .layer(DefaultBodyLimit::max(64 * 1024))
        .layer(middleware::from_fn_with_state(served.clone(), guard))
        .with_state(served)
}

/// Tells a page opened by address about this computer's name, and answers under that name so
/// the page can see that it works on this phone and network before moving there.
async fn here(State(served): State<Served>) -> Response {
    let body = Json(json!({"id": served.id, "name": served.name}));
    let page = format!("http://{}", served.address);
    ([("access-control-allow-origin", page)], body).into_response()
}

/// Answers only while the DM has phones on, and only under the address the DM was shown or this
/// computer's own name. The Host check stops another website from reaching this page through
/// its own name.
async fn guard(
    State(served): State<Served>,
    request: Request<axum::body::Body>,
    next: Next,
) -> Response {
    let allowed = {
        let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok());
        let host = header("host").unwrap_or_default();
        let own_page = request.method() != axum::http::Method::POST
            || header("origin") == Some(format!("http://{host}").as_str());
        (host == served.address.to_string() || Some(host) == served.name.as_deref()) && own_page
    };
    if !allowed {
        return StatusCode::FORBIDDEN.into_response();
    }
    if served.host.lock().await.saved.phone_code.is_none() {
        return (StatusCode::NOT_FOUND, "Phones are turned off").into_response();
    }
    let fonts = request.uri().path() == "/fonts.css";
    let name = served.name.map(|name| format!(" http://{name}"));
    let policy = format!(
        "default-src 'none'; script-src 'self'; style-src 'self'; font-src data:; \
         img-src 'self' data:; connect-src 'self'{}; base-uri 'none'; form-action 'none'; \
         frame-ancestors 'none'",
        name.unwrap_or_default()
    );
    let mut response = next.run(request).await;
    for (key, value) in [
        ("content-security-policy", policy.as_str()),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        (
            "cache-control",
            if fonts { "max-age=86400" } else { "no-store" },
        ),
    ] {
        response.headers_mut().insert(key, value.parse().unwrap());
    }
    response
}

impl Served {
    /// Counts wrong codes by address, so nobody on the network can guess their way in.
    fn throttled(&self, from: IpAddr) -> bool {
        let mut wrong = self.wrong.lock().unwrap();
        wrong.retain(|_, (_, since)| since.elapsed() < WRONG_WINDOW);
        wrong.get(&from).is_some_and(|(n, _)| *n >= MAX_WRONG)
    }
    fn wrong_code(&self, from: IpAddr) {
        let mut wrong = self.wrong.lock().unwrap();
        wrong.entry(from).or_insert((0, Instant::now())).0 += 1;
    }
}

async fn api(
    State(served): State<Served>,
    ConnectInfo(from): ConnectInfo<SocketAddr>,
    Json(p): Json<PhonePacket>,
) -> Result<Json<Value>, lan::Failure> {
    let (room, secret, code) = {
        let host = served.host.lock().await;
        let invite = &host.saved.invite;
        (invite.room, invite.secret, host.saved.phone_code.clone())
    };
    let member = lan::member_key(p.credential);
    // A copy that starts or joins takes the seat. One that only shares HP must still have it.
    let mut taking = None;
    let mut shared = None;
    let request = match p.request {
        PhoneRequest::Join {
            code: given,
            name,
            copy,
        } => {
            if served.throttled(from.ip()) {
                return Err((
                    StatusCode::TOO_MANY_REQUESTS,
                    "Too many wrong codes. Wait a minute.",
                ));
            }
            if code.is_none_or(|code| !code.eq_ignore_ascii_case(given.trim())) {
                served.wrong_code(from.ip());
                return Err((
                    StatusCode::FORBIDDEN,
                    "That code isn't right. Check the DM's screen.",
                ));
            }
            taking = Some(copy);
            lan::Request::Join {
                invite: secret.to_string(),
                name,
            }
        }
        PhoneRequest::Resume { copy } => {
            taking = Some(copy);
            lan::Request::Resume
        }
        PhoneRequest::Poll { cursor } => lan::Request::Poll { cursor },
        PhoneRequest::Leave => lan::Request::Leave,
        PhoneRequest::Offer { command } => lan::Request::Offer { command },
        PhoneRequest::Initiative { command } => lan::Request::Initiative { command },
        PhoneRequest::Window { command } => lan::Request::Window { command },
        PhoneRequest::Publish {
            session,
            revision,
            vitals,
            copy,
        } => {
            let holders = served.holders.lock().unwrap();
            if holders.get(&member).is_some_and(|h| h.copy != copy) {
                return Err((StatusCode::CONFLICT, "Open somewhere else"));
            }
            shared = Some((copy, vitals.clone()));
            lan::Request::Publish {
                session,
                revision,
                publication: Publication::Vitals { vitals },
            }
        }
        PhoneRequest::Token { class } => lan::Request::Token {
            look: TokenLook {
                class,
                portrait: None,
                aura: None,
                darkvision: None,
            },
        },
    };
    let packet = lan::Packet::new(room, p.command_id, p.credential, request);
    let mut answer = lan::dispatch(served.host, packet).await?;
    let mut holders = served.holders.lock().unwrap();
    if let Some((copy, vitals)) = shared {
        let shared = Some((copy, vitals));
        holders.insert(member, Holder { copy, shared });
    }
    if let Some(copy) = taking {
        let holder = holders
            .entry(member)
            .or_insert(Holder { copy, shared: None });
        holder.copy = copy;
        // Another copy may have played on since this one last ran.
        if let Some((_, vitals)) = holder.shared.as_ref().filter(|(by, _)| *by != copy) {
            answer.0["left_off"] = json!(vitals);
        }
    }
    if let (Some(view), Some(holder)) = (answer.0.as_object_mut(), holders.get(&member)) {
        view.insert("holder".into(), json!(holder.copy));
    }
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_short_unambiguous_and_different() {
        let codes: std::collections::BTreeSet<_> = (0..200).map(|_| new_code()).collect();
        assert_eq!(codes.len(), 200);
        for code in codes {
            assert_eq!(code.len(), CODE_LENGTH);
            assert!(code.bytes().all(|b| ALPHABET.contains(&b)));
        }
    }

    #[test]
    fn the_local_name_is_one_plain_label() {
        if let Some(name) = local_name() {
            let label = name.strip_suffix(".local").unwrap();
            assert!(!label.is_empty() && !label.contains('.'));
            assert_eq!(name, name.to_ascii_lowercase());
        }
    }

    #[test]
    fn the_qr_code_has_a_quiet_zone() {
        let drawn = qr("http://192.168.100.200:47832/#ABC234");
        let size = drawn["size"].as_u64().unwrap();
        assert!((29..=41).contains(&size), "{size}");
        // The first dark module is the finder pattern's corner, four modules in.
        assert!(drawn["path"].as_str().unwrap().starts_with("M4 4h1"));
    }
}

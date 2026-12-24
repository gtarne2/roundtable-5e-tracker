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
const STYLE: &str = include_str!("../../phone/phone.css");
const FONTS: &str = include_str!("../../combat/fonts.css");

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
    },
    Resume,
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
    wrong: Arc<std::sync::Mutex<HashMap<IpAddr, (u32, Instant)>>>,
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
        json!({"on": true, "address": address.to_string(), "code": code, "link": link,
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
                    wrong: Arc::default(),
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
    Router::new()
        .route("/", file("text/html; charset=utf-8", PAGE))
        .route("/phone.js", file("text/javascript; charset=utf-8", SCRIPT))
        .route("/phone.css", file("text/css; charset=utf-8", STYLE))
        .route("/fonts.css", file("text/css; charset=utf-8", FONTS))
        .route("/api", post(api))
        .layer(DefaultBodyLimit::max(64 * 1024))
        .layer(middleware::from_fn_with_state(served.clone(), guard))
        .with_state(served)
}

/// Answers only while the DM has phones on, and only under the address the DM was shown. The
/// Host check stops another website from reaching this page through its own name.
async fn guard(
    State(served): State<Served>,
    request: Request<axum::body::Body>,
    next: Next,
) -> Response {
    let address = served.address.to_string();
    let allowed = {
        let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok());
        let own_page = request.method() != axum::http::Method::POST
            || header("origin") == Some(format!("http://{address}").as_str());
        header("host") == Some(address.as_str()) && own_page
    };
    if !allowed {
        return StatusCode::FORBIDDEN.into_response();
    }
    if served.host.lock().await.saved.phone_code.is_none() {
        return (StatusCode::NOT_FOUND, "Phones are turned off").into_response();
    }
    let fonts = request.uri().path() == "/fonts.css";
    let mut response = next.run(request).await;
    for (key, value) in [
        (
            "content-security-policy",
            "default-src 'none'; script-src 'self'; style-src 'self'; font-src data:; \
             img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; \
             frame-ancestors 'none'",
        ),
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
    let request = match p.request {
        PhoneRequest::Join { code: given, name } => {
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
            lan::Request::Join {
                invite: secret.to_string(),
                name,
            }
        }
        PhoneRequest::Resume => lan::Request::Resume,
        PhoneRequest::Poll { cursor } => lan::Request::Poll { cursor },
        PhoneRequest::Leave => lan::Request::Leave,
        PhoneRequest::Offer { command } => lan::Request::Offer { command },
        PhoneRequest::Initiative { command } => lan::Request::Initiative { command },
        PhoneRequest::Window { command } => lan::Request::Window { command },
        PhoneRequest::Publish {
            session,
            revision,
            vitals,
        } => lan::Request::Publish {
            session,
            revision,
            publication: Publication::Vitals { vitals },
        },
        PhoneRequest::Token { class } => lan::Request::Token {
            look: TokenLook {
                class,
                portrait: None,
            },
        },
    };
    let packet = lan::Packet::new(room, p.command_id, p.credential, request);
    lan::dispatch(served.host, packet).await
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
    fn the_qr_code_has_a_quiet_zone() {
        let drawn = qr("http://192.168.100.200:47832/#ABC234");
        let size = drawn["size"].as_u64().unwrap();
        assert!((29..=41).contains(&size), "{size}");
        // The first dark module is the finder pattern's corner, four modules in.
        assert!(drawn["path"].as_str().unwrap().starts_with("M4 4h1"));
    }
}

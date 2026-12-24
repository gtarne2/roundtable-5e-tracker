//! R158: the table screen (R153) for a smart TV's own web browser.
//!
//! Someone types the address with a remote, so it is as short as it can be: a listener of its own
//! on port 80 where the system allows that, which leaves only the computer's number to type. It is
//! off until the DM turns it on, binds the same single adapter as the room, and answers three
//! reads: the page, its data and a silent video. There is no code, because the data holds only
//! what every player already sees in their turn list.
use super::{lan, *};
use axum::{
    extract::State,
    http::{Request, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use std::time::Instant;
use tokio::{net::TcpListener, sync::Mutex, task::JoinHandle};

/// Port 80 needs no number in the address. A Mac keeps it for the system, and another web server
/// may have it.
const PORTS: [u16; 3] = [80, 8080, 0];
/// A TV asks every second, so this long without a word means it has gone.
const WATCHING: Duration = Duration::from_secs(6);
/// Two seconds of 16 by 16 black: `ffmpeg -f lavfi -i color=black:s=16x16:r=5:d=2 -c:v libx264
/// -profile:v baseline -pix_fmt yuv420p -movflags +faststart -map_metadata -1 awake.mp4`.
const AWAKE: &[u8] = include_bytes!("awake.mp4");

#[derive(Clone)]
struct Screen {
    host: lan::Shared,
    room: Uuid,
    link: owlbear::Link,
    detached: Arc<AtomicBool>,
    /// The dashboard's palette, as it puts it in the address of its own table screen window.
    colors: Arc<std::sync::Mutex<String>>,
    seen: Arc<std::sync::Mutex<Option<Instant>>>,
}

/// The DM's switch for smart TVs.
#[derive(Clone)]
pub struct Door {
    screen: Screen,
    running: Arc<Mutex<Option<(SocketAddr, JoinHandle<()>)>>>,
}

/// What the browser shows and sends as `Host`: port 80 goes unsaid.
fn shown(address: SocketAddr) -> String {
    match address.port() {
        80 => address.ip().to_string(),
        _ => address.to_string(),
    }
}

impl Door {
    pub fn new(
        host: lan::Shared,
        room: Uuid,
        link: owlbear::Link,
        detached: Arc<AtomicBool>,
    ) -> Self {
        Self {
            screen: Screen {
                host,
                room,
                link,
                detached,
                colors: Arc::default(),
                seen: Arc::default(),
            },
            running: Arc::default(),
        }
    }

    pub async fn status(&self) -> Value {
        let running = self.running.lock().await;
        let Some((address, _)) = running.as_ref() else {
            return json!({"on": false});
        };
        let seen = *self.screen.seen.lock().unwrap();
        json!({"on": true, "address": shown(*address),
            "watching": seen.is_some_and(|at| at.elapsed() < WATCHING)})
    }

    pub async fn open(&self) -> Result<Value, Error> {
        {
            let mut running = self.running.lock().await;
            if running.is_none() {
                let ip = self.screen.host.lock().await.saved.invite.endpoint.ip();
                let mut bound = None;
                for port in PORTS {
                    if let Ok(listener) = TcpListener::bind((ip, port)).await {
                        bound = Some(listener);
                        break;
                    }
                }
                let listener = bound.ok_or("This computer has no free port for the TV")?;
                let address = listener.local_addr()?;
                self.remember(true).await?;
                let app = routes(self.screen.clone(), shown(address));
                let server = tokio::spawn(async move {
                    let _ = axum::serve(listener, app).await;
                });
                *running = Some((address, server));
            }
        }
        Ok(self.status().await)
    }

    pub async fn close(&self) -> Result<Value, Error> {
        // Connections already open outlive the listener; `guard` refuses them.
        self.remember(false).await?;
        if let Some((_, server)) = self.running.lock().await.take() {
            server.abort();
        }
        *self.screen.seen.lock().unwrap() = None;
        Ok(json!({"on": false}))
    }

    /// The page checks each colour itself.
    pub fn paint(&self, colors: String) -> Result<Value, Error> {
        if colors.len() > 512 {
            return Err("Invalid colours".into());
        }
        *self.screen.colors.lock().unwrap() = colors;
        Ok(json!({"ok": true}))
    }

    async fn remember(&self, on: bool) -> Result<(), Error> {
        let mut host = self.screen.host.lock().await;
        let mut next = host.saved.clone();
        next.tv = on;
        host.vault.save(&next)?;
        host.saved = next;
        Ok(())
    }
}

fn routes(screen: Screen, address: String) -> Router {
    let allowed = screen.clone();
    let guard = move |request: Request<axum::body::Body>, next: Next| {
        let (screen, address) = (allowed.clone(), address.clone());
        async move {
            // The Host check stops another website from reading this through its own name.
            let host = request.headers().get(header::HOST);
            if host.and_then(|v| v.to_str().ok()) != Some(address.as_str()) {
                return StatusCode::FORBIDDEN.into_response();
            }
            if !screen.host.lock().await.saved.tv {
                return (StatusCode::NOT_FOUND, "The table screen is turned off").into_response();
            }
            next.run(request).await
        }
    };
    let video = || async {
        let headers = [
            (header::CONTENT_TYPE, "video/mp4"),
            (header::CACHE_CONTROL, "max-age=86400"),
        ];
        (headers, AWAKE)
    };
    Router::new()
        .route("/", get(|| async { screen::tv_page() }))
        .route("/state", get(state))
        .route("/awake.mp4", get(video))
        .layer(middleware::from_fn(guard))
        .with_state(screen)
}

async fn state(State(s): State<Screen>) -> Response {
    *s.seen.lock().unwrap() = Some(Instant::now());
    let view = if s.detached.load(Ordering::Relaxed) {
        Ok(json!({"ended": true}))
    } else {
        let host = s.host.lock().await;
        screen::state(&host.service, s.room, s.link.marker_settings())
    };
    match view {
        Ok(mut view) => {
            view["colors"] = json!(*s.colors.lock().unwrap());
            ([(header::CACHE_CONTROL, "no-store")], Json(view)).into_response()
        }
        Err(error) => (StatusCode::CONFLICT, error.to_string()).into_response(),
    }
}

//! R157: the page for typing in a character, for a player with no character file.
//!
//! It is served on a loopback port under a random key and ends once the character is saved.
//! On Windows the launcher runs `aurora-party character` and reads its two lines: the page's
//! address, then the saved file. The Mac app runs the same server in its own background copy.

use super::Error;
use aurora_combat_tracker::import::form::{self, Form};
use axum::{
    Json, Router,
    extract::{Path as UrlPath, State},
    http::{HeaderMap, StatusCode, header},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, Write},
    net::Ipv4Addr,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::mpsc;
use uuid::Uuid;

/// The page checks in while it is open. Someone may look things up in a book for a while, so
/// it gets longer than a sheet does.
const IDLE: Duration = Duration::from_secs(30 * 60);

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub(super) struct Job {
    /// The character to change. A new one gets its own file in `folder`.
    pub file: Option<PathBuf>,
    pub folder: Option<PathBuf>,
    /// The character's sheet is open and takes the change by itself.
    pub from_sheet: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct Saved {
    pub saved: PathBuf,
    /// "open", "join", or "stay" when the sheet is open already.
    pub then: String,
}

struct Page {
    key: String,
    host: String,
    job: Job,
    start: Form,
    seen: Mutex<Instant>,
    done: mpsc::Sender<Saved>,
}

type Shared = Arc<Page>;

/// `aurora-party character`: the job is one line on stdin, and the launcher keeps stdin open
/// for as long as it wants the page.
pub fn serve() -> Result<(), Error> {
    let mut line = String::new();
    std::io::stdin().read_line(&mut line)?;
    let job: Job = serde_json::from_str(&line)?;
    std::thread::spawn(|| {
        let mut rest = String::new();
        while std::io::stdin()
            .lock()
            .read_line(&mut rest)
            .is_ok_and(|n| n > 0)
        {}
        std::process::exit(0);
    });
    let saved = super::player::runtime()?.block_on(run(job, |url| say(&json!({"url": url}))))?;
    if let Some(saved) = saved {
        say(&json!(saved))?;
    }
    Ok(())
}

fn say(value: &Value) -> Result<(), Error> {
    println!("{value}");
    std::io::stdout().flush()?;
    Ok(())
}

/// Serves the page until a character is saved, or until nobody has looked at it for a while.
pub(super) async fn run(
    job: Job,
    ready: impl FnOnce(&str) -> Result<(), Error>,
) -> Result<Option<Saved>, Error> {
    let start = match &job.file {
        Some(file) => form::parse(&fs::read_to_string(file)?)?,
        None => Form::default(),
    };
    let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let host = listener.local_addr()?.to_string();
    let (done, mut finished) = mpsc::channel(1);
    let page = Arc::new(Page {
        key: Uuid::new_v4().simple().to_string(),
        host,
        job,
        start,
        seen: Mutex::new(Instant::now()),
        done,
    });
    let app = Router::new()
        .route("/{key}/", get(show))
        .route("/{key}/{action}", post(act))
        .with_state(page.clone());
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let server = tokio::spawn(async move {
        axum::serve(listener, app)
            .with_graceful_shutdown(async {
                let _ = stopped.await;
            })
            .await
    });
    ready(&format!("http://{}/{}/", page.host, page.key))?;
    let saved = loop {
        tokio::select! {
            saved = finished.recv() => break saved,
            () = tokio::time::sleep(Duration::from_secs(15)) => {
                if page.seen.lock().unwrap().elapsed() >= IDLE {
                    break None;
                }
            }
        }
    };
    // The page still gets its answer before the server goes.
    let _ = stop.send(());
    let _ = tokio::time::timeout(Duration::from_secs(3), server).await;
    Ok(saved)
}

impl Page {
    fn allows(&self, key: &str, headers: &HeaderMap) -> bool {
        let is = |name, wanted: &str| {
            headers
                .get(name)
                .is_none_or(|value| value.as_bytes() == wanted.as_bytes())
        };
        key == self.key
            && is(header::HOST, &self.host)
            && is(header::ORIGIN, &format!("http://{}", self.host))
    }
}

async fn show(
    State(page): State<Shared>,
    UrlPath(key): UrlPath<String>,
    headers: HeaderMap,
) -> Response {
    if !page.allows(&key, &headers) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let data = json!({
        "form": page.start,
        "editing": page.job.file.is_some(),
        "fromSheet": page.job.from_sheet,
        "names": {"2024": form::suggestions(true), "2014": form::suggestions(false)},
    });
    // The data sits in a script element, so no text in it may close that element.
    let data = data.to_string().replace('<', "\\u003c");
    let html = include_str!("character-form.html")
        .replace("/*FONTS*/", include_str!("../../combat/fonts.css"))
        .replace("/*DATA*/", &data);
    (
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::REFERRER_POLICY, "no-referrer"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; \
                 font-src data:; connect-src 'self'; frame-ancestors 'none'",
            ),
        ],
        Html(html),
    )
        .into_response()
}

#[derive(Deserialize)]
struct Save {
    form: Form,
    then: String,
}

async fn act(
    State(page): State<Shared>,
    UrlPath((key, action)): UrlPath<(String, String)>,
    headers: HeaderMap,
    body: String,
) -> Response {
    if !page.allows(&key, &headers) {
        return StatusCode::NOT_FOUND.into_response();
    }
    *page.seen.lock().unwrap() = Instant::now();
    let unreadable = |error: serde_json::Error| {
        let problem = json!({"field": "", "message": error.to_string()});
        (StatusCode::BAD_REQUEST, Json(problem)).into_response()
    };
    match action.as_str() {
        "alive" => StatusCode::NO_CONTENT.into_response(),
        "numbers" => match serde_json::from_str::<Form>(&body) {
            Ok(form) => Json(form.worked_out()).into_response(),
            Err(error) => unreadable(error),
        },
        "save" => {
            let Save { form, then } = match serde_json::from_str(&body) {
                Ok(save) => save,
                Err(error) => return unreadable(error),
            };
            // Before the empty rows go, so a problem still names the row on the page.
            if let Some(problem) = form.problem() {
                return (StatusCode::UNPROCESSABLE_ENTITY, Json(problem)).into_response();
            }
            let form = form.tidy();
            match write(&page.job, &form) {
                Ok(saved) => {
                    let answer = Json(json!({"file": saved})).into_response();
                    let then = match then.as_str() {
                        _ if page.job.from_sheet => "stay",
                        "join" => "join",
                        _ => "open",
                    };
                    let then = then.to_owned();
                    let _ = page.done.try_send(Saved { saved, then });
                    answer
                }
                Err(error) => {
                    let message = format!("Could not save the character: {error}");
                    let problem = json!({"field": "", "message": message});
                    (StatusCode::INTERNAL_SERVER_ERROR, Json(problem)).into_response()
                }
            }
        }
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Writes the character over its own file, or as a new one that replaces nobody else's.
fn write(job: &Job, form: &Form) -> Result<PathBuf, Error> {
    let file = match &job.file {
        Some(file) => file.clone(),
        None => {
            let folder = job.folder.as_deref().ok_or("no folder was given")?;
            fs::create_dir_all(folder)?;
            free_name(folder, &form.name)
        }
    };
    // A full disk or a crash must not cost the player the character they had.
    let pending = file.with_extension("json.tmp");
    let written = fs::write(&pending, form.to_json()).and_then(|()| fs::rename(&pending, &file));
    if let Err(error) = written {
        let _ = fs::remove_file(&pending);
        return Err(error.into());
    }
    Ok(file)
}

fn free_name(folder: &Path, name: &str) -> PathBuf {
    let plain: String = name
        .chars()
        .map(|ch| match ch {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => ' ',
            ch if ch.is_control() => ' ',
            ch => ch,
        })
        .take(60)
        .collect();
    let plain = plain.split_whitespace().collect::<Vec<_>>().join(" ");
    let plain = plain.trim_matches('.').trim();
    // Windows keeps a few names, such as CON, for itself.
    let stem = plain.split('.').next().unwrap_or_default().to_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str())
        || stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT"));
    let base = match plain {
        "" => "Character".to_owned(),
        plain if reserved => format!("{plain} (character)"),
        plain => plain.to_owned(),
    };
    (1..)
        .map(|copy| match copy {
            1 => folder.join(format!("{base}.json")),
            copy => folder.join(format!("{base} {copy}.json")),
        })
        .find(|file| !file.exists())
        .expect("some number is free")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_characters_never_replace_a_file() {
        let folder = std::env::temp_dir().join(format!("roundtable-form-{}", Uuid::new_v4()));
        fs::create_dir_all(&folder).unwrap();
        let name = |name: &str| {
            let file = free_name(&folder, name);
            file.file_name().unwrap().to_string_lossy().into_owned()
        };
        assert_eq!(name("Wren"), "Wren.json");
        assert_eq!(name("../A\\B: \"C\"?"), "A B C.json");
        assert_eq!(name("con"), "con (character).json");
        assert_eq!(name("..."), "Character.json");
        fs::write(folder.join("Wren.json"), "x").unwrap();
        assert_eq!(name("Wren"), "Wren 2.json");
        fs::remove_dir_all(folder).unwrap();
    }
}

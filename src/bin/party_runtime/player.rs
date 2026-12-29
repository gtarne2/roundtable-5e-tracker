//! The launcher for computers without the Windows launcher (the macOS app bundle).
//!
//! It first asks whether to host as the DM (`host.rs`) or open a player sheet. For a player it
//! does what `TrackerLauncher.cs` and `RefreshBridge.cs` do on Windows: pick an
//! character file (and Aurora content), join (or rejoin) a party with an invitation, write the sheet with
//! the party and refresh URLs, open it in the browser, and keep the loopback services running
//! while the sheet checks in.

use super::{Error, Launch, character_form, vault::Vault};
use aurora_combat_tracker::{
    import::{EXTENSIONS, import_file, made_here},
    preview,
};
use axum::{
    Router,
    body::Bytes,
    extract::{Path as UrlPath, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    io::{BufRead, Write},
    net::Ipv4Addr,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use uuid::Uuid;

/// The sheet checks in every 30 seconds. With no check-in for this long, the service exits.
pub(super) const IDLE: Duration = Duration::from_secs(5 * 60);
const SETTINGS: &str = "player-launcher.txt";
#[cfg(not(windows))]
const LAST_ROLE: &str = "launcher-role.txt";
const SERVICE: &str = "player-service";
const FORM_SERVICE: &str = "character-form";

#[derive(Serialize, Deserialize)]
enum Plan {
    Solo,
    Join { name: String, invite: String },
    Resume,
}

#[derive(Serialize, Deserialize)]
struct Service {
    save: PathBuf,
    sources: Vec<PathBuf>,
    profile: String,
    plan: Plan,
}

/// `aurora-party player` asks with dialogs, then hands the party and refresh services to a
/// background copy of itself and exits. The app can then be opened again at any time (macOS
/// only activates an app that is still running), and opening it again replaces the old service.
/// `--service` (a player's sheet), `--host-service` (a DM room), `--practice-service` (R156)
/// and `--plan-service` (R263) are that background copy: it reads its job from stdin. They are separate, so one Mac can
/// host and also play, and a practice fight leaves both alone.
pub fn run(service: Option<&str>) -> Result<(), Error> {
    let directory = crate::app_data()?;
    match service {
        None => {}
        Some("--service") => {
            let job: Service = read_job()?;
            let _ = fs::write(
                pid_file(&directory, SERVICE),
                std::process::id().to_string(),
            );
            return runtime()?.block_on(open(directory, job));
        }
        Some("--form-service") => return form_service(&directory),
        #[cfg(not(windows))]
        Some("--host-service") => {
            return runtime()?.block_on(super::host::open(directory, read_job()?));
        }
        #[cfg(not(windows))]
        Some("--practice-service") => {
            return runtime()?.block_on(super::host::open_practice(directory));
        }
        #[cfg(not(windows))]
        Some("--plan-service") => {
            return runtime()?.block_on(super::host::open_plan(directory));
        }
        Some(other) => return Err(format!("Unknown option {other}").into()),
    }
    #[cfg(not(windows))]
    match choose_role(&directory)? {
        Some(Role::Dm) => return super::host::launch(&directory),
        Some(Role::Player) => {}
        Some(Role::Practice) => return super::host::practice(&directory),
        Some(Role::Plan) => return super::host::plan(&directory),
        None => return Ok(()),
    }
    let (save, sources) = match choose_files(&directory)? {
        Choice::Files(save, sources) => (save, sources),
        Choice::Make => return make_character(&directory),
        Choice::Quit => return Ok(()),
    };
    let profile = format!("sheet:{}", fs::canonicalize(&save)?.display());
    let saved = Vault::new(&directory, profile.clone())?.load(None)?;
    let Some(plan) = choose_plan(&save, saved.is_some())? else {
        return Ok(());
    };
    let job = Service {
        save,
        sources,
        profile,
        plan,
    };
    let ready = start_service(&directory, SERVICE, "--service", &job)?;
    println!("{ready}");
    open_browser(&page(&ready)?);
    Ok(())
}

/// Opens the form for a new character, or the one that is still open. The page needs a
/// background copy like a sheet does, so the app itself can be opened again meanwhile.
fn make_character(directory: &Path) -> Result<(), Error> {
    #[cfg(unix)]
    if running(directory, FORM_SERVICE).is_some()
        && let Ok(text) = fs::read_to_string(pid_file(directory, FORM_SERVICE))
        && let Some(url) = text.lines().nth(1)
    {
        open_browser(Path::new(url));
        return Ok(());
    }
    let job = character_form::Job {
        folder: Some(characters_folder()?),
        ..Default::default()
    };
    let ready = start_service(directory, FORM_SERVICE, "--form-service", &job)?;
    println!("{ready}");
    open_browser(&page(&ready)?);
    Ok(())
}

/// A plain folder in the home folder: easy to find in a file dialog, and macOS asks for no
/// permission there as it does for Documents.
fn characters_folder() -> Result<PathBuf, Error> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    Ok(PathBuf::from(home.ok_or("There is no home folder")?).join("Roundtable Characters"))
}

/// The form's background copy. After saving, it goes on as the launcher would.
fn form_service(directory: &Path) -> Result<(), Error> {
    let job: character_form::Job = read_job()?;
    let saved = runtime()?.block_on(character_form::run(job, |url| {
        let _ = fs::write(
            pid_file(directory, FORM_SERVICE),
            format!("{}\n{url}\n", std::process::id()),
        );
        println!("{}", serde_json::json!({"sheet": url}));
        Ok(std::io::stdout().flush()?)
    }));
    forget(directory, FORM_SERVICE);
    let Some(character_form::Saved { saved, then }) = saved? else {
        return Ok(());
    };
    remember(directory, &saved, &[]);
    let plan = match then.as_str() {
        "join" => match join_plan(&saved)? {
            Some(plan) => plan,
            None => return Ok(()),
        },
        _ => Plan::Solo,
    };
    let job = Service {
        profile: format!("sheet:{}", fs::canonicalize(&saved)?.display()),
        save: saved,
        sources: Vec::new(),
        plan,
    };
    let ready = start_service(directory, SERVICE, "--service", &job)?;
    open_browser(&page(&ready)?);
    Ok(())
}

fn read_job<T: serde::de::DeserializeOwned>() -> Result<T, Error> {
    let mut line = String::new();
    std::io::stdin().read_line(&mut line)?;
    Ok(serde_json::from_str(&line)?)
}

pub(super) fn runtime() -> Result<tokio::runtime::Runtime, Error> {
    Ok(tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()?)
}

#[cfg(not(windows))]
enum Role {
    Dm,
    Player,
    Practice,
    Plan,
}

/// The first question. Return picks what this Mac did last time. A list, because a Mac dialog
/// holds three buttons and there are four answers besides Cancel.
#[cfg(not(windows))]
fn choose_role(directory: &Path) -> Result<Option<Role>, Error> {
    const DM: &str = "Start session as DM";
    const PLAN: &str = "Plan fights";
    const PLAYER: &str = "Open my character";
    const PRACTICE: &str = "Try a practice fight";
    let file = directory.join(LAST_ROLE);
    let last = fs::read_to_string(&file).unwrap_or_default();
    // Someone who already plays on this Mac keeps the player's side as the default.
    let was_dm = match last.trim() {
        "" => !directory.join(SETTINGS).exists(),
        role => role == "dm",
    };
    let choice = ask::list(
        "Are you running the game or playing a character?\n\n\
         New here? A practice fight comes with a party and monsters, and needs no files.",
        &[DM, PLAN, PLAYER, PRACTICE].map(String::from),
        if was_dm { 0 } else { 2 },
    )?;
    let (role, name) = match choice.as_deref() {
        Some(DM) => (Role::Dm, "dm"),
        Some(PLAYER) => (Role::Player, "player"),
        Some(PRACTICE) => return Ok(Some(Role::Practice)),
        Some(PLAN) => return Ok(Some(Role::Plan)),
        _ => return Ok(None),
    };
    let _ = fs::write(file, name);
    Ok(Some(role))
}

/// Replaces this kind of service with a background copy of this program, and returns its ready
/// line. Its errors go to a log, whose text becomes the error shown when it fails to start.
pub(super) fn start_service(
    directory: &Path,
    name: &str,
    option: &str,
    job: &impl Serialize,
) -> Result<Value, Error> {
    stop_previous(directory, name);
    let log = directory.join(format!("{name}.log"));
    let mut child = std::process::Command::new(std::env::current_exe()?)
        .args(["player", option])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(fs::File::create(&log)?)
        .spawn()?;
    let mut input = child
        .stdin
        .take()
        .ok_or("Could not start the party service")?;
    writeln!(input, "{}", serde_json::to_string(job)?)?;
    drop(input);
    let mut ready = String::new();
    std::io::BufReader::new(
        child
            .stdout
            .take()
            .ok_or("Could not start the party service")?,
    )
    .read_line(&mut ready)?;
    serde_json::from_str(&ready).map_err(|_| {
        let _ = child.wait();
        let reason = fs::read_to_string(&log).unwrap_or_default();
        match reason.trim() {
            "" => "The party service stopped without a reason".into(),
            reason => reason.into(),
        }
    })
}

/// The browser page a service made, from its ready line.
pub(super) fn page(ready: &Value) -> Result<PathBuf, Error> {
    Ok(ready["sheet"]
        .as_str()
        .ok_or("The party service gave no page")?
        .into())
}

pub(super) fn pid_file(directory: &Path, name: &str) -> PathBuf {
    directory.join(format!("{name}.pid"))
}

/// The process of a service that still runs. The pid file outlives a crash or a restart, and
/// the number may belong to another program by then, so the program's name is checked too.
#[cfg(unix)]
pub(super) fn running(directory: &Path, name: &str) -> Option<u32> {
    let text = fs::read_to_string(pid_file(directory, name)).ok()?;
    let pid: u32 = text.lines().next()?.trim().parse().ok()?;
    let ps = std::process::Command::new("ps")
        .args(["-o", "command=", "-p", &pid.to_string()])
        .stderr(Stdio::null())
        .output()
        .ok()?;
    String::from_utf8_lossy(&ps.stdout)
        .contains("aurora-party")
        .then_some(pid)
}

/// Ends a service left by an earlier launch, so one page and one party binding stay live.
/// Waits for it to go, because a resumed room uses the same port again.
pub(super) fn stop_previous(directory: &Path, name: &str) {
    #[cfg(unix)]
    if let Some(pid) = running(directory, name) {
        let _ = std::process::Command::new("kill")
            .arg(pid.to_string())
            .stderr(Stdio::null())
            .status();
        for _ in 0..30 {
            std::thread::sleep(Duration::from_millis(100));
            if running(directory, name).is_none() {
                break;
            }
        }
    }
    let _ = fs::remove_file(pid_file(directory, name));
}

/// Removes a service's own pid file when it ends by itself.
pub(super) fn forget(directory: &Path, name: &str) {
    let file = pid_file(directory, name);
    let own = std::process::id().to_string();
    if fs::read_to_string(&file).is_ok_and(|text| text.lines().next() == Some(own.as_str())) {
        let _ = fs::remove_file(file);
    }
}

async fn open(directory: PathBuf, job: Service) -> Result<(), Error> {
    let Service {
        save,
        sources,
        profile,
        plan,
    } = job;
    let party_url = match plan {
        Plan::Solo => None,
        Plan::Join { name, invite } => Some(join("join", profile, name, invite).await?),
        Plan::Resume => Some(join("resume", profile, String::new(), String::new()).await?),
    };
    let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let token = Uuid::new_v4().simple().to_string();
    let bridge = Arc::new(Bridge {
        url: format!("http://{}/{token}", listener.local_addr()?),
        token,
        save: Some(save),
        sources,
        previews: directory.join("Previews"),
        scenes: party_url
            .as_ref()
            .map(|_| combat_scenes())
            .unwrap_or_default(),
        party_url,
        state: Mutex::new(BridgeState {
            preview: None,
            pending: None,
            seen: Instant::now(),
        }),
        form: Mutex::default(),
    });
    let first = bridge.clone();
    let revision =
        tokio::task::spawn_blocking(move || first.stage().map(|(revision, _)| revision)).await??;
    let sheet = bridge.apply(&revision)?;
    serve_bridge(listener, bridge.clone());
    // The launcher reads this one line and exits; nothing else is written to stdout.
    println!("{}", serde_json::json!({"sheet": sheet}));
    std::io::stdout().flush()?;
    loop {
        tokio::time::sleep(Duration::from_secs(15)).await;
        if bridge.unseen() >= IDLE {
            forget(&directory, SERVICE);
            return Ok(());
        }
    }
}

fn serve_bridge(listener: tokio::net::TcpListener, bridge: Arc<Bridge>) {
    let app = Router::new()
        .route("/{token}/{*action}", post(refresh).options(refresh))
        .with_state(bridge);
    tokio::spawn(async move { axum::serve(listener, app).await });
}

/// Starts the party binding in this process and returns the sheet's party URL.
async fn join(mode: &str, profile: String, name: String, invite: String) -> Result<String, Error> {
    let (ready, server) = super::start(Launch {
        mode: mode.into(),
        profile,
        name,
        invite,
        bind: None,
        binds: Vec::new(),
        bestiary: Vec::new(),
        scenes: None,
        directory: None,
    })
    .await?;
    tokio::spawn(server);
    Ok(ready["url"]
        .as_str()
        .ok_or("Party helper gave no URL")?
        .into())
}

pub(super) struct Bridge {
    token: String,
    pub(super) url: String,
    /// The character a sheet refreshes from. The DM dashboard has none and only checks in.
    save: Option<PathBuf>,
    sources: Vec<PathBuf>,
    previews: PathBuf,
    scenes: String,
    party_url: Option<String>,
    state: Mutex<BridgeState>,
    /// The character form opened from the sheet.
    form: Mutex<Option<(String, std::thread::JoinHandle<()>)>>,
}

struct BridgeState {
    preview: Option<PathBuf>,
    pending: Option<(String, String)>,
    seen: Instant,
}

impl Bridge {
    /// The check-in service for the DM dashboard, as `RefreshBridge.TrackLobby`.
    #[cfg(not(windows))]
    pub(super) async fn for_dashboard() -> Result<Arc<Self>, Error> {
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
        let token = Uuid::new_v4().simple().to_string();
        let bridge = Arc::new(Self {
            url: format!("http://{}/{token}", listener.local_addr()?),
            token,
            save: None,
            sources: Vec::new(),
            previews: PathBuf::new(),
            scenes: String::new(),
            party_url: None,
            state: Mutex::new(BridgeState {
                preview: None,
                pending: None,
                seen: Instant::now(),
            }),
            form: Mutex::default(),
        });
        serve_bridge(listener, bridge.clone());
        Ok(bridge)
    }

    /// How long ago the page last checked in.
    pub(super) fn unseen(&self) -> Duration {
        self.state.lock().unwrap().seen.elapsed()
    }

    /// Imports the save again and holds the sheet until the browser applies its revision.
    fn stage(&self) -> Result<(String, String), Error> {
        let save = self
            .save
            .as_deref()
            .ok_or("This page has no character to refresh")?;
        let built = preview::render(save, &self.sources).map_err(|e| e.to_string())?;
        let revision = Uuid::new_v4().simple().to_string();
        let party = self
            .party_url
            .as_deref()
            .map(|url| format!("data-party-url=\"{}\" ", attribute(url)))
            .unwrap_or_default();
        let html = built.html.replacen(
            "<body data-profile=",
            &format!(
                "<body {party}data-refresh-url=\"{}\" data-refresh-revision=\"{revision}\" data-profile=",
                attribute(&self.url)
            ),
            1,
        );
        let html = html.replacen("</head>", &format!("{}</head>", self.scenes), 1);
        let destination = self.previews.join(format!("{}.html", built.profile));
        let mut state = self.state.lock().unwrap();
        if state.preview.as_ref().is_some_and(|p| p != &destination) {
            return Err("The character file resolved to a different tracker session.".into());
        }
        state.preview = Some(destination);
        state.pending = Some((revision.clone(), html.clone()));
        state.seen = Instant::now();
        Ok((revision, html))
    }

    /// Writes the staged sheet over the open one and returns its path.
    fn apply(&self, revision: &str) -> Result<PathBuf, Error> {
        let mut state = self.state.lock().unwrap();
        let current = matches!(&state.pending, Some((staged, _)) if staged == revision);
        let (Some(preview), true) = (state.preview.clone(), current) else {
            return Err("This import preview is no longer current. Refresh again.".into());
        };
        let (_, html) = state.pending.take().unwrap();
        fs::create_dir_all(&self.previews)?;
        let temporary = self.previews.join(format!(".refresh-{revision}.tmp"));
        fs::write(&temporary, html)?;
        if let Err(error) = fs::rename(&temporary, &preview) {
            let _ = fs::remove_file(&temporary);
            return Err(error.into());
        }
        state.seen = Instant::now();
        Ok(preview)
    }
}

/// The combat scenes that `tools/package-macos.sh` puts in the app bundle's Resources, for a
/// party page's head as in `RefreshBridge.cs`. A bare binary has none, and the page still works.
pub(super) fn combat_scenes() -> String {
    std::env::current_exe()
        .ok()
        .and_then(|exe| Some(exe.parent()?.parent()?.join("Resources/combat-scenes.html")))
        .and_then(|file| fs::read_to_string(file).ok())
        .unwrap_or_default()
}

/// The file sheet's refresh and check-in calls, as `RefreshBridge.Handle` serves them.
async fn refresh(
    State(bridge): State<Arc<Bridge>>,
    UrlPath((token, action)): UrlPath<(String, String)>,
    headers: HeaderMap,
    method: axum::http::Method,
    _body: Bytes,
) -> Response {
    let origin = headers.get("origin").map(|v| v.to_str().unwrap_or(""));
    if token != bridge.token || origin.is_some_and(|o| o != "null") {
        return StatusCode::FORBIDDEN.into_response();
    }
    bridge.state.lock().unwrap().seen = Instant::now();
    let result: Result<String, Error> = if method == axum::http::Method::OPTIONS {
        Ok(String::new())
    } else if action == "heartbeat" {
        Ok(String::new())
    } else if action == "stage" {
        let staging = bridge.clone();
        match tokio::task::spawn_blocking(move || staging.stage()).await {
            Ok(staged) => staged.map(|(_, html)| html),
            Err(error) => Err(error.into()),
        }
    } else if action == "edit" {
        let bridge = bridge.clone();
        match tokio::task::spawn_blocking(move || edit(&bridge)).await {
            Ok(opened) => opened.map(|()| String::new()),
            Err(error) => Err(error.into()),
        }
    } else if let Some(revision) = action.strip_prefix("apply/") {
        bridge.apply(revision).map(|_| String::new())
    } else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let (status, body) = match result {
        Ok(body) if method == axum::http::Method::OPTIONS => (StatusCode::NO_CONTENT, body),
        Ok(body) => (StatusCode::OK, body),
        Err(error) => (StatusCode::BAD_REQUEST, error.to_string()),
    };
    let mut response = (status, body).into_response();
    for (key, value) in [
        ("content-type", "text/plain; charset=utf-8"),
        ("cache-control", "no-store"),
        ("access-control-allow-origin", "null"),
        ("access-control-allow-methods", "POST, OPTIONS"),
        ("access-control-allow-private-network", "true"),
    ] {
        response.headers_mut().insert(key, value.parse().unwrap());
    }
    response
}

/// Opens the character form (R157) for the sheet's own character. The sheet takes the change
/// when the player comes back to it.
fn edit(bridge: &Bridge) -> Result<(), Error> {
    let file = bridge
        .save
        .clone()
        .filter(|save| made_here(save))
        .ok_or("This character was not made in Roundtable")?;
    let mut open = bridge.form.lock().unwrap();
    if let Some((url, form)) = open.as_ref()
        && !form.is_finished()
    {
        open_browser(Path::new(url));
        return Ok(());
    }
    let job = character_form::Job {
        file: Some(file),
        folder: None,
        from_sheet: true,
    };
    let (sender, ready) = std::sync::mpsc::channel();
    let form = std::thread::spawn(move || {
        let run = character_form::run(job, |url| Ok(sender.send(url.to_owned())?));
        if let Err(error) = runtime().and_then(|runtime| runtime.block_on(run)) {
            eprintln!("{error}");
        }
    });
    let url = ready
        .recv_timeout(Duration::from_secs(10))
        .map_err(|_| "The character form did not start")?;
    open_browser(Path::new(&url));
    *open = Some((url, form));
    Ok(())
}

pub(super) fn attribute(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// The save and content sources, remembered between launches like the Windows launcher's list.
fn choose_files(directory: &Path) -> Result<Choice, Error> {
    let settings = directory.join(SETTINGS);
    let remembered: Vec<PathBuf> = fs::read_to_string(&settings)
        .unwrap_or_default()
        .lines()
        .filter(|line| !line.is_empty())
        .map(PathBuf::from)
        .collect();
    if let Some((save, sources)) = remembered.split_first().filter(|(save, _)| save.is_file()) {
        let content = match sources.len() {
            0 => "No content files".to_string(),
            1 => format!("Content: {}", sources[0].display()),
            n => format!("{n} content files and folders"),
        };
        let message = format!(
            "Character: {}\n{content}",
            save.file_name().unwrap_or_default().to_string_lossy()
        );
        match ask::buttons(&message, &["Quit", "Change files…", "Continue"])?.as_deref() {
            Some("Continue") => return Ok(Choice::Files(save.clone(), sources.to_vec())),
            Some("Change files…") => {}
            _ => return Ok(Choice::Quit),
        }
    }
    let message = "Do you have a character file? If not, type in your character from a paper \
        sheet and Roundtable fills in the rest.";
    match ask::buttons(message, &["Quit", "Type it in", "Choose a file…"])?.as_deref() {
        Some("Choose a file…") => {}
        Some("Type it in") => return Ok(Choice::Make),
        _ => return Ok(Choice::Quit),
    }
    let prompt = "Select your character: an Aurora save (.dnd5e), a D&D Beyond PDF, or a file \
        exported from Foundry VTT, Fight Club 5e or Fantasy Grounds";
    let Some(save) = ask::file(prompt)? else {
        return Ok(Choice::Quit);
    };
    let is = |known: &str| {
        save.extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case(known))
    };
    if !EXTENSIONS.into_iter().any(is) {
        return Err("Select a character file ending in .dnd5e, .pdf, .json or .xml".into());
    }
    let mut sources = Vec::new();
    let message = "Choose the folder with the Aurora content (XML) files this character uses. \
        On a Windows PC with Aurora it is Documents\\5e Character Builder\\custom. \
        Subfolders are included.";
    // Only an Aurora save keeps its rules text in other files.
    while is("dnd5e") {
        let more = if sources.is_empty() {
            ask::buttons(message, &["I have none", "Choose folder…"])?
        } else {
            ask::buttons(
                &format!("{} content folders chosen.", sources.len()),
                &["Done", "Add another folder…"],
            )?
        };
        match more.as_deref() {
            Some("Choose folder…") | Some("Add another folder…") => {
                if let Some(folder) = ask::folder("Select an Aurora content folder")? {
                    sources.push(folder);
                }
            }
            Some(_) => break,
            None => return Ok(Choice::Quit),
        }
    }
    remember(directory, &save, &sources);
    Ok(Choice::Files(save, sources))
}

enum Choice {
    Files(PathBuf, Vec<PathBuf>),
    /// Type the character into the form.
    Make,
    Quit,
}

fn remember(directory: &Path, save: &Path, sources: &[PathBuf]) {
    let mut lines = vec![save.display().to_string()];
    lines.extend(sources.iter().map(|path| path.display().to_string()));
    let _ = fs::write(directory.join(SETTINGS), lines.join("\n") + "\n");
}

fn choose_plan(save: &Path, saved: bool) -> Result<Option<Plan>, Error> {
    let mut options = vec!["Play solo", "Join a party"];
    if saved {
        options.push("Rejoin last party");
    }
    let message = "Join your DM's party, or open the sheet on its own.";
    let plan = match ask::buttons(message, &options)?.as_deref() {
        Some("Play solo") => Plan::Solo,
        Some("Rejoin last party") => Plan::Resume,
        Some("Join a party") => return join_plan(save),
        _ => return Ok(None),
    };
    Ok(Some(plan))
}

fn join_plan(save: &Path) -> Result<Option<Plan>, Error> {
    let stem = save.file_stem().unwrap_or_default().to_string_lossy();
    let character = import_file(save, &[]).ok().and_then(|found| found.name);
    let name = character.as_deref().unwrap_or(&stem);
    let Some(name) = ask::text("Your name in the party", name, "Next")? else {
        return Ok(None);
    };
    let Some(invite) = choose_room()? else {
        return Ok(None);
    };
    Ok(Some(Plan::Join {
        name: name.trim().into(),
        invite: invite.trim().into(),
    }))
}

/// R268: the open games on this network, or an invitation when the DM's isn't among them.
fn choose_room() -> Result<Option<String>, Error> {
    const PASTE: &str = "Type or paste an invitation…";
    loop {
        let rooms = runtime()?.block_on(super::open_rooms(Vec::new()));
        let rooms = rooms.as_array().map(Vec::as_slice).unwrap_or_default();
        let choice = if rooms.is_empty() {
            ask::buttons(
                "No open games on your network yet. Check that you're on the same Wi-Fi as your \
                 DM and that they started the session.",
                &["Cancel", PASTE, "Look again"],
            )?
        } else {
            let mut labels: Vec<String> = Vec::new();
            for room in rooms {
                let computer = room["computer"].as_str().unwrap_or_default();
                let label = format!("Game on {computer}");
                // Two computers can share a name.
                let same = labels.iter().filter(|known| known.starts_with(&label));
                let label = match same.count() {
                    0 => label,
                    n => format!("{label} ({})", n + 1),
                };
                labels.push(label);
            }
            labels.push(PASTE.into());
            let choice = ask::list(
                "Which game do you want to join? Your DM lets you in.",
                &labels,
                0,
            )?;
            let picked = labels
                .iter()
                .position(|label| Some(label) == choice.as_ref());
            if let Some(room) = picked.and_then(|index| rooms.get(index)) {
                return Ok(room["invite"].as_str().map(String::from));
            }
            choice
        };
        match choice.as_deref() {
            Some(PASTE) => return ask::text("The invitation from your DM", "", "Join"),
            Some("Look again") => {}
            _ => return Ok(None),
        }
    }
}

pub(super) fn open_browser(sheet: &Path) {
    if std::env::var_os("AURORA_NO_BROWSER").is_some() {
        // For the rehearsals, which open the page themselves.
        eprintln!("page: {}", sheet.display());
        return;
    }
    #[cfg(target_os = "macos")]
    {
        let opened = preferred_browser(default_browser().as_deref()).is_some_and(|browser| {
            open_with(
                std::process::Command::new("open")
                    .args(["-b", browser])
                    .arg(sheet),
            )
        });
        if !opened {
            open_with(std::process::Command::new("open").arg(sheet));
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = std::process::Command::new("xdg-open").arg(sheet).status();
    }
}

/// Runs `open` and returns whether the browser took the page. A browser that is slow to start
/// counts as taken: while this launcher waits, macOS would not open the app a second time.
#[cfg(target_os = "macos")]
fn open_with(command: &mut std::process::Command) -> bool {
    let Ok(mut child) = command.spawn() else {
        return false;
    };
    for _ in 0..50 {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) => std::thread::sleep(Duration::from_millis(100)),
            Err(_) => return false,
        }
    }
    true
}

/// The default browser when it shares Chrome's engine, which is the one the pages are tested in.
/// Otherwise Chrome. When Chrome is not installed either, the page opens in the default anyway.
#[cfg(any(target_os = "macos", test))]
fn preferred_browser(default: Option<&str>) -> Option<&str> {
    const CHROMIUM: [&str; 7] = [
        "com.google.chrome",
        "org.chromium.chromium",
        "com.operasoftware.opera", // Opera, Opera GX and Opera Air.
        "com.microsoft.edgemac",
        "com.brave.browser",
        "com.vivaldi.vivaldi",
        "company.thebrowser.browser", // Arc.
    ];
    default
        .filter(|id| {
            let id = id.to_ascii_lowercase();
            CHROMIUM.iter().any(|known| id.starts_with(known))
        })
        .or(Some("com.google.Chrome"))
}

/// The bundle identifier of the browser macOS opens web pages in.
#[cfg(target_os = "macos")]
fn default_browser() -> Option<String> {
    const SCRIPT: &str = "ObjC.import('AppKit'); \
        const app = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString('https://example.com')); \
        $.NSBundle.bundleWithURL(app).bundleIdentifier.js";
    let output = std::process::Command::new("osascript")
        .args(["-l", "JavaScript", "-e", SCRIPT])
        .output()
        .ok()?;
    let id = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (output.status.success() && !id.is_empty()).then_some(id)
}

#[cfg(test)]
#[test]
fn a_default_browser_with_chromes_engine_is_followed() {
    let chrome = Some("com.google.Chrome");
    for id in [
        "com.operasoftware.Opera",
        "com.operasoftware.OperaGX",
        "com.microsoft.edgemac",
    ] {
        assert_eq!(preferred_browser(Some(id)), Some(id));
    }
    assert_eq!(preferred_browser(Some("com.apple.Safari")), chrome);
    assert_eq!(preferred_browser(Some("org.mozilla.firefox")), chrome);
    assert_eq!(preferred_browser(None), chrome);
    #[cfg(target_os = "macos")]
    assert!(default_browser().is_some_and(|id| id.contains('.')));
}

/// Shows an error the user would otherwise never see (the app has no terminal).
#[cfg(target_os = "macos")]
pub fn report_failure(message: &str) {
    let _ = ask::osascript(
        "display alert \"Roundtable: 5e Tracker\" message (item 1 of argv) as critical",
        &[message],
    );
}

/// Native dialogs on macOS (AppleScript), plain prompts on a terminal elsewhere.
/// Every function returns `None` when the user cancels.
pub(super) mod ask {
    use super::Error;
    use std::path::PathBuf;

    #[cfg(target_os = "macos")]
    pub fn osascript(script: &str, args: &[&str]) -> Result<Option<String>, Error> {
        let output = std::process::Command::new("osascript")
            .arg("-e")
            .arg(format!("on run argv\nactivate\n{script}\nend run"))
            .args(args)
            .output()?;
        if output.status.success() {
            let text = String::from_utf8_lossy(&output.stdout);
            return Ok(Some(text.trim_end_matches('\n').to_string()));
        }
        let error = String::from_utf8_lossy(&output.stderr);
        if error.contains("-128") {
            return Ok(None); // User canceled.
        }
        Err(error.trim().to_string().into())
    }

    #[cfg(target_os = "macos")]
    pub fn file(prompt: &str) -> Result<Option<PathBuf>, Error> {
        Ok(osascript(
            "POSIX path of (choose file with prompt (item 1 of argv))",
            &[prompt],
        )?
        .map(PathBuf::from))
    }

    #[cfg(target_os = "macos")]
    pub fn folder(prompt: &str) -> Result<Option<PathBuf>, Error> {
        Ok(osascript(
            "POSIX path of (choose folder with prompt (item 1 of argv))",
            &[prompt],
        )?
        .map(PathBuf::from))
    }

    /// Up to three buttons. The last one is the default. Closing the dialog cancels.
    pub fn buttons(message: &str, buttons: &[&str]) -> Result<Option<String>, Error> {
        buttons_default(message, buttons, buttons.len() - 1)
    }

    /// As `buttons`, with the button that Return presses.
    #[cfg(target_os = "macos")]
    pub fn buttons_default(
        message: &str,
        buttons: &[&str],
        default: usize,
    ) -> Result<Option<String>, Error> {
        let list = (2..buttons.len() + 2)
            .map(|i| format!("item {i} of argv"))
            .collect::<Vec<_>>()
            .join(", ");
        let script = format!(
            "button returned of (display dialog (item 1 of argv) with title \"Roundtable: 5e Tracker\" \
             buttons {{{list}}} default button {})",
            default + 1
        );
        let mut args = vec![message];
        args.extend_from_slice(buttons);
        osascript(&script, &args)
    }

    /// One of any number of items.
    #[cfg(target_os = "macos")]
    pub fn list(message: &str, items: &[String], default: usize) -> Result<Option<String>, Error> {
        let script = format!(
            "set answer to choose from list (items 2 thru -1 of argv) \
             with title \"Roundtable: 5e Tracker\" with prompt (item 1 of argv) \
             default items {{item {} of argv}}\n\
             if answer is false then error number -128\n\
             return item 1 of answer",
            default + 2
        );
        let mut args = vec![message];
        args.extend(items.iter().map(String::as_str));
        osascript(&script, &args)
    }

    #[cfg(target_os = "macos")]
    pub fn text(message: &str, default: &str, ok: &str) -> Result<Option<String>, Error> {
        osascript(
            "text returned of (display dialog (item 1 of argv) with title \"Roundtable: 5e Tracker\" \
             default answer (item 2 of argv) buttons {\"Cancel\", item 3 of argv} \
             default button 2 cancel button 1)",
            &[message, default, ok],
        )
    }

    #[cfg(not(target_os = "macos"))]
    fn line(prompt: &str) -> Result<Option<String>, Error> {
        use std::io::{BufRead, Write};
        eprint!("{prompt}");
        std::io::stderr().flush()?;
        let mut answer = String::new();
        if std::io::stdin().lock().read_line(&mut answer)? == 0 {
            return Ok(None);
        }
        Ok(Some(answer.trim_end_matches(['\r', '\n']).to_string()))
    }

    #[cfg(not(target_os = "macos"))]
    pub fn file(prompt: &str) -> Result<Option<PathBuf>, Error> {
        Ok(line(&format!("{prompt}: "))?
            .filter(|p| !p.is_empty())
            .map(PathBuf::from))
    }

    #[cfg(not(target_os = "macos"))]
    pub fn folder(prompt: &str) -> Result<Option<PathBuf>, Error> {
        file(prompt)
    }

    #[cfg(not(target_os = "macos"))]
    pub fn buttons_default(
        message: &str,
        buttons: &[&str],
        _default: usize,
    ) -> Result<Option<String>, Error> {
        eprintln!("{message}");
        for (i, button) in buttons.iter().enumerate() {
            eprintln!("  {}. {button}", i + 1);
        }
        Ok(line("> ")?.and_then(|answer| {
            let index: usize = answer.trim().parse().ok()?;
            buttons.get(index.checked_sub(1)?).map(|b| b.to_string())
        }))
    }

    #[cfg(not(target_os = "macos"))]
    pub fn list(message: &str, items: &[String], default: usize) -> Result<Option<String>, Error> {
        let items: Vec<&str> = items.iter().map(String::as_str).collect();
        buttons_default(message, &items, default)
    }

    #[cfg(not(target_os = "macos"))]
    pub fn text(message: &str, default: &str, _ok: &str) -> Result<Option<String>, Error> {
        Ok(line(&format!("{message} [{default}]: "))?.map(|answer| {
            if answer.is_empty() {
                default.to_string()
            } else {
                answer
            }
        }))
    }
}

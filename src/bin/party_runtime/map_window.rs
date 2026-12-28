//! The players' map for a projector or TV (R252): the DM's Owlbear room in a browser window with
//! its own profile. Nobody is signed in to Owlbear there, so it sees what a player sees, and the
//! profile stays in the app's folder, so the window comes back the same next session.
use super::Error;
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
};

#[derive(Clone)]
pub struct MapWindow {
    profile: PathBuf,
    browser: Arc<Mutex<Option<Child>>>,
}

impl MapWindow {
    pub fn new(profile: PathBuf) -> Self {
        Self {
            profile,
            browser: Arc::default(),
        }
    }

    /// Opens the window, or says that it already is.
    pub fn open(&self, room: &str) -> Result<Value, Error> {
        let mut browser = self.browser.lock().unwrap();
        if let Some(child) = browser.as_mut()
            && matches!(child.try_wait(), Ok(None))
        {
            return Ok(json!({"open": "already"}));
        }
        let program = browsers()
            .into_iter()
            .find(|path| path.is_file())
            .ok_or("This needs Chrome or Edge. Install one, or open the map in another browser and join as a player.")?;
        std::fs::create_dir_all(&self.profile)?;
        let mut command = Command::new(program);
        command
            .arg(format!("--user-data-dir={}", self.profile.display()))
            // A full browser window, because one without a toolbar has no Cast button. Music from an
            // Owlbear extension should start without a click in here, so it reaches the TV too.
            .args(["--new-window", "--autoplay-policy=no-user-gesture-required"])
            .args(["--no-first-run", "--no-default-browser-check"])
            // Owlbear's own words for its Cast button: ask to join by itself, with the tools hidden.
            .arg(format!("https://www.owlbear.rodeo/room/{room}/Map?name=Projector&join=true&presentation=true"))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        *browser = Some(start(&mut command)?);
        Ok(json!({"open": "new"}))
    }
}

/// The launcher ends everything it started when it closes. The browser asks to be left out, so
/// the projector keeps its picture while the DM restarts Roundtable.
#[cfg(windows)]
fn start(command: &mut Command) -> std::io::Result<Child> {
    use std::os::windows::process::CommandExt;
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
    command
        .creation_flags(CREATE_BREAKAWAY_FROM_JOB)
        .spawn()
        .or_else(|_| command.creation_flags(0).spawn())
}

#[cfg(not(windows))]
fn start(command: &mut Command) -> std::io::Result<Child> {
    command.spawn()
}

/// Where browsers with Chrome's engine live, Chrome first. `AURORA_MAP_BROWSER` is for the tests.
fn browsers() -> Vec<PathBuf> {
    if let Some(path) = std::env::var_os("AURORA_MAP_BROWSER") {
        return vec![path.into()];
    }
    #[cfg(windows)]
    {
        let folders = ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"];
        let programs = [
            r"Google\Chrome\Application\chrome.exe",
            r"Microsoft\Edge\Application\msedge.exe",
            r"BraveSoftware\Brave-Browser\Application\brave.exe",
        ];
        programs
            .iter()
            .flat_map(|program| {
                folders.iter().filter_map(move |folder| {
                    Some(PathBuf::from(std::env::var_os(folder)?).join(program))
                })
            })
            .collect()
    }
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var_os("HOME").map(PathBuf::from);
        ["Google Chrome", "Microsoft Edge", "Brave Browser"]
            .iter()
            .flat_map(|name| {
                let program = format!("Applications/{name}.app/Contents/MacOS/{name}");
                let own = home.as_ref().map(|home| home.join(&program));
                [Some(PathBuf::from("/").join(&program)), own]
            })
            .flatten()
            .collect()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        ["google-chrome", "chromium", "chromium-browser"]
            .iter()
            .map(|name| PathBuf::from("/usr/bin").join(name))
            .collect()
    }
}

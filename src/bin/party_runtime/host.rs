//! Hosting as the DM from the macOS app bundle, as `TrackerLauncher.cs` and `PartySession.cs`
//! do on Windows: pick the network, bring back the last room or start one, write the dashboard page, open it
//! in the browser, and keep the room running in the background. Windows builds leave this out.

use super::{
    Error, Launch, player,
    player::{Bridge, ask},
    vault::Vault,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    net::{Ipv4Addr, SocketAddr},
    path::{Path, PathBuf},
    time::Duration,
};
use uuid::Uuid;

const SERVICE: &str = "dm-service";
const PRACTICE: &str = "practice-service";
const PLAN: &str = "plan-service";
/// The room outlives its dashboard while players are connected. With nobody connected and no
/// dashboard for this long, the service ends. The room can still be resumed.
const ABANDONED: Duration = Duration::from_secs(30 * 60);

#[derive(Serialize, Deserialize)]
pub(super) struct Room {
    bind: Ipv4Addr,
}

/// The dialogs, then the background service and the dashboard in the browser.
pub(super) fn launch(directory: &Path) -> Result<(), Error> {
    if player::running(directory, SERVICE).is_some()
        && let Some(lobby) = lobby_of(directory).filter(|lobby| lobby.is_file())
    {
        let choice = ask::buttons(
            "Your DM room is running.",
            &["Cancel", "Stop hosting", "Open the dashboard"],
        )?;
        match choice.as_deref() {
            Some("Open the dashboard") => player::open_browser(&lobby),
            Some("Stop hosting") => stop(directory),
            _ => {}
        }
        return Ok(());
    }
    // R250: the last room comes back by itself, on the network it used when that is still here.
    let last = Vault::new(directory, "dm".into())?.load(None)?;
    let last = last.and_then(|saved| match saved.invite.endpoint {
        SocketAddr::V4(endpoint) => Some(*endpoint.ip()),
        SocketAddr::V6(_) => None,
    });
    let found = addresses();
    let bind = match last.filter(|last| found.iter().any(|address| address.ip == *last)) {
        Some(last) => last,
        None => match choose_address(found, last)? {
            Some(bind) => bind,
            None => return Ok(()),
        },
    };
    stop(directory);
    // The session takes over the maps, and the port Owlbear looks for. A plan is saved as it is made.
    player::stop_previous(directory, PLAN);
    let ready = player::start_service(directory, SERVICE, "--host-service", &Room { bind })?;
    println!("{ready}");
    player::open_browser(&player::page(&ready)?);
    Ok(())
}

/// R156: the practice fight, with no questions. Opening it again starts a new one.
pub(super) fn practice(directory: &Path) -> Result<(), Error> {
    let ready = player::start_service(directory, PRACTICE, "--practice-service", &())?;
    println!("{ready}");
    player::open_browser(&player::page(&ready)?);
    Ok(())
}

/// R263: the DM's maps and fights, without a room.
pub(super) fn plan(directory: &Path) -> Result<(), Error> {
    let ready = player::start_service(directory, PLAN, "--plan-service", &())?;
    println!("{ready}");
    player::open_browser(&player::page(&ready)?);
    Ok(())
}

/// The dashboard page of the running service, from the second line of its pid file.
fn lobby_of(directory: &Path) -> Option<PathBuf> {
    let text = fs::read_to_string(player::pid_file(directory, SERVICE)).ok()?;
    text.lines().nth(1).map(PathBuf::from)
}

fn stop(directory: &Path) {
    let lobby = lobby_of(directory);
    player::stop_previous(directory, SERVICE);
    if let Some(lobby) = lobby {
        let _ = fs::remove_file(lobby);
    }
}

/// The background service: the room, its dashboard page, and the page's check-ins.
pub(super) async fn open(directory: PathBuf, job: Room) -> Result<(), Error> {
    serve(directory, SERVICE, "session", vec![job.bind]).await
}

pub(super) async fn open_practice(directory: PathBuf) -> Result<(), Error> {
    serve(directory, PRACTICE, "practice", Vec::new()).await
}

pub(super) async fn open_plan(directory: PathBuf) -> Result<(), Error> {
    serve(directory, PLAN, "plan", Vec::new()).await
}

async fn serve(
    directory: PathBuf,
    service: &str,
    mode: &str,
    binds: Vec<Ipv4Addr>,
) -> Result<(), Error> {
    let (ready, server) = super::start(Launch {
        mode: mode.into(),
        profile: "dm".into(),
        name: "DM".into(),
        invite: String::new(),
        bind: None,
        binds,
        // The dashboard's monster library imports 5etools files and keeps them between rooms.
        bestiary: Vec::new(),
        scenes: None,
        directory: None,
    })
    .await?;
    tokio::spawn(server);
    let url = ready["url"].as_str().ok_or("Party helper gave no URL")?;
    let bridge = Bridge::for_dashboard().await?;
    let previews = directory.join("Previews");
    fs::create_dir_all(&previews)?;
    let lobby = previews.join(format!("dm-party-{}.html", Uuid::new_v4().simple()));
    fs::write(
        &lobby,
        dashboard(url, &bridge.url, &player::combat_scenes()),
    )?;
    fs::write(
        player::pid_file(&directory, service),
        format!("{}\n{}\n", std::process::id(), lobby.display()),
    )?;
    if service == SERVICE {
        stay_awake();
    }
    // The launcher reads this one line and exits; nothing else is written to stdout.
    println!("{}", json!({"sheet": lobby}));
    std::io::stdout().flush()?;
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()?;
    loop {
        tokio::time::sleep(Duration::from_secs(15)).await;
        let unseen = bridge.unseen();
        if unseen < player::IDLE {
            continue;
        }
        let state = ask_room(&client, url, "state").await;
        let map = ask_room(&client, url, "owlbear").await;
        if finished(&state, &map, unseen) {
            let _ = fs::remove_file(&lobby);
            player::forget(&directory, service);
            return Ok(());
        }
    }
}

/// Null when the room does not answer in time.
async fn ask_room(client: &reqwest::Client, url: &str, action: &str) -> Value {
    let reply = client
        .post(format!("{url}/{action}"))
        .header("origin", "null")
        .send()
        .await;
    match reply {
        Ok(reply) => reply.json().await.unwrap_or_default(),
        Err(_) => Value::Null,
    }
}

/// Whether a room whose dashboard is closed can end: it was closed, or nobody uses it.
fn finished(state: &Value, map: &Value, unseen: Duration) -> bool {
    if state["ended"] == true && state["room_id"].is_string() {
        return true;
    }
    // The practice heroes are always there, so only its pages keep a practice fight going.
    // Nobody else ever uses a plan.
    if state["practice"].is_object() || state["planning"] == true {
        return unseen >= player::IDLE;
    }
    let playing = state["members"].as_array().is_some_and(|members| {
        members
            .iter()
            .any(|member| member["online"] == true && member["member_id"] != state["self_id"])
    });
    let on_map = map["last_seen"]
        .as_u64()
        .is_some_and(|seconds| seconds < player::IDLE.as_secs());
    unseen >= ABANDONED && !playing && !on_map
}

/// A Mac left alone goes to sleep and would drop the players. This holds that off until the
/// service ends. The screen can still turn off, and closing the lid still sleeps.
fn stay_awake() {
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("caffeinate")
        .args(["-i", "-w", &std::process::id().to_string()])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn();
}

macro_rules! launcher {
    ($file:literal) => {
        include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/launcher/", $file))
    };
}
macro_rules! sheet {
    ($file:literal) => {
        include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/src/combat/", $file))
    };
}

/// The dashboard page, in the same order as `PartySession.WriteLobby`.
fn dashboard(party_url: &str, refresh_url: &str, scenes: &str) -> String {
    let styles = [
        sheet!("fonts.css"),
        launcher!("dm-dashboard.css"),
        sheet!("rules-search.css"),
        sheet!("theme.css"),
    ]
    .concat();
    let scripts = [
        sheet!("table-rules.js"),
        sheet!("space-key.js"),
        launcher!("dm-dashboard.js"),
        launcher!("table-talk.js"),
        launcher!("dm-microphone.js"),
        launcher!("dm-recording.js"),
        launcher!("dm-voice.js"),
        launcher!("dm-initiative.js"),
        launcher!("dm-monsters.js"),
        launcher!("dm-monster-assist.js"),
        launcher!("dm-monster-actions.js"),
        launcher!("dm-reminders.js"),
        launcher!("dm-table.js"),
        launcher!("dm-maps.js"),
        launcher!("dm-practice.js"),
        sheet!("rules-search.js"),
        launcher!("dm-rules.js"),
        sheet!("party.js"),
        sheet!("rule-words.js"),
    ]
    .join("\n");
    format!(
        "<!doctype html><html lang='en'><head><meta charset='utf-8'>\
         <meta name='viewport' content='width=device-width, initial-scale=1'>\
         <title>DM dashboard · Roundtable: 5e Tracker</title><style>{styles}</style>{scenes}</head>\
         <body data-party-lobby=\"true\" data-party-url=\"{}\" data-refresh-url=\"{}\">{}\
         <script>{scripts}</script></body></html>",
        player::attribute(party_url),
        player::attribute(refresh_url),
        launcher!("dm-dashboard.html"),
    )
}

struct Address {
    label: String,
    ip: Ipv4Addr,
}

/// One network needs no question. With several (such as Wi-Fi and Tailscale), last time's
/// is preselected.
fn choose_address(
    mut found: Vec<Address>,
    last: Option<Ipv4Addr>,
) -> Result<Option<Ipv4Addr>, Error> {
    if found.len() > 1 {
        let labels: Vec<String> = found.iter().map(|a| a.label.clone()).collect();
        let default = found.iter().position(|a| Some(a.ip) == last).unwrap_or(0);
        let message = "Which network are your players on?";
        let Some(choice) = ask::list(message, &labels, default)? else {
            return Ok(None);
        };
        found.retain(|a| a.label == choice);
    }
    if let Some(address) = found.first() {
        return Ok(Some(address.ip));
    }
    let choice = ask::buttons(
        "This Mac is not on a network, so players can't join. You can still open the dashboard \
         to prepare, then host again on Wi-Fi.",
        &["Cancel", "Open anyway"],
    )?;
    Ok((choice.as_deref() == Some("Open anyway")).then_some(Ipv4Addr::LOCALHOST))
}

/// The IPv4 addresses players could reach, Wi-Fi first and Tailscale last.
fn addresses() -> Vec<Address> {
    let ports = hardware_ports();
    let mut found: Vec<(u8, Address)> = interfaces()
        .into_iter()
        .filter(|(_, ip)| !ip.is_loopback() && !ip.is_link_local() && !ip.is_unspecified())
        .map(|(device, ip)| {
            let port = ports.iter().find(|(d, _)| *d == device).map(|(_, p)| p);
            let (rank, name) = network_name(&device, port.map(String::as_str), ip);
            let label = format!("{name} ({ip})");
            (rank, Address { label, ip })
        })
        .collect();
    found.sort_by_key(|(rank, _)| *rank);
    found.into_iter().map(|(_, address)| address).collect()
}

fn network_name(device: &str, port: Option<&str>, ip: Ipv4Addr) -> (u8, String) {
    let [a, b, ..] = ip.octets();
    match port {
        Some("Wi-Fi") => (0, "Wi-Fi".into()),
        Some(port) => (1, port.into()),
        // Tailscale gives each computer an address in 100.64.0.0/10, on a device with no name.
        None if a == 100 && (64..128).contains(&b) => (3, "Tailscale".into()),
        None if device.starts_with("utun") => (4, format!("VPN {device}")),
        None => (2, device.into()),
    }
}

/// macOS's names for its network devices, such as `("en0", "Wi-Fi")`.
fn hardware_ports() -> Vec<(String, String)> {
    let output = std::process::Command::new("/usr/sbin/networksetup")
        .arg("-listallhardwareports")
        .output();
    output.map_or_else(
        |_| Vec::new(),
        |output| parse_ports(&String::from_utf8_lossy(&output.stdout)),
    )
}

fn parse_ports(text: &str) -> Vec<(String, String)> {
    let mut port = "";
    let mut found = Vec::new();
    for line in text.lines() {
        if let Some(name) = line.strip_prefix("Hardware Port: ") {
            port = name.trim();
        } else if let Some(device) = line.strip_prefix("Device: ") {
            found.push((device.trim().into(), port.into()));
        }
    }
    found
}

/// The IPv4 address of every network device that is up.
pub(super) fn interfaces() -> Vec<(String, Ipv4Addr)> {
    let mut found = Vec::new();
    let mut list: *mut libc::ifaddrs = std::ptr::null_mut();
    // getifaddrs owns the list until freeifaddrs. Names and addresses are copied out of it.
    unsafe {
        if libc::getifaddrs(&mut list) != 0 {
            return found;
        }
        let mut next = list;
        while let Some(entry) = next.as_ref() {
            next = entry.ifa_next;
            let up = entry.ifa_flags as libc::c_int & libc::IFF_UP != 0;
            if !up
                || entry.ifa_addr.is_null()
                || libc::c_int::from((*entry.ifa_addr).sa_family) != libc::AF_INET
            {
                continue;
            }
            let address = entry.ifa_addr.cast::<libc::sockaddr_in>().read_unaligned();
            let name = std::ffi::CStr::from_ptr(entry.ifa_name);
            found.push((
                name.to_string_lossy().into_owned(),
                Ipv4Addr::from(u32::from_be(address.sin_addr.s_addr)),
            ));
        }
        libc::freeifaddrs(list);
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A script or stylesheet added to the Windows dashboard must reach the Mac one too.
    #[test]
    fn dashboard_has_every_file_the_windows_launcher_embeds() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let build = fs::read_to_string(root.join("launcher/build.cmd")).unwrap();
        let page = dashboard("http://a/'\"", "http://b", "<!-- scenes -->");
        let mut files = 0;
        for resource in build.split("/resource:\"%AURORA_LAUNCHER_DIR%").skip(1) {
            let file = resource.split('"').next().unwrap().replace('\\', "/");
            if !file.ends_with(".js") && !file.ends_with(".css") && file != "dm-dashboard.html" {
                continue; // The icon, and the scenes that packaging adds.
            }
            let text = fs::read_to_string(root.join("launcher").join(&file)).unwrap();
            assert!(page.contains(&text), "{file} is missing");
            files += 1;
        }
        assert_eq!(files, 24);
        assert!(page.contains("<!-- scenes --></head>"));
        assert!(page.contains("data-party-url=\"http://a/'&quot;\""));
    }

    #[test]
    fn a_room_stays_while_someone_uses_it() {
        let long = ABANDONED;
        let short = player::IDLE;
        let room = |online: bool| {
            json!({"room_id":"r","self_id":"dm","members":[
                {"member_id":"dm","online":true},{"member_id":"p","online":online}]})
        };
        let ended = json!({"ended":true,"room_id":"r"});
        assert!(finished(&ended, &Value::Null, short));
        assert!(!finished(&room(true), &Value::Null, long));
        assert!(!finished(&room(false), &Value::Null, short));
        assert!(finished(&room(false), &Value::Null, long));
        assert!(!finished(&room(false), &json!({"last_seen":2}), long));
        assert!(finished(&room(false), &json!({"last_seen":null}), long));
        let mut practice = room(true);
        practice["practice"] = json!({"hero":"Lark"});
        assert!(finished(&practice, &Value::Null, short));
        let plan = json!({"ended":false,"room_id":"r","planning":true,"members":[]});
        assert!(finished(&plan, &json!({"last_seen":1}), short));
    }

    #[test]
    fn networks_have_the_names_a_mac_shows() {
        let ports = parse_ports(
            "\nHardware Port: Ethernet Adapter (en4)\nDevice: en4\nEthernet Address: 0\n\n\
             Hardware Port: Wi-Fi\nDevice: en0\nEthernet Address: 0\n",
        );
        assert_eq!(ports[1], ("en0".into(), "Wi-Fi".into()));
        let home = Ipv4Addr::new(192, 168, 1, 5);
        assert_eq!(network_name("en0", Some("Wi-Fi"), home).0, 0);
        let tail = Ipv4Addr::new(100, 101, 2, 3);
        assert_eq!(network_name("utun4", None, tail).1, "Tailscale");
        assert_eq!(network_name("utun5", None, home).1, "VPN utun5");
        assert!(interfaces().iter().any(|(_, ip)| ip.is_loopback()));
    }
}

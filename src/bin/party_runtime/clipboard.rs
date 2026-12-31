//! Picks up the Owlbear room's invite link when the DM copies it (R251), so nobody has to paste.
//! Looks only while the dashboard asks for the link, only at what was copied since it began
//! asking, and keeps nothing but the ID of an Owlbear room.
use aurora_combat_tracker::owlbear::room_in_link;
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const LOOK_EVERY: Duration = Duration::from_millis(700);
/// The dashboard asks every three seconds, but a browser slows a page nobody looks at down to
/// once a minute, and the DM is in Owlbear's tab while copying.
const ASKED_WITHIN: Duration = Duration::from_secs(90);

#[derive(Clone, Default)]
pub struct Copied(Arc<Mutex<Watch>>);

#[derive(Default)]
struct Watch {
    asked: Option<Instant>,
    watching: bool,
    room: Option<String>,
}

impl Copied {
    /// The room whose link was copied since the dashboard began asking.
    pub fn room(&self) -> Option<String> {
        let mut watch = self.0.lock().unwrap();
        watch.asked = Some(Instant::now());
        if !watch.watching {
            watch.watching = true;
            let copied = self.clone();
            std::thread::spawn(move || copied.watch());
        }
        watch.room.take()
    }

    /// The dashboard has its link, or has no map to ask about.
    pub fn stop(&self) {
        let mut watch = self.0.lock().unwrap();
        (watch.asked, watch.room) = (None, None);
    }

    fn watch(&self) {
        let mut seen = look(None).map(|(count, _)| count);
        loop {
            std::thread::sleep(LOOK_EVERY);
            {
                let mut watch = self.0.lock().unwrap();
                if watch.asked.is_none_or(|at| at.elapsed() > ASKED_WITHIN) {
                    watch.watching = false;
                    return;
                }
            }
            let Some((count, text)) = look(seen) else {
                continue;
            };
            // Without a first count, this one says nothing about when the text was copied.
            if seen.replace(count).is_some_and(|before| before != count)
                && let Some(room) = text.as_deref().and_then(room_in_link)
            {
                let mut watch = self.0.lock().unwrap();
                if watch.asked.is_some() {
                    watch.room = Some(room.to_owned());
                }
            }
        }
    }
}

/// How often the clipboard has changed, with its text if that differs from `seen`.
#[cfg(windows)]
fn look(seen: Option<u64>) -> Option<(u64, Option<String>)> {
    use windows_sys::Win32::System::{
        DataExchange::{
            CloseClipboard, GetClipboardData, GetClipboardSequenceNumber, OpenClipboard,
        },
        Memory::{GlobalLock, GlobalSize, GlobalUnlock},
    };
    const CF_UNICODETEXT: u32 = 13;
    // SAFETY: Takes no arguments.
    let count = u64::from(unsafe { GetClipboardSequenceNumber() });
    if seen.is_none_or(|before| before == count) {
        return Some((count, None));
    }
    // Another program can hold the clipboard for a moment. The next look tries again.
    // SAFETY: A null window is allowed, and CloseClipboard follows on every path below.
    if unsafe { OpenClipboard(std::ptr::null_mut()) } == 0 {
        return None;
    }
    // SAFETY: The clipboard stays open, so its handle stays valid. The text is read inside the
    // locked block's own size, and Windows gives CF_UNICODETEXT as aligned UTF-16.
    let text = unsafe {
        let handle = GetClipboardData(CF_UNICODETEXT);
        let start = if handle.is_null() {
            std::ptr::null_mut()
        } else {
            GlobalLock(handle)
        };
        let text = (!start.is_null()).then(|| {
            let units = std::slice::from_raw_parts(start.cast::<u16>(), GlobalSize(handle) / 2);
            let end = units
                .iter()
                .position(|unit| *unit == 0)
                .unwrap_or(units.len());
            // No room link is this long, and a copied book needn't be decoded.
            String::from_utf16_lossy(&units[..end.min(2048)])
        });
        if !start.is_null() {
            GlobalUnlock(handle);
        }
        CloseClipboard();
        text
    };
    Some((count, text))
}

/// macOS counts the changes too, without reading the text, which newer versions ask about.
#[cfg(target_os = "macos")]
fn look(seen: Option<u64>) -> Option<(u64, Option<String>)> {
    const SCRIPT: &str = r#"ObjC.import("AppKit");
function run(argv) {
  const board = $.NSPasteboard.generalPasteboard, count = String(board.changeCount);
  if (argv[0] === "" || argv[0] === count) return count;
  const text = ObjC.unwrap(board.stringForType($.NSPasteboardTypeString)) || "";
  return count + "\n" + text.slice(0, 2048);
}"#;
    let output = std::process::Command::new("/usr/bin/osascript")
        .args(["-l", "JavaScript", "-e", SCRIPT])
        .arg(seen.map(|count| count.to_string()).unwrap_or_default())
        .output()
        .ok()?;
    let output = String::from_utf8(output.stdout).ok()?;
    let (count, text) = output.split_once('\n')?;
    Some((
        count.parse().ok()?,
        (!text.is_empty()).then(|| text.to_owned()),
    ))
}

/// Roundtable's own helper runs on Windows and macOS. Here a file stands in for the tests.
#[cfg(not(any(windows, target_os = "macos")))]
fn look(_seen: Option<u64>) -> Option<(u64, Option<String>)> {
    let path = std::env::var_os("AURORA_CLIPBOARD")?;
    let written = std::fs::metadata(&path).ok()?.modified().ok()?;
    let count = written.duration_since(std::time::UNIX_EPOCH).ok()?;
    Some((count.as_nanos() as u64, std::fs::read_to_string(path).ok()))
}

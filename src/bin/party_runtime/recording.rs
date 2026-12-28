//! R261: records the whole session as one MP3 on the DM's computer, for tools like Saga20.
//!
//! The dashboard sends its microphone here in short pieces, apart from the listener's lower-quality
//! copy. Each piece is encoded and written at once. The file is plain constant-rate MP3 frames
//! without a header that needs finishing, so it plays whenever the recording ends, however it
//! ends, and more can be added to it later.
use super::{Error, Local};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path as UrlPath, Query, State},
    http::{HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
};
use rusty_mp3::{Mp3Encoder, Mp3EncoderConfig};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs::{self, File, OpenOptions, TryLockError},
    io::{Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

/// Mono, 16-bit samples a second, as the dashboard sends them.
const RATE: u32 = 48_000;
/// Enough that a transcript of the file matches one of the original. At 64 it misheard more words.
const KBPS: u32 = 96;
const BYTES_PER_SECOND: u64 = KBPS as u64 * 1000 / 8;
/// Every frame of such a file has this size.
const FRAME: u64 = 144 * KBPS as u64 * 1000 / RATE as u64;
/// Saga20 takes at most 7 hours in one file (its help pages, December 2026). A longer session goes
/// on in a second one.
const LONGEST: u64 = (6 * 60 + 55) * 60 * BYTES_PER_SECOND;
/// Without audio for this long, the page that was recording is gone.
const GONE: Duration = Duration::from_secs(3);
/// How often the file is forced onto the disk, in case the power goes.
const SYNC: Duration = Duration::from_secs(10);

/// The latest recording, kept so that it can go on after a crash or a break.
#[derive(Clone, Serialize, Deserialize)]
struct Last {
    file: PathBuf,
    /// Bytes in earlier files of the same session.
    before: u64,
    /// The DM pressed Stop. Otherwise something cut it off.
    stopped: bool,
}

/// A recording in progress.
struct Take {
    id: String,
    last: Last,
    file: File,
    bytes: u64,
    encoder: Mp3Encoder,
    /// The encoder's first packet describes the finished length, which nobody knows yet.
    header_dropped: bool,
    /// Samples taken in, so a piece that is sent twice counts once.
    received: u64,
    /// Encoded and not yet written.
    waiting: Vec<u8>,
    heard: Instant,
    synced: Instant,
    /// Held while recording, so two copies of the app can't write to one file.
    _lock: File,
}

struct Inner {
    /// Where the app remembers the latest recording.
    memory: PathBuf,
    folder: PathBuf,
    longest: u64,
    take: Option<Take>,
}

#[derive(Clone)]
pub(super) struct Recorder(Arc<Mutex<Inner>>);

impl Recorder {
    pub(super) fn new(data: &Path) -> Self {
        let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
        // Music isn't one of the folders macOS asks about, and cloud backup usually leaves it alone.
        let folder = home.map_or_else(|| data.into(), |home| PathBuf::from(home).join("Music"));
        Self::within(data, folder.join("Roundtable recordings"), LONGEST)
    }

    fn within(data: &Path, folder: PathBuf, longest: u64) -> Self {
        Self(Arc::new(Mutex::new(Inner {
            memory: data.join("recording.json"),
            folder,
            longest,
            take: None,
        })))
    }
}

impl Inner {
    fn last(&self) -> Option<Last> {
        let last: Last = serde_json::from_slice(&fs::read(&self.memory).ok()?).ok()?;
        last.file.is_file().then_some(last)
    }

    fn remember(&self, last: &Last) -> Result<(), Error> {
        fs::write(&self.memory, serde_json::to_vec(last)?)?;
        Ok(())
    }

    /// `live` is whether a page is recording now. `ago` is how long the latest recording has rested.
    fn status(&self) -> Value {
        let last = match &self.take {
            Some(take) => Some(take.last.clone()),
            None => self.last(),
        };
        let Some(last) = last else {
            return json!({"live": false, "last": null});
        };
        let saved = fs::metadata(&last.file).ok();
        let bytes = saved.as_ref().map_or(0, fs::Metadata::len);
        let ago = saved
            .and_then(|saved| saved.modified().ok()?.elapsed().ok())
            .map_or(0, |ago| ago.as_secs());
        json!({
            "live": self.take.as_ref().is_some_and(|take| take.heard.elapsed() < GONE),
            "last": {
                "name": last.file.file_name().map(|name| name.to_string_lossy()),
                "folder": last.file.parent().map(|folder| folder.to_string_lossy()),
                "seconds": (last.before + bytes) / BYTES_PER_SECOND,
                "bytes": bytes,
                "parts": last.before > 0,
                "stopped": last.stopped,
                "ago": ago,
            },
        })
    }

    /// Begins a new file named after the day, or goes on with the latest one.
    fn start(&mut self, day: &str, again: bool) -> Result<Value, Error> {
        if self.status()["live"] == true {
            return Err("Another window is already recording this session.".into());
        }
        self.finish(false)?;
        let lock = File::create(self.memory.with_extension("lock"))?;
        match lock.try_lock() {
            Err(TryLockError::WouldBlock) => {
                return Err("Another copy of Roundtable is already recording.".into());
            }
            // Some disks can't lock. That is no reason not to record.
            Err(TryLockError::Error(_)) | Ok(()) => {}
        }
        let (last, file) = match self.last().filter(|_| again) {
            Some(last) => {
                let mut file = OpenOptions::new().write(true).open(&last.file)?;
                // A power cut can leave half a frame at the end.
                let whole = file.metadata()?.len() / FRAME * FRAME;
                file.set_len(whole)?;
                file.seek(SeekFrom::End(0))?;
                let stopped = false;
                (Last { stopped, ..last }, file)
            }
            None if again => return Err("The earlier recording isn't there any more.".into()),
            None => {
                let real = day.len() == 10
                    && (day.bytes().enumerate())
                        .all(|(i, b)| matches!(i, 4 | 7) && b == b'-' || b.is_ascii_digit());
                if !real {
                    return Err("That isn't a date".into());
                }
                let (path, file) = self.create(&format!("Session {day}"))?;
                let last = Last {
                    file: path,
                    before: 0,
                    stopped: false,
                };
                (last, file)
            }
        };
        self.remember(&last)?;
        let id = uuid::Uuid::new_v4().to_string();
        self.take = Some(Take {
            id: id.clone(),
            bytes: file.metadata()?.len(),
            last,
            file,
            encoder: Mp3Encoder::new(Mp3EncoderConfig {
                bitrate_kbps: KBPS,
                vbr_quality: None,
            }),
            header_dropped: false,
            received: 0,
            waiting: vec![],
            heard: Instant::now(),
            synced: Instant::now(),
            _lock: lock,
        });
        let mut view = self.status();
        view["take"] = json!(id);
        Ok(view)
    }

    /// A new file in the folder. It never replaces one that is there.
    fn create(&self, name: &str) -> Result<(PathBuf, File), Error> {
        fs::create_dir_all(&self.folder)?;
        for n in 1.. {
            let number = if n == 1 {
                String::new()
            } else {
                format!(" ({n})")
            };
            let path = self.folder.join(format!("{name}{number}.mp3"));
            match File::create_new(&path) {
                Ok(file) => return Ok((path, file)),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error.into()),
            }
        }
        unreachable!()
    }

    /// Takes audio whose first sample is number `at` of this take. After an error the page sends
    /// the same piece again, and nothing is lost or doubled.
    fn hear(&mut self, id: &str, at: u64, audio: &[u8]) -> Result<Value, Error> {
        let Some(take) = self.take.as_mut().filter(|take| take.id == id) else {
            return Ok(json!({"lost": true}));
        };
        take.heard = Instant::now();
        let known = take.received.saturating_sub(at) as usize * 2;
        if let Some(fresh) = audio.get(known..).filter(|fresh| fresh.len() > 1) {
            take.encoder.push_pcm_s16le(fresh, 1, RATE)?;
            take.received = take.received.max(at) + fresh.len() as u64 / 2;
            take.collect();
        }
        self.write()?;
        Ok(self.status())
    }

    /// Writes what is encoded, and moves on to a second file when this one is full.
    fn write(&mut self) -> Result<(), Error> {
        let longest = self.longest;
        let full = (self.take.as_ref()).is_some_and(|take| take.bytes >= longest);
        if full {
            let take = self.take.as_ref().unwrap();
            let name = take.last.file.file_stem().unwrap_or_default();
            let name = name.to_string_lossy();
            let name = name.split(" part ").next().unwrap();
            let part = (take.last.before + take.bytes) / longest + 1;
            let (path, file) = self.create(&format!("{name} part {part}"))?;
            let last = Last {
                file: path,
                before: take.last.before + take.bytes,
                stopped: false,
            };
            self.remember(&last)?;
            let take = self.take.as_mut().unwrap();
            take.file.sync_data()?;
            (take.last, take.file, take.bytes) = (last, file, 0);
        }
        let Some(take) = &mut self.take else {
            return Ok(());
        };
        if let Err(error) = take.file.write_all(&take.waiting) {
            // Take back what was half written, so the next try starts clean.
            let _ = take.file.set_len(take.bytes);
            let _ = take.file.seek(SeekFrom::Start(take.bytes));
            return Err(match error.kind() {
                std::io::ErrorKind::StorageFull => "This computer's disk is full.".into(),
                _ => format!("The recording can't be saved: {error}").into(),
            });
        }
        take.bytes += take.waiting.len() as u64;
        take.waiting.clear();
        if take.synced.elapsed() > SYNC {
            take.synced = Instant::now();
            take.file.sync_data()?;
        }
        Ok(())
    }

    /// Ends the take, if there is one. `stopped` is whether the DM asked for that.
    fn finish(&mut self, stopped: bool) -> Result<(), Error> {
        if let Some(take) = &mut self.take {
            if stopped {
                take.encoder.finish();
                take.collect();
                take.last.stopped = true;
            }
            self.write()?;
        }
        if let Some(take) = self.take.take() {
            take.file.sync_data()?;
            self.remember(&take.last)?;
        }
        Ok(())
    }

    /// Shows the recording in the computer's own file window.
    fn show(&self) -> Result<(), Error> {
        let last = self.last().ok_or("There is no recording yet.")?;
        if std::env::var_os("AURORA_NO_BROWSER").is_some() {
            return Ok(());
        }
        #[cfg(windows)]
        let mut command = {
            use std::os::windows::process::CommandExt;
            let mut command = Command::new("explorer.exe");
            // Explorer reads its command line in its own way: only the path may be quoted.
            command.raw_arg(format!("/select,\"{}\"", last.file.display()));
            command
        };
        #[cfg(target_os = "macos")]
        let mut command = {
            let mut command = Command::new("open");
            command.arg("-R").arg(&last.file);
            command
        };
        #[cfg(not(any(windows, target_os = "macos")))]
        let mut command = {
            let mut command = Command::new("xdg-open");
            command.arg(last.file.parent().unwrap_or(&last.file));
            command
        };
        let mut child = command.spawn()?;
        std::thread::spawn(move || child.wait());
        Ok(())
    }
}

impl Take {
    fn collect(&mut self) {
        while let Ok(packet) = self.encoder.next_packet() {
            if std::mem::replace(&mut self.header_dropped, true) {
                self.waiting.extend_from_slice(&packet);
            }
        }
    }
}

pub(super) fn routes() -> Router<Local> {
    Router::new()
        .route("/{cap}/recording/{action}", post(request).options(request))
        .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Ask {
    take: String,
    at: u64,
    /// Today's date where the DM is.
    day: String,
    /// Go on with the latest recording.
    again: bool,
}

async fn request(
    State(local): State<Local>,
    UrlPath((cap, action)): UrlPath<(String, String)>,
    Query(ask): Query<Ask>,
    headers: HeaderMap,
    method: Method,
    body: Bytes,
) -> Response {
    // Detaching from the room doesn't end the evening, so it doesn't end the recording either.
    if cap != local.cap || headers.get("origin").and_then(|v| v.to_str().ok()) != Some("null") {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut response = match (local.recorder.clone(), method) {
        (_, Method::OPTIONS) => StatusCode::NO_CONTENT.into_response(),
        (Some(recorder), _) => {
            // A slow disk may hold this up, and nothing else.
            let done = tokio::task::spawn_blocking(move || recorder.act(&action, &ask, &body));
            match done.await.unwrap_or_else(|error| Err(error.into())) {
                Ok(view) => Json(view).into_response(),
                Err(error) => (
                    StatusCode::BAD_REQUEST,
                    Json(json!({"error": error.to_string()})),
                )
                    .into_response(),
            }
        }
        _ => StatusCode::NOT_FOUND.into_response(),
    };
    super::local_headers(&mut response);
    response
}

impl Recorder {
    fn act(&self, action: &str, ask: &Ask, body: &[u8]) -> Result<Value, Error> {
        let mut inner = self.0.lock().unwrap_or_else(|broken| broken.into_inner());
        match action {
            "status" => {}
            "start" => return inner.start(&ask.day, ask.again),
            "audio" => return inner.hear(&ask.take, ask.at, body),
            "stop" => {
                // Only the page that is recording may stop it.
                if inner.take.as_ref().is_some_and(|take| take.id == ask.take) {
                    inner.finish(true)?;
                }
            }
            "show" => inner.show()?,
            _ => return Err("Unknown recording action".into()),
        }
        Ok(inner.status())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Speech-like enough: a tone that changes.
    fn sound(seconds: f64, from: f64) -> Vec<u8> {
        (0..(seconds * RATE as f64) as usize)
            .flat_map(|i| {
                let t = from + i as f64 / RATE as f64;
                let value = (t * (300.0 + 200.0 * (t * 2.0).sin()) * 6.283).sin() * 9000.0;
                (value as i16).to_le_bytes()
            })
            .collect()
    }

    fn scratch() -> PathBuf {
        let folder = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    /// Seconds a player hears, reading the file from its first byte to its last.
    fn plays(file: &Path) -> f64 {
        let mut decoder = rusty_mp3::Mp3Decoder::new();
        decoder.push(&fs::read(file).unwrap());
        decoder.flush();
        let mut samples = 0;
        while let Ok(frame) = decoder.next_frame() {
            assert_eq!((frame.sample_rate, frame.channels), (RATE, 1));
            samples += frame.samples.len();
        }
        samples as f64 / RATE as f64
    }

    fn start(recorder: &Recorder, again: bool) -> Result<(String, PathBuf), Error> {
        let day = "2026-12-28".into();
        let ask = Ask {
            day,
            again,
            ..Ask::default()
        };
        let view = recorder.act("start", &ask, &[])?;
        let file = Path::new(view["last"]["folder"].as_str().unwrap())
            .join(view["last"]["name"].as_str().unwrap());
        Ok((view["take"].as_str().unwrap().into(), file))
    }

    fn send(recorder: &Recorder, take: &str, at: f64, audio: &[u8]) -> Value {
        let ask = Ask {
            take: take.into(),
            at: (at * RATE as f64) as u64,
            ..Ask::default()
        };
        recorder.act("audio", &ask, audio).unwrap()
    }

    #[test]
    fn a_session_is_one_file_and_a_piece_sent_twice_counts_once() {
        let data = scratch();
        let recorder = Recorder::within(&data, data.join("Music"), LONGEST);
        let (take, file) = start(&recorder, false).unwrap();
        assert_eq!(file.file_name().unwrap(), "Session 2026-12-28.mp3");
        assert!(start(&recorder, false).is_err(), "it is already recording");
        for at in [0.0, 1.0, 1.0, 1.5, 2.0] {
            send(&recorder, &take, at, &sound(1.0, at));
        }
        assert_eq!(send(&recorder, "another", 0.0, &[0; 4])["lost"], true);
        let ask = Ask {
            take,
            ..Ask::default()
        };
        let view = recorder.act("stop", &ask, &[]).unwrap();
        assert_eq!(
            (&view["live"], &view["last"]["stopped"]),
            (&json!(false), &json!(true))
        );
        assert!((plays(&file) - 3.0).abs() < 0.1, "{}", plays(&file));
        // Another recording that day gets a name of its own.
        let (_, second) = start(&recorder, false).unwrap();
        assert_eq!(second.file_name().unwrap(), "Session 2026-12-28 (2).mp3");
        fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn a_crash_keeps_the_sound_and_the_same_file_goes_on() {
        let data = scratch();
        let first = Recorder::within(&data, data.join("Music"), LONGEST);
        let (take, file) = start(&first, false).unwrap();
        send(&first, &take, 0.0, &sound(4.0, 0.0));
        let second = Recorder::within(&data, data.join("Music"), LONGEST);
        assert!(start(&second, true).is_err(), "two apps, one file");
        drop(first);
        assert!(plays(&file) > 3.8, "nothing was finished, and it plays");
        // The power went in the middle of a frame.
        let half = [&fs::read(&file).unwrap()[..], &[0xff, 0xfb, 1]].concat();
        fs::write(&file, half).unwrap();
        let status = second.act("status", &Ask::default(), &[]).unwrap();
        assert_eq!(status["last"]["stopped"], false);
        let (take, same) = start(&second, true).unwrap();
        assert_eq!(same, file);
        send(&second, &take, 0.0, &sound(3.0, 4.0));
        second
            .act(
                "stop",
                &Ask {
                    take,
                    ..Ask::default()
                },
                &[],
            )
            .unwrap();
        assert!((plays(&file) - 7.0).abs() < 0.2, "{}", plays(&file));
        assert_eq!(fs::metadata(&file).unwrap().len() % FRAME, 0);
        fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn a_very_long_session_goes_on_in_a_second_file() {
        let data = scratch();
        let recorder = Recorder::within(&data, data.join("Music"), 5 * BYTES_PER_SECOND);
        let (take, file) = start(&recorder, false).unwrap();
        let mut view = Value::Null;
        for at in 0..14 {
            view = send(&recorder, &take, at as f64, &sound(1.0, at as f64));
        }
        assert_eq!(view["last"]["name"], "Session 2026-12-28 part 3.mp3");
        assert_eq!(view["last"]["seconds"], 13);
        assert!(plays(&file) < 6.1);
        drop(recorder);
        fs::remove_dir_all(data).unwrap();
    }
}

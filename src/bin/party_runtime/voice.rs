//! R240: the free, on-device listener behind the DM dashboard's "Listen to the table".
//!
//! The dashboard sends microphone audio here in short pieces. An accurate recognizer rereads the
//! last few seconds about twice a second, and the page gets back timed words, which
//! `launcher/table-talk.js` turns into hits. Audio is never written to disk or sent anywhere. The
//! only things kept are the short voice samples people chose to record, until they are removed.
use super::{
    Error, Local,
    voice_engine::{Engine, Filter, LIBRARIES, RATE, Recognizer},
};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path as UrlPath, Query, State},
    http::{HeaderMap, Method, StatusCode, header},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use base64::{Engine as _, engine::general_purpose::STANDARD as B64};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, atomic::Ordering},
    time::{Duration, Instant},
};

/// With no audio for this long, the recognizer gives its memory back.
const IDLE: Duration = Duration::from_secs(5 * 60);
/// The longest clip read at once, in seconds.
const CLIP: f64 = 14.0;
const TYPES: &str = "acid bludgeoning cold fire force lightning necrotic piercing poison psychic radiant slashing thunder";

/// Something fetched once from its makers' GitHub release and checked before use.
struct Part {
    /// The folder it is unpacked to. A new version gets a new name.
    id: &'static str,
    url: &'static str,
    bytes: u64,
    sha256: &'static str,
}

const MODEL: Part = Part {
    id: "parakeet-tdt-0.6b-v2-int8",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2",
    bytes: 482_423_982,
    sha256: "32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775",
};
const VOICES: [Part; 2] = [
    Part {
        id: "voxlock_enroll.onnx",
        url: "https://github.com/arbazsiddiqui/voxlock/releases/download/sherpa-onnx-models-v2/voxlock_enroll.onnx",
        bytes: 21_024_406,
        sha256: "850ed19ec52ff80421e4746b0028647f36ffba4997ab776b5180c49bd948f41e",
    },
    Part {
        id: "voxlock_chunk_int8.onnx",
        url: "https://github.com/arbazsiddiqui/voxlock/releases/download/sherpa-onnx-models-v2/voxlock_chunk_int8.onnx",
        bytes: 56_561_266,
        sha256: "2d1716a0df324188ec43e134ec72ba22d8ae13a7f2ce3a976a81113db844a65a",
    },
];
/// The speech library for this kind of computer.
const LIBRARY: Option<Part> = if cfg!(target_os = "macos") {
    Some(Part {
        id: "sherpa-onnx-2.0.4",
        url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-osx-universal2-shared.tar.bz2",
        bytes: 68_564_774,
        sha256: "b1bc569a86bedb086561a3545eade4516387938b76c5ad28bbff092e61812e2a",
    })
} else if cfg!(all(windows, target_arch = "x86_64")) {
    Some(Part {
        id: "sherpa-onnx-2.0.4",
        // The MT build carries the Visual C++ runtime, which not every PC has.
        url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-win-x64-shared-MT-Release.tar.bz2",
        bytes: 33_731_595,
        sha256: "111d4a471e049b65137bef589837f4fdcab4d4732cc4e4a7f2412f16063d41bc",
    })
} else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
    Some(Part {
        id: "sherpa-onnx-2.0.4",
        url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-linux-x64-shared.tar.bz2",
        bytes: 45_551_496,
        sha256: "941e4d2617bd6cc7a57c0b5db13d1066cecaf1972c500e885bbfd754d441f4d0",
    })
} else {
    None
};

/// What the page can do right now.
#[derive(Clone, Serialize)]
#[serde(tag = "step", rename_all = "snake_case")]
enum Step {
    /// Nothing is fetched yet. `bytes` is the size of the download.
    Missing {
        bytes: u64,
    },
    Fetching {
        done: u64,
        bytes: u64,
    },
    Unpacking,
    /// `bytes` is what is still to download, or 0 when it is listening that failed.
    Failed {
        error: String,
        bytes: u64,
    },
    /// Fetched, and not running.
    Off,
    Starting,
    Listening,
    /// This kind of computer has no speech library.
    Unavailable,
}

/// From, to (seconds since listening began) and the word.
type Word = (f64, f64, String);

#[derive(Clone)]
pub(super) struct Voice {
    directory: Arc<PathBuf>,
    inner: Arc<Mutex<Inner>>,
}

struct Inner {
    step: Step,
    /// Goes up on every start and stop, so a thread from an earlier one ends itself.
    run: u64,
    touched: Instant,
    /// The names in this fight, joined with `/` for the recognizer.
    names: String,
    /// Audio the filter hasn't seen, with whose voices to keep in each piece.
    waiting: Vec<(Vec<f32>, Vec<String>)>,
    /// Samples received since listening began.
    received: usize,
    ear: Ear,
    /// People whose voice is known on this computer.
    samples: BTreeMap<String, Arc<Vec<f32>>>,
    /// The filter couldn't keep up on this computer, so everything is heard unfiltered.
    slow: bool,
    /// Whose voices the latest audio was narrowed to.
    kept: Vec<String>,
}

/// The audio being read and the words heard in it.
#[derive(Default)]
struct Ear {
    audio: Vec<f32>,
    /// Samples dropped from the front of `audio`.
    offset: usize,
    words: Vec<Word>,
    /// Words still being reread.
    tail: Vec<Word>,
    edge: f64,
    heard_until: f64,
    last_speech: f64,
    read_time: f64,
}

fn seconds(samples: usize) -> f64 {
    samples as f64 / RATE as f64
}
fn sample(seconds: f64) -> usize {
    (seconds.max(0.0) * RATE as f64) as usize
}
fn loudness(audio: &[f32]) -> f32 {
    (audio.iter().map(|s| s * s).sum::<f32>() / audio.len().max(1) as f32).sqrt()
}
fn pcm(body: &[u8]) -> Vec<f32> {
    body.chunks_exact(2)
        .map(|b| f32::from(i16::from_le_bytes([b[0], b[1]])) / 32768.0)
        .collect()
}

impl Ear {
    fn end(&self) -> f64 {
        seconds(self.offset + self.audio.len())
    }

    fn hear(&mut self, samples: &[f32]) {
        let drop = self.audio.len().saturating_sub(20 * RATE);
        self.audio.drain(..drop);
        self.offset += drop;
        self.audio.extend_from_slice(samples);
    }

    /// The clip to read next, with where it starts and ends. None when there is nothing to do yet.
    fn next(&mut self) -> Option<(f64, f64, Vec<f32>)> {
        let now = self.end();
        if now - self.heard_until < 0.45 || now < 0.8 {
            return None;
        }
        let fresh = sample(now - self.heard_until).min(self.audio.len());
        let quiet = loudness(&self.audio[self.audio.len() - fresh..]) < 0.0015;
        if quiet && now - self.last_speech > 1.5 {
            // Nobody is talking: settle what is there and rest.
            self.words.append(&mut self.tail);
            self.edge = self.edge.max(now - 0.6);
            self.heard_until = now;
            return None;
        }
        // If reading fell behind (a slow computer), take the oldest part first and the rest next
        // time. Skipping to what is recent would lose who was attacked.
        let start = (self.edge - 1.2).max(seconds(self.offset));
        let now = now.min(start + CLIP);
        let from = sample(start).saturating_sub(self.offset);
        let to = sample(now)
            .saturating_sub(self.offset)
            .min(self.audio.len());
        let clip = &self.audio[from.min(to)..to];
        // Reading silence takes as long as reading speech, which a slow computer can't spare.
        let still = (clip.rchunks(RATE / 10))
            .take_while(|piece| loudness(piece) < 0.0015)
            .count();
        let silence = (still * RATE / 10).saturating_sub(sample(0.6));
        let end = clip.len().saturating_sub(silence).max(RATE.min(clip.len()));
        Some((start, now, clip[..end].to_vec()))
    }

    /// Takes in what was read between `start` and `now`.
    fn settle(&mut self, now: f64, words: Vec<Word>) {
        let mut words: Vec<Word> = (words.into_iter())
            .filter(|(from, _, word)| *from >= self.edge - 0.02 && !word.is_empty())
            .collect();
        self.heard_until = now;
        if words.last().is_some_and(|(_, to, _)| *to > now - 1.2) {
            self.last_speech = now;
        }
        if now - self.edge > 6.0 {
            // Settle everything older than about 2.5 seconds, cutting in the widest gap near there.
            let cut = (words.windows(2))
                .filter(|pair| pair[1].0 > now - 4.0 && pair[1].0 < now - 1.8)
                .max_by(|a, b| (a[1].0 - a[0].0).total_cmp(&(b[1].0 - b[0].0)))
                .map_or(now - 2.5, |pair| pair[1].0 - 0.05);
            let later = words.split_off(words.partition_point(|(from, ..)| *from < cut));
            self.words.append(&mut words);
            words = later;
            self.edge = cut;
        }
        self.tail = words;
    }
}

/// Joins the recognizer's word pieces. A piece that starts a word begins with a space or `▁`.
fn join(start: f64, tokens: Vec<(f64, String)>) -> Vec<Word> {
    let mut words: Vec<Word> = vec![];
    for (at, token) in tokens {
        let at = ((start + at) * 100.0).round() / 100.0;
        match words.last_mut() {
            Some(word) if !token.starts_with([' ', '\u{2581}']) => {
                word.1 = at;
                word.2.push_str(&token);
            }
            _ => words.push((at, at, token.replace('\u{2581}', " ").trim().into())),
        }
    }
    words
}

/// What any table says in a fight. The recognizer leans towards these.
fn phrases() -> String {
    const ONES: [&str; 20] = [
        "",
        "one",
        "two",
        "three",
        "four",
        "five",
        "six",
        "seven",
        "eight",
        "nine",
        "ten",
        "eleven",
        "twelve",
        "thirteen",
        "fourteen",
        "fifteen",
        "sixteen",
        "seventeen",
        "eighteen",
        "nineteen",
    ];
    const TENS: [&str; 5] = ["", "", "twenty", "thirty", "forty"];
    let mut out = String::new();
    for n in 1..=40usize {
        let spoken = match n {
            1..20 => ONES[n].to_string(),
            _ => format!("{} {}", TENS[n / 10], ONES[n % 10]).trim().into(),
        };
        for number in [spoken.clone(), n.to_string()] {
            out.push_str(&format!("{number} damage\n"));
            for kind in TYPES.split(' ') {
                out.push_str(&format!("{number} {kind}\n"));
            }
        }
        out.push_str(&format!("{spoken} to hit\n{spoken} healing\n"));
        out.push_str(&format!(
            "{spoken} temp HP\n{spoken} temporary hit points\n"
        ));
    }
    out.push_str("I'm done\nthat's my turn\nend my turn\nstands up\nbreaks free\n");
    for condition in
        "prone grappled restrained stunned poisoned frightened charmed blinded paralyzed".split(' ')
    {
        out.push_str(&format!("is {condition}\n"));
    }
    out.push_str("knocked prone\nfalls prone\nfails\nsaves\neveryone else fails\n");
    out
}

/// One person's voice, taken out of the running audio.
struct Kept {
    who: String,
    filter: Filter,
    /// Their cleaned audio, whose first sample is number `from` since listening began.
    out: Vec<f32>,
    from: usize,
}

/// Everything received recently, and the filters for the voices being kept.
struct Narrow {
    engine: Engine,
    models: PathBuf,
    raw: Vec<f32>,
    raw_from: usize,
    /// Samples already handed on.
    done: usize,
    kept: Vec<Kept>,
}

impl Narrow {
    /// Adds audio and returns what is ready to be read: only the voices in `keep`, or everything
    /// when nobody is named.
    fn hear(&mut self, audio: &[f32], keep: &[(String, Arc<Vec<f32>>)]) -> Result<Vec<f32>, Error> {
        let before = self.raw_from + self.raw.len();
        self.raw.extend_from_slice(audio);
        let now = before + audio.len();
        // Someone new takes over the filter of someone who is done, which saves loading another.
        let mut spare: Vec<Kept> = vec![];
        for kept in std::mem::take(&mut self.kept) {
            if keep.iter().any(|(who, _)| *who == kept.who) {
                self.kept.push(kept);
            } else {
                spare.push(kept);
            }
        }
        let mut fresh = vec![];
        for (who, voice) in keep {
            if self.kept.iter().any(|kept| kept.who == *who) {
                continue;
            }
            let mut filter = match spare.pop() {
                Some(kept) => kept.filter,
                None => Filter::new(&self.engine, &self.models)?,
            };
            if !filter.listen_for(voice) {
                return Err("That voice sample can't be used".into());
            }
            // Two seconds of run-up let the filter find its feet before its audio counts.
            let from = self.done.saturating_sub(2 * RATE).max(self.raw_from);
            fresh.push(Kept {
                who: who.clone(),
                filter,
                out: vec![],
                from,
            });
        }
        let raw = &self.raw;
        let raw_from = self.raw_from;
        std::thread::scope(|scope| {
            for kept in &mut self.kept {
                scope.spawn(move || kept.filter.run(audio, &mut kept.out));
            }
            for kept in &mut fresh {
                scope.spawn(move || {
                    let from = kept.from - raw_from;
                    kept.filter.run(&raw[from..], &mut kept.out);
                });
            }
        });
        self.kept.append(&mut fresh);
        let ready = (self.kept.iter())
            .map(|kept| kept.from + kept.out.len())
            .min()
            .unwrap_or(now)
            .clamp(self.done, now);
        let mut out = if self.kept.is_empty() {
            self.raw[self.done - self.raw_from..ready - self.raw_from].to_vec()
        } else {
            vec![0.0; ready - self.done]
        };
        for kept in &mut self.kept {
            let voice = &kept.out[self.done - kept.from..ready - kept.from];
            for (sum, sample) in out.iter_mut().zip(voice) {
                *sum = (*sum + sample).clamp(-1.0, 1.0);
            }
            kept.out.drain(..ready - kept.from);
            kept.from = ready;
        }
        self.done = ready;
        let old = (self.done.saturating_sub(2 * RATE)).saturating_sub(self.raw_from);
        self.raw.drain(..old);
        self.raw_from += old;
        Ok(out)
    }
}

impl Voice {
    pub fn new(directory: PathBuf) -> Self {
        let step = match LIBRARY {
            None => Step::Unavailable,
            Some(_) => match missing(&directory) {
                0 => Step::Off,
                bytes => Step::Missing { bytes },
            },
        };
        let samples = load_samples(&directory.join("people"));
        Self {
            directory: Arc::new(directory),
            inner: Arc::new(Mutex::new(Inner {
                step,
                run: 0,
                touched: Instant::now(),
                names: String::new(),
                waiting: vec![],
                received: 0,
                ear: Ear::default(),
                samples,
                slow: false,
                kept: vec![],
            })),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn status(&self) -> Value {
        let inner = self.lock();
        let mut status = json!(inner.step);
        status["people"] = json!(inner.samples.keys().collect::<Vec<_>>());
        status
    }

    /// Fetches what is missing, once, in the background.
    fn fetch(&self) {
        {
            let mut inner = self.lock();
            if !matches!(inner.step, Step::Missing { .. } | Step::Failed { .. }) {
                return;
            }
            inner.step = Step::Fetching {
                done: 0,
                bytes: missing(&self.directory),
            };
        }
        let voice = self.clone();
        tokio::spawn(async move {
            let step = match voice.fetch_parts().await {
                Ok(()) => Step::Off,
                Err(error) => Step::Failed {
                    error: error.to_string(),
                    bytes: missing(&voice.directory),
                },
            };
            voice.lock().step = step;
        });
    }

    async fn fetch_parts(&self) -> Result<(), Error> {
        fs::create_dir_all(&*self.directory)?;
        let mut client = reqwest::Client::builder().connect_timeout(Duration::from_secs(20));
        for root in rustls_native_certs::load_native_certs().certs {
            if let Ok(root) = reqwest::Certificate::from_der(&root) {
                client = client.add_root_certificate(root);
            }
        }
        let client = client.build()?;
        let bytes = missing(&self.directory);
        let mut before = 0;
        for part in parts().filter(|part| !self.directory.join(part.id).exists()) {
            let archive = self.directory.join(format!("{}.part", part.id));
            self.download(&client, &part, &archive, before, bytes)
                .await?;
            before += part.bytes;
            if part.url.ends_with(".tar.bz2") {
                self.lock().step = Step::Unpacking;
                let target = self.directory.join(part.id);
                tokio::task::spawn_blocking(move || unpack(&archive, &target)).await??;
            } else {
                fs::rename(&archive, self.directory.join(part.id))?;
            }
        }
        Ok(())
    }

    async fn download(
        &self,
        client: &reqwest::Client,
        part: &Part,
        path: &Path,
        before: u64,
        bytes: u64,
    ) -> Result<(), Error> {
        let mut hash = Sha256::new();
        let mut done = 0u64;
        let mut file = fs::File::create(path)?;
        let mut stumbles = 0;
        // A dropped connection carries on where it stopped.
        while done < part.bytes {
            let request = client
                .get(part.url)
                .header(header::RANGE, format!("bytes={done}-"));
            let got = async {
                let mut response = request.send().await?.error_for_status()?;
                if done > 0 && response.status() != StatusCode::PARTIAL_CONTENT {
                    return Err("The download can't be continued".into());
                }
                while let Some(chunk) =
                    tokio::time::timeout(Duration::from_secs(30), response.chunk()).await??
                {
                    done += chunk.len() as u64;
                    if done > part.bytes {
                        return Err("The download has the wrong size".into());
                    }
                    hash.update(&chunk);
                    file.write_all(&chunk)?;
                    self.lock().step = Step::Fetching {
                        done: before + done,
                        bytes,
                    };
                }
                Ok::<(), Error>(())
            }
            .await;
            if done < part.bytes {
                stumbles += 1;
                if stumbles > 5 {
                    let _ = fs::remove_file(path);
                    got?;
                    return Err("The download stopped early".into());
                }
                tokio::time::sleep(Duration::from_secs(stumbles)).await;
            }
        }
        file.sync_all()?;
        let found: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if found != part.sha256 {
            let _ = fs::remove_file(path);
            return Err("The download was damaged. Try again".into());
        }
        Ok(())
    }

    /// Starts listening, or takes the new names if it already is.
    fn open(&self, names: &[String]) -> Result<(), Error> {
        let mut inner = self.lock();
        // The recognizer reads `/` as the end of a phrase, and knows only letters and digits.
        inner.names = (names.iter())
            .map(|name| {
                name.chars()
                    .filter(|c| c.is_ascii_alphanumeric() || " '-".contains(*c))
                    .collect::<String>()
            })
            .filter(|name| name.trim().len() > 1)
            .take(200)
            .collect::<Vec<_>>()
            .join("/");
        match inner.step {
            Step::Starting | Step::Listening => return Ok(()),
            Step::Off | Step::Failed { .. } if missing(&self.directory) == 0 => {}
            _ => return Err("The speech recognizer isn't ready yet".into()),
        }
        inner.step = Step::Starting;
        inner.run += 1;
        inner.touched = Instant::now();
        inner.waiting.clear();
        inner.received = 0;
        inner.ear = Ear::default();
        inner.slow = false;
        inner.kept.clear();
        let (voice, run) = (self.clone(), inner.run);
        std::thread::spawn(move || {
            if let Err(error) = voice.read(run) {
                voice.stop(
                    run,
                    Step::Failed {
                        error: error.to_string(),
                        bytes: 0,
                    },
                );
            }
        });
        Ok(())
    }

    fn stop(&self, run: u64, step: Step) {
        let mut inner = self.lock();
        if inner.run == run && matches!(inner.step, Step::Starting | Step::Listening) {
            inner.run += 1;
            inner.step = step;
            inner.waiting.clear();
            inner.ear = Ear::default();
        }
    }

    fn close(&self) {
        let run = self.lock().run;
        self.stop(run, Step::Off);
    }

    /// The recognizer's thread, until listening stops.
    fn read(&self, run: u64) -> Result<(), Error> {
        let library = LIBRARY.ok_or("Listening isn't available on this computer")?;
        let engine = Engine::load(&self.directory.join(library.id))?;
        let common = self.directory.join("combat-words.txt");
        fs::write(&common, phrases())?;
        let threads = std::thread::available_parallelism().map_or(4, usize::from) / 2;
        let recognizer = Recognizer::new(
            &engine,
            &self.directory.join(MODEL.id),
            &common,
            threads.clamp(2, 6) as i32,
        )?;
        // The first read is slow, so it is spent on silence.
        recognizer.read(&vec![0.0; RATE], "")?;
        let voice = self.clone();
        std::thread::spawn(move || voice.narrow(run, engine));
        let mut late = 0;
        loop {
            let (clip, names) = {
                let mut inner = self.lock();
                if inner.run != run {
                    return Ok(());
                }
                if inner.touched.elapsed() > IDLE {
                    drop(inner);
                    self.stop(run, Step::Off);
                    return Ok(());
                }
                inner.step = Step::Listening;
                (inner.ear.next(), inner.names.clone())
            };
            let Some((start, now, clip)) = clip else {
                std::thread::sleep(Duration::from_millis(40));
                continue;
            };
            let began = Instant::now();
            let words = join(start, recognizer.read(&clip, &names)?);
            let mut inner = self.lock();
            if inner.run != run {
                return Ok(());
            }
            let took = began.elapsed().as_secs_f64();
            inner.ear.read_time = took;
            // A slow computer can't filter and read at once. A quick answer matters more.
            late = if took > 2.2 && !inner.kept.is_empty() {
                late + 1
            } else {
                0
            };
            if late == 2 {
                inner.slow = true;
            }
            inner.ear.settle(now, words);
        }
    }

    /// The voice filter's thread. With no voices to keep it hands the audio straight on.
    fn narrow(&self, run: u64, engine: Engine) {
        let mut narrow = Narrow {
            engine,
            models: (*self.directory).clone(),
            raw: vec![],
            raw_from: 0,
            done: 0,
            kept: vec![],
        };
        loop {
            let (audio, keep) = {
                let mut inner = self.lock();
                if inner.run != run {
                    return;
                }
                let backlog: usize = inner.waiting.iter().map(|(audio, _)| audio.len()).sum();
                if backlog > 5 * RATE && !narrow.kept.is_empty() {
                    inner.slow = true;
                }
                let same = (inner.waiting.iter())
                    .take_while(|(_, keep)| *keep == inner.waiting[0].1)
                    .count();
                let pieces: Vec<_> = inner.waiting.drain(..same).collect();
                let names = pieces.first().map(|(_, keep)| keep.clone());
                let voices: Option<Vec<_>> = (names.unwrap_or_default().into_iter())
                    .map(|who| inner.samples.get(&who).cloned().map(|voice| (who, voice)))
                    .collect();
                // Someone at the table who isn't known would be taken out, so everyone stays.
                let voices = voices.filter(|_| !inner.slow).unwrap_or_default();
                if !pieces.is_empty() {
                    inner.kept = voices.iter().map(|(who, _)| who.clone()).collect();
                }
                let audio: Vec<f32> = pieces.into_iter().flat_map(|(audio, _)| audio).collect();
                (audio, voices)
            };
            if audio.is_empty() {
                std::thread::sleep(Duration::from_millis(30));
                continue;
            }
            let ready = narrow.hear(&audio, &keep);
            let mut inner = self.lock();
            if inner.run != run {
                return;
            }
            match ready {
                Ok(ready) => inner.ear.hear(&ready),
                // Without the filter it still hears everyone.
                Err(_) => inner.slow = true,
            }
        }
    }

    /// Takes audio and gives back the words heard from `since` on.
    fn hear(&self, body: &[u8], ask: &Hearing) -> Value {
        let mut inner = self.lock();
        inner.touched = Instant::now();
        if matches!(inner.step, Step::Listening) {
            let audio = pcm(body);
            inner.received += audio.len();
            let keep = ask.keep.split('/').filter(|who| !who.is_empty());
            let keep = keep.map(String::from).collect();
            inner.waiting.push((audio, keep));
        }
        let ear = &inner.ear;
        let words: Vec<&Word> = (ear.words.iter().chain(&ear.tail))
            .filter(|(from, ..)| *from >= ask.since)
            .collect();
        let mut view = json!(inner.step);
        view["clock"] = json!(seconds(inner.received));
        view["heard"] = json!(ear.heard_until);
        view["read_time"] = json!(ear.read_time);
        // The filter lets go with the next piece of audio, so its list is behind for a moment.
        let kept: &[String] = if inner.slow { &[] } else { &inner.kept };
        view["kept"] = json!(kept);
        view["slow"] = json!(inner.slow);
        view["words"] = json!(words);
        view
    }

    fn learn(&self, who: &str, body: &[u8]) -> Result<(), Error> {
        let who = who.trim();
        if who.is_empty() || who.chars().count() > 120 || who.contains('/') {
            return Err("That name can't be used".into());
        }
        let audio = pcm(body);
        let talking = (audio.chunks(RATE / 10))
            .filter(|piece| loudness(piece) > 0.006)
            .count();
        // The filter learns from three seconds of talk.
        if audio.len() < 3 * RATE + RATE / 4 || talking < 24 {
            return Err(
                "That was too quiet or too short. Move closer and say the whole sentence".into(),
            );
        }
        let folder = self.directory.join("people");
        fs::create_dir_all(&folder)?;
        let saved = Person {
            name: who.into(),
            audio: B64.encode(body),
        };
        fs::write(person_file(&folder, who), serde_json::to_vec(&saved)?)?;
        self.lock().samples.insert(who.into(), Arc::new(audio));
        Ok(())
    }

    fn forget(&self, who: &str) -> Result<(), Error> {
        self.lock().samples.remove(who);
        match fs::remove_file(person_file(&self.directory.join("people"), who)) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
            _ => Ok(()),
        }
    }
}

/// A saved voice sample: 16 kHz, 16-bit audio.
#[derive(Serialize, Deserialize)]
struct Person {
    name: String,
    audio: String,
}

fn person_file(folder: &Path, who: &str) -> PathBuf {
    let hash = Sha256::digest(who.as_bytes());
    let id: String = hash[..12].iter().map(|b| format!("{b:02x}")).collect();
    folder.join(id + ".json")
}

fn load_samples(folder: &Path) -> BTreeMap<String, Arc<Vec<f32>>> {
    let files = fs::read_dir(folder).into_iter().flatten().flatten();
    files
        .filter_map(|file| {
            let person: Person = serde_json::from_slice(&fs::read(file.path()).ok()?).ok()?;
            let audio = pcm(&B64.decode(person.audio).ok()?);
            Some((person.name, Arc::new(audio)))
        })
        .collect()
}

fn parts() -> impl Iterator<Item = Part> {
    LIBRARY.into_iter().chain(VOICES).chain([MODEL])
}

/// Bytes still to fetch.
fn missing(directory: &Path) -> u64 {
    parts()
        .filter(|part| !directory.join(part.id).exists())
        .map(|part| part.bytes)
        .sum()
}

/// Unpacks the files that are used into `target`, which appears only once it is complete.
fn unpack(archive: &Path, target: &Path) -> Result<(), Error> {
    let half = target.with_extension("half");
    let _ = fs::remove_dir_all(&half);
    fs::create_dir_all(&half)?;
    let file = std::io::BufReader::new(fs::File::open(archive)?);
    for entry in tar::Archive::new(bzip2::read::BzDecoder::new(file)).entries()? {
        let mut entry = entry?;
        let path = entry.path()?.into_owned();
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        let wanted = LIBRARIES.contains(&name)
            || (path.components().count() == 2
                && [".onnx", ".weights", ".vocab", ".txt", ".md"]
                    .iter()
                    .any(|end| name.ends_with(end)));
        if wanted && entry.header().entry_type().is_file() {
            // Only the file's own name is used, so an archive can't write outside the folder.
            std::io::copy(&mut entry, &mut fs::File::create(half.join(name))?)?;
        }
    }
    fs::rename(&half, target)?;
    let _ = fs::remove_file(archive);
    Ok(())
}

pub(super) fn routes() -> Router<Local> {
    Router::new()
        .route("/{cap}/voice/{action}", post(request).options(request))
        .route("/{cap}/microphone", get(microphone))
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Hearing {
    since: f64,
    /// Whose voices to keep, separated by `/`. Empty keeps everyone.
    keep: String,
    who: String,
}

async fn request(
    State(local): State<Local>,
    UrlPath((cap, action)): UrlPath<(String, String)>,
    Query(ask): Query<Hearing>,
    headers: HeaderMap,
    method: Method,
    body: Bytes,
) -> Response {
    if cap != local.cap
        || headers.get("origin").and_then(|v| v.to_str().ok()) != Some("null")
        || local.detached.load(Ordering::Relaxed)
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut response = match (&local.voice, method) {
        (_, Method::OPTIONS) => StatusCode::NO_CONTENT.into_response(),
        (Some(voice), _) => match act(voice, &action, &ask, &body) {
            Ok(view) => Json(view).into_response(),
            Err(error) => (
                StatusCode::BAD_REQUEST,
                Json(json!({"error": error.to_string()})),
            )
                .into_response(),
        },
        _ => StatusCode::NOT_FOUND.into_response(),
    };
    super::local_headers(&mut response);
    response
}

fn act(voice: &Voice, action: &str, ask: &Hearing, body: &[u8]) -> Result<Value, Error> {
    match action {
        "status" => {}
        "fetch" => voice.fetch(),
        "open" => voice.open(&serde_json::from_slice::<Vec<String>>(body)?)?,
        "close" => voice.close(),
        "audio" => return Ok(voice.hear(body, ask)),
        "learn" => voice.learn(&ask.who, body)?,
        "forget" => voice.forget(&ask.who)?,
        _ => return Err("Unknown voice action".into()),
    }
    Ok(voice.status())
}

/// Safari doesn't let a page opened from a file use the microphone. This small page is served
/// from this computer, where it may, and passes what it hears to the dashboard that opened it.
async fn microphone(State(local): State<Local>, UrlPath(cap): UrlPath<String>) -> Response {
    if cap != local.cap || local.voice.is_none() {
        return StatusCode::NOT_FOUND.into_response();
    }
    let page = include_str!("../../../launcher/dm-microphone.html").replace(
        "/*microphone*/",
        include_str!("../../../launcher/dm-microphone.js"),
    );
    let mut response = Html(page).into_response();
    for (key, value) in [("cache-control", "no-store"), ("x-frame-options", "DENY")] {
        response.headers_mut().insert(key, value.parse().unwrap());
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    fn word(at: f64, text: &str) -> Word {
        (at, at + 0.2, text.into())
    }

    #[test]
    fn word_pieces_join_into_timed_words() {
        let tokens = [(0.1, "\u{2581}go"), (0.3, "blin"), (0.5, " 2"), (0.6, ".")];
        let words = join(2.0, tokens.map(|(at, t)| (at, t.into())).into());
        assert_eq!(
            words,
            [(2.1, 2.3, "goblin".into()), (2.5, 2.6, "2.".into())]
        );
    }

    #[test]
    fn old_words_settle_once_and_new_ones_are_reread() {
        let mut ear = Ear::default();
        ear.hear(&vec![0.1; 7 * RATE]);
        let (start, now, clip) = ear.next().unwrap();
        assert_eq!((start, now, clip.len()), (0.0, 7.0, 7 * RATE));
        // The widest gap between 3 and 5.2 seconds is before "eight".
        let words = |last| {
            vec![
                word(2.5, "hit"),
                word(3.2, "him"),
                word(4.5, "eight"),
                word(5.5, last),
            ]
        };
        ear.settle(now, words("dam"));
        assert_eq!((ear.words.len(), ear.tail.len()), (2, 2));
        assert!(ear.next().is_none(), "no new audio yet");
        ear.hear(&vec![0.1; RATE]);
        let (start, now, _) = ear.next().unwrap();
        assert!(start < ear.edge);
        ear.settle(now, words("damage"));
        let all: Vec<&str> = ear
            .words
            .iter()
            .chain(&ear.tail)
            .map(|w| w.2.as_str())
            .collect();
        assert_eq!(all, ["hit", "him", "eight", "damage"]);
    }

    #[test]
    fn silence_is_not_read() {
        let mut ear = Ear::default();
        ear.hear(&vec![0.0; 3 * RATE]);
        assert!(ear.next().is_none());
        assert_eq!(ear.heard_until, 3.0);
    }

    #[test]
    fn silence_after_speech_is_left_out_of_a_clip() {
        let mut ear = Ear::default();
        ear.hear(&vec![0.1; 2 * RATE]);
        ear.hear(&vec![0.0; 5 * RATE]);
        let (start, now, clip) = ear.next().unwrap();
        assert_eq!((start, now, clip.len()), (0.0, 7.0, sample(2.6)));
    }

    #[test]
    fn falling_behind_loses_no_words() {
        // The filter hands over 17 seconds at once: talking from 1 to 6.5, and again from 15.
        let mut ear = Ear::default();
        for (length, volume) in [(1.0, 0.0), (5.5, 0.1), (8.5, 0.0), (2.0, 0.1)] {
            ear.hear(&vec![volume; sample(length)]);
        }
        let (start, now, clip) = ear.next().unwrap();
        assert_eq!((start, now, clip.len()), (0.0, CLIP, sample(7.1)));
        ear.settle(now, vec![word(1.2, "attack"), word(5.9, "damage")]);
        // The rest follows, and then it has caught up.
        let (start, now, _) = ear.next().unwrap();
        assert!(start < 15.0);
        assert_eq!(now, 17.0);
        ear.settle(now, vec![word(15.2, "nine")]);
        assert!(ear.next().is_none());
        let all = ear.words.iter().chain(&ear.tail);
        let all: Vec<&str> = all.map(|w| w.2.as_str()).collect();
        assert_eq!(all, ["attack", "damage", "nine"]);
    }

    #[test]
    fn a_voice_is_kept_until_it_is_forgotten() {
        let folder = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let voice = Voice::new(folder.clone());
        let tone: Vec<u8> = (0..5 * RATE)
            .flat_map(|i| (((i as f32 * 0.1).sin() * 6000.0) as i16).to_le_bytes())
            .collect();
        assert!(voice.learn("Lark", &tone[..RATE]).is_err(), "too short");
        assert!(
            voice.learn("Lark", &vec![0; tone.len()]).is_err(),
            "too quiet"
        );
        voice.learn("Lark", &tone).unwrap();
        assert_eq!(
            Voice::new(folder.clone()).status()["people"],
            json!(["Lark"])
        );
        voice.forget("Lark").unwrap();
        assert_eq!(Voice::new(folder.clone()).status()["people"], json!([]));
        assert!(voice.open(&[]).is_err(), "nothing is fetched yet");
        fs::remove_dir_all(folder).unwrap();
    }
}

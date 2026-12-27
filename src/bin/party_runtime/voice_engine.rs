//! R240: the sherpa-onnx speech library, loaded at run time from the files `voice.rs` fetched.
//! Nothing here is linked into the helper, so a DM who never turns listening on has no trace of it.
use libloading::Library;
use std::{
    ffi::{CStr, CString, c_char, c_void},
    path::Path,
    sync::Arc,
};

use super::Error;

pub(super) const RATE: usize = 16000;

/// The C API's option structs are long and mostly unused. Each is a zeroed block in which the few
/// used fields sit at their 64-bit offsets from `c-api.h`. `voice.rs` pins the library's exact
/// version by checksum, so the offsets can't move under it.
struct Options<const WORDS: usize> {
    block: [u64; WORDS],
    text: Vec<CString>,
}

impl<const WORDS: usize> Options<WORDS> {
    fn new() -> Self {
        Self {
            block: [0; WORDS],
            text: vec![],
        }
    }
    fn put(mut self, offset: usize, value: &[u8]) -> Self {
        // SAFETY: plain bytes into plain integers, inside the block.
        let block: &mut [u8] =
            unsafe { std::slice::from_raw_parts_mut(self.block.as_mut_ptr().cast(), WORDS * 8) };
        block[offset..offset + value.len()].copy_from_slice(value);
        self
    }
    fn int(self, offset: usize, value: i32) -> Self {
        self.put(offset, &value.to_ne_bytes())
    }
    fn float(self, offset: usize, value: f32) -> Self {
        self.put(offset, &value.to_ne_bytes())
    }
    fn text(mut self, offset: usize, value: &str) -> Result<Self, Error> {
        let value = CString::new(value)?;
        let address = value.as_ptr() as usize;
        self.text.push(value);
        Ok(self.put(offset, &address.to_ne_bytes()))
    }
    fn path(self, offset: usize, path: &Path) -> Result<Self, Error> {
        let path = path.to_str().ok_or("The folder's name can't be read")?;
        self.text(offset, path)
    }
    fn as_ptr(&self) -> *const c_void {
        self.block.as_ptr().cast()
    }
}

/// The start of `SherpaOnnxOfflineRecognizerResult`.
#[repr(C)]
struct Heard {
    text: *const c_char,
    timestamps: *const f32,
    count: i32,
    tokens: *const c_char,
    tokens_arr: *const *const c_char,
}

#[repr(C)]
struct Audio {
    samples: *const f32,
    n: i32,
    sample_rate: i32,
}

type Make = unsafe extern "C" fn(*const c_void) -> *const c_void;
type Drop1 = unsafe extern "C" fn(*const c_void);

struct Api {
    make_recognizer: Make,
    drop_recognizer: Drop1,
    make_stream: unsafe extern "C" fn(*const c_void, *const c_char) -> *const c_void,
    drop_stream: Drop1,
    accept: unsafe extern "C" fn(*const c_void, i32, *const f32, i32),
    decode: unsafe extern "C" fn(*const c_void, *const c_void),
    result: unsafe extern "C" fn(*const c_void) -> *const Heard,
    drop_result: unsafe extern "C" fn(*const Heard),
    make_filter: Make,
    drop_filter: Drop1,
    run_filter: unsafe extern "C" fn(*const c_void, *const f32, i32, i32) -> *const Audio,
    set_voice: unsafe extern "C" fn(*const c_void, *const f32, i32, i32) -> i32,
    drop_audio: unsafe extern "C" fn(*const Audio),
    _speech: Library,
    _runtime: Library,
}

#[cfg(windows)]
unsafe fn load(path: &Path) -> Result<Library, libloading::Error> {
    use libloading::os::windows::{LOAD_WITH_ALTERED_SEARCH_PATH, Library as Windows};
    // Looks beside the file first: Windows carries an older onnxruntime.dll of its own.
    unsafe { Windows::load_with_flags(path, LOAD_WITH_ALTERED_SEARCH_PATH).map(Into::into) }
}
#[cfg(not(windows))]
unsafe fn load(path: &Path) -> Result<Library, libloading::Error> {
    unsafe { Library::new(path) }
}

pub(super) const LIBRARIES: [&str; 2] = if cfg!(windows) {
    ["onnxruntime.dll", "sherpa-onnx-c-api.dll"]
} else if cfg!(target_os = "macos") {
    ["libonnxruntime.dylib", "libsherpa-onnx-c-api.dylib"]
} else {
    ["libonnxruntime.so", "libsherpa-onnx-c-api.so"]
};

/// The loaded library. It is only read after loading, and its calls may come from any thread.
#[derive(Clone)]
pub(super) struct Engine(Arc<Api>);

impl Engine {
    pub fn load(directory: &Path) -> Result<Self, Error> {
        // SAFETY: both files were checked against known checksums before they were unpacked, and
        // the signatures match that version's c-api.h.
        unsafe {
            let runtime = load(&directory.join(LIBRARIES[0]))?;
            let speech = load(&directory.join(LIBRARIES[1]))?;
            macro_rules! call {
                ($name:literal) => {
                    *speech.get(concat!("SherpaOnnx", $name, "\0").as_bytes())?
                };
            }
            Ok(Self(Arc::new(Api {
                make_recognizer: call!("CreateOfflineRecognizer"),
                drop_recognizer: call!("DestroyOfflineRecognizer"),
                make_stream: call!("CreateOfflineStreamWithHotwords"),
                drop_stream: call!("DestroyOfflineStream"),
                accept: call!("AcceptWaveformOffline"),
                decode: call!("DecodeOfflineStream"),
                result: call!("GetOfflineStreamResult"),
                drop_result: call!("DestroyOfflineRecognizerResult"),
                make_filter: call!("CreateOnlineSpeechDenoiser"),
                drop_filter: call!("DestroyOnlineSpeechDenoiser"),
                run_filter: call!("OnlineSpeechDenoiserRun"),
                set_voice: call!("OnlineSpeechDenoiserSetVoiceSample"),
                drop_audio: call!("DestroyDenoisedAudio"),
                _speech: speech,
                _runtime: runtime,
            })))
        }
    }
}

/// Reads a clip of up to about 15 seconds at once.
pub(super) struct Recognizer {
    engine: Engine,
    handle: *const c_void,
}
// SAFETY: the handle is used by one thread at a time, which the library allows.
unsafe impl Send for Recognizer {}

impl Recognizer {
    /// `phrases` is a file with one phrase a line that the recognizer leans towards.
    pub fn new(engine: &Engine, model: &Path, phrases: &Path, threads: i32) -> Result<Self, Error> {
        let options = Options::<80>::new()
            .int(0, RATE as i32)
            .int(4, 80)
            .path(8, &model.join("encoder.int8.onnx"))?
            .path(16, &model.join("decoder.int8.onnx"))?
            .path(24, &model.join("joiner.int8.onnx"))?
            .path(104, &model.join("tokens.txt"))?
            .int(112, threads)
            .text(120, "cpu")?
            .text(128, "nemo_transducer")?
            .text(136, "bpe")?
            .path(144, &model.join("bpe.vocab"))?
            .text(544, "modified_beam_search")?
            .int(552, 4)
            .path(560, phrases)?
            // Above about 1.0 it starts hearing damage that nobody said.
            .float(568, 1.0);
        let handle = unsafe { (engine.0.make_recognizer)(options.as_ptr()) };
        if handle.is_null() {
            return Err("The speech recognizer didn't start".into());
        }
        Ok(Self {
            engine: engine.clone(),
            handle,
        })
    }

    /// The tokens heard and when each began, in seconds. `names` adds phrases for this clip,
    /// separated by `/`.
    pub fn read(&self, clip: &[f32], names: &str) -> Result<Vec<(f64, String)>, Error> {
        let names = CString::new(names)?;
        let api = &self.engine.0;
        let mut tokens = vec![];
        // SAFETY: every object is made here, checked for null and destroyed once.
        unsafe {
            let stream = (api.make_stream)(self.handle, names.as_ptr());
            if stream.is_null() {
                return Err("The speech recognizer stopped".into());
            }
            (api.accept)(stream, RATE as i32, clip.as_ptr(), clip.len() as i32);
            (api.decode)(self.handle, stream);
            let result = (api.result)(stream);
            if let Some(heard) = result.as_ref() {
                if !heard.tokens_arr.is_null() && !heard.timestamps.is_null() {
                    for i in 0..heard.count.max(0) as usize {
                        let token = CStr::from_ptr(*heard.tokens_arr.add(i));
                        let at = f64::from(*heard.timestamps.add(i));
                        tokens.push((at, token.to_string_lossy().into_owned()));
                    }
                }
                (api.drop_result)(result);
            }
            (api.drop_stream)(stream);
        }
        Ok(tokens)
    }
}

impl Drop for Recognizer {
    fn drop(&mut self) {
        unsafe { (self.engine.0.drop_recognizer)(self.handle) }
    }
}

/// Keeps one person's voice in running audio and takes the others out.
pub(super) struct Filter {
    engine: Engine,
    handle: *const c_void,
}
// SAFETY: as for the recognizer.
unsafe impl Send for Filter {}

impl Filter {
    pub fn new(engine: &Engine, model: &Path) -> Result<Self, Error> {
        let options = Options::<8>::new()
            .int(8, 1)
            .text(16, "cpu")?
            .path(40, &model.join("voxlock_enroll.onnx"))?
            .path(48, &model.join("voxlock_chunk_int8.onnx"))?;
        let handle = unsafe { (engine.0.make_filter)(options.as_ptr()) };
        if handle.is_null() {
            return Err("The voice filter didn't start".into());
        }
        Ok(Self {
            engine: engine.clone(),
            handle,
        })
    }

    /// Start afresh with the voice in `sample`, which needs three seconds of talking.
    pub fn listen_for(&mut self, sample: &[f32]) -> bool {
        unsafe {
            (self.engine.0.set_voice)(
                self.handle,
                sample.as_ptr(),
                sample.len() as i32,
                RATE as i32,
            ) == 0
        }
    }

    pub fn run(&mut self, samples: &[f32], out: &mut Vec<f32>) {
        // SAFETY: the library owns the returned audio until it is dropped here.
        unsafe {
            let audio = (self.engine.0.run_filter)(
                self.handle,
                samples.as_ptr(),
                samples.len() as i32,
                RATE as i32,
            );
            if let Some(clean) = audio.as_ref() {
                if !clean.samples.is_null() && clean.n > 0 {
                    out.extend(std::slice::from_raw_parts(clean.samples, clean.n as usize));
                }
                (self.engine.0.drop_audio)(audio);
            }
        }
    }
}

impl Drop for Filter {
    fn drop(&mut self) {
        unsafe { (self.engine.0.drop_filter)(self.handle) }
    }
}

//! What the computer plays (the other people on a call), for call notes. Windows: WASAPI loopback
//! through cpal, from the default output device, following it when it changes (headphones plugged
//! in mid-call). macOS 14.2+: a Core Audio tap of everything the Mac plays. The webview gets
//! 16 kHz mono PCM and transcribes it on the device like dictation; nothing is written to disk and
//! nothing leaves the computer.

// Elsewhere (Linux) only the tests use the shared parts below.
#![cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]

use serde::Serialize;
use std::cell::UnsafeCell;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SystemAudioEvent {
    /// Base64 of 16-bit little-endian mono PCM at 16 kHz.
    Chunk { data: String },
    /// Recording stopped on its own (no output device any more).
    Error { message: String },
}

/// Whether this computer can record what it plays (Windows; macOS 14.2 and later).
#[tauri::command]
pub fn system_audio_supported() -> bool {
    imp::supported()
}

/// Starts recording (stopping one that runs); fails when it cannot start at all.
#[tauri::command]
pub async fn system_audio_start(events: Channel<SystemAudioEvent>) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        start(move |event| {
            let _ = events.send(event);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn system_audio_stop() {
    let _ = tokio::task::spawn_blocking(stop).await;
}

/// A call is being recorded: quitting the app would lose it.
pub fn recording() -> bool {
    running().lock().map(|r| r.is_some()).unwrap_or(false)
}

/// From the audio thread to the recording thread (Windows).
#[cfg(windows)]
enum Msg {
    Audio(Vec<f32>),
    Failed(String),
}

type Ready = mpsc::Sender<Result<(), String>>;

struct SessionControl {
    stopped: AtomicBool,
    done: (Mutex<bool>, Condvar),
}

impl SessionControl {
    fn new() -> Self {
        Self {
            stopped: AtomicBool::new(false),
            done: (Mutex::new(false), Condvar::new()),
        }
    }

    fn is_stopped(&self) -> bool {
        self.stopped.load(Ordering::Relaxed)
    }

    fn request_stop(&self) {
        self.stopped.store(true, Ordering::Relaxed);
    }

    fn mark_done(&self) {
        let (lock, cvar) = &self.done;
        if let Ok(mut done) = lock.lock() {
            *done = true;
            cvar.notify_all();
        }
    }

    fn wait_done(&self, timeout: Duration) {
        let (lock, cvar) = &self.done;
        if let Ok(done) = lock.lock() {
            let _ = cvar.wait_timeout_while(done, timeout, |d| !*d);
        }
    }
}

fn running() -> &'static Mutex<Option<Arc<SessionControl>>> {
    static RUNNING: OnceLock<Mutex<Option<Arc<SessionControl>>>> = OnceLock::new();
    RUNNING.get_or_init(|| Mutex::new(None))
}

fn clear_running(session: &Arc<SessionControl>) {
    session.request_stop();
    if let Ok(mut current) = running().lock() {
        if current.as_ref().is_some_and(|c| Arc::ptr_eq(c, session)) {
            *current = None;
        }
    }
}

/// Ensures `running()` is cleared and waiters are notified when the capture thread exits (after
/// `pump.flush()` has delivered the last buffered chunk).
struct RunningGuard(Arc<SessionControl>);

impl Drop for RunningGuard {
    fn drop(&mut self) {
        clear_running(&self.0);
        self.0.mark_done();
    }
}

fn start(send: impl Fn(SystemAudioEvent) + Send + 'static) -> Result<(), String> {
    if !imp::supported() {
        return Err("unsupported".into());
    }
    stop();
    let session = Arc::new(SessionControl::new());
    *running().lock().map_err(|_| "lock")? = Some(session.clone());
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let thread = session.clone();
    if let Err(e) = std::thread::Builder::new()
        .name("system-audio".into())
        .spawn(move || {
            let _guard = RunningGuard(thread.clone());
            imp::run(send, thread, ready_tx);
        })
    {
        clear_running(&session);
        session.mark_done();
        return Err(e.to_string());
    }
    let started = ready_rx
        .recv_timeout(Duration::from_secs(30))
        .map_err(|_| "system audio did not start".to_string())
        .and_then(|r| r);
    if started.is_err() {
        clear_running(&session);
    }
    started
}

fn stop() {
    let previous = running().lock().ok().and_then(|mut current| current.take());
    if let Some(session) = previous {
        session.request_stop();
        // Wait briefly for the capture thread to flush its final buffered chunk over IPC.
        session.wait_done(Duration::from_millis(500));
    }
}

/// Lock-free single-producer single-consumer ring buffer for real-time audio callbacks (macOS
/// CoreAudio `io_proc`). Power-of-two capacity lets the producer push mono samples with zero
/// locks and zero heap allocations; when full, overflow samples are dropped instead of blocking.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
struct AudioRing {
    buf: Box<[UnsafeCell<f32>]>,
    mask: usize,
    write: AtomicUsize,
    read: AtomicUsize,
}

// SAFETY: single producer (`push`) and single consumer (`drain`) synchronize via Acquire/Release
// on `write` and `read`, so no slot is accessed concurrently by both sides.
unsafe impl Sync for AudioRing {}
unsafe impl Send for AudioRing {}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
impl AudioRing {
    fn new(power_of_two: usize) -> Self {
        assert!(power_of_two.is_power_of_two() && power_of_two >= 2);
        let buf = (0..power_of_two)
            .map(|_| UnsafeCell::new(0.0))
            .collect::<Vec<_>>()
            .into_boxed_slice();
        Self {
            buf,
            mask: power_of_two - 1,
            write: AtomicUsize::new(0),
            read: AtomicUsize::new(0),
        }
    }

    #[inline]
    fn push(&self, sample: f32) -> bool {
        let w = self.write.load(Ordering::Relaxed);
        let r = self.read.load(Ordering::Acquire);
        if w.wrapping_sub(r) >= self.buf.len() {
            return false;
        }
        // SAFETY: slot `w` is exclusively owned by the producer until `write` is published.
        unsafe {
            *self.buf[w & self.mask].get() = sample;
        }
        self.write.store(w.wrapping_add(1), Ordering::Release);
        true
    }

    fn drain(&self, out: &mut Vec<f32>) -> usize {
        let r = self.read.load(Ordering::Relaxed);
        let w = self.write.load(Ordering::Acquire);
        let avail = w.wrapping_sub(r);
        if avail == 0 {
            return 0;
        }
        out.reserve(avail);
        for i in 0..avail {
            let idx = r.wrapping_add(i) & self.mask;
            // SAFETY: slots in `r..w` were published by the producer with Release ordering.
            let sample = unsafe { *self.buf[idx].get() };
            out.push(sample);
        }
        self.read.store(r.wrapping_add(avail), Ordering::Release);
        avail
    }
}

/// Zero crossings of the filter on each side: steep enough to keep 7 kHz and drop 8 kHz.
const ZEROS: f64 = 16.0;
/// Steps of the filter table per input sample (the rest is interpolated).
const STEPS: usize = 64;

/// Converts to a lower rate with a windowed-sinc low-pass (Blackman window), like `Resampler`
/// in the web app: what is above the new Nyquist is filtered out first, so it does not fold back
/// as hiss over "s" and "sh" the way plain averaging let it.
struct Downsampler {
    step: f64,
    half: usize,
    table: Vec<f32>,
    /// Input not consumed yet, with `half` samples of history before `pos`.
    buf: Vec<f32>,
    /// Position of the next output sample in `buf`, in input samples.
    pos: f64,
}

impl Downsampler {
    fn new(from: u32, to: u32) -> Self {
        let from = from.max(1);
        let to = to.max(1);
        // Downsampling filters at `(to / from) * 0.94`; upsampling (e.g. 8 kHz Bluetooth HFP →
        // 16 kHz) keeps up to `0.94` of the input Nyquist to suppress imaging while interpolating.
        let cutoff = if from > to {
            (to as f64 / from as f64) * 0.94
        } else {
            0.94
        };
        let half = if from == to {
            0
        } else {
            (ZEROS / cutoff).ceil() as usize
        };
        let table = (0..=half * STEPS)
            .map(|i| {
                let x = i as f64 / STEPS as f64;
                let sinc = if x == 0.0 {
                    1.0
                } else {
                    (std::f64::consts::PI * x * cutoff).sin() / (std::f64::consts::PI * x * cutoff)
                };
                let w = x / half.max(1) as f64;
                let blackman = 0.42
                    + 0.5 * (std::f64::consts::PI * w).cos()
                    + 0.08 * (2.0 * std::f64::consts::PI * w).cos();
                (cutoff * sinc * blackman) as f32
            })
            .collect();
        Self {
            step: from as f64 / to as f64,
            half,
            table,
            buf: vec![0.0; half],
            pos: half as f64,
        }
    }

    fn tap(&self, distance: f64) -> f32 {
        let at = distance.abs() * STEPS as f64;
        let i = at.floor() as usize;
        if i + 1 >= self.table.len() {
            return 0.0;
        }
        let f = (at - i as f64) as f32;
        self.table[i] * (1.0 - f) + self.table[i + 1] * f
    }

    fn push(&mut self, sample: f32, out: &mut Vec<f32>) {
        if self.half == 0 {
            out.push(sample);
            return;
        }
        self.buf.push(sample);
        while self.pos + (self.half as f64) < self.buf.len() as f64 {
            let center = self.pos.floor() as usize;
            let frac = self.pos - center as f64;
            let mut sum = 0.0;
            for k in 1..=2 * self.half {
                let index = center + k - self.half;
                sum += self.buf[index] * self.tap(k as f64 - self.half as f64 - frac);
            }
            out.push(sum);
            self.pos += self.step;
        }
        // Keep only the history the next outputs need.
        if self.buf.len() > 8192 {
            let keep = (self.pos.floor() as usize).saturating_sub(self.half);
            self.buf.drain(..keep);
            self.pos -= keep as f64;
        }
    }
}

/// 16-bit little-endian PCM, base64.
fn encode(samples: &[f32]) -> String {
    use base64::Engine;
    let mut bytes = Vec::with_capacity(samples.len() * 2);
    for s in samples {
        let v = (s.clamp(-1.0, 1.0) * 32767.0) as i16;
        bytes.extend_from_slice(&v.to_le_bytes());
    }
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

const RATE: u32 = 16_000;
/// A pause shorter than this is not a pause (the audio just arrived late).
const MIN_PAUSE: usize = RATE as usize / 2;
/// Longer pauses are cut to this: enough to trigger both VAD end-of-phrase (1 s) and Segmenter's
/// long-pause cut (+1.5 s = 2.5 s) without streaming minutes of silence.
const MAX_PAUSE: usize = RATE as usize * 3;
/// About 100 ms of audio per message to the webview.
const BATCH: usize = RATE as usize / 10;

/// Divisor for mixing multi-channel frames to mono without attenuating stereo voice on 5.1/7.1
/// output devices where 4-6 surround channels stay silent.
fn mix_divisor(active_channels: usize, channels: usize) -> f32 {
    if channels <= 2 {
        channels.max(1) as f32
    } else {
        active_channels.clamp(1, channels) as f32
    }
}

/// Tracks silence between audio arrivals so loopback pauses (up to `MAX_PAUSE`) are put back
/// without accumulating hardware crystal vs monotonic-clock drift over multi-hour calls.
struct Timeline {
    /// Silence samples already emitted during the current pause.
    padded: usize,
}

impl Timeline {
    fn new() -> Self {
        Self { padded: 0 }
    }

    /// Silence to emit for an idle gap of `gap` samples since the last audio arrived.
    fn pause_for(&mut self, gap: usize) -> usize {
        if gap < MIN_PAUSE {
            return 0;
        }
        let target = gap.min(MAX_PAUSE);
        let pad = target.saturating_sub(self.padded);
        self.padded += pad;
        pad
    }

    fn audio(&mut self) {
        self.padded = 0;
    }
}

/// Audio on its way to the webview: pauses put back, sent in batches.
struct Pump<F: Fn(SystemAudioEvent)> {
    send: F,
    last_audio: Instant,
    timeline: Timeline,
    batch: Vec<f32>,
}

impl<F: Fn(SystemAudioEvent)> Pump<F> {
    fn new(send: F) -> Self {
        Self {
            send,
            last_audio: Instant::now(),
            timeline: Timeline::new(),
            batch: Vec::with_capacity(BATCH * 2),
        }
    }

    fn elapsed_samples(&self) -> usize {
        (self.last_audio.elapsed().as_secs_f64() * f64::from(RATE)) as usize
    }

    /// Emits silence in `BATCH`-sized (100 ms) chunks so the webview VAD sees regular quiet frames.
    fn pad(&mut self, mut count: usize) {
        while count > 0 {
            let room = BATCH.saturating_sub(self.batch.len()).max(1);
            let take = count.min(room);
            self.batch.extend(std::iter::repeat_n(0.0, take));
            count -= take;
            if self.batch.len() >= BATCH {
                self.flush();
            }
        }
    }

    fn audio(&mut self, samples: &[f32]) {
        let gap = self.elapsed_samples().saturating_sub(samples.len());
        let pad = self.timeline.pause_for(gap);
        self.pad(pad);
        self.timeline.audio();
        self.last_audio = Instant::now();
        self.batch.extend_from_slice(samples);
        if self.batch.len() >= BATCH {
            self.flush();
        }
    }

    /// Nothing plays: let the pause be heard now, not when sound comes back.
    /// Avoids flushing tiny partial batches during normal inter-callback gaps (< `MIN_PAUSE`).
    fn idle(&mut self) {
        let elapsed = self.elapsed_samples();
        let pad = self.timeline.pause_for(elapsed);
        self.pad(pad);
        if pad > 0 || elapsed >= MIN_PAUSE {
            self.flush();
        }
    }

    fn flush(&mut self) {
        if !self.batch.is_empty() {
            (self.send)(SystemAudioEvent::Chunk {
                data: encode(&self.batch),
            });
            self.batch.clear();
        }
    }

    fn error(&mut self, message: String) {
        self.flush();
        (self.send)(SystemAudioEvent::Error { message });
    }
}

#[cfg(windows)]
mod imp {
    use super::{Downsampler, Msg, Pump, Ready, SessionControl, SystemAudioEvent, RATE};
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use cpal::{FromSample, SampleFormat, SizedSample};
    use std::sync::mpsc::{self, RecvTimeoutError, SyncSender};
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    pub fn supported() -> bool {
        true
    }

    struct Open {
        _stream: cpal::Stream,
        device: Option<cpal::DeviceId>,
    }

    fn default_id() -> Option<cpal::DeviceId> {
        cpal::default_host()
            .default_output_device()
            .and_then(|d| d.id().ok())
    }

    /// Records the default output device (an input stream on an output device is loopback).
    fn open(tx: SyncSender<Msg>) -> Result<Open, String> {
        let device = cpal::default_host()
            .default_output_device()
            .ok_or("no output device")?;
        let config = device.default_output_config().map_err(|e| e.to_string())?;
        let channels = usize::from(config.channels()).max(1);
        let rate = config.sample_rate();
        let stream_config = config.config();
        let stream = match config.sample_format() {
            SampleFormat::F32 => build::<f32>(&device, stream_config, channels, rate, tx),
            SampleFormat::I16 => build::<i16>(&device, stream_config, channels, rate, tx),
            SampleFormat::I32 => build::<i32>(&device, stream_config, channels, rate, tx),
            SampleFormat::U16 => build::<u16>(&device, stream_config, channels, rate, tx),
            other => return Err(format!("unsupported sample format {other}")),
        }?;
        stream.play().map_err(|e| e.to_string())?;
        Ok(Open {
            _stream: stream,
            device: device.id().ok(),
        })
    }

    fn build<T>(
        device: &cpal::Device,
        config: cpal::StreamConfig,
        channels: usize,
        rate: u32,
        tx: SyncSender<Msg>,
    ) -> Result<cpal::Stream, String>
    where
        T: SizedSample + Send + 'static,
        f32: FromSample<T>,
    {
        let mut down = Downsampler::new(rate, RATE);
        let failed = tx.clone();
        device
            .build_input_stream::<T, _, _>(
                config,
                move |data: &[T], _| {
                    let active = if channels <= 2 || channels > 16 {
                        channels
                    } else {
                        let mut seen = [false; 16];
                        for frame in data.chunks(channels) {
                            for (i, &s) in frame.iter().enumerate() {
                                if !seen[i] && s.to_sample::<f32>().abs() > 1e-5 {
                                    seen[i] = true;
                                }
                            }
                        }
                        seen[..channels].iter().filter(|&&b| b).count().max(1)
                    };
                    let divisor = super::mix_divisor(active, channels);
                    let mut out = Vec::with_capacity(data.len() / channels / 2 + 1);
                    for frame in data.chunks(channels) {
                        let sum: f32 = frame.iter().map(|&s| s.to_sample::<f32>()).sum();
                        down.push((sum / divisor).clamp(-1.0, 1.0), &mut out);
                    }
                    if !out.is_empty() {
                        // Full queue: the webview is far behind; dropping beats blocking audio.
                        let _ = tx.try_send(Msg::Audio(out));
                    }
                },
                move |err| {
                    let _ = failed.try_send(Msg::Failed(err.to_string()));
                },
                None,
            )
            .map_err(|e| e.to_string())
    }

    pub fn run(send: impl Fn(SystemAudioEvent), session: Arc<SessionControl>, ready: Ready) {
        let (tx, rx) = mpsc::sync_channel::<Msg>(512);
        let mut current = match open(tx.clone()) {
            Ok(open) => {
                let _ = ready.send(Ok(()));
                open
            }
            Err(e) => {
                let _ = ready.send(Err(e));
                return;
            }
        };
        let mut pump = Pump::new(send);
        let mut checked = Instant::now();

        while !session.is_stopped() {
            let mut failure = None;
            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok(Msg::Audio(samples)) => pump.audio(&samples),
                Ok(Msg::Failed(message)) => failure = Some(message),
                Err(RecvTimeoutError::Timeout) => pump.idle(),
                Err(RecvTimeoutError::Disconnected) => break,
            }
            // Sound moved to another device (headphones): follow the default output.
            if failure.is_none() && checked.elapsed() > Duration::from_secs(2) {
                checked = Instant::now();
                if default_id() != current.device {
                    failure = Some("output device changed".into());
                }
            }
            if let Some(message) = failure {
                pump.flush();
                drop(current);
                match reopen(&tx, &session) {
                    Some(open) => current = open,
                    None => {
                        if !session.is_stopped() {
                            super::clear_running(&session);
                            pump.error(message);
                        }
                        return;
                    }
                }
            }
        }
        pump.flush();
    }

    /// Up to 15 s of retries: Bluetooth headsets and USB docks often take several seconds to rebind.
    fn reopen(tx: &SyncSender<Msg>, session: &SessionControl) -> Option<Open> {
        for _ in 0..30 {
            if session.is_stopped() {
                return None;
            }
            if let Ok(open) = open(tx.clone()) {
                return Some(open);
            }
            std::thread::sleep(Duration::from_millis(500));
        }
        None
    }
}

/// macOS: a private Core Audio tap of everything the Mac plays (whatever the output device),
/// read through a private aggregate device. The tap API arrived in macOS 14.2, so it is looked up
/// when needed rather than linked: the app still starts on older versions, which get "unsupported".
#[cfg(target_os = "macos")]
mod imp {
    use super::{AudioRing, Downsampler, Pump, Ready, SessionControl, SystemAudioEvent, RATE};
    use objc2::msg_send;
    use objc2::rc::{autoreleasepool, Allocated, Retained};
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_foundation::{NSArray, NSMutableDictionary, NSNumber, NSString};
    use std::ffi::{c_char, c_void, CStr};
    use std::sync::atomic::Ordering;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    /// ~1.36 s of mono audio at 48 kHz: plenty of lock-free headroom between CoreAudio's RT
    /// `io_proc` and the normal worker thread that resamples and forwards to the webview.
    const RING_CAPACITY: usize = 65_536;

    type OsStatus = i32;
    type ObjectId = u32;

    #[repr(C)]
    struct PropertyAddress {
        selector: u32,
        scope: u32,
        element: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct StreamDescription {
        sample_rate: f64,
        format_id: u32,
        format_flags: u32,
        bytes_per_packet: u32,
        frames_per_packet: u32,
        bytes_per_frame: u32,
        channels_per_frame: u32,
        bits_per_channel: u32,
        reserved: u32,
    }

    #[repr(C)]
    struct AudioBuffer {
        channels: u32,
        bytes: u32,
        data: *mut c_void,
    }

    #[repr(C)]
    struct AudioBufferList {
        count: u32,
        buffers: [AudioBuffer; 1],
    }

    type IoProc = unsafe extern "C" fn(
        ObjectId,
        *const c_void,
        *const AudioBufferList,
        *const c_void,
        *mut AudioBufferList,
        *const c_void,
        *mut c_void,
    ) -> OsStatus;

    #[link(name = "CoreAudio", kind = "framework")]
    extern "C" {
        fn AudioObjectGetPropertyData(
            id: ObjectId,
            address: *const PropertyAddress,
            qualifier_size: u32,
            qualifier: *const c_void,
            size: *mut u32,
            data: *mut c_void,
        ) -> OsStatus;
        fn AudioHardwareCreateAggregateDevice(
            description: *const c_void,
            device: *mut ObjectId,
        ) -> OsStatus;
        fn AudioHardwareDestroyAggregateDevice(device: ObjectId) -> OsStatus;
        fn AudioDeviceCreateIOProcID(
            device: ObjectId,
            proc_: IoProc,
            client: *mut c_void,
            proc_id: *mut *mut c_void,
        ) -> OsStatus;
        fn AudioDeviceDestroyIOProcID(device: ObjectId, proc_id: *mut c_void) -> OsStatus;
        fn AudioDeviceStart(device: ObjectId, proc_id: *mut c_void) -> OsStatus;
        fn AudioDeviceStop(device: ObjectId, proc_id: *mut c_void) -> OsStatus;
    }

    extern "C" {
        fn dlopen(path: *const c_char, mode: i32) -> *mut c_void;
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    }
    const RTLD_LAZY: i32 = 1;
    const RTLD_DEFAULT: *mut c_void = -2isize as *mut c_void;

    type CreateTap = unsafe extern "C" fn(*mut AnyObject, *mut ObjectId) -> OsStatus;
    type DestroyTap = unsafe extern "C" fn(ObjectId) -> OsStatus;

    const fn fourcc(code: &[u8; 4]) -> u32 {
        u32::from_be_bytes(*code)
    }
    const SYSTEM_OBJECT: ObjectId = 1;
    const SCOPE_GLOBAL: u32 = fourcc(b"glob");
    const DEFAULT_OUTPUT_DEVICE: u32 = fourcc(b"dOut");
    const DEVICE_IS_ALIVE: u32 = fourcc(b"livn");
    const TAP_FORMAT: u32 = fourcc(b"tfmt");
    const TRANSLATE_PID_TO_PROCESS: u32 = fourcc(b"ppid");
    const FORMAT_LINEAR_PCM: u32 = fourcc(b"lpcm");
    const FLAG_FLOAT: u32 = 1;
    const FLAG_NON_INTERLEAVED: u32 = 1 << 5;
    /// `CATapMuteBehavior.unmuted`: keep tapped audio audible through speakers/headphones.
    const TAP_UNMUTED: isize = 0;

    struct TapApi {
        create: CreateTap,
        destroy: DestroyTap,
    }

    fn tap_api() -> Option<TapApi> {
        // Ensure CoreAudio is loaded into the dynamic linker and ObjC runtime before querying
        // CATapDescription or process-tap symbols (guards against lazy loading on newer macOS).
        let framework = unsafe {
            dlopen(
                c"/System/Library/Frameworks/CoreAudio.framework/CoreAudio".as_ptr(),
                RTLD_LAZY,
            )
        };
        AnyClass::get(c"CATapDescription")?;
        let find = |name: &CStr| unsafe {
            let sym = dlsym(RTLD_DEFAULT, name.as_ptr());
            if !sym.is_null() {
                sym
            } else if !framework.is_null() {
                dlsym(framework, name.as_ptr())
            } else {
                std::ptr::null_mut()
            }
        };
        let create = find(c"AudioHardwareCreateProcessTap");
        let destroy = find(c"AudioHardwareDestroyProcessTap");
        if create.is_null() || destroy.is_null() {
            return None;
        }
        // SAFETY: the symbols are CoreAudio's functions with these signatures (macOS 14.2+).
        unsafe {
            Some(TapApi {
                create: std::mem::transmute::<*mut c_void, CreateTap>(create),
                destroy: std::mem::transmute::<*mut c_void, DestroyTap>(destroy),
            })
        }
    }

    pub fn supported() -> bool {
        tap_api().is_some()
    }

    fn check(status: OsStatus, what: &str) -> Result<(), String> {
        if status == 0 {
            Ok(())
        } else {
            Err(format!("{what} failed ({status})"))
        }
    }

    fn default_output_device() -> Option<ObjectId> {
        let address = PropertyAddress {
            selector: DEFAULT_OUTPUT_DEVICE,
            scope: SCOPE_GLOBAL,
            element: 0,
        };
        let mut device: ObjectId = 0;
        let mut size = std::mem::size_of::<ObjectId>() as u32;
        let status = unsafe {
            AudioObjectGetPropertyData(
                SYSTEM_OBJECT,
                &address,
                0,
                std::ptr::null(),
                &mut size,
                std::ptr::addr_of_mut!(device).cast(),
            )
        };
        (status == 0 && device != 0).then_some(device)
    }

    fn device_is_alive(device: ObjectId) -> Option<bool> {
        let address = PropertyAddress {
            selector: DEVICE_IS_ALIVE,
            scope: SCOPE_GLOBAL,
            element: 0,
        };
        let mut alive: u32 = 0;
        let mut size = std::mem::size_of::<u32>() as u32;
        let status = unsafe {
            AudioObjectGetPropertyData(
                device,
                &address,
                0,
                std::ptr::null(),
                &mut size,
                std::ptr::addr_of_mut!(alive).cast(),
            )
        };
        (status == 0).then_some(alive != 0)
    }

    fn read_tap_sample_rate(tap: ObjectId) -> Option<u32> {
        let mut format = StreamDescription::default();
        let address = PropertyAddress {
            selector: TAP_FORMAT,
            scope: SCOPE_GLOBAL,
            element: 0,
        };
        let mut size = std::mem::size_of::<StreamDescription>() as u32;
        let status = unsafe {
            AudioObjectGetPropertyData(
                tap,
                &address,
                0,
                std::ptr::null(),
                &mut size,
                std::ptr::addr_of_mut!(format).cast(),
            )
        };
        if status != 0 {
            return None;
        }
        Some(if (8_000.0..=384_000.0).contains(&format.sample_rate) {
            format.sample_rate.round() as u32
        } else {
            48_000
        })
    }

    /// What the real-time audio callback needs; boxed so its address stays put for Core Audio.
    struct Context {
        ring: Arc<AudioRing>,
        channels: usize,
        interleaved: bool,
    }

    /// Real-time Core Audio I/O callback: lock-free and allocation-free so `coreaudiod` never
    /// isolates or drops the tap due to mutex contention or heap allocations on the RT thread.
    unsafe extern "C" fn io_proc(
        _device: ObjectId,
        _now: *const c_void,
        input: *const AudioBufferList,
        _input_time: *const c_void,
        _output: *mut AudioBufferList,
        _output_time: *const c_void,
        client: *mut c_void,
    ) -> OsStatus {
        if input.is_null() || client.is_null() {
            return 0;
        }
        let ctx = &*(client as *const Context);
        let count = ((*input).count as usize).min(16);
        if count == 0 {
            return 0;
        }
        let first = std::ptr::addr_of!((*input).buffers) as *const AudioBuffer;
        let mut buffers: [&[f32]; 16] = [&[]; 16];
        for (i, slot) in buffers.iter_mut().enumerate().take(count) {
            let b = &*first.add(i);
            if !b.data.is_null() {
                *slot = std::slice::from_raw_parts(b.data as *const f32, b.bytes as usize / 4);
            }
        }
        let active_buffers = &buffers[..count];
        if ctx.interleaved {
            let channels = ctx.channels.max(1);
            for buffer in active_buffers {
                for frame in buffer.chunks(channels) {
                    let sum: f32 = frame.iter().copied().sum();
                    let _ = ctx.ring.push((sum / frame.len() as f32).clamp(-1.0, 1.0));
                }
            }
        } else {
            let mut non_empty: [&[f32]; 16] = [&[]; 16];
            let mut n = 0;
            for &b in active_buffers {
                if !b.is_empty() {
                    non_empty[n] = b;
                    n += 1;
                }
            }
            let valid = &non_empty[..n];
            if let Some(frames) = valid.iter().map(|b| b.len()).min() {
                let divisor = valid.len().max(1) as f32;
                for i in 0..frames {
                    let sum: f32 = valid.iter().map(|b| b[i]).sum();
                    let _ = ctx.ring.push((sum / divisor).clamp(-1.0, 1.0));
                }
            }
        }
        0
    }

    /// The tap, the aggregate device reading it, and its IO proc; torn down in reverse on drop.
    struct Capture {
        api: TapApi,
        tap: ObjectId,
        device: ObjectId,
        proc_id: *mut c_void,
        context: Option<Box<Context>>,
        ring: Arc<AudioRing>,
        sample_rate: u32,
        output_device: Option<ObjectId>,
    }

    impl Drop for Capture {
        fn drop(&mut self) {
            unsafe {
                if !self.proc_id.is_null() {
                    AudioDeviceStop(self.device, self.proc_id);
                    AudioDeviceDestroyIOProcID(self.device, self.proc_id);
                }
                if self.device != 0 {
                    AudioHardwareDestroyAggregateDevice(self.device);
                }
                (self.api.destroy)(self.tap);
            }
        }
    }

    unsafe fn current_process_object() -> Option<ObjectId> {
        let address = PropertyAddress {
            selector: TRANSLATE_PID_TO_PROCESS,
            scope: SCOPE_GLOBAL,
            element: 0,
        };
        let pid: i32 = std::process::id() as i32;
        let mut proc_obj: ObjectId = 0;
        let mut size = std::mem::size_of::<ObjectId>() as u32;
        let status = AudioObjectGetPropertyData(
            SYSTEM_OBJECT,
            &address,
            std::mem::size_of::<i32>() as u32,
            std::ptr::addr_of!(pid).cast(),
            &mut size,
            std::ptr::addr_of_mut!(proc_obj).cast(),
        );
        (status == 0 && proc_obj != 0).then_some(proc_obj)
    }

    fn open() -> Result<Capture, String> {
        let api = tap_api().ok_or("unsupported")?;
        let output_device = default_output_device();
        autoreleasepool(|_| unsafe {
            // Everything the Mac plays, mixed to stereo, excluding Fixnote itself when registered
            // with CoreAudio so our own silent WebView AudioContext cannot interact with the tap.
            let class = AnyClass::get(c"CATapDescription").ok_or("unsupported")?;
            let excluded = match current_process_object() {
                Some(proc_obj) => NSArray::from_retained_slice(&[NSNumber::new_u32(proc_obj)]),
                None => NSArray::<NSNumber>::new(),
            };
            let description: Allocated<AnyObject> = msg_send![class, alloc];
            let description: Option<Retained<AnyObject>> =
                msg_send![description, initStereoGlobalTapButExcludeProcesses: &*excluded];
            let description = description.ok_or("tap description")?;
            let _: () = msg_send![&*description, setPrivate: true];
            let _: () = msg_send![&*description, setMuteBehavior: TAP_UNMUTED];
            let name = NSString::from_str("Fixnote call");
            let _: () = msg_send![&*description, setName: &*name];

            let mut tap: ObjectId = 0;
            check(
                (api.create)(Retained::as_ptr(&description) as *mut AnyObject, &mut tap),
                "creating the tap",
            )?;
            let ring = Arc::new(AudioRing::new(RING_CAPACITY));
            let mut capture = Capture {
                api,
                tap,
                device: 0,
                proc_id: std::ptr::null_mut(),
                context: None,
                ring: ring.clone(),
                sample_rate: 48_000,
                output_device,
            };

            let uuid: Retained<AnyObject> = msg_send![&*description, UUID];
            let tap_uid: Retained<NSString> = msg_send![&*uuid, UUIDString];

            let mut format = StreamDescription::default();
            let address = PropertyAddress {
                selector: TAP_FORMAT,
                scope: SCOPE_GLOBAL,
                element: 0,
            };
            // Retry briefly: coreaudiod can take a few ms after creating a tap before its format
            // property becomes readable (known publication race on macOS 15+).
            let mut format_status = 0;
            for attempt in 0..6 {
                let mut size = std::mem::size_of::<StreamDescription>() as u32;
                format_status = AudioObjectGetPropertyData(
                    tap,
                    &address,
                    0,
                    std::ptr::null(),
                    &mut size,
                    std::ptr::addr_of_mut!(format).cast(),
                );
                if format_status == 0 {
                    break;
                }
                if attempt < 5 {
                    std::thread::sleep(Duration::from_millis(25));
                }
            }
            check(format_status, "reading the tap format")?;
            if format.format_id != FORMAT_LINEAR_PCM
                || format.format_flags & FLAG_FLOAT == 0
                || format.bits_per_channel != 32
            {
                return Err("unsupported tap format".into());
            }
            let sample_rate = if format.sample_rate >= 8_000.0 && format.sample_rate <= 384_000.0 {
                format.sample_rate.round() as u32
            } else {
                48_000
            };
            capture.sample_rate = sample_rate;
            let context = capture.context.insert(Box::new(Context {
                ring,
                channels: format.channels_per_frame as usize,
                interleaved: format.format_flags & FLAG_NON_INTERLEAVED == 0,
            }));
            let client = std::ptr::addr_of!(**context) as *mut c_void;

            // A private aggregate device that reads the tap and nothing else.
            let sub_tap = NSMutableDictionary::<NSString, AnyObject>::new();
            set(&sub_tap, "uid", &*tap_uid);
            set(&sub_tap, "drift", &*NSNumber::new_bool(true));
            let taps = NSArray::from_retained_slice(&[sub_tap]);
            let properties = NSMutableDictionary::<NSString, AnyObject>::new();
            set(&properties, "name", &*NSString::from_str("Fixnote call"));
            // Unique per recording: the last one may still be closing.
            static COUNT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
            let n = COUNT.fetch_add(1, Ordering::Relaxed);
            let uid = format!("space.fixnote.call.{}.{n}", std::process::id());
            set(&properties, "uid", &*NSString::from_str(&uid));
            set(&properties, "private", &*NSNumber::new_bool(true));
            set(&properties, "taps", &*taps);
            set(&properties, "tapautostart", &*NSNumber::new_bool(true));
            check(
                AudioHardwareCreateAggregateDevice(
                    Retained::as_ptr(&properties) as *const c_void,
                    &mut capture.device,
                ),
                "creating the aggregate device",
            )?;

            check(
                AudioDeviceCreateIOProcID(capture.device, io_proc, client, &mut capture.proc_id),
                "reading the aggregate device",
            )?;
            check(
                AudioDeviceStart(capture.device, capture.proc_id),
                "starting the aggregate device",
            )?;
            Ok(capture)
        })
    }

    /// `dict[key] = value` for Foundation objects.
    unsafe fn set<T: objc2::Message>(
        dict: &NSMutableDictionary<NSString, AnyObject>,
        key: &str,
        value: &T,
    ) {
        let key = NSString::from_str(key);
        let _: () = msg_send![dict, setObject: value, forKey: &*key];
    }

    /// Up to 15 s of retries when the output route/sample rate changes (AirPods, Bluetooth HFP).
    fn reopen(session: &SessionControl) -> Option<Capture> {
        for _ in 0..30 {
            if session.is_stopped() {
                return None;
            }
            if let Ok(capture) = open() {
                return Some(capture);
            }
            std::thread::sleep(Duration::from_millis(500));
        }
        None
    }

    pub fn run(send: impl Fn(SystemAudioEvent), session: Arc<SessionControl>, ready: Ready) {
        let mut capture = match open() {
            Ok(capture) => {
                let _ = ready.send(Ok(()));
                Some(capture)
            }
            Err(e) => {
                let _ = ready.send(Err(e));
                return;
            }
        };
        let initial_rate = capture.as_ref().map(|c| c.sample_rate).unwrap_or(48_000);
        let mut down = Downsampler::new(initial_rate, RATE);
        let mut pump = Pump::new(send);
        let mut raw = Vec::with_capacity(4096);
        let mut out = Vec::with_capacity(2048);
        let mut checked = Instant::now();

        while !session.is_stopped() {
            let drained = if let Some(cap) = capture.as_ref() {
                raw.clear();
                cap.ring.drain(&mut raw)
            } else {
                0
            };
            if drained > 0 {
                out.clear();
                for &sample in &raw {
                    down.push(sample, &mut out);
                }
                if !out.is_empty() {
                    pump.audio(&out);
                }
            } else {
                std::thread::sleep(Duration::from_millis(15));
                pump.idle();
            }

            // Follow default output device, tap invalidation, or sample-rate changes (Bluetooth
            // HFP/A2DP, AirPods, USB docks, coreaudiod restarts) by rebuilding the tap.
            if checked.elapsed() > Duration::from_secs(2) {
                checked = Instant::now();
                let needs_reopen = capture.as_ref().is_some_and(|cap| {
                    default_output_device() != cap.output_device
                        || read_tap_sample_rate(cap.tap) != Some(cap.sample_rate)
                        || device_is_alive(cap.device) == Some(false)
                });
                if needs_reopen {
                    pump.flush();
                    capture = None;
                    match reopen(&session) {
                        Some(next) => {
                            down = Downsampler::new(next.sample_rate, RATE);
                            capture = Some(next);
                        }
                        None => {
                            if !session.is_stopped() {
                                super::clear_running(&session);
                                pump.error("output device changed".into());
                            }
                            return;
                        }
                    }
                }
            }
        }

        // Stop CoreAudio first, then drain any final samples pushed before AudioDeviceStop returned.
        let ring = capture.as_ref().map(|c| c.ring.clone());
        drop(capture);
        if let Some(ring) = ring {
            raw.clear();
            if ring.drain(&mut raw) > 0 {
                out.clear();
                for &sample in &raw {
                    down.push(sample, &mut out);
                }
                if !out.is_empty() {
                    pump.audio(&out);
                }
            }
        }
        pump.flush();
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod imp {
    use super::{Ready, SessionControl, SystemAudioEvent};
    use std::sync::Arc;

    pub fn supported() -> bool {
        false
    }

    pub fn run(_send: impl Fn(SystemAudioEvent), _session: Arc<SessionControl>, ready: Ready) {
        let _ = ready.send(Err("unsupported".into()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(hz: f64, rate: u32, seconds: u32) -> impl Iterator<Item = f32> {
        (0..rate * seconds)
            .map(move |i| (2.0 * std::f64::consts::PI * hz * i as f64 / rate as f64).sin() as f32)
    }

    fn rms(x: &[f32]) -> f32 {
        (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt()
    }

    #[test]
    fn downsamples_48k_to_16k() {
        let mut d = Downsampler::new(48_000, 16_000);
        let mut out = Vec::new();
        for _ in 0..48_000 {
            d.push(0.5, &mut out);
        }
        // A few samples wait for the filter's look-ahead.
        assert!((15_950..=16_000).contains(&out.len()));
        assert!(out[100..].iter().all(|v| (v - 0.5).abs() < 1e-3));
        // Speech passes, what 16 kHz cannot hold is filtered out instead of folding back.
        let mut d = Downsampler::new(48_000, 16_000);
        let mut low = Vec::new();
        tone(1000.0, 48_000, 1).for_each(|s| d.push(s, &mut low));
        assert!((rms(&low[200..]) - std::f32::consts::FRAC_1_SQRT_2).abs() < 0.02);
        let mut d = Downsampler::new(48_000, 16_000);
        let mut high = Vec::new();
        tone(12_000.0, 48_000, 1).for_each(|s| d.push(s, &mut high));
        assert!(rms(&high[200..]) < 0.01);
    }

    #[test]
    fn downsamples_44_1k() {
        let mut d = Downsampler::new(44_100, 16_000);
        let mut out = Vec::new();
        tone(1000.0, 44_100, 2).for_each(|s| d.push(s, &mut out));
        assert!((31_950..=32_000).contains(&out.len()));
        assert!((rms(&out[200..]) - std::f32::consts::FRAC_1_SQRT_2).abs() < 0.02);
        // The same rate passes through.
        let mut same = Downsampler::new(16_000, 16_000);
        let mut out = Vec::new();
        same.push(0.25, &mut out);
        assert_eq!(out, vec![0.25]);
    }

    #[test]
    fn upsamples_8k_bluetooth_hfp_to_16k() {
        let mut d = Downsampler::new(8_000, 16_000);
        let mut dc = Vec::new();
        for _ in 0..8_000 {
            d.push(0.5, &mut dc);
        }
        assert!((15_900..=16_000).contains(&dc.len()));
        assert!(dc[100..].iter().all(|v| (v - 0.5).abs() < 1e-3));

        let mut d = Downsampler::new(8_000, 16_000);
        let mut out = Vec::new();
        tone(1000.0, 8_000, 1).for_each(|s| d.push(s, &mut out));
        assert!((15_900..=16_000).contains(&out.len()));
        assert!((rms(&out[200..]) - std::f32::consts::FRAC_1_SQRT_2).abs() < 0.02);
    }

    #[test]
    fn puts_pauses_back_up_to_three_seconds() {
        let mut t = Timeline::new();
        t.audio();
        // Audio arrives on time: no pause.
        assert_eq!(t.pause_for(100), 0);
        // 500 ms idle: emits 500 ms.
        assert_eq!(t.pause_for(MIN_PAUSE), MIN_PAUSE);
        // Five seconds of silence: emits the rest up to MAX_PAUSE (3 s total).
        assert_eq!(t.pause_for(RATE as usize * 5), MAX_PAUSE - MIN_PAUSE);
        // The same pause goes on: nothing more is added.
        assert_eq!(t.pause_for(RATE as usize * 7), 0);
        t.audio();
        // A new pause after new audio can be padded again.
        assert_eq!(t.pause_for(RATE as usize * 5), MAX_PAUSE);
    }

    #[test]
    fn audio_ring_transfers_samples_and_wraps() {
        let ring = AudioRing::new(8);
        let mut out = Vec::new();
        assert_eq!(ring.drain(&mut out), 0);
        for i in 0..8 {
            assert!(ring.push(i as f32));
        }
        // Full ring drops overflow instead of overwriting unread data.
        assert!(!ring.push(99.0));
        assert_eq!(ring.drain(&mut out), 8);
        assert_eq!(out, vec![0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0]);
        // Wraps around cleanly across index boundaries.
        out.clear();
        for i in 10..15 {
            assert!(ring.push(i as f32));
        }
        assert_eq!(ring.drain(&mut out), 5);
        assert_eq!(out, vec![10.0, 11.0, 12.0, 13.0, 14.0]);
    }

    #[test]
    fn mix_divisor_keeps_stereo_volume_on_surround_devices() {
        assert_eq!(mix_divisor(1, 1), 1.0);
        assert_eq!(mix_divisor(1, 2), 2.0);
        assert_eq!(mix_divisor(2, 2), 2.0);
        assert_eq!(mix_divisor(2, 8), 2.0);
        assert_eq!(mix_divisor(6, 6), 6.0);
        assert_eq!(mix_divisor(0, 8), 1.0);
    }

    #[test]
    fn encodes_16_bit_pcm() {
        use base64::Engine;
        let data = encode(&[0.0, 1.0, -1.0, 2.0]);
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data)
            .unwrap();
        assert_eq!(bytes, [0, 0, 0xff, 0x7f, 0x01, 0x80, 0xff, 0x7f]);
    }

    #[test]
    fn pump_batches_and_puts_back_pauses() {
        let sent = std::cell::RefCell::new(Vec::<String>::new());
        let mut pump = Pump::new(|e| {
            if let SystemAudioEvent::Chunk { data } = e {
                sent.borrow_mut().push(data);
            }
        });
        pump.audio(&[0.1; 800]);
        assert!(sent.borrow().is_empty());
        // Brief inter-callback idle (< MIN_PAUSE) must not flush a tiny partial batch.
        pump.idle();
        assert!(sent.borrow().is_empty());
        pump.audio(&[0.1; 800]);
        assert_eq!(sent.borrow().len(), 1);
        pump.pad(BATCH * 3);
        assert_eq!(sent.borrow().len(), 4);
        pump.flush();
        assert_eq!(sent.borrow().len(), 4);
    }

    #[test]
    fn running_guard_clears_only_its_own_session() {
        let first = Arc::new(SessionControl::new());
        *running().lock().unwrap() = Some(first.clone());
        assert!(recording());
        {
            let _guard = RunningGuard(first.clone());
        }
        assert!(first.is_stopped());
        assert!(!recording());

        // A superseded session's guard must not clear a newer session.
        let old = Arc::new(SessionControl::new());
        let newer = Arc::new(SessionControl::new());
        *running().lock().unwrap() = Some(newer.clone());
        {
            let _guard = RunningGuard(old.clone());
        }
        assert!(recording());
        clear_running(&newer);
        assert!(!recording());
    }
}

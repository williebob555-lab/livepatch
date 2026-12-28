//! What the window and the terminal command share: talking to the core, and the
//! patch that they try it with. It goes when LivePatch has its interface.

use lp_protocol::*;
use serde_json::{Value, json};
use std::os::unix::net::UnixStream;
use std::process::Command as Program;
use std::thread::sleep;
use std::time::Duration;

const SERVICE: &str = "livepatch-core.service";

/// Blocks of the patch.
const SOURCE: &str = "test-in";
const MICROPHONE: &str = "test-mic";
const APPS: &str = "test-app";
pub const COMPRESSOR: &str = "test-comp";
pub const DESK: &str = "test-desk";
const SINK: &str = "test-out";
/// Cables of the patch.
pub const MIC: &str = "mic";
pub const MUSIC_IN: &str = "app";
const SQUEEZED: &str = "comp";
pub const MUSIC_OUT: &str = "out";
/// Parameters of the desk.
pub const VOLUME: &str = "mix.main/level";
pub const MUTE: &str = "strip.music/mute";

pub type Done<T = ()> = Result<T, String>;

pub fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

pub struct Core(UnixStream);

impl Core {
    pub fn connect() -> Done<(Self, Value)> {
        let path = wire::socket().ok_or("XDG_RUNTIME_DIR is not set. Run this as yourself, without sudo.")?;
        let stream = UnixStream::connect(path).map_err(|_| "LivePatch is not running.")?;
        // It answers at once, or something is wrong with it.
        stream.set_read_timeout(Some(Duration::from_secs(3))).map_err(text)?;
        let mut core = Self(stream);
        let welcome = core.hello()?;
        Ok((core, welcome))
    }

    /// Everything as it is now.
    pub fn hello(&mut self) -> Done<Value> {
        self.ask(Command::Hello { protocol: PROTOCOL })
    }

    fn send(&mut self, command: Command) -> Done {
        let request = serde_json::to_vec(&Request { id: 1, command }).map_err(text)?;
        wire::write(&mut self.0, wire::JSON, &request).map_err(text)
    }

    /// The answer, or the message of the problem.
    pub fn ask(&mut self, command: Command) -> Done<Value> {
        self.send(command)?;
        loop {
            let (kind, content) = self.read()?;
            let message: Value = if kind == wire::JSON { serde_json::from_slice(&content).map_err(text)? } else { continue };
            if let Some(error) = message.get("error") {
                return Err(error["message"].as_str().unwrap_or("The core refused this.").into());
            }
            if let Some(answer) = message.get("ok") {
                return Ok(answer.clone());
            }
        }
    }

    pub fn turn(&mut self, block: &str, param: &str, value: f64) -> Done {
        let edit = Edit::SetParam { id: block.into(), param: param.into(), value: Some(value) };
        self.ask(Command::Edit { edits: vec![edit] }).map(|_| ())
    }

    /// The load, then the numbers in the order of the layout.
    pub fn levels(&mut self) -> Done<Vec<f32>> {
        self.send(Command::Levels)?;
        loop {
            if let (wire::LEVELS, content) = self.read()? {
                let numbers = content[4..].as_chunks::<4>().0;
                return Ok(numbers.iter().map(|b| f32::from_le_bytes(*b)).collect());
            }
        }
    }

    fn read(&mut self) -> Done<(u8, Vec<u8>)> {
        let gone = || std::io::Error::from(std::io::ErrorKind::UnexpectedEof);
        wire::read(&mut self.0).and_then(|f| f.ok_or_else(gone)).map_err(|_| "LivePatch's core has ended.".into())
    }
}

fn systemctl(what: &str) -> Done {
    let ended = Program::new("systemctl").args(["--user", what, SERVICE]).status().map_err(text)?;
    if ended.success() { Ok(()) } else { Err(format!("systemctl could not {what} the core.")) }
}

/// Whether the core that runs is one from before an update.
fn is_outdated() -> bool {
    let show = ["--user", "show", "--property=MainPID", "--value", SERVICE];
    let Ok(shown) = Program::new("systemctl").args(show).output() else { return false };
    let id = String::from_utf8_lossy(&shown.stdout).trim().to_string();
    // Linux says so of a program whose file has been replaced.
    std::fs::read_link(format!("/proc/{id}/exe")).is_ok_and(|file| file.to_string_lossy().ends_with(" (deleted)"))
}

pub fn connect_or_start() -> Done<(Core, Value)> {
    if is_outdated() {
        turn_off()?;
    }
    if let Ok(there) = Core::connect() {
        return Ok(there);
    }
    systemctl("start")?;
    let connected = (0..50).find_map(|_| {
        sleep(Duration::from_millis(100));
        Core::connect().ok()
    });
    connected.ok_or_else(|| "The core does not answer. See: journalctl --user -u livepatch-core".into())
}

/// Its devices go, and all audio is as it was before.
pub fn turn_off() -> Done {
    if let Ok((mut core, _)) = Core::connect() {
        core.ask(Command::Quit)?;
    }
    // Also when it hangs, or is just being restarted.
    systemctl("stop")
}

/// The hardware at both ends. Channels count from 1.
#[derive(Debug, Clone, PartialEq)]
pub struct Ends {
    pub source: String,
    pub input: u32,
    pub sink: String,
    pub output: u32,
}

/// Whether there is nothing in the patch that somebody else has put there.
pub fn is_ours(welcome: &Value) -> bool {
    let ours = [SOURCE, MICROPHONE, APPS, COMPRESSOR, DESK, SINK];
    let blocks = welcome["patch"]["blocks"].as_object();
    blocks.is_none_or(|blocks| blocks.keys().all(|id| ours.contains(&id.as_str())))
}

/// Whether it is the patch that [`load`] makes, and not an older one.
pub fn is_complete(welcome: &Value) -> bool {
    [COMPRESSOR, DESK, SINK].iter().all(|id| welcome["patch"]["blocks"].get(id).is_some())
}

/// Which hardware the patch uses, if it has any.
pub fn ends(welcome: &Value) -> Option<Ends> {
    let of = |id: &str| {
        let config = &welcome["patch"]["blocks"][id]["config"];
        Some((config["device"].as_str()?.to_string(), config["channels"][0].as_u64()? as u32))
    };
    let ((source, input), (sink, output)) = (of(SOURCE)?, of(SINK)?);
    Some(Ends { source, input, sink, output })
}

/// The device with `name` in its name. A card can also be shown as many small
/// devices, and the whole one has the most channels.
pub fn find_device(direction: DeviceDirection, name: &str) -> Option<Device> {
    // The devices arrive a moment after the core.
    (0..20).find_map(|_| {
        sleep(Duration::from_millis(100));
        let devices: Vec<Device> = serde_json::from_value(Core::connect().ok()?.1["devices"].take()).ok()?;
        let named = |d: &Device| (d.id.clone() + &d.name).to_lowercase().contains(&name.to_lowercase());
        devices.into_iter().filter(|d| d.direction == direction && named(d)).max_by_key(|d| d.channels.len())
    })
}

/// Music goes from apps through a compressor and a volume to the speakers. The
/// microphone goes to an app, and never to the speakers, so that nothing can howl.
pub fn load(core: &mut Core, ends: &Ends) -> Done {
    let cable = |from: (&str, &str), to: (&str, &str)| {
        json!({ "from": { "block": from.0, "port": from.1 }, "to": { "block": to.0, "port": to.1 } })
    };
    let patch = json!({
        "format": Patch::FORMAT, "version": Patch::VERSION,
        "blocks": {
            SOURCE: { "kind": "hardware-in", "name": "Input", "config": { "device": ends.source, "channels": [ends.input] } },
            MICROPHONE: { "kind": "app-out", "name": "LivePatch Mic" },
            APPS: { "kind": "app-in", "name": "LivePatch" },
            COMPRESSOR: { "kind": "compressor", "name": "Compressor", "params": { "on": 0.0, "threshold": -30.0 } },
            DESK: { "kind": "mixer", "name": "Volume", "strips": [{ "id": "music" }], "mixes": [{ "id": "main" }] },
            SINK: { "kind": "hardware-out", "name": "Output",
                "config": { "device": ends.sink, "channels": [ends.output, ends.output + 1] } },
        },
        "cables": {
            MIC: cable((SOURCE, "out"), (MICROPHONE, "in")),
            MUSIC_IN: cable((APPS, "out"), (COMPRESSOR, "in")),
            SQUEEZED: cable((COMPRESSOR, "out"), (DESK, "strip.music/in")),
            MUSIC_OUT: cable((DESK, "mix.main/out"), (SINK, "in")),
        },
    });
    core.ask(Command::Load { patch: serde_json::from_value(patch).map_err(text)? })?;
    sleep(Duration::from_millis(500));
    Ok(())
}

/// LivePatch plays past the volume that was set for the output so far, so it
/// takes that volume over, or the first sound could be a loud one. Returns it.
pub fn not_louder() -> Option<f64> {
    let volume = |what: &str| {
        let out = Program::new("wpctl").args(["get-volume", what]).output().ok()?.stdout;
        String::from_utf8(out).ok()?.split_whitespace().nth(1)?.parse::<f64>().ok()
    };
    let nodes: Value = serde_json::from_slice(&Program::new("pw-dump").output().ok()?.stdout).ok()?;
    let named = |n: &&Value| n["info"]["props"]["node.name"] == "livepatch.output.livepatch";
    let ours = nodes.as_array()?.iter().find(named)?["id"].to_string();
    let before = volume("@DEFAULT_AUDIO_SINK@")?;
    if volume(&ours)? <= before {
        return None;
    }
    let set = Program::new("wpctl").args(["set-volume", &ours, &before.to_string()]).status();
    set.is_ok_and(|s| s.success()).then_some(before)
}

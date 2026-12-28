//! Tries the sound core on real hardware while there is no interface. It goes
//! when there is one.

use lp_core::files;
use lp_core::kinds::{APP_IN, APP_OUT, HARDWARE_IN, HARDWARE_OUT};
use lp_protocol::*;
use serde_json::{Value, json};
use std::io;
use std::os::unix::net::UnixStream;
use std::process::{Command as Program, ExitCode};
use std::thread::sleep;
use std::time::Duration;

const HELP: &str = "\
livepatch-test start DEVICE [IN [OUT]]
    Start the core with a test patch, on the device with DEVICE in its name:
      input IN  -> a microphone called \"LivePatch Mic\"
      an output called \"LivePatch\" -> outputs OUT and OUT+1
    IN and OUT are channel numbers, 1 if left out. Example: livepatch-test start 828
livepatch-test status
    Devices, rate, delay, problems and levels.
livepatch-test rate RATE BUFFER
    For example 96000 128. \"auto\" leaves it to PipeWire.
livepatch-test stop
    End the core. Its devices go, and all audio is as it was before.

Nothing starts at login, and no setting of the system is changed.";

const SERVICE: &str = "livepatch-core.service";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let done = match args[..] {
        ["start", device] => start(device, "1", "1"),
        ["start", device, input] => start(device, input, "1"),
        ["start", device, input, output] => start(device, input, output),
        ["status"] => status(),
        ["rate", rate, buffer] => set_rate(rate, buffer),
        ["stop"] => stop(),
        _ => {
            println!("{HELP}");
            return ExitCode::from(2);
        }
    };
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("{why}");
            ExitCode::FAILURE
        }
    }
}

type Done<T = ()> = Result<T, String>;

struct Core(UnixStream);

impl Core {
    fn connect() -> Done<(Self, Value)> {
        let path = files::socket().ok_or("XDG_RUNTIME_DIR is not set. Run this in a normal terminal, without sudo.")?;
        let stream = UnixStream::connect(path).map_err(|_| "The core is not running. Start it with, for example: livepatch-test start 828")?;
        let mut core = Self(stream);
        let welcome = core.ask(Command::Hello { protocol: PROTOCOL })?;
        Ok((core, welcome))
    }

    fn send(&mut self, command: Command) -> Done {
        let request = serde_json::to_vec(&Request { id: 1, command }).map_err(text)?;
        wire::write(&mut self.0, wire::JSON, &request).map_err(text)
    }

    /// The answer, or the message of the problem.
    fn ask(&mut self, command: Command) -> Done<Value> {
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

    fn levels(&mut self) -> Done<Vec<f32>> {
        self.send(Command::Levels)?;
        loop {
            if let (wire::LEVELS, content) = self.read()? {
                let number = |b: &[u8]| f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
                return Ok(content[4..].chunks_exact(4).map(number).collect());
            }
        }
    }

    fn read(&mut self) -> Done<(u8, Vec<u8>)> {
        let gone = || io::Error::from(io::ErrorKind::UnexpectedEof);
        wire::read(&mut self.0).and_then(|f| f.ok_or_else(gone)).map_err(|_| "The core has ended.".into())
    }
}

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn systemctl(what: &str) -> Done {
    let ended = Program::new("systemctl").args(["--user", what, SERVICE]).status().map_err(text)?;
    if ended.success() { Ok(()) } else { Err(format!("systemctl could not {what} the core.")) }
}

fn start(device: &str, input: &str, output: &str) -> Done {
    let channel = |text: &str| text.parse::<u32>().ok().filter(|c| (1..=64).contains(c));
    let (Some(input), Some(output)) = (channel(input), channel(output)) else {
        return Err("Channels are numbers from 1 to 64.".into());
    };
    if Core::connect().is_err() {
        systemctl("start")?;
    }
    let connected = (0..50).find_map(|_| {
        sleep(Duration::from_millis(100));
        Core::connect().ok()
    });
    let (mut core, welcome) = connected.ok_or("The core does not answer. See: journalctl --user -u livepatch-core")?;
    let ours = ["test-in", "test-mic", "test-app", "test-out"];
    let blocks = welcome["patch"]["blocks"].as_object().cloned().unwrap_or_default();
    if blocks.keys().any(|id| !ours.contains(&id.as_str())) {
        return Err("The core has a patch of its own already, and the test would replace it.".into());
    }
    // The devices arrive a moment after the core.
    let find = |direction: DeviceDirection| {
        (0..20).find_map(|_| {
            sleep(Duration::from_millis(100));
            let devices = Core::connect().ok()?.1["devices"].take();
            let devices: Vec<Device> = serde_json::from_value(devices).ok()?;
            let named = |d: &Device| (d.id.clone() + &d.name).to_lowercase().contains(&device.to_lowercase());
            // A card can also be shown as many small devices. The whole one has the most channels.
            devices.into_iter().filter(|d| d.direction == direction && named(d)).max_by_key(|d| d.channels.len())
        })
    };
    let (Some(source), Some(sink)) = (find(DeviceDirection::Input), find(DeviceDirection::Output)) else {
        status()?;
        return Err(format!("\nNo device with inputs and outputs has \"{device}\" in its name. Try a name from the list, or: livepatch-test stop"));
    };
    println!("Using {} ({} in) and {} ({} out).", source.name, source.channels.len(), sink.name, sink.channels.len());
    // The microphone and the speakers are never connected to each other, so
    // that nothing can howl.
    let cable = |from: &str, to: &str| json!({ "from": { "block": from, "port": "out" }, "to": { "block": to, "port": "in" } });
    let patch = json!({
        "format": Patch::FORMAT, "version": Patch::VERSION,
        "blocks": {
            ours[0]: { "kind": HARDWARE_IN, "name": "Input", "config": { "device": source.id, "channels": [input] } },
            ours[1]: { "kind": APP_OUT, "name": "LivePatch Mic" },
            ours[2]: { "kind": APP_IN, "name": "LivePatch" },
            ours[3]: { "kind": HARDWARE_OUT, "name": "Output", "config": { "device": sink.id, "channels": [output, output + 1] } },
        },
        "cables": { "mic": cable(ours[0], ours[1]), "app": cable(ours[2], ours[3]) },
    });
    core.ask(Command::Load { patch: serde_json::from_value(patch).map_err(text)? })?;
    sleep(Duration::from_millis(500));
    println!("Running. Input {input} is the microphone \"LivePatch Mic\".");
    println!("What plays into the output \"LivePatch\" comes out of outputs {output} and {}.\n", output + 1);
    status()
}

fn status() -> Done {
    let (mut core, welcome) = Core::connect()?;
    println!("Devices (* = the system's default):");
    for device in welcome["devices"].as_array().into_iter().flatten() {
        println!(
            "  {} {:6} {:3} channels  {}",
            if device["isDefault"] == true { "*" } else { " " },
            device["direction"].as_str().unwrap_or_default(),
            device["channels"].as_array().map_or(0, Vec::len),
            device["name"].as_str().unwrap_or_default(),
        );
    }
    let status = &welcome["status"];
    if status["running"] == true {
        let (rate, quantum) = (status["rate"].as_f64().unwrap_or(1.0), status["quantum"].as_f64().unwrap_or(0.0));
        println!("Running at {rate} Hz, {quantum} samples at a time ({:.1} ms).", quantum / rate * 1000.0);
    } else {
        println!("Asleep: no app plays or records through it.");
    }
    let (least, forced) = (&status["leastQuantum"], &status["forcedQuantum"]);
    if *forced != 0 {
        println!("PipeWire was told to always take {forced} samples at a time.");
    } else {
        println!("PipeWire is allowed to go down to {least} samples at a time.");
    }
    println!("Too slow since the start: {} times.", status["overloads"]);
    println!("Gaps since the start: {}.", status["skipped"]);
    for problem in status["problems"].as_array().into_iter().flatten() {
        println!("Problem: {}", problem["message"].as_str().unwrap_or_default());
    }
    // The first answer is from before anybody measured.
    core.levels()?;
    sleep(Duration::from_millis(500));
    let levels = core.levels()?;
    println!("Processor time per cycle: {:.1} %", levels[0] * 100.0);
    let mut levels = levels[1..].iter();
    for cable in welcome["layout"]["cables"].as_array().into_iter().flatten() {
        let name = if cable["cable"] == "mic" { "input -> LivePatch Mic" } else { "LivePatch -> output" };
        let decibels = |peak: &f32| if *peak > 0.0 { format!("{:.0} dB", 20.0 * peak.log10()) } else { "silent".into() };
        let channels = cable["channels"].as_u64().unwrap_or(0) as usize;
        let shown: Vec<String> = levels.by_ref().take(channels).map(decibels).collect();
        println!("Level {name}: {}", shown.join(", "));
    }
    Ok(())
}

fn set_rate(rate: &str, buffer: &str) -> Done {
    let number = |text: &str| match text {
        "auto" => Ok(None),
        text => text.parse().map(Some).map_err(|_| format!("\"{text}\" is neither a number nor \"auto\".")),
    };
    let settings = Settings { rate: number(rate)?, quantum: number(buffer)? };
    Core::connect()?.0.ask(Command::SetSettings { settings })?;
    sleep(Duration::from_millis(500));
    status()
}

fn stop() -> Done {
    if let Ok((mut core, _)) = Core::connect() {
        core.ask(Command::Quit)?;
    }
    // Also when it hangs, or is just being restarted.
    systemctl("stop")?;
    println!("Stopped. LivePatch's devices are gone, and all audio is as it was before.");
    Ok(())
}

//! The same as the window does, for a terminal.

use lp_protocol::*;
use lp_try::*;
use std::io::{self, IsTerminal, Write};
use std::process::ExitCode;
use std::thread::sleep;
use std::time::Duration;

const HELP: &str = "\
livepatch-test start DEVICE [IN [OUT]]
    Start the core with a test patch, on the device with DEVICE in its name:
      input IN  -> a microphone called \"LivePatch Mic\"
      an output called \"LivePatch\" -> outputs OUT and OUT+1
    IN and OUT are channel numbers, 1 if left out. Example: livepatch-test start 828
livepatch-test watch
    What goes through it right now, as moving bars.
livepatch-test status
    Devices, rate, delay, problems and levels.
livepatch-test rate RATE BUFFER
    For example 96000 128. \"auto\" leaves it to PipeWire.
livepatch-test stop
    End the core. Its devices go, and all audio is as it was before.

Nothing starts at login, and no setting of the system is changed.";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let done = match args[..] {
        ["start", device] => start(device, "1", "1"),
        ["start", device, input] => start(device, input, "1"),
        ["start", device, input, output] => start(device, input, output),
        ["watch"] => watch(),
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

fn start(device: &str, input: &str, output: &str) -> Done {
    let channel = |text: &str| text.parse::<u32>().ok().filter(|c| (1..=64).contains(c));
    let (Some(input), Some(output)) = (channel(input), channel(output)) else {
        return Err("Channels are numbers from 1 to 64.".into());
    };
    let (mut core, welcome) = connect_or_start()?;
    if !is_ours(&welcome) {
        return Err("The core has a patch of its own already, and the test would replace it.".into());
    }
    let find = |direction| find_device(direction, device);
    let (Some(source), Some(sink)) = (find(DeviceDirection::Input), find(DeviceDirection::Output)) else {
        status()?;
        return Err(format!("\nNo device with inputs and outputs has \"{device}\" in its name. Try a name from the list, or: livepatch-test stop"));
    };
    println!("Using {} ({} in) and {} ({} out).", source.name, source.channels.len(), sink.name, sink.channels.len());
    load(&mut core, &Ends { source: source.id, input, sink: sink.id, output })?;
    if let Some(volume) = not_louder() {
        println!("LivePatch's volume is set to {:.0} %, like that of the output you use now.\n", volume * 100.0);
    }
    println!("\
LivePatch is running. It keeps running in the background when this window closes,
until you type: livepatch-test stop

To hear something through it:
  1. Play some music.
  2. Click the speaker icon in the taskbar and choose \"LivePatch\" as the output.
  The music then goes through LivePatch and comes out of outputs {output} and {} of the
  device, and the Music bar below moves.

In Discord, choose \"LivePatch Mic\" as the input device. It carries input {input}.
", output + 1);
    watch()
}

/// Bars that move until somebody has seen enough.
fn watch() -> Done {
    let (mut core, welcome) = Core::connect()?;
    let cables = welcome["layout"]["cables"].as_array().cloned().unwrap_or_default();
    let names = cables.iter().map(|c| match c["cable"].as_str() {
        Some(MIC) => "Microphone",
        Some(MUSIC_IN) => "Music in",
        Some(MUSIC_OUT) => "Music out",
        _ => "",
    });
    let rows: Vec<_> = names.zip(cables.iter().map(|c| c["channels"].as_u64().unwrap_or(0) as usize)).collect();
    let moves = io::stdout().is_terminal();
    if moves {
        println!("Press Ctrl+C to leave this view. LivePatch goes on.");
    }
    core.levels()?;
    let mut shown = vec![0.0f32; rows.len()];
    loop {
        sleep(Duration::from_millis(if moves { 100 } else { 500 }));
        let levels = core.levels()?;
        let mut levels = levels[1..].iter();
        for ((name, channels), shown) in rows.iter().zip(&mut shown) {
            let peak = levels.by_ref().take(*channels).fold(0.0f32, |peak, l| peak.max(*l));
            // Falls slowly, so that it can be read.
            *shown = peak.max(*shown * 0.8);
            let decibels = 20.0 * shown.max(1e-9).log10();
            let bar = ((decibels + 60.0) / 2.0).clamp(0.0, 30.0) as usize;
            let text = if decibels < -100.0 { "nothing arrives".into() } else { format!("{decibels:.0} dB") };
            if name.is_empty() {
                continue;
            }
            println!("  {name:<10} {}{} {text:<16}", "█".repeat(bar), "·".repeat(30 - bar));
        }
        if !moves {
            return Ok(());
        }
        print!("\x1b[{}A", rows.iter().filter(|(name, _)| !name.is_empty()).count());
        io::stdout().flush().map_err(text)?;
    }
}

fn status() -> Done {
    let (mut core, welcome) = Core::connect()?;
    println!("Devices (* = the system's default, apart from LivePatch itself):");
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
        let name = cable["cable"].as_str().unwrap_or_default();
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
    turn_off()?;
    println!("Stopped. LivePatch's devices are gone, and all audio is as it was before.");
    Ok(())
}

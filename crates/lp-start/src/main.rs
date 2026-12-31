//! `livepatch-core` and `livepatch-window` are both this program: it starts the
//! newest version that works, see `lib.rs`.

use lp_start::{Choice, Part, Version, Versions};
use std::error::Error;
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, ExitCode};
use std::time::{Duration, Instant};
use std::{env, fs, thread};

/// How long a new window may take until it shows something.
const PATIENCE: Duration = Duration::from_secs(60);

fn main() -> ExitCode {
    match run() {
        Ok(code) => code,
        Err(error) => {
            eprintln!("LivePatch could not be started: {error}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<ExitCode, Box<dyn Error>> {
    let mut arguments = env::args_os();
    let name = arguments.next().unwrap_or_default();
    let window = PathBuf::from(name).file_name().is_some_and(|name| name == "livepatch-window");
    let arguments: Vec<_> = arguments.collect();
    let versions = Versions::from_environment().ok_or("HOME is not set")?;
    // The version of the core that runs, for its window and for what follows it.
    let note = env::var_os("XDG_RUNTIME_DIR").map(|folder| PathBuf::from(folder).join("livepatch/version"));
    let noted = note.as_ref().and_then(|note| Version::read(&fs::read_to_string(note).ok()?));

    // The window has seen that a new core does not answer.
    if let [what, version] = &arguments[..] && what == "--give-up" {
        versions.give_up(version.to_str().and_then(Version::read).ok_or("not a version")?)?;
        return Ok(ExitCode::SUCCESS);
    }
    if !window {
        let after = arguments.iter().any(|argument| argument == "--put-back" || argument == "--scene");
        let choice = match noted.filter(|_| after) {
            // Not a start, so it must not count as one.
            Some(running) => versions.look_up(running),
            None => versions.choose(Part::Core, None)?,
        };
        if let (false, Some(note)) = (after, &note) {
            if let Some(folder) = note.parent() {
                fs::create_dir_all(folder)?;
            }
            fs::write(note, choice.version.to_string())?;
        }
        return Err(command(&choice, "core").args(arguments).exec().into());
    }

    let choice = versions.choose(Part::Window, noted.filter(|_| core_answers()))?;
    let Some(worked) = &choice.on_trial else {
        return Err(command(&choice, "window/livepatch-window").args(arguments).exec().into());
    };
    let mut child = command(&choice, "window/livepatch-window").args(&arguments).spawn()?;
    let end = Instant::now() + PATIENCE;
    let failed = loop {
        if worked.exists() {
            child.wait()?;
            break false;
        }
        if let Some(status) = child.try_wait()? {
            // Somebody who closes it at once has not seen it fail.
            break !status.success();
        }
        if Instant::now() > end {
            child.kill()?;
            child.wait()?;
            break true;
        }
        thread::sleep(Duration::from_millis(200));
    };
    if !failed {
        return Ok(ExitCode::SUCCESS);
    }
    // Core and window belong together, so both go back.
    versions.give_up(choice.version)?;
    let _ = Command::new("systemctl").args(["--user", "restart", "livepatch-core.service"]).status();
    let choice = versions.choose(Part::Window, None)?;
    Err(command(&choice, "window/livepatch-window").args(arguments).exec().into())
}

/// Without a core the note is from one that has ended.
fn core_answers() -> bool {
    let socket = env::var_os("LIVEPATCH_SOCKET").map(PathBuf::from).or_else(|| {
        Some(PathBuf::from(env::var_os("XDG_RUNTIME_DIR")?).join("livepatch/core.sock"))
    });
    socket.is_some_and(|socket| UnixStream::connect(socket).is_ok())
}

fn command(choice: &Choice, program: &str) -> Command {
    let mut command = Command::new(choice.folder.join(program));
    command.env("LIVEPATCH_VERSION", choice.version.to_string());
    match &choice.on_trial {
        Some(worked) => command.env("LIVEPATCH_WORKED", worked),
        None => command.env_remove("LIVEPATCH_WORKED"),
    };
    command
}

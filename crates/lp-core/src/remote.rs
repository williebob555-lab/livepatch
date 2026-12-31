//! `livepatch-core --scene [mixer] <scene>`: tells the core that runs to recall a
//! scene, for a keyboard shortcut. The faders take as long as in the window.

use crate::scenes::has_scenes;
use lp_protocol::{Answer, Command, PROTOCOL, Patch, Reply, Request, wire};
use std::error::Error;
use std::os::unix::net::UnixStream;
use std::time::Duration;

/// How long a whole travel takes.
pub const SECONDS: f32 = 0.26;

pub fn scene(arguments: &[String]) -> Result<(), Box<dyn Error>> {
    let (mixer, scene) = match arguments {
        [scene] => (None, scene),
        [mixer, scene] => (Some(mixer.as_str()), scene),
        _ => return Err("Use: livepatch-core --scene [mixer] <number, id, next or previous>".into()),
    };
    let socket = wire::socket().ok_or("neither LIVEPATCH_SOCKET nor XDG_RUNTIME_DIR is set")?;
    let mut stream = UnixStream::connect(socket).map_err(|_| "LivePatch is not running.")?;
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    let Answer::Welcome { patch, .. } = ask(&mut stream, 1, Command::Hello { protocol: PROTOCOL })? else {
        return Err("the core did not say welcome".into());
    };
    let block = find(&patch, mixer)?;
    ask(&mut stream, 2, Command::RecallScene { block, scene: scene.clone(), seconds: Some(SECONDS) })?;
    Ok(())
}

/// By id or name. Without one, the only mixer that has scenes.
fn find(patch: &Patch, mixer: Option<&str>) -> Result<String, String> {
    if let Some(mixer) = mixer.filter(|mixer| patch.blocks.contains_key(*mixer)) {
        return Ok(mixer.into());
    }
    let fits = patch.blocks.iter().filter(|(_, b)| mixer.map_or_else(|| has_scenes(b), |name| b.name == name));
    let fits: Vec<_> = fits.collect();
    match (&fits[..], mixer) {
        ([(id, _)], _) => Ok(id.to_string()),
        ([], Some(name)) => Err(format!("There is no mixer \"{name}\".")),
        ([], None) => Err("No mixer has a scene stored.".into()),
        (_, None) => {
            let names: Vec<_> = fits.iter().map(|(_, b)| format!("\"{}\"", b.name)).collect();
            Err(format!("Say which mixer: {}.", names.join(", ")))
        }
        (_, Some(name)) => {
            let ids: Vec<_> = fits.iter().map(|(id, _)| id.as_str()).collect();
            Err(format!("More than one mixer is called \"{name}\". Say which by its id: {}.", ids.join(", ")))
        }
    }
}

fn ask(stream: &mut UnixStream, id: u32, command: Command) -> Result<Answer, Box<dyn Error>> {
    wire::write(stream, wire::JSON, &serde_json::to_vec(&Request { id, command })?)?;
    while let Some((kind, content)) = wire::read(stream)? {
        // Events come in between.
        match serde_json::from_slice(&content) {
            Ok(Reply::Ok { id: of, ok }) if kind == wire::JSON && of == id => return Ok(ok),
            Ok(Reply::Error { id: of, error }) if of == id => return Err(error.message.into()),
            _ => {}
        }
    }
    Err("LivePatch has ended.".into())
}

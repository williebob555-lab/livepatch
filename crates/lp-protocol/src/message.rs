use crate::{BlockId, CableId, Catalog, Control, Edit, ParamPath, Patch};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// From the interface. The core answers every request with one [`Reply`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Request {
    pub id: u32,
    #[serde(flatten)]
    pub command: Command,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "command", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Command {
    /// The first request of every connection. Answered with [`Answer::Welcome`].
    Hello { protocol: u32 },
    /// All or nothing. Answered with [`Answer::Edited`].
    ///
    /// With `seconds`, up to 10, every parameter that is set moves like a fader
    /// with a motor, all starting together. A whole travel takes that long, and one
    /// of `d` takes `seconds * (0.25 + 0.75 * d)`. Meanwhile it is at
    /// `from + (to - from) * u * u * (3 - 2 * u)`, where `u` goes from 0 to 1. Switches switch at the start. Setting
    /// one of them again meanwhile takes that one over from where it is. If an
    /// edit among them adds or removes something, nothing takes time.
    Edit {
        edits: Vec<Edit>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        seconds: Option<f32>,
    },
    /// Recalls a scene of a mixer, which the interface has stored in the block's
    /// config as `scenes`. Answered with [`Answer::Edited`] and told to all windows
    /// as an edit. `scene` is its id, the number of its key from 1, `next` or
    /// `previous`. `seconds` as in [`Command::Edit`]. Solo, and strips whose id is in
    /// the config's list `safe`, stay as they are.
    RecallScene {
        block: BlockId,
        scene: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        seconds: Option<f32>,
    },
    /// Gives one of the shortcuts in [`Answer::Welcome`] another key, such as
    /// `Meta+Ctrl+1` or `F13`, or none when `keys` is empty. Answered with
    /// [`Answer::Done`]. When it has the key, [`Event::Shortcuts`] says so. When
    /// another app has that key already, nothing changes and nothing is said.
    SetShortcut { action: String, keys: String },
    /// A key of a `keyboard` block goes down, or up with a velocity of 0. `key` is
    /// a MIDI note before the block's own octave. This is no edit: nobody hears of
    /// it, and there is no undo. What a window holds down is let go when it closes.
    Play { block: BlockId, key: u8, velocity: u8 },
    /// While `on`, everything that is moved on a MIDI controller is told to this
    /// window as [`Event::Moved`] and turns nothing. Ends with the window, too.
    Learn { on: bool },
    /// Another patch in place of this one, also one from an older version.
    /// Answered with [`Answer::Loaded`].
    Load { patch: Patch },
    /// Keeps a workspace under a name, in place of the one that had it before. The
    /// patch has only that workspace, on its first level. `picture` is a data URL.
    /// Answered with [`Answer::Done`], and [`Event::Saved`] goes to all windows.
    SaveWorkspace {
        name: String,
        patch: Patch,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        picture: Option<String>,
    },
    /// Changes nothing. Answered with [`Answer::Opened`], and the window adds it to
    /// the patch with edits of its own.
    OpenWorkspace { name: String },
    RenameWorkspace { name: String, to: String },
    /// Removes what was saved under this name. What is open stays.
    RemoveWorkspace { name: String },
    SetSettings { settings: Settings },
    /// Answered with a binary frame of levels, not with a reply. Ask for the
    /// next one when this one is drawn: a slow window then skips, and a hidden
    /// one costs nothing.
    Levels,
    /// Ends the core, and with it the sound. Closing a window does not.
    Quit,
}

#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(untagged)]
pub enum Reply {
    Ok { id: u32, ok: Answer },
    Error { id: u32, error: Problem },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[allow(clippy::large_enum_variant, reason = "made once per request and sent at once")]
#[serde(tag = "answer", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Answer {
    Welcome {
        protocol: u32,
        catalog: Catalog,
        patch: Patch,
        revision: u32,
        settings: Settings,
        devices: Vec<Device>,
        cards: Vec<Card>,
        #[serde(default)]
        apps: Vec<Device>,
        #[serde(default)]
        programs: Vec<Program>,
        #[serde(default)]
        shortcuts: Vec<Shortcut>,
        #[serde(default)]
        keyboards: Vec<Keyboard>,
        #[serde(default)]
        instruments: Vec<Keyboard>,
        #[serde(default)]
        saved: Vec<SavedWorkspace>,
        status: Status,
        layout: LevelsLayout,
    },
    /// Applying `undo` takes the edits back.
    Edited { revision: u32, undo: Vec<Edit> },
    /// What did not fit and was left out or changed, in words for people.
    Loaded { revision: u32, left_out: Vec<String> },
    /// A saved workspace, made to fit this version. `left_out` as above.
    Opened { patch: Patch, left_out: Vec<String>, picture: Option<String> },
    /// The recording is a file now. This name goes into `sample` in the config of a
    /// Sampler.
    Sampled { sample: String },
    Done,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Problem {
    pub code: ProblemCode,
    /// For people, and it says what to do where that is known.
    pub message: String,
    /// The block that it is about, if there is one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub block: Option<BlockId>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum ProblemCode {
    BadRequest,
    ProtocolMismatch,
    NotFound,
    AlreadyExists,
    Invalid,
    /// MIDI would go round in a circle for ever. Sound and CV may.
    Loop,
    /// The device of a block is unplugged or unknown. Its place is kept.
    DeviceMissing,
    TooManyChannels,
    /// No connection to PipeWire. The core keeps trying.
    NoAudio,
}

/// Sent to every connected interface without being asked for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "event", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Event {
    /// Also sent to the interface that made the edits. Apply it only when
    /// `revision` is newer than what is on the screen.
    ///
    /// `patch` is the whole patch afterwards. It is left out when all that has
    /// changed are values and places ([`Edit::is_small`]), which can be applied
    /// one by one while a knob is turned.
    Edited {
        revision: u32,
        edits: Vec<Edit>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        patch: Option<Patch>,
        /// How long the parameters are on their way, see [`Command::Edit`].
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        seconds: Option<f32>,
    },
    Loaded { revision: u32, patch: Patch },
    Settings { settings: Settings },
    /// All workspaces that are saved under a name, sorted by it.
    Saved { saved: Vec<SavedWorkspace> },
    Devices { devices: Vec<Device> },
    /// The sound cards that are there, sorted by name.
    Cards { cards: Vec<Card> },
    /// Running apps with sockets of their own, such as a DAW with an ASIO or JACK
    /// driver. An `input` is what the app plays. The id goes into `app` in the
    /// config of an app block, and which sockets into `appChannels`.
    Apps { apps: Vec<Device> },
    /// Apps that play or record now, and whether they are on a call. A mixer can
    /// follow them with the list `follow` in its config: `app` is a [`Program::id`],
    /// `scene` the id of the scene for the call and `then` that of the one for
    /// afterwards. Without `then` everything goes back to how it was.
    Programs { programs: Vec<Program> },
    /// Which keys recall a scene in every app.
    Shortcuts { shortcuts: Vec<Shortcut> },
    /// Everything that sends MIDI, sorted by name.
    Keyboards { keyboards: Vec<Keyboard> },
    /// Everything that a MIDI Out can send to, sorted by its id, which goes into the `instrument` setting of the block.
    Instruments { instruments: Vec<Keyboard> },
    /// Only for a window that has asked with [`Command::Learn`]. `value` is where
    /// the control stands, from 0 to 1.
    Moved { control: Control, value: f64 },
    Status { status: Status },
    /// What the numbers in the next frames of levels mean.
    Layout { layout: LevelsLayout },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    /// Samples per second for the whole system. `null`: leave it to PipeWire.
    pub rate: Option<u32>,
    /// Samples per cycle, which is the delay. `null`: leave it to PipeWire.
    pub quantum: Option<u32>,
    /// The [`Card::id`] of each sound card that LivePatch leaves to the desktop and
    /// other apps. It takes all others for itself.
    pub leave: Vec<String>,
    /// The system's default output, which is what the volume keys of a keyboard turn,
    /// is always the Audio In that plays.
    pub follow_sound: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self { rate: None, quantum: None, leave: Vec::new(), follow_sound: true }
    }
}

/// A workspace that was saved under a name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct SavedWorkspace {
    pub name: String,
    pub blocks: u32,
    /// What it looked like, as a data URL.
    pub picture: Option<String>,
}

/// A sound card, with everything on it that plays or records.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Card {
    /// The same after it was plugged in again. Goes into [`Settings::leave`].
    pub id: String,
    pub name: String,
    /// Whether LivePatch has it for itself. It can take a moment to get one.
    pub taken: bool,
    /// Samples per second that it can do. Empty for one that LivePatch never had.
    pub rates: Vec<u32>,
}

/// An app that plays or records.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Program {
    /// Its program file in small letters. `discord` also for the other forms of Discord.
    pub id: String,
    pub name: String,
    /// It uses a microphone, or plays the voices of a call.
    pub calls: bool,
}

/// A key that works in every app. There are none without KDE, and without a scene.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Shortcut {
    /// `scene-1` for the first key of the mixer, `next` or `previous`.
    pub action: String,
    /// The mixer whose scenes it recalls: the one with `keys` in its config, or
    /// else the first with a scene.
    pub mixer: BlockId,
    /// Such as `Meta+Ctrl+1`. Empty: it has no key.
    pub keys: String,
}

/// A MIDI keyboard, or anything else that plays notes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct Keyboard {
    /// Goes into the `keyboard` setting of a MIDI In block. Without one it hears all.
    pub id: String,
    pub name: String,
}

/// Hardware that PipeWire knows, with all its channels. Never our own devices.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    /// Goes into the `device` setting of a hardware block.
    pub id: String,
    pub name: String,
    pub direction: DeviceDirection,
    /// One name per channel.
    pub channels: Vec<String>,
    pub is_default: bool,
}

/// As seen from the patch: an `input` brings sound in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum DeviceDirection {
    Input,
    Output,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub connected: bool,
    /// False while nothing plays or records. The core then uses no processor time.
    pub running: bool,
    pub rate: u32,
    pub quantum: u32,
    /// PipeWire uses no smaller buffer than this. 0: unknown.
    pub least_quantum: u32,
    /// What it was told to use, by us or by somebody else. 0: nothing.
    pub forced_quantum: u32,
    /// Cycles since the start that were not finished in time.
    pub overloads: u32,
    /// Cycles that PipeWire ran without us while there was sound: a gap each.
    /// One can happen when a device is added to a running patch.
    pub skipped: u32,
    /// Why the patch could not be saved. The core goes on trying.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub unsaved: Option<String>,
    pub problems: Vec<Problem>,
}

/// The order of the numbers in a frame of levels: a peak for every channel of
/// every cable and of every meter, then the readings, then for every parameter
/// where it stands now with its CV, as travel from 0 to 1, then the traces, and last
/// the swings.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
pub struct LevelsLayout {
    pub id: u32,
    pub cables: Vec<CableChannels>,
    pub meters: Vec<Meter>,
    pub readings: Vec<Reading>,
    /// Only parameters that a CV cable moves.
    pub params: Vec<ParamPlace>,
    #[serde(default)]
    pub traces: Vec<Trace>,
    /// Whether two numbers for each of `cables` follow: the lowest and the highest sample
    /// since the last frame, in any of its channels and with the sign. NaN while nothing
    /// sounds. A MIDI cable has 0 and 1 when something went through it, and else NaN.
    #[serde(default)]
    pub swings: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct CableChannels {
    pub cable: CableId,
    /// 0 for MIDI.
    pub channels: u32,
    /// It closes a loop: what goes through it arrives 32 samples later.
    pub closes_loop: bool,
}

/// A level inside a block, there with or without a cable.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Meter {
    pub block: BlockId,
    /// `strip.<id>`: behind the strip's modules, in front of its pan and levels.
    /// The strip's jack `out` has the same sound.
    /// `mix.<id>`: what leaves the mix.
    pub path: String,
    pub channels: u32,
}

/// What an effect says about its work. NaN while it has nothing to do, because
/// it is off or at settings that change nothing. Otherwise for a compressor how
/// many decibels it turns down, for a noise gate 1 open and 0 closed, else 0.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Reading {
    pub block: BlockId,
    /// `strip.<id>/mod.<id>`, or empty for a block of its own.
    pub path: String,
}

/// What a block holds, as a picture. A looper has 3 numbers and then the loudest
/// sample in each of `count - 3` equal parts of its loop. The 3 are what it does (0 empty,
/// 1 stopped, 2 playing, 3 recording the loop, 4 adding to it), where it is in the loop, from 0 to
/// 1, and how many seconds the loop has.
///
/// A sampler has what it does (0 empty, 1 ready, 2 recording, 3 reading its file, 4 its
/// file is missing), seconds, and how many slices there are. Then where each of 64 slices
/// begins, as a share of the recording. Then 32 pairs for what sounds: a place, or -1, and
/// for a grain its side from -1 to 1, for a whole voice 2. The rest is the picture.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Trace {
    pub block: BlockId,
    pub count: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ParamPlace {
    pub block: BlockId,
    pub param: ParamPath,
}

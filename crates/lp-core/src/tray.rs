//! An icon by the clock that lists the scenes and shows which one is on, for when the
//! window is closed. It is a "status notifier item" with its menu, as KDE's tray wants
//! them (`org.kde.StatusNotifierWatcher` on the session bus). Without a tray there is
//! no icon, and nothing else changes.

use crate::desktop::{Bus, Failed, Helper, Inbox, PATIENCE, came_or_went};
use dbus::Message;
use dbus::arg::{PropMap, RefArg, Variant};
use std::collections::BTreeMap;
use std::io;
use std::process::Command;
use std::time::Duration;

const WATCHER: &str = "org.kde.StatusNotifierWatcher";
const ITEM: &str = "org.kde.StatusNotifierItem";
const MENU: &str = "com.canonical.dbusmenu";
const PROPERTIES: &str = "org.freedesktop.DBus.Properties";
/// Trays look for it here.
const ITEM_PATH: &str = "/StatusNotifierItem";
const MENU_PATH: &str = "/MenuBar";
/// What starts the window, and what its icon is called. Both come with the package.
const WINDOW: &str = "livepatch-window";

/// A mixer with its scenes.
#[derive(Debug, Clone, PartialEq)]
pub struct Mixer {
    pub id: String,
    pub name: String,
    pub scenes: Vec<Scene>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Scene {
    /// As `recallScene` takes it.
    pub id: String,
    pub name: String,
    /// The mixer stands exactly as in this one.
    pub on: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Chosen {
    pub mixer: String,
    pub scene: String,
}

/// The icon is there as long as this exists and there are scenes.
pub struct Tray(Helper<Vec<Mixer>>);

impl Tray {
    pub fn start(tell: impl Fn(Chosen) + Send + 'static) -> io::Result<Self> {
        Helper::start("tray icon", move |inbox| serve(inbox, &tell)).map(Self)
    }

    /// These are in the menu from now on. Without any there is no icon.
    pub fn show(&mut self, mixers: Vec<Mixer>) {
        self.0.order(mixers);
    }
}

fn serve(inbox: &mut Inbox<Vec<Mixer>>, tell: &impl Fn(Chosen)) -> Result<(), Failed> {
    let mut menu = Menu::default();
    loop {
        if let Some(mixers) = inbox.orders().last() {
            menu.fill(mixers);
        }
        if menu.lines.is_empty() {
            if !inbox.wait(None)? {
                return Ok(());
            }
        } else if !be_there(inbox, &mut menu, tell)? {
            return Ok(());
        }
    }
}

/// Shows the icon while there are scenes. An icon goes away with its place on the
/// bus, so each has one of its own. False when this is to end.
fn be_there(inbox: &mut Inbox<Vec<Mixer>>, menu: &mut Menu, tell: &impl Fn(Chosen)) -> Result<bool, Failed> {
    let bus = Bus::open(WATCHER)?;
    let register = || {
        let watcher = bus.bus.with_proxy(WATCHER, "/StatusNotifierWatcher", PATIENCE);
        let name = bus.bus.unique_name().to_string();
        // KDE takes its name on the bus a moment before it can answer there.
        let mut pause = Duration::from_millis(50);
        loop {
            let done: Result<(), _> = watcher.method_call(WATCHER, "RegisterStatusNotifierItem", (name.clone(),));
            let Err(why) = done else { return };
            if pause > Duration::from_secs(1) {
                return eprintln!("No tray icon: {why}");
            }
            std::thread::sleep(pause);
            pause *= 2;
        }
    };
    if bus.has_owner(WATCHER) {
        register();
    }
    let send = |message: Message| {
        let _ = bus.bus.channel().send(message);
    };
    loop {
        if let Some(mixers) = inbox.orders().last()
            && menu.fill(mixers)
        {
            if menu.lines.is_empty() {
                return Ok(true);
            }
            send(signal(MENU_PATH, MENU, "LayoutUpdated").append2(menu.revision, 0));
            send(signal(ITEM_PATH, ITEM, "NewToolTip"));
        }
        while let Some(message) = bus.next()? {
            if message.msg_type() == dbus::MessageType::MethodCall {
                if let Some(answer) = menu.answer(&message, tell) {
                    send(answer);
                }
            } else if came_or_went(&message, WATCHER) == Some(true) {
                register();
            }
        }
        if !inbox.wait(Some(&bus))? {
            return Ok(false);
        }
    }
}

fn signal(path: &str, interface: &str, member: &str) -> Message {
    // All of them are written above, and right.
    Message::new_signal(path, interface, member).expect("a valid signal")
}

#[derive(Debug, Clone, PartialEq)]
enum Line {
    Scene { mixer: String, scene: String, name: String, on: bool },
    /// The name of a mixer, when there are several.
    Heading(String),
    Rule,
    /// A window with this mixer alone.
    Mixer { mixer: String, name: String },
    Open,
}

#[derive(Default)]
struct Menu {
    mixers: Vec<Mixer>,
    lines: Vec<(i32, Line)>,
    /// A number stays with what it meant, so that a click on a menu that has just
    /// changed can not choose something else.
    numbers: BTreeMap<String, i32>,
    revision: u32,
    /// Lets the window come to the front on Wayland.
    token: Option<String>,
}

type Any = Variant<Box<dyn RefArg>>;
/// Number, properties and children, as the menu's protocol has them.
type Node = (i32, PropMap, Vec<Any>);

fn any(value: impl RefArg + 'static) -> Any {
    Variant(Box::new(value))
}

fn map<const N: usize>(entries: [(&str, Any); N]) -> PropMap {
    entries.into_iter().map(|(name, value)| (name.to_string(), value)).collect()
}

impl Menu {
    /// Whether that changes anything.
    fn fill(&mut self, mixers: Vec<Mixer>) -> bool {
        if mixers == self.mixers {
            return false;
        }
        let mut lines = Vec::new();
        for mixer in &mixers {
            if mixers.len() > 1 {
                lines.push((format!("heading {}", mixer.id), Line::Heading(mixer.name.clone())));
            }
            lines.extend(mixer.scenes.iter().map(|scene| {
                let line = Line::Scene { mixer: mixer.id.clone(), scene: scene.id.clone(), name: scene.name.clone(), on: scene.on };
                (format!("scene {} {}", mixer.id, scene.id), line)
            }));
        }
        if !lines.is_empty() {
            lines.push(("rule".into(), Line::Rule));
            lines.extend(mixers.iter().map(|mixer| {
                (format!("mixer {}", mixer.id), Line::Mixer { mixer: mixer.id.clone(), name: mixer.name.clone() })
            }));
            lines.push(("open".into(), Line::Open));
        }
        self.lines = lines.into_iter().map(|(key, line)| {
            // The menu itself is 0.
            let new = self.numbers.len() as i32 + 1;
            (*self.numbers.entry(key).or_insert(new), line)
        }).collect();
        self.mixers = mixers;
        self.revision += 1;
        true
    }

    /// `None` when nothing is to be said.
    fn answer(&mut self, call: &Message, tell: &impl Fn(Chosen)) -> Option<Message> {
        let interface = call.interface();
        let answer = match (interface.as_deref().unwrap_or_default(), call.member().as_deref()?) {
            (PROPERTIES, "Get") => {
                let (of, name) = call.read2::<String, String>().ok()?;
                let value = self.properties(&of).remove(&name);
                value.map(|value| call.method_return().append1(value))
            }
            (PROPERTIES, "GetAll") => Some(call.method_return().append1(self.properties(call.read1().ok()?))),
            (ITEM, "ProvideXdgActivationToken") => {
                self.token = call.read1::<String>().ok();
                Some(call.method_return())
            }
            // With the middle button.
            (ITEM, "SecondaryActivate") => {
                self.open(None);
                Some(call.method_return())
            }
            (ITEM, "Activate" | "ContextMenu" | "Scroll") => Some(call.method_return()),
            (MENU, "GetLayout") => {
                let parent: i32 = call.read1().ok()?;
                self.layout(parent).map(|layout| call.method_return().append2(self.revision, layout))
            }
            (MENU, "GetGroupProperties") => {
                let ids: Vec<i32> = call.read1().ok()?;
                let lines = self.lines.iter().filter(|(id, _)| ids.is_empty() || ids.contains(id));
                Some(call.method_return().append1(lines.map(|(id, line)| (*id, look(line))).collect::<Vec<_>>()))
            }
            (MENU, "GetProperty") => {
                let (id, name) = call.read2::<i32, String>().ok()?;
                let line = self.lines.iter().find(|(at, _)| *at == id);
                line.and_then(|(_, line)| look(line).remove(&name)).map(|value| call.method_return().append1(value))
            }
            (MENU, "Event") => {
                let (id, event) = call.read2::<i32, String>().ok()?;
                self.happened(id, &event, tell);
                Some(call.method_return())
            }
            (MENU, "EventGroup") => {
                let events: Vec<(i32, String, Any, u32)> = call.read1().ok()?;
                events.iter().for_each(|(id, event, ..)| self.happened(*id, event, tell));
                Some(call.method_return().append1(Vec::<i32>::new()))
            }
            // It is always up to date.
            (MENU, "AboutToShow") => Some(call.method_return().append1(false)),
            (MENU, "AboutToShowGroup") => Some(call.method_return().append2(Vec::<i32>::new(), Vec::<i32>::new())),
            _ => None,
        };
        if call.get_no_reply() {
            return None;
        }
        let unknown = || call.error(&"org.freedesktop.DBus.Error.UnknownMethod".into(), c"LivePatch's icon does not have that.");
        Some(answer.unwrap_or_else(unknown))
    }

    fn happened(&mut self, id: i32, event: &str, tell: &impl Fn(Chosen)) {
        if event != "clicked" {
            return;
        }
        match self.lines.iter().find(|(at, _)| *at == id) {
            Some((_, Line::Scene { mixer, scene, .. })) => tell(Chosen { mixer: mixer.clone(), scene: scene.clone() }),
            Some((_, Line::Mixer { mixer, .. })) => {
                let mixer = format!("--mixer={mixer}");
                self.open(Some(&mixer));
            }
            Some((_, Line::Open)) => self.open(None),
            _ => {}
        }
    }

    /// The workspace, or what is asked for. Not as a child of ours: it would end together with the core.
    fn open(&mut self, what: Option<&str>) {
        let mut run = Command::new("systemd-run");
        run.args(["--user", "--collect", "--quiet"]);
        if let Some(token) = self.token.take() {
            run.arg(format!("--setenv=XDG_ACTIVATION_TOKEN={token}"));
        }
        match run.arg(WINDOW).args(what).status() {
            Ok(status) if status.success() => {}
            Ok(status) => eprintln!("The window can not be opened: {status}"),
            Err(why) => eprintln!("The window can not be opened: {why}"),
        }
    }

    fn layout(&self, parent: i32) -> Option<(i32, PropMap, Vec<Variant<Node>>)> {
        if parent != 0 {
            let (id, line) = self.lines.iter().find(|(id, _)| *id == parent)?;
            return Some((*id, look(line), Vec::new()));
        }
        let children = self.lines.iter().map(|(id, line)| Variant((*id, look(line), Vec::new())));
        Some((0, map([("children-display", any("submenu".to_string()))]), children.collect()))
    }

    fn properties(&self, interface: &str) -> PropMap {
        let text = |text: &str| any(text.to_string());
        match interface {
            ITEM => map([
                ("Category", text("ApplicationStatus")),
                ("Id", text(WINDOW)),
                ("Title", text("LivePatch")),
                ("Status", text("Active")),
                ("WindowId", any(0i32)),
                ("IconName", text(WINDOW)),
                ("OverlayIconName", text("")),
                ("AttentionIconName", text("")),
                ("ToolTip", any((WINDOW.to_string(), Vec::<(i32, i32, Vec<u8>)>::new(), "LivePatch".to_string(), self.now()))),
                // So that the left button opens the menu too.
                ("ItemIsMenu", any(true)),
                ("Menu", any(dbus::Path::from(MENU_PATH))),
            ]),
            MENU => map([
                ("Version", any(3u32)),
                ("Status", text("normal")),
                ("TextDirection", text("ltr")),
                ("IconThemePath", any(Vec::<String>::new())),
            ]),
            _ => PropMap::new(),
        }
    }

    /// The scene that is on, for each mixer that has one on.
    fn now(&self) -> String {
        let on = self.mixers.iter().filter_map(|mixer| {
            let scene = &mixer.scenes.iter().find(|scene| scene.on)?.name;
            Some(if self.mixers.len() > 1 { format!("{}: {scene}", mixer.name) } else { scene.clone() })
        });
        // Trays read it as HTML.
        let on = on.collect::<Vec<_>>().join("\n");
        on.replace('&', "&amp;").replace('<', "&lt;").replace('\n', "<br>")
    }
}

fn look(line: &Line) -> PropMap {
    // One underscore would mark a letter to press.
    let label = |name: &str| any(name.replace('_', "__"));
    match line {
        Line::Scene { name, on, .. } => map([
            ("label", label(name)),
            ("toggle-type", any("radio".to_string())),
            ("toggle-state", any(i32::from(*on))),
        ]),
        Line::Heading(name) => map([("label", label(name)), ("enabled", any(false))]),
        Line::Rule => map([("type", any("separator".to_string()))]),
        Line::Mixer { name, .. } => map([("label", label(&format!("Open {name} in a window")))]),
        Line::Open => map([("label", label("Open LivePatch"))]),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_number_keeps_its_meaning() {
        let scene = |id: &str, on| Scene { id: id.into(), name: format!("Scene {id}"), on };
        let mixer = |scenes| vec![Mixer { id: "m".into(), name: "Mixer".into(), scenes }];
        let mut menu = Menu::default();
        assert!(menu.fill(mixer(vec![scene("a", true), scene("b", false)])));
        assert!(!menu.fill(mixer(vec![scene("a", true), scene("b", false)])));
        let b = menu.lines[1].0;
        assert!(menu.fill(mixer(vec![scene("c", false), scene("b", true)])));
        assert_eq!(menu.lines[1].0, b);
        assert_ne!(menu.lines[0].0, 1, "what was scene a");
        assert_eq!(menu.now(), "Scene b");
        assert!(menu.fill(Vec::new()) && menu.lines.is_empty());
    }
}

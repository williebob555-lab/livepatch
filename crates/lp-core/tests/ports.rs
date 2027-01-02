//! Real MIDI ports: what an app or an instrument gets from us, and what we get from it.
//!
//! It needs ALSA's sequencer, `/dev/snd/seq`, so it runs only when asked for:
//! `cargo test -p lp-core --test ports -- --ignored --test-threads 1`

mod bench;

use alsa::seq::{Addr, ClientIter, EvNote, EventType, PortCap, PortIter, PortSubscribe, PortType, Seq};
use bench::*;
use lp_core::midi::port_of;
use lp_core::seq::{Cycle, Door, Post, door, now};
use lp_protocol::Keyboard;
use serde_json::json;
use std::collections::BTreeMap;
use std::ffi::CString;
use std::time::{Duration, Instant};

/// Another program, or an instrument, with one port for both directions.
struct Other {
    seq: Seq,
    port: i32,
    /// What came, and when.
    got: Vec<(u64, EventType, u8)>,
}

impl Other {
    fn new(name: &str) -> Self {
        let name = CString::new(name).unwrap();
        let seq = Seq::open(None, None, true).unwrap();
        seq.set_client_name(&name).unwrap();
        let port = seq.create_simple_port(&name, PortCap::all() - PortCap::NO_EXPORT, PortType::MIDI_GENERIC | PortType::APPLICATION).unwrap();
        Self { seq, port, got: Vec::new() }
    }
    fn me(&self) -> Addr {
        Addr { client: self.seq.client_id().unwrap(), port: self.port }
    }
    /// Connected with our port for apps, both ways.
    fn plug(&self) {
        let ours = ClientIter::new(&self.seq).find(|c| c.get_name() == Ok("LivePatch")).expect("we are there").get_client();
        let port = PortIter::new(&self.seq, ours).next().unwrap().addr();
        for (from, to) in [(port, self.me()), (self.me(), port)] {
            let ties = PortSubscribe::empty().unwrap();
            ties.set_sender(from);
            ties.set_dest(to);
            self.seq.subscribe_port(&ties).unwrap();
        }
    }
    fn hear(&mut self) {
        let mut input = self.seq.input();
        while let Ok(event) = input.event_input() {
            let key = event.get_data::<EvNote>().filter(|_| matches!(event.get_type(), EventType::Noteon | EventType::Noteoff)).map_or(0, |n| n.note);
            self.got.push((now(), event.get_type(), key));
        }
    }
    fn plays(&self, kind: EventType, note: u8, velocity: u8) {
        let mut event = alsa::seq::Event::new(kind, &EvNote { channel: 0, note, velocity, off_velocity: 0, duration: 0 });
        event.set_source(self.port);
        event.set_subs();
        event.set_direct();
        self.seq.event_output_direct(&mut event).unwrap();
    }
    fn ticks(&self, kind: EventType) {
        let mut event = alsa::seq::Event::new(kind, &alsa::seq::EvQueueControl { queue: 0, value: () });
        event.set_source(self.port);
        event.set_subs();
        event.set_direct();
        self.seq.event_output_direct(&mut event).unwrap();
    }
}

/// As the audio does it, in real time. `also` comes before each cycle.
fn run(b: &mut Bench, door: &mut Door, seconds: f32, mut also: impl FnMut()) {
    let long = Duration::from_secs_f64(FRAMES as f64 * 16.0 / f64::from(RATE));
    let mut next = Instant::now();
    for _ in 0..(seconds / long.as_secs_f32()) as usize {
        also();
        // Cycles of 1024, as they are when no low latency is asked for.
        let cycle = Cycle { start: now(), frames: 1024, rate: RATE };
        door.enter(&mut b.renderer, cycle);
        b.graph.poll();
        // SAFETY: there is no buffer.
        unsafe { b.renderer.process(1024, RATE, &[], &[]) };
        door.leave(&b.renderer, cycle);
        next += long;
        std::thread::sleep(next.saturating_duration_since(Instant::now()));
    }
}

#[test]
#[ignore = "needs ALSA's sequencer"]
fn the_clock_arrives_evenly() {
    let (mut door, outside) = door();
    let post = Post::start(outside, || {}).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    let mut app = Other::new("DAW");
    app.plug();
    let mut b = Bench::new(json!({ "c": { "kind": "clock", "name": "C", "config": { "keyboard": "livepatch:nobody" } }, "o": { "kind": "midi-out", "name": "Out" } }), &["c.notes > o.midi"]);
    let mut post = post;
    post.lead(BTreeMap::from([(port_of("o"), String::new())]));
    let listens = std::thread::spawn(move || {
        let end = Instant::now() + Duration::from_secs(6);
        while Instant::now() < end {
            app.hear();
            std::thread::sleep(Duration::from_micros(300));
        }
        app.got
    });
    run(&mut b, &mut door, 5.0, || {});
    let got = listens.join().unwrap();
    assert_eq!(got.iter().filter(|(_, kind, _)| *kind == EventType::Start).count(), 1, "{:?}", &got[..got.len().min(5)]);
    let ticks: Vec<_> = got.iter().filter(|(_, kind, _)| *kind == EventType::Clock).map(|(at, ..)| *at).collect();
    near(ticks.len() as f64, 240.0, 3.0);
    // The cycles are 21 ms and a tick is 20.8 ms, so without the time on each they would come in pairs or not at all.
    let mut off: Vec<_> = ticks.iter().enumerate().skip(10).map(|(i, at)| ((at - ticks[10]) as f64 / 1e6 - (i - 10) as f64 * 1000.0 / 48.0).abs()).collect();
    off.sort_by(f64::total_cmp);
    println!("off by {:.2} ms in the middle, {:.2} ms at most", off[off.len() / 2], off[off.len() - 1]);
    near(off[off.len() * 9 / 10], 0.0, 4.0);
}

#[test]
#[ignore = "needs ALSA's sequencer"]
fn an_app_plays_an_instrument_through_us() {
    let (mut door, outside) = door();
    let mut post = Post::start(outside, || {}).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    let app = Other::new("DAW");
    app.plug();
    let mut volca = Other::new("volca");
    std::thread::sleep(Duration::from_millis(300));
    let listed = |post: &Post| post.instruments().into_iter().map(|Keyboard { id, name }| (id, name)).collect::<Vec<_>>();
    assert!(listed(&post).contains(&("volca:volca".into(), "volca".into())), "{:?}", listed(&post));
    let mut b = Bench::new(
        json!({ "k": { "kind": "midi-in", "name": "K", "config": { "keyboard": "livepatch:apps" } }, "o": { "kind": "midi-out", "name": "Out", "config": { "instrument": "volca:volca" } } }),
        &["k.notes > o.midi"],
    );
    post.lead(BTreeMap::from([(port_of("o"), "volca:volca".into())]));
    run(&mut b, &mut door, 0.3, || {});
    for note in [60, 64, 67] {
        app.plays(EventType::Noteon, note, 99);
    }
    app.ticks(EventType::Clock);
    run(&mut b, &mut door, 0.3, || {});
    app.plays(EventType::Noteoff, 64, 0);
    run(&mut b, &mut door, 0.3, || {});
    volca.hear();
    let notes = |all: &[(u64, EventType, u8)]| all.iter().filter(|(_, k, _)| matches!(k, EventType::Noteon | EventType::Noteoff)).map(|(_, k, n)| (*k == EventType::Noteon, *n)).collect::<Vec<_>>();
    assert_eq!(notes(&volca.got), [(true, 60), (true, 64), (true, 67), (false, 64)]);

    // It is unplugged, and comes back.
    drop(volca);
    std::thread::sleep(Duration::from_millis(300));
    assert!(!listed(&post).iter().any(|(id, _)| id.starts_with("volca")), "{:?}", listed(&post));
    let mut volca = Other::new("volca");
    run(&mut b, &mut door, 0.4, || {});
    app.plays(EventType::Noteon, 72, 99);
    run(&mut b, &mut door, 0.3, || {});
    volca.hear();
    assert_eq!(notes(&volca.got), [(true, 72)]);
    // Nothing goes on when we end.
    drop(post);
    std::thread::sleep(Duration::from_millis(300));
    volca.hear();
    assert_eq!(notes(&volca.got), [(true, 72), (false, 72)]);
}

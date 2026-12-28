//! A plain window that shows what goes through the sound core, and turns a few
//! things in it. It is for trying the core, and says nothing about how
//! LivePatch will look.

use eframe::egui::{self, Align2, Color32, CornerRadius, FontId, RichText, Sense, Slider, Ui, vec2};
use lp_protocol::DeviceDirection;
use lp_try::*;
use serde_json::Value;
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

const GREEN: Color32 = Color32::from_rgb(70, 190, 110);
const ORANGE: Color32 = Color32::from_rgb(235, 150, 50);
const BACK: Color32 = Color32::from_gray(45);
/// Of the meters, in decibels.
const LOWEST: f32 = -60.0;

fn main() -> eframe::Result {
    let size = vec2(500.0, 540.0);
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default().with_inner_size(size).with_app_id("livepatch-window").with_resizable(false),
        ..Default::default()
    };
    eframe::run_native("LivePatch", options, Box::new(|context| {
        context.egui_ctx.set_theme(egui::Theme::Dark);
        context.egui_ctx.all_styles_mut(|style| {
            style.spacing.item_spacing = vec2(8.0, 8.0);
            style.visuals.override_text_color = Some(Color32::from_gray(225));
            style.visuals.weak_text_color = Some(Color32::from_gray(165));
            style.text_styles.values_mut().for_each(|font| font.size += 1.5);
        });
        Ok(Box::new(Window { state: State::begin(), context: context.egui_ctx.clone() }))
    }))
}

enum State {
    /// Starting takes a second or two, so it happens on another thread.
    Starting(Receiver<Done<Live>>),
    On(Box<Live>),
    Off(Option<String>),
}

impl State {
    fn begin() -> Self {
        let (tell, told) = channel();
        std::thread::spawn(move || tell.send(Live::begin()));
        Self::Starting(told)
    }
}

struct Window {
    state: State,
    context: egui::Context,
}

struct Live {
    core: Core,
    /// All that the core says about itself, now and then asked for again.
    welcome: Value,
    asked: Instant,
    drawn: Instant,
    /// Of what goes in, comes out and arrives at the microphone, in decibels.
    meters: [f32; 3],
    turned_down: f32,
}

impl eframe::App for Window {
    fn ui(&mut self, ui: &mut Ui, _: &mut eframe::Frame) {
        egui::CentralPanel::default().frame(egui::Frame::central_panel(ui.style()).inner_margin(18.0)).show(ui, |ui| {
            if let State::Starting(told) = &self.state
                && let Ok(result) = told.try_recv() {
                    self.state = match result {
                        Ok(live) => State::On(Box::new(live)),
                        Err(why) => State::Off(Some(why)),
                    };
                }
            let next = match &mut self.state {
                State::Starting(_) => {
                    ui.heading("LivePatch");
                    ui.horizontal(|ui| (ui.spinner(), ui.label("Starting…")));
                    None
                }
                State::On(live) => live.show(ui),
                State::Off(why) => {
                    ui.heading("LivePatch is off");
                    ui.label(why.as_deref().unwrap_or("All sound goes the way it went before."));
                    ui.button("Turn LivePatch on").clicked().then(State::begin)
                }
            };
            if let Some(next) = next {
                self.state = next;
            }
        });
        // An own pace, and none while nobody can see it.
        let hidden = self.context.input(|i| i.viewport().minimized == Some(true) || i.viewport().occluded == Some(true));
        match self.state {
            State::Off(_) => {}
            _ if hidden => self.context.request_repaint_after(Duration::from_secs(1)),
            _ => self.context.request_repaint_after(Duration::from_millis(33)),
        }
    }
}

impl Live {
    fn begin() -> Done<Self> {
        let (mut core, welcome) = connect_or_start()?;
        if !is_ours(&welcome) {
            return Err("The core has a patch that this window does not know, and leaves it alone.".into());
        }
        if !is_complete(&welcome) {
            let ends = ends(&welcome).or_else(|| {
                let (source, sink) = (find_device(DeviceDirection::Input, "")?, find_device(DeviceDirection::Output, "")?);
                Some(Ends { source: source.id, input: 1, sink: sink.id, output: 1 })
            });
            load(&mut core, &ends.ok_or("There is no sound device with inputs and outputs.")?)?;
            // Later its volume is the user's.
            not_louder();
        }
        let welcome = core.hello()?;
        let now = Instant::now();
        Ok(Self { core, welcome, asked: now, drawn: now, meters: [LOWEST * 2.0; 3], turned_down: 0.0 })
    }

    fn refresh(&mut self) -> Done {
        if self.asked.elapsed() > Duration::from_millis(500) {
            self.asked = Instant::now();
            self.welcome = self.core.hello()?;
        }
        let levels = self.core.levels()?;
        let mut numbers = levels.iter().skip(1);
        // Falls 30 decibels a second, so that it can be read.
        let fall = self.drawn.elapsed().as_secs_f32() * 30.0;
        self.drawn = Instant::now();
        let layout = &self.welcome["layout"];
        let list = |key: &str| layout[key].as_array().into_iter().flatten();
        for cable in list("cables") {
            let channels = cable["channels"].as_u64().unwrap_or(0) as usize;
            let peak = numbers.by_ref().take(channels).fold(0.0f32, |peak, l| peak.max(*l));
            let Some(place) = [MUSIC_IN, MUSIC_OUT, MIC].iter().position(|c| cable["cable"] == *c) else { continue };
            self.meters[place] = (20.0 * peak.max(1e-6).log10()).max(self.meters[place] - fall);
        }
        for meter in list("meters") {
            numbers.by_ref().take(meter["channels"].as_u64().unwrap_or(0) as usize).for_each(drop);
        }
        for reading in list("readings") {
            let now = numbers.next().copied().unwrap_or(0.0);
            if reading["block"] == COMPRESSOR {
                self.turned_down = if now.is_nan() { 0.0 } else { now };
            }
        }
        Ok(())
    }

    fn value(&self, block: &str, param: &str) -> f64 {
        self.welcome["patch"]["blocks"][block]["params"][param].as_f64().unwrap_or(0.0)
    }

    fn turn(&mut self, block: &str, param: &str, value: f64) {
        if self.core.turn(block, param, value).is_ok() {
            self.welcome["patch"]["blocks"][block]["params"][param] = value.into();
        }
    }

    fn show(&mut self, ui: &mut Ui) -> Option<State> {
        if let Err(why) = self.refresh() {
            return Some(State::Off(Some(why)));
        }
        let status = &self.welcome["status"];
        let running = status["running"] == true;
        ui.horizontal(|ui| {
            ui.heading("LivePatch");
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if running {
                    let (rate, samples) = (status["rate"].as_f64().unwrap_or(1.0), status["quantum"].as_f64().unwrap_or(0.0));
                    ui.label(format!("{} kHz, {:.1} ms", rate / 1000.0, samples / rate * 1000.0));
                    ui.colored_label(GREEN, "Sound is running");
                } else {
                    ui.weak("Resting, no app uses it");
                }
            });
        });
        for problem in status["problems"].as_array().into_iter().flatten() {
            ui.colored_label(ORANGE, problem["message"].as_str().unwrap_or_default());
        }
        let ends = ends(&self.welcome);
        let name = |id: &str| {
            let device = self.welcome["devices"].as_array().into_iter().flatten().find(|d| d["id"] == id);
            device.and_then(|d| d["name"].as_str()).unwrap_or("not connected").to_string()
        };
        let (from, to) = ends.map_or_else(Default::default, |e| {
            (format!("{}, input {}", name(&e.source), e.input), format!("{}, outputs {} and {}", name(&e.sink), e.output, e.output + 1))
        });
        let [into, out, mic] = self.meters;

        ui.add_space(4.0);
        group(ui, "Music", |ui| {
            meter(ui, "In, from your apps", into);
            ui.separator();
            let mut on = self.value(COMPRESSOR, "on") >= 0.5;
            if ui.checkbox(&mut on, "Compressor").changed() {
                // Set above what plays, it would do nothing and look broken.
                if on && into > LOWEST && self.value(COMPRESSOR, "threshold") > f64::from(into) {
                    self.turn(COMPRESSOR, "threshold", f64::from(into - 10.0).round().max(-60.0));
                }
                self.turn(COMPRESSOR, "on", if on { 1.0 } else { 0.0 });
            }
            ui.add_enabled_ui(on, |ui| {
                let mut threshold = self.value(COMPRESSOR, "threshold");
                if slider(ui, "Turns down above", &mut threshold, -60.0..=0.0) {
                    self.turn(COMPRESSOR, "threshold", threshold);
                }
                let down = self.turned_down;
                bar(ui, "Turned down by", down / 30.0, ORANGE, &format!("{down:.1} dB"));
            });
            ui.separator();
            let mut volume = self.value(DESK, VOLUME);
            if slider(ui, "Volume", &mut volume, -60.0..=10.0) {
                self.turn(DESK, VOLUME, volume);
            }
            let mut mute = self.value(DESK, MUTE) >= 0.5;
            if ui.checkbox(&mut mute, "Mute").changed() {
                self.turn(DESK, MUTE, if mute { 1.0 } else { 0.0 });
            }
            ui.separator();
            meter(ui, "Out", out);
            ui.weak(format!("to {to}"));
            if into <= LOWEST {
                let hint = "Nothing comes in. Play something, click the speaker icon in the taskbar, and choose LivePatch as the output.";
                ui.colored_label(ORANGE, hint);
            } else {
                // The window keeps its size.
                ui.label("");
                ui.label("");
            }
        });
        group(ui, "Microphone", |ui| {
            meter(ui, "LivePatch Mic", mic);
            ui.weak(format!("from {from}. Choose it in Discord as the input device."));
        });
        ui.horizontal(|ui| {
            let off = ui.button("Turn LivePatch off").clicked();
            ui.weak("Closing this window leaves it on.");
            off.then(|| State::Off(turn_off().err()))
        }).inner
    }
}

fn group(ui: &mut Ui, title: &str, content: impl FnOnce(&mut Ui)) {
    ui.group(|ui| {
        ui.set_width(ui.available_width());
        ui.label(RichText::new(title).strong());
        content(ui);
    });
}

const LABEL: f32 = 130.0;

fn row(ui: &mut Ui, label: &str, content: impl FnOnce(&mut Ui)) {
    ui.horizontal(|ui| {
        ui.allocate_ui_with_layout(vec2(LABEL, 20.0), egui::Layout::left_to_right(egui::Align::Center), |ui| {
            ui.set_min_width(LABEL);
            ui.label(label);
        });
        content(ui);
    });
}

fn slider(ui: &mut Ui, label: &str, value: &mut f64, range: std::ops::RangeInclusive<f64>) -> bool {
    let mut changed = false;
    row(ui, label, |ui| {
        ui.spacing_mut().slider_width = ui.available_width() - 80.0;
        changed = ui.add(Slider::new(value, range).fixed_decimals(0).suffix(" dB")).changed();
    });
    changed
}

fn meter(ui: &mut Ui, label: &str, decibels: f32) {
    let text = if decibels <= LOWEST { "silent".into() } else { format!("{decibels:.0} dB") };
    bar(ui, label, 1.0 - decibels / LOWEST, GREEN, &text);
}

fn bar(ui: &mut Ui, label: &str, share: f32, color: Color32, text: &str) {
    row(ui, label, |ui| {
        let (place, _) = ui.allocate_exact_size(vec2(ui.available_width() - 70.0, 14.0), Sense::hover());
        let mut full = place;
        full.set_width(place.width() * share.clamp(0.0, 1.0));
        let color = if ui.is_enabled() { color } else { color.gamma_multiply(0.4) };
        ui.painter().rect_filled(place, CornerRadius::same(3), BACK);
        ui.painter().rect_filled(full, CornerRadius::same(3), color);
        let at = place.right_center() + vec2(10.0, 0.0);
        ui.painter().text(at, Align2::LEFT_CENTER, text, FontId::proportional(14.0), ui.visuals().text_color());
    });
}

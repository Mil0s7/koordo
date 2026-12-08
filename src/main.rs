#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;

use eframe::egui::{
    self, vec2, Align2, Color32, FontData, FontDefinitions, FontFamily, FontId, Frame, Margin,
    Panel, Rect, RichText, ScrollArea, Sense, Stroke, Ui,
};
use engine::{Config, Event};

const fn rgb(c: u32) -> Color32 {
    Color32::from_rgb((c >> 16) as u8, (c >> 8) as u8, c as u8)
}
const RAIL: Color32 = rgb(0x121214);
const CHAT: Color32 = rgb(0x1a1a1e);
const INPUT: Color32 = rgb(0x222327);
const HOVER: Color32 = rgb(0x1d1d1e);
const ACTIVE: Color32 = rgb(0x2c2c30);
const LINE: Color32 = rgb(0x28282d);
const TEXT: Color32 = rgb(0xdfe0e2);
const MUTED: Color32 = rgb(0x94959c);
const WHITE: Color32 = Color32::WHITE;
const GREEN: Color32 = rgb(0x43a25a);
const RED: Color32 = rgb(0xda3e44);
const YELLOW: Color32 = rgb(0xca9654);
const ORANGE: Color32 = rgb(0xc27c0e);
const PURPLE: Color32 = rgb(0x9b59b6);

const IDEAS: &str = "pomysły";
/// (kanał, opis dla kanału, który jeszcze nie działa)
const CHANNELS: &[(&str, &str)] = &[
    (IDEAS, ""),
    ("budowa", "Tu będzie pętla plan → kod → testy → poprawki (krok 2 i 3)."),
    ("decyzje", "Tu zespół będzie czekał na Twoją odpowiedź (krok 3)."),
];

const SYSTEM: &str = "Jesteś doświadczonym programistą i koordynatorem projektu. Rozmawiasz po polsku \
w czacie, który nie renderuje markdowna, więc pisz zwykłym tekstem. Proponuj konkretne pomysły, \
drobiazgi rozstrzygaj sam i mów co wybrałeś, a o duże decyzje pytaj po jednej. Na tym etapie możesz \
tylko czytać pliki projektu.";

struct Post {
    author: &'static str,
    color: Color32,
    text: String,
}

struct App {
    config: Result<Config, String>,
    channel: &'static str,
    log: Vec<Post>,
    draft: String,
    session: Option<String>,
    run: Option<engine::Run>,
    /// co agent właśnie robi
    activity: String,
}

impl App {
    fn new(config: Result<Config, String>) -> Self {
        Self {
            config,
            channel: IDEAS,
            log: vec![],
            draft: String::new(),
            session: None,
            run: None,
            activity: String::new(),
        }
    }

    fn say(&mut self, author: &'static str, color: Color32, text: String) {
        self.log.push(Post { author, color, text });
    }

    fn send(&mut self, ctx: &egui::Context) {
        let text = self.draft.trim().to_string();
        if text.is_empty() || self.channel != IDEAS || self.run.is_some() {
            return;
        }
        self.draft.clear();
        self.say("Ty", WHITE, text.clone());
        let ctx = ctx.clone();
        let wake = move || ctx.request_repaint();
        let started = self.config.clone().and_then(|config| {
            engine::start(&config, SYSTEM, &text, self.session.as_deref(), wake)
        });
        match started {
            Ok(run) => {
                self.run = Some(run);
                self.activity = "myśli…".into();
            }
            Err(error) => self.say("mysl", RED, error),
        }
    }

    fn stop(&mut self) {
        if self.run.take().is_some() {
            self.say("mysl", YELLOW, "Zatrzymano.".into());
        }
    }

    fn receive(&mut self) {
        while let Some(Ok(event)) = self.run.as_ref().map(|run| run.events.try_recv()) {
            self.apply(event);
        }
    }

    fn apply(&mut self, event: Event) {
        match event {
            Event::Session(id) => self.session = Some(id),
            Event::Text(text) => self.say("Koordynator", ORANGE, text),
            Event::Tool(name) => self.activity = format!("używa: {name}"),
            Event::Error(error) => self.say("mysl", RED, error),
            Event::Done => self.run = None,
        }
    }
}

fn font(size: f32) -> FontId {
    FontId::proportional(size)
}

fn bold(size: f32) -> FontId {
    FontId::new(size, FontFamily::Name("bold".into()))
}

fn label(ui: &Ui, pos: egui::Pos2, text: &str, id: FontId, color: Color32) {
    ui.painter().text(pos, Align2::LEFT_CENTER, text, id, color);
}

fn avatar(ui: &Ui, center: egui::Pos2, radius: f32, name: &str, color: Color32) {
    ui.painter().circle_filled(center, radius, color.gamma_multiply(0.6));
    let initial: String = name.chars().take(1).flat_map(char::to_uppercase).collect();
    ui.painter().text(center, Align2::CENTER_CENTER, initial, bold(radius), WHITE);
}

fn row(ui: &mut Ui, height: f32, sense: Sense) -> (Rect, egui::Response) {
    ui.allocate_exact_size(vec2(ui.available_width(), height), sense)
}

fn rail(ui: &mut Ui) {
    let (r, _) = row(ui, 60.0, Sense::hover());
    let icon = Rect::from_center_size(r.center(), vec2(40.0, 40.0));
    ui.painter().rect_filled(icon, 12, rgb(0x5865f2));
    ui.painter().text(icon.center(), Align2::CENTER_CENTER, "M", bold(18.0), WHITE);
}

fn channels(ui: &mut Ui, app: &mut App) {
    let (head, _) = row(ui, 48.0, Sense::hover());
    let folder = app.config.as_ref().ok().and_then(|c| c.folder.canonicalize().ok());
    let name = folder.as_ref().and_then(|f| f.file_name()).map(|n| n.to_string_lossy().into_owned());
    label(ui, head.left_center() + vec2(16.0, 0.0), name.as_deref().unwrap_or("projekt"), bold(16.0), WHITE);
    ui.painter().hline(head.x_range(), head.bottom(), Stroke::new(1.0, LINE));
    ui.add_space(12.0);

    for &(name, _) in CHANNELS {
        let (r, resp) = row(ui, 36.0, Sense::click());
        resp.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, true, name));
        let active = app.channel == name;
        if active || resp.hovered() {
            ui.painter().rect_filled(r.shrink2(vec2(8.0, 1.0)), 8, if active { ACTIVE } else { HOVER });
        }
        label(ui, r.left_center() + vec2(18.0, 0.0), "#", font(22.0), MUTED);
        label(ui, r.left_center() + vec2(44.0, 0.0), name, font(16.0), if active { WHITE } else { MUTED });
        if resp.clicked() {
            app.channel = name;
        }
    }
}

fn members(ui: &mut Ui, app: &App) {
    let (model, effort) = match &app.config {
        Ok(c) => (c.model.as_str(), c.effort.as_str()),
        Err(_) => ("?", "?"),
    };
    let coordinator = match &app.run {
        Some(_) => (YELLOW, app.activity.clone()),
        None => (GREEN, format!("claude · {model} · {effort}")),
    };
    let team = [
        ("Koordynator", ORANGE, coordinator),
        ("Programista", PURPLE, (MUTED, "krok 2".to_string())),
        ("Recenzent", PURPLE, (MUTED, "krok 2".to_string())),
    ];
    let (r, _) = row(ui, 40.0, Sense::hover());
    label(ui, r.left_bottom() + vec2(20.0, -12.0), "Zespół", font(14.0), MUTED);
    for (name, color, (status, about)) in team {
        let (r, _) = row(ui, 44.0, Sense::hover());
        let c = r.left_center() + vec2(32.0, 0.0);
        avatar(ui, c, 16.0, name, color);
        ui.painter().circle_filled(c + vec2(11.0, 11.0), 7.0, CHAT);
        ui.painter().circle_filled(c + vec2(11.0, 11.0), 5.0, status);
        label(ui, c + vec2(28.0, -8.0), name, font(16.0), color);
        label(ui, c + vec2(28.0, 10.0), &about, font(12.0), MUTED);
    }
}

fn message(ui: &mut Ui, post: &Post) {
    ui.add_space(14.0);
    ui.horizontal_top(|ui| {
        ui.add_space(20.0);
        let (r, _) = ui.allocate_exact_size(vec2(40.0, 40.0), Sense::hover());
        avatar(ui, r.center(), 20.0, post.author, post.color);
        ui.add_space(20.0);
        ui.vertical(|ui| {
            ui.set_width((ui.available_width() - 30.0).max(50.0));
            ui.label(RichText::new(post.author).font(bold(16.0)).color(post.color));
            // zwykły Label, żeby tekst dało się zaznaczyć i skopiować
            ui.add(egui::Label::new(RichText::new(&post.text).font(font(16.0)).color(TEXT)).wrap());
        });
    });
}

fn input(ui: &mut Ui, app: &mut App) {
    Frame::new().fill(INPUT).corner_radius(8).inner_margin(Margin::symmetric(18, 14)).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.horizontal(|ui| {
            let enabled = app.channel == IDEAS;
            let hint = if !enabled {
                "Ten kanał jeszcze nie działa.".to_string()
            } else if app.run.is_some() {
                "Koordynator pracuje…".to_string()
            } else {
                format!("Napisz na #{}  (Shift+Enter: nowa linia)", app.channel)
            };
            let width = if app.run.is_some() { ui.available_width() - 90.0 } else { ui.available_width() };
            let shift_enter = egui::KeyboardShortcut::new(egui::Modifiers::SHIFT, egui::Key::Enter);
            let edit = egui::TextEdit::multiline(&mut app.draft)
                .hint_text(hint)
                .font(font(16.0))
                .frame(Frame::NONE)
                .desired_rows(1)
                .return_key(shift_enter)
                .desired_width(width);
            let resp = ui.add_enabled(enabled, edit);
            if resp.has_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter) && !i.modifiers.shift) {
                app.send(ui.ctx());
            }
            if app.run.is_some() && ui.button(RichText::new("⏹ Stop").color(RED)).clicked() {
                app.stop();
            }
        });
    });
}

impl eframe::App for App {
    fn logic(&mut self, _: &egui::Context, _: &mut eframe::Frame) {
        self.receive();
    }

    fn ui(&mut self, ui: &mut Ui, _: &mut eframe::Frame) {
        ui.spacing_mut().item_spacing = vec2(0.0, 0.0);
        let flat = |fill: Color32| Frame::new().fill(fill);
        let side = |p: Panel, width: f32| p.exact_size(width).resizable(false);

        side(Panel::left("rail"), 72.0).show_separator_line(false).frame(flat(RAIL)).show(ui, rail);
        side(Panel::left("channels"), 240.0).frame(flat(RAIL)).show(ui, |ui| channels(ui, self));
        side(Panel::right("members"), 264.0).frame(flat(CHAT)).show(ui, |ui| members(ui, self));
        Panel::top("header").exact_size(48.0).frame(flat(CHAT)).show(ui, |ui| {
            let r = ui.max_rect();
            label(ui, r.left_center() + vec2(18.0, 0.0), "#", font(24.0), MUTED);
            label(ui, r.left_center() + vec2(52.0, 0.0), self.channel, bold(16.0), WHITE);
        });
        Panel::bottom("input")
            .show_separator_line(false)
            .frame(flat(CHAT).inner_margin(Margin::symmetric(10, 10)))
            .show(ui, |ui| input(ui, self));
        egui::CentralPanel::default().frame(flat(CHAT)).show(ui, |ui| {
            ScrollArea::vertical().id_salt(self.channel).auto_shrink(false).stick_to_bottom(true).show(ui, |ui| {
                let system = |text: &str| Post { author: "mysl", color: MUTED, text: text.into() };
                let about = CHANNELS.iter().find(|c| c.0 == self.channel).map_or("", |c| c.1);
                if !about.is_empty() {
                    message(ui, &system(about));
                    return;
                }
                if self.log.is_empty() {
                    message(ui, &system("Napisz, co chcesz zbudować."));
                }
                self.log.iter().for_each(|post| message(ui, post));
                ui.add_space(14.0);
            });
        });
    }
}

/// Segoe UI z Windowsa; bez niego zostają domyślne fonty egui.
fn fonts() -> FontDefinitions {
    let mut fonts = FontDefinitions::default();
    let fallback = fonts.families[&FontFamily::Proportional].clone();
    for (family, file) in [
        (FontFamily::Proportional, "segoeui.ttf"),
        (FontFamily::Name("bold".into()), "seguisb.ttf"),
    ] {
        let list = fonts.families.entry(family).or_insert_with(|| fallback.clone());
        if let Ok(bytes) = std::fs::read(format!("C:\\Windows\\Fonts\\{file}")) {
            fonts.font_data.insert(file.into(), FontData::from_owned(bytes).into());
            list.insert(0, file.into());
        }
    }
    fonts
}

fn main() -> eframe::Result {
    let config = Config::parse(std::fs::read_to_string("mysl.json").ok().as_deref());
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1280.0, 800.0])
            .with_min_inner_size([900.0, 500.0]),
        ..Default::default()
    };
    eframe::run_native("mysl", options, Box::new(|cc| {
        cc.egui_ctx.set_fonts(fonts());
        cc.egui_ctx.set_theme(egui::Theme::Dark);
        Ok(Box::new(App::new(config)))
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn events_update_chat() {
        let mut app = App::new(Config::parse(None));
        app.apply(Event::Session("s1".into()));
        app.apply(Event::Tool("Read".into()));
        app.apply(Event::Text("hej".into()));
        app.apply(Event::Done);
        assert_eq!(app.session.as_deref(), Some("s1"));
        assert_eq!(app.activity, "używa: Read");
        assert!(matches!(&app.log[..], [p] if p.author == "Koordynator" && p.text == "hej"));
    }
}

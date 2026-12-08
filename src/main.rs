#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;
mod roles;

use eframe::egui::{
    self, vec2, Align2, Color32, FontData, FontDefinitions, FontFamily, FontId, Frame, Margin,
    Panel, Rect, RichText, ScrollArea, Sense, Stroke, Ui,
};
use engine::{Config, Event, Tool};
use std::collections::HashMap;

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
const ROLE_COLORS: [Color32; 5] = [ORANGE, PURPLE, rgb(0x3498db), rgb(0xe91e63), rgb(0x1abc9c)];
const CONFIG: &str = "mysl.json";

const IDEAS: &str = "pomysły";
/// (kanał, opis dla kanału, który jeszcze nie działa)
const CHANNELS: &[(&str, &str)] = &[
    (IDEAS, ""),
    ("budowa", "Tu będzie pętla plan → kod → testy → poprawki (krok 2 i 3)."),
    ("decyzje", "Tu zespół będzie czekał na Twoją odpowiedź (krok 3)."),
];

struct Post {
    author: String,
    color: Color32,
    text: String,
}

/// Stan jednej roli: jej rozmowa i ewentualnie działający proces.
#[derive(Default)]
struct Agent {
    session: Option<String>,
    run: Option<engine::Run>,
    /// co agent właśnie robi
    activity: String,
}

struct App {
    config: Result<Config, String>,
    channel: &'static str,
    log: Vec<Post>,
    draft: String,
    /// rola, do której piszesz
    selected: usize,
    agents: HashMap<String, Agent>,
    editor: Option<roles::Editor>,
}

impl App {
    fn new(config: Result<Config, String>) -> Self {
        Self {
            config,
            channel: IDEAS,
            log: vec![],
            draft: String::new(),
            selected: 0,
            agents: HashMap::new(),
            editor: None,
        }
    }

    fn role(&self) -> Option<&engine::Role> {
        self.config.as_ref().ok()?.roles.get(self.selected)
    }

    fn busy(&self, name: &str) -> bool {
        self.agents.get(name).is_some_and(|a| a.run.is_some())
    }

    fn say(&mut self, author: &str, color: Color32, text: String) {
        self.log.push(Post { author: author.into(), color, text });
    }

    fn send(&mut self, ctx: &egui::Context) {
        let text = self.draft.trim().to_string();
        if text.is_empty() || self.channel != IDEAS {
            return;
        }
        let (folder, role) = match (&self.config, self.role()) {
            (Ok(config), Some(role)) => (config.folder.clone(), role.clone()),
            (Err(error), _) => return self.say("mysl", RED, error.clone()),
            _ => return,
        };
        if self.busy(&role.name) {
            return;
        }
        self.draft.clear();
        self.say("Ty", WHITE, format!("@{} {text}", role.name));
        let ctx = ctx.clone();
        let wake = move || ctx.request_repaint();
        let agent = self.agents.entry(role.name.clone()).or_default();
        match engine::start(&folder, &role, &text, agent.session.as_deref(), wake) {
            Ok(run) => {
                agent.run = Some(run);
                agent.activity = "myśli…".into();
            }
            Err(error) => self.say("mysl", RED, error),
        }
    }

    fn stop_all(&mut self) {
        // upuszczenie Run zabija proces
        let stopped = self.agents.values_mut().filter_map(|a| a.run.take()).count();
        if stopped > 0 {
            self.say("mysl", YELLOW, format!("Zatrzymano: {stopped}."));
        }
    }

    fn receive(&mut self) {
        let events: Vec<(String, Event)> = self
            .agents
            .iter()
            .flat_map(|(name, agent)| {
                agent.run.iter().flat_map(move |run| run.events.try_iter().map(move |e| (name.clone(), e)))
            })
            .collect();
        for (name, event) in events {
            self.apply(&name, event);
        }
    }

    fn apply(&mut self, name: &str, event: Event) {
        let roles = self.config.as_ref().map(|c| c.roles.as_slice()).unwrap_or_default();
        let color = ROLE_COLORS[roles.iter().position(|r| r.name == name).unwrap_or(0) % ROLE_COLORS.len()];
        let agent = self.agents.entry(name.into()).or_default();
        match event {
            Event::Session(id) => agent.session = Some(id),
            Event::Activity(what) => agent.activity = what,
            Event::Done => agent.run = None,
            Event::Text(text) => self.say(name, color, text),
            Event::Error(error) => self.say("mysl", RED, format!("{name}: {error}")),
        }
    }

    /// Nowe ustawienia z edytora. Rozmowa roli zostaje, o ile nie zmieniło się jej narzędzie.
    fn replace_config(&mut self, new: Config) {
        let old = self.config.as_ref().map(|c| c.roles.clone()).unwrap_or_default();
        self.agents.retain(|name, _| {
            let tool = |roles: &[engine::Role]| -> Option<Tool> { roles.iter().find(|r| &r.name == name).map(|r| r.tool) };
            tool(&old).is_some() && tool(&old) == tool(&new.roles)
        });
        self.selected = self.selected.min(new.roles.len().saturating_sub(1));
        self.config = Ok(new);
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

fn members(ui: &mut Ui, app: &mut App) {
    let (r, _) = row(ui, 40.0, Sense::hover());
    label(ui, r.left_bottom() + vec2(20.0, -12.0), "Zespół — kliknij, do kogo piszesz", font(13.0), MUTED);
    let roles = match &app.config {
        Ok(config) => config.roles.clone(),
        Err(error) => {
            ui.add(egui::Label::new(RichText::new(error).color(RED)).wrap());
            return;
        }
    };
    ScrollArea::vertical().id_salt("members").show(ui, |ui| {
        for (i, role) in roles.iter().enumerate() {
            let (r, resp) = row(ui, 46.0, Sense::click());
            resp.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, true, &role.name));
            let selected = i == app.selected;
            if selected || resp.hovered() {
                ui.painter().rect_filled(r.shrink2(vec2(8.0, 1.0)), 8, if selected { ACTIVE } else { HOVER });
            }
            if resp.clicked() {
                app.selected = i;
            }
            let color = ROLE_COLORS[i % ROLE_COLORS.len()];
            let (status, about) = match app.agents.get(&role.name).filter(|a| a.run.is_some()) {
                Some(agent) => (YELLOW, agent.activity.clone()),
                None => {
                    let model = role.model.rsplit('/').next().unwrap_or_default();
                    let parts = [role.tool.name(), model, &role.effort];
                    (GREEN, parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" · "))
                }
            };
            let c = r.left_center() + vec2(32.0, 0.0);
            avatar(ui, c, 16.0, &role.name, color);
            ui.painter().circle_filled(c + vec2(11.0, 11.0), 7.0, CHAT);
            ui.painter().circle_filled(c + vec2(11.0, 11.0), 5.0, status);
            label(ui, c + vec2(28.0, -8.0), &role.name, font(16.0), color);
            label(ui, c + vec2(28.0, 10.0), &about, font(12.0), MUTED);
        }
        ui.add_space(12.0);
        ui.horizontal(|ui| {
            ui.add_space(20.0);
            if ui.button("⚙ Role i modele").clicked() {
                app.editor = app.config.clone().ok().map(roles::Editor::new);
            }
        });
    });
}

fn message(ui: &mut Ui, post: &Post) {
    ui.add_space(14.0);
    ui.horizontal_top(|ui| {
        ui.add_space(20.0);
        let (r, _) = ui.allocate_exact_size(vec2(40.0, 40.0), Sense::hover());
        avatar(ui, r.center(), 20.0, &post.author, post.color);
        ui.add_space(20.0);
        ui.vertical(|ui| {
            ui.set_width((ui.available_width() - 30.0).max(50.0));
            ui.label(RichText::new(&post.author).font(bold(16.0)).color(post.color));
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
            let to = app.role().map(|r| r.name.clone()).unwrap_or_default();
            let hint = if !enabled {
                "Ten kanał jeszcze nie działa.".to_string()
            } else if app.busy(&to) {
                format!("{to} pracuje… możesz wybrać inną rolę po prawej")
            } else {
                format!("Napisz do: {to}  (Shift+Enter: nowa linia)")
            };
            let working = app.agents.values().any(|a| a.run.is_some());
            let width = if working { ui.available_width() - 130.0 } else { ui.available_width() };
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
            if working && ui.button(RichText::new("⏹ Stop wszystko").color(RED)).clicked() {
                app.stop_all();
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
        roles::window(ui.ctx(), self);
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
                let system = |text: &str| Post { author: "mysl".into(), color: MUTED, text: text.into() };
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
    let config = Config::parse(std::fs::read_to_string(CONFIG).ok().as_deref());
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
        app.apply("Koordynator", Event::Session("s1".into()));
        app.apply("Koordynator", Event::Activity("używa: Read".into()));
        app.apply("Koordynator", Event::Text("hej".into()));
        let agent = &app.agents["Koordynator"];
        assert_eq!((agent.session.as_deref(), agent.activity.as_str()), (Some("s1"), "używa: Read"));
        assert!(matches!(&app.log[..], [p] if p.author == "Koordynator" && p.text == "hej"));

        let mut config = app.config.clone().unwrap();
        config.roles[0].model = "opus".into();
        app.replace_config(config.clone());
        assert!(app.agents.contains_key("Koordynator"), "sam model nie kasuje rozmowy");
        config.roles[0].tool = Tool::Codex;
        app.replace_config(config);
        assert!(app.agents.is_empty(), "inne narzędzie to nowa rozmowa");
    }
}

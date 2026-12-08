#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;
mod rail;
mod team;

use eframe::egui::{
    self, vec2, Align2, Color32, FontData, FontDefinitions, FontFamily, FontId, Frame, Margin,
    Panel, Rect, RichText, ScrollArea, Sense, Stroke, Ui,
};
use engine::{Account, Config, Event, Tool};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver};
use std::time::{Duration, Instant};

const fn rgb(c: u32) -> Color32 {
    Color32::from_rgb((c >> 16) as u8, (c >> 8) as u8, c as u8)
}
const RAIL: Color32 = rgb(0x121214);
/// wspólny dla paska tytułu okna i paska projektów
const BAR: Color32 = rgb(0x202020);
const CHAT: Color32 = rgb(0x1a1a1e);
const INPUT: Color32 = rgb(0x222327);
const HOVER: Color32 = rgb(0x1d1d1e);
const ACTIVE: Color32 = rgb(0x2c2c30);
const LINE: Color32 = rgb(0x28282d);
const TEXT: Color32 = rgb(0xdfe0e2);
const MUTED: Color32 = rgb(0x94959c);
const WHITE: Color32 = Color32::WHITE;
const BLUE: Color32 = rgb(0x5865f2);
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
    /// narzędzie autora (jego logo na awatarze); None = Ty albo sam program
    tool: Option<Tool>,
    /// godzina wysłania
    time: String,
    /// po ilu sekundach od Twojej wiadomości agent to napisał
    took: Option<u64>,
}

/// Rozmowa jednego agenta i ewentualnie działający proces.
#[derive(Default)]
struct Chat {
    session: Option<String>,
    run: Option<engine::Run>,
    /// kroki od ostatniej wiadomości agenta; ostatni to ten, który trwa
    steps: Vec<String>,
    /// kiedy poszła ostatnia wiadomość do niego
    started: Option<Instant>,
}

impl Chat {
    /// Co agent właśnie robi.
    fn activity(&self) -> &str {
        self.steps.last().map_or("Myśli…", String::as_str)
    }
}

/// Jeden projekt: jego zespół i rozmowa.
struct Project {
    config: Config,
    channel: &'static str,
    log: Vec<Post>,
    draft: String,
    /// agent, do którego piszesz
    selected: String,
    chats: HashMap<String, Chat>,
    role_editor: Option<team::RoleEditor>,
    model_filter: String,
}

impl Project {
    fn new(config: Config) -> Self {
        Self {
            selected: config.agents.first().map(|a| a.name.clone()).unwrap_or_default(),
            config,
            channel: IDEAS,
            log: vec![],
            draft: String::new(),
            chats: HashMap::new(),
            role_editor: None,
            model_filter: String::new(),
        }
    }

    /// Nazwa folderu (dla „.” trzeba ją najpierw rozwinąć).
    fn name(&self) -> String {
        let folder = &self.config.folder;
        let full = if folder.is_relative() { folder.canonicalize().ok() } else { None };
        let name = full.as_deref().unwrap_or(folder).file_name();
        name.map_or_else(|| folder.display().to_string(), |n| n.to_string_lossy().into_owned())
    }

    fn working(&self) -> bool {
        self.chats.values().any(|c| c.run.is_some())
    }

    fn agent(&self, name: &str) -> Option<&engine::Agent> {
        self.config.agents.iter().find(|a| a.name == name)
    }

    fn busy(&self, name: &str) -> bool {
        self.chats.get(name).is_some_and(|c| c.run.is_some())
    }

    /// Kolor roli agenta; bez roli szary.
    fn color(&self, name: &str) -> Color32 {
        let role = self.agent(name).map(|a| a.role.as_str()).unwrap_or_default();
        let roles = &self.config.roles;
        roles.iter().position(|r| r.name == role).map_or(MUTED, role_color)
    }

    fn say(&mut self, author: &str, color: Color32, text: String) {
        let tool = self.agent(author).map(|a| a.tool);
        let took = self.chats.get(author).and_then(|c| c.started).map(|t| t.elapsed().as_secs());
        self.log.push(Post { author: author.into(), color, text, tool, time: clock(), took });
    }

    fn send(&mut self, ctx: &egui::Context) {
        let text = self.draft.trim().to_string();
        if text.is_empty() || self.channel != IDEAS {
            return;
        }
        let config = &self.config;
        let Some(agent) = self.agent(&self.selected).cloned() else {
            return self.say("mysl", RED, "Wybierz po prawej, do kogo piszesz.".into());
        };
        if self.busy(&agent.name) {
            return;
        }
        let role = config.roles.iter().find(|r| r.name == agent.role);
        let instructions = role.map(|r| r.instructions.clone()).unwrap_or_default();
        let folder = config.folder.clone();
        self.draft.clear();
        self.say("Ty", WHITE, format!("@{} {text}", agent.name));
        let ctx = ctx.clone();
        let wake = move || ctx.request_repaint();
        let chat = self.chats.entry(agent.name.clone()).or_default();
        match engine::start(&folder, &agent, &instructions, &text, chat.session.as_deref(), wake) {
            Ok(run) => {
                chat.run = Some(run);
                chat.steps.clear();
                chat.started = Some(Instant::now());
            }
            Err(error) => self.say("mysl", RED, error),
        }
    }

    fn stop_all(&mut self) {
        // upuszczenie Run zabija proces
        let stopped = self.chats.values_mut().filter_map(|c| c.run.take()).count();
        if stopped > 0 {
            self.say("mysl", YELLOW, format!("Zatrzymano: {stopped}."));
        }
    }

    fn receive(&mut self) {
        let events: Vec<(String, Event)> = self
            .chats
            .iter()
            .flat_map(|(name, chat)| {
                chat.run.iter().flat_map(move |run| run.events.try_iter().map(move |e| (name.clone(), e)))
            })
            .collect();
        for (name, event) in events {
            self.apply(&name, event);
        }
    }

    fn apply(&mut self, name: &str, event: Event) {
        let color = self.color(name);
        let chat = self.chats.entry(name.into()).or_default();
        match event {
            Event::Session(id) => chat.session = Some(id),
            Event::Activity(what) => chat.steps.push(what),
            Event::Done => chat.run = None,
            Event::Text(text) => {
                // kroki sprzed tej wiadomości są już za nami
                chat.steps.clear();
                self.say(name, color, text)
            }
            Event::Error(error) => self.say("mysl", RED, format!("{name}: {error}")),
        }
    }

    /// Zmiany z listy zespołu. Zmiana roli lub narzędzia to nowa rozmowa.
    fn change_config(&mut self, new: Config) -> Result<(), String> {
        new.check()?;
        let old = &self.config.agents;
        self.chats.retain(|name, _| {
            let key = |agents: &[engine::Agent]| {
                agents.iter().find(|a| &a.name == name).map(|a| (a.tool, a.role.clone()))
            };
            key(old).is_some() && key(old) == key(&new.agents)
        });
        self.config = new;
        Ok(())
    }
}

type Accounts = HashMap<&'static str, Account>;

struct App {
    /// nigdy nie jest pusta
    projects: Vec<Project>,
    current: usize,
    /// wynik sprawdzenia, na czym jesteś zalogowany; brak wpisu = jeszcze sprawdzam
    accounts: Accounts,
    found: Option<Receiver<(Tool, Account)>>,
    /// plik ustawień
    path: PathBuf,
    /// to, co jest w pliku; różnica oznacza, że trzeba zapisać
    saved: Vec<Config>,
    /// błąd wczytania: wtedy niczego nie zapisujemy, żeby nie nadpisać pliku
    broken: bool,
}

impl App {
    fn new(loaded: Result<Vec<Config>, String>) -> Self {
        let (configs, error) = match loaded {
            Ok(configs) => (configs, None),
            Err(error) => (engine::load(None).expect("ustawienia domyślne"), Some(error)),
        };
        let mut app = Self {
            saved: configs.clone(),
            projects: configs.into_iter().map(Project::new).collect(),
            current: 0,
            accounts: HashMap::new(),
            found: None,
            path: CONFIG.into(),
            broken: error.is_some(),
        };
        if let Some(error) = error {
            app.projects[0].say("mysl", RED, format!("{error}\nPopraw plik i uruchom ponownie; nie nadpiszę go."));
        }
        app
    }

    fn project(&mut self) -> &mut Project {
        &mut self.projects[self.current]
    }

    fn detect_accounts(&mut self, ctx: &egui::Context) {
        let (tx, rx) = channel();
        for tool in Tool::ALL {
            let (tx, ctx) = (tx.clone(), ctx.clone());
            std::thread::spawn(move || {
                let _ = tx.send((tool, engine::account(tool)));
                ctx.request_repaint();
            });
        }
        self.found = Some(rx);
    }

    /// Dodaje folder z kopią zespołu bieżącego projektu; już dodany tylko otwiera.
    fn add_project(&mut self, folder: PathBuf) {
        let same = |p: &Project| p.config.folder.canonicalize().ok() == folder.canonicalize().ok();
        if let Some(i) = self.projects.iter().position(same) {
            self.current = i;
            return;
        }
        let config = Config { folder, ..self.project().config.clone() };
        self.projects.push(Project::new(config));
        self.current = self.projects.len() - 1;
    }

    /// Tylko z listy; pliki projektu zostają. Działający agenci są zatrzymywani.
    fn remove_project(&mut self, index: usize) {
        if self.projects.len() > 1 {
            self.projects.remove(index);
            if self.current >= index {
                self.current = self.current.saturating_sub(1);
            }
        }
    }

    /// Zapisuje ustawienia, gdy coś się w nich zmieniło.
    fn persist(&mut self) {
        let now: Vec<Config> = self.projects.iter().map(|p| p.config.clone()).collect();
        if self.broken || now == self.saved {
            return;
        }
        if let Err(error) = engine::save(&now, &self.path) {
            self.project().say("mysl", RED, error);
        }
        // także po błędzie, żeby nie powtarzać go w każdej klatce
        self.saved = now;
    }
}

fn role_color(index: usize) -> Color32 {
    ROLE_COLORS[index % ROLE_COLORS.len()]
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

/// Awatar agenta: białe logo narzędzia na kole w jego kolorze.
/// Znaki należą do właścicieli i służą tylko do pokazania, które narzędzie odpowiada.
fn logo(ui: &Ui, center: egui::Pos2, radius: f32, tool: Tool) {
    let (source, background) = match tool {
        Tool::Claude => (egui::include_image!("../assets/claude.svg"), rgb(0xd97757)),
        Tool::Codex => (egui::include_image!("../assets/openai.svg"), rgb(0x2f3340)),
        Tool::OpenCode => (egui::include_image!("../assets/opencode.svg"), rgb(0x2f3340)),
    };
    ui.painter().circle_filled(center, radius, background);
    let mark = Rect::from_center_size(center, vec2(radius * 1.2, radius * 1.2));
    egui::Image::new(source).fit_to_exact_size(mark.size()).paint_at(ui, mark);
}

fn row(ui: &mut Ui, height: f32, sense: Sense) -> (Rect, egui::Response) {
    ui.allocate_exact_size(vec2(ui.available_width(), height), sense)
}

/// Szerokość listy kanałów przeciąga się myszką, jak na Discordzie.
fn channel_panel(ui: &mut Ui, app: &mut App) {
    Panel::left("channels")
        .resizable(true)
        .default_size(240.0)
        .size_range(180.0..=420.0)
        .frame(Frame::new().fill(BAR))
        .show(ui, |ui| channels(ui, app));
}

/// Cienka linia pod paskiem tytułu, ciągnąca obrys zaokrąglonego rogu przez resztę okna.
fn top_edge(ui: &Ui) {
    let r = ui.max_rect();
    ui.painter().hline(r.x_range(), r.top() + 0.5, Stroke::new(1.0, LINE));
}

fn channels(ui: &mut Ui, app: &mut App) {
    // zaokrąglony lewy górny róg jak na Discordzie; pod nim prześwituje kolor paska projektów
    let corner = egui::CornerRadius { nw: 12, ..Default::default() };
    let area = ui.max_rect();
    ui.painter().rect(area, corner, RAIL, Stroke::new(1.0, LINE), egui::StrokeKind::Inside);
    let (head, resp) = row(ui, 48.0, Sense::click());
    if resp.hovered() {
        ui.painter().rect_filled(head.shrink(1.0), corner, HOVER);
    }
    label(ui, head.left_center() + vec2(16.0, 0.0), &app.project().name(), bold(16.0), WHITE);
    // jak nazwa serwera na Discordzie: klik (lewy lub prawy) otwiera menu projektu
    let index = app.current;
    // jedno menu na oba przyciski; dwa na tym samym elemencie zamykałyby się nawzajem
    let command = if resp.secondary_clicked() {
        Some(egui::SetOpenCommand::Bool(true))
    } else {
        resp.clicked().then_some(egui::SetOpenCommand::Toggle)
    };
    egui::Popup::menu(&resp).open_memory(command).show(|ui| rail::project_menu(ui, app, index));
    ui.painter().hline(head.x_range(), head.bottom(), Stroke::new(1.0, LINE));
    ui.add_space(12.0);

    for &(name, _) in CHANNELS {
        let (r, resp) = row(ui, 36.0, Sense::click());
        resp.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, true, name));
        let active = app.project().channel == name;
        if active || resp.hovered() {
            ui.painter().rect_filled(r.shrink2(vec2(8.0, 1.0)), 8, if active { ACTIVE } else { HOVER });
        }
        label(ui, r.left_center() + vec2(18.0, 0.0), "#", font(22.0), MUTED);
        label(ui, r.left_center() + vec2(44.0, 0.0), name, font(16.0), if active { WHITE } else { MUTED });
        if resp.clicked() {
            app.project().channel = name;
        }
    }
}

fn message(ui: &mut Ui, post: &Post) {
    ui.add_space(14.0);
    ui.horizontal_top(|ui| {
        ui.add_space(20.0);
        let (r, _) = ui.allocate_exact_size(vec2(40.0, 40.0), Sense::hover());
        match post.tool {
            Some(tool) => logo(ui, r.center(), 20.0, tool),
            None => avatar(ui, r.center(), 20.0, &post.author, post.color),
        }
        ui.add_space(20.0);
        ui.vertical(|ui| {
            ui.set_width((ui.available_width() - 30.0).max(50.0));
            ui.horizontal(|ui| {
                ui.label(RichText::new(&post.author).font(bold(16.0)).color(post.color));
                let took = post.took.map_or_else(String::new, |s| format!(" · po {}", duration(s)));
                ui.add_space(8.0);
                ui.label(RichText::new(format!("{}{took}", post.time)).font(font(12.0)).color(MUTED));
            });
            // zwykły Label, żeby tekst dało się zaznaczyć i skopiować
            ui.add(egui::Label::new(RichText::new(&post.text).font(font(16.0)).color(TEXT)).wrap());
        });
    });
}

/// „12 s”, „2 min 5 s”.
fn duration(seconds: u64) -> String {
    match seconds / 60 {
        0 => format!("{seconds} s"),
        minutes => format!("{minutes} min {} s", seconds % 60),
    }
}

/// Godzina „19:00” według zegara komputera.
#[cfg(windows)]
fn clock() -> String {
    #[repr(C)]
    #[derive(Default)]
    struct SystemTime {
        year: u16,
        month: u16,
        day_of_week: u16,
        day: u16,
        hour: u16,
        minute: u16,
        second: u16,
        milliseconds: u16,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetLocalTime(time: *mut SystemTime);
    }
    let mut now = SystemTime::default();
    // SAFETY: struktura ma układ SYSTEMTIME i funkcja tylko ją wypełnia
    unsafe { GetLocalTime(&mut now) };
    format!("{:02}:{:02}", now.hour, now.minute)
}

#[cfg(not(windows))]
fn clock() -> String {
    String::new()
}

/// Napis, przez który przepływa jaśniejszy błysk.
fn shimmer(text: &str, time: f32) -> egui::text::LayoutJob {
    let mut job = egui::text::LayoutJob::default();
    let wave = (time * 18.0) % (text.chars().count() as f32 + 12.0) - 6.0;
    for (i, c) in text.chars().enumerate() {
        let light = (1.0 - (i as f32 - wave).abs() / 6.0).max(0.0);
        let color = MUTED.lerp_to_gamma(WHITE, light);
        job.append(&c.to_string(), 0.0, egui::TextFormat { font_id: font(15.0), color, ..Default::default() });
    }
    job
}

/// Odpowiedź w budowie, w miejscu, w którym się pojawi: kto pracuje, jak długo i co już zrobił.
fn pending(ui: &mut Ui, agent: &engine::Agent, chat: &Chat, color: Color32) {
    let time = ui.input(|i| i.time) as f32;
    ui.add_space(18.0);
    ui.horizontal_top(|ui| {
        ui.add_space(20.0);
        let (r, _) = ui.allocate_exact_size(vec2(40.0, 40.0), Sense::hover());
        // pierścień rozchodzący się od awatara
        let phase = (time * 0.8).fract();
        ui.painter().circle_stroke(r.center(), 20.0 + 9.0 * phase, Stroke::new(2.0, color.gamma_multiply(1.0 - phase)));
        logo(ui, r.center(), 20.0, agent.tool);
        ui.add_space(20.0);
        ui.vertical(|ui| {
            ui.horizontal(|ui| {
                ui.label(RichText::new(&agent.name).font(bold(16.0)).color(color));
                ui.add_space(8.0);
                let seconds = chat.started.map_or(0, |t| t.elapsed().as_secs());
                ui.label(RichText::new(duration(seconds)).font(font(12.0)).color(MUTED));
            });
            ui.add_space(4.0);
            let card = Frame::new().fill(INPUT).corner_radius(10).inner_margin(Margin::symmetric(14, 10));
            card.show(ui, |ui| {
                ui.set_width(360.0_f32.min(ui.available_width()));
                let done = chat.steps.len().saturating_sub(1);
                for step in &chat.steps[done.saturating_sub(4)..done] {
                    ui.horizontal(|ui| {
                        ui.label(RichText::new("✔").font(font(13.0)).color(GREEN));
                        ui.add_space(10.0);
                        ui.add(egui::Label::new(RichText::new(step).font(font(14.0)).color(MUTED)).truncate());
                    });
                    ui.add_space(4.0);
                }
                ui.horizontal(|ui| {
                    let (dots, _) = ui.allocate_exact_size(vec2(34.0, 20.0), Sense::hover());
                    for dot in 0..3 {
                        let wave = (time * 6.0 - dot as f32).sin().max(0.0);
                        let center = dots.left_center() + vec2(4.0 + dot as f32 * 11.0, -4.0 * wave);
                        ui.painter().circle_filled(center, 3.5, MUTED.lerp_to_gamma(color, wave));
                    }
                    ui.add_space(8.0);
                    ui.add(egui::Label::new(shimmer(chat.activity(), time)).truncate());
                });
            });
        });
    });
    ui.ctx().request_repaint_after(Duration::from_millis(40));
}

fn input(ui: &mut Ui, app: &mut Project) {
    Frame::new().fill(INPUT).corner_radius(8).inner_margin(Margin::symmetric(18, 14)).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.horizontal(|ui| {
            let enabled = app.channel == IDEAS;
            let to = app.selected.clone();
            let hint = if !enabled {
                "Ten kanał jeszcze nie działa.".to_string()
            } else if app.busy(&to) {
                format!("{to} pracuje… możesz wybrać kogoś innego po prawej")
            } else {
                format!("Napisz do: {to}  (Shift+Enter: nowa linia)")
            };
            let working = app.working();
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
        while let Some((tool, account)) = self.found.as_ref().and_then(|rx| rx.try_recv().ok()) {
            self.accounts.insert(tool.name(), account);
            for project in &mut self.projects {
                team::drop_wrong_efforts(&mut project.config, &self.accounts);
            }
        }
        // także projekty w tle, żeby ich agenci nie czekali na przełączenie
        self.projects.iter_mut().for_each(Project::receive);
    }

    fn ui(&mut self, ui: &mut Ui, _: &mut eframe::Frame) {
        ui.spacing_mut().item_spacing = vec2(0.0, 0.0);
        let flat = |fill: Color32| Frame::new().fill(fill);
        let side = |p: Panel, width: f32| p.exact_size(width).resizable(false);

        side(Panel::left("rail"), 72.0).show_separator_line(false).frame(flat(BAR)).show(ui, |ui| rail::rail(ui, self));
        channel_panel(ui, self);
        let project = &mut self.projects[self.current];
        let accounts = &self.accounts;
        side(Panel::right("members"), 264.0).frame(flat(CHAT)).show(ui, |ui| {
            top_edge(ui);
            team::panel(ui, project, accounts);
        });
        team::role_window(ui.ctx(), project);
        Panel::top("header").exact_size(48.0).frame(flat(CHAT)).show(ui, |ui| {
            let r = ui.max_rect();
            top_edge(ui);
            label(ui, r.left_center() + vec2(18.0, 0.0), "#", font(24.0), MUTED);
            label(ui, r.left_center() + vec2(52.0, 0.0), project.channel, bold(16.0), WHITE);
        });
        Panel::bottom("input")
            .show_separator_line(false)
            .frame(flat(CHAT).inner_margin(Margin::symmetric(10, 10)))
            .show(ui, |ui| input(ui, project));
        egui::CentralPanel::default().frame(flat(CHAT)).show(ui, |ui| {
            // osobne przewijanie dla każdego projektu i kanału
            let scroll = ScrollArea::vertical().id_salt((&project.config.folder, project.channel));
            scroll.auto_shrink(false).stick_to_bottom(true).show(ui, |ui| {
                let system = |text: &str| {
                    let (author, text, time) = ("mysl".into(), text.into(), String::new());
                    Post { author, color: MUTED, text, tool: None, time, took: None }
                };
                let about = CHANNELS.iter().find(|c| c.0 == project.channel).map_or("", |c| c.1);
                if !about.is_empty() {
                    message(ui, &system(about));
                    return;
                }
                if project.log.is_empty() {
                    message(ui, &system("Napisz, co chcesz zbudować."));
                }
                project.log.iter().for_each(|post| message(ui, post));
                for agent in &project.config.agents {
                    if let Some(chat) = project.chats.get(&agent.name).filter(|c| c.run.is_some()) {
                        pending(ui, agent, chat, project.color(&agent.name));
                    }
                }
                ui.add_space(14.0);
            });
        });
        self.persist();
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

/// Windows sam przyciemnia pasek tytułu nieaktywnego okna, więc ustawiamy mu stały kolor (Windows 11).
#[cfg(windows)]
fn paint_title_bar(window: &impl raw_window_handle::HasWindowHandle, color: Color32) {
    use raw_window_handle::RawWindowHandle;
    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmSetWindowAttribute(hwnd: isize, attribute: u32, value: *const u32, size: u32) -> i32;
    }
    const CAPTION_COLOR: u32 = 35;
    let Ok(handle) = window.window_handle() else { return };
    let RawWindowHandle::Win32(handle) = handle.as_raw() else { return };
    let bgr = u32::from_le_bytes([color.r(), color.g(), color.b(), 0]);
    // starszy Windows zwraca błąd i zostawia swój kolor, co jest w porządku
    // SAFETY: uchwyt pochodzi z żywego okna, a wskaźnik pokazuje na 4 bajty
    unsafe { DwmSetWindowAttribute(handle.hwnd.get(), CAPTION_COLOR, &bgr, 4) };
}

fn main() -> eframe::Result {
    let loaded = engine::load(std::fs::read_to_string(CONFIG).ok().as_deref());
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1280.0, 800.0])
            .with_min_inner_size([900.0, 500.0]),
        ..Default::default()
    };
    eframe::run_native("mysl", options, Box::new(|cc| {
        cc.egui_ctx.set_fonts(fonts());
        egui_extras::install_image_loaders(&cc.egui_ctx);
        cc.egui_ctx.set_theme(egui::Theme::Dark);
        #[cfg(windows)]
        paint_title_bar(cc, BAR);
        let mut app = App::new(loaded);
        app.detect_accounts(&cc.egui_ctx);
        Ok(Box::new(app))
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn events_and_changes() {
        let mut project = Project::new(engine::load(None).unwrap().remove(0));
        project.apply("Claude", Event::Session("s1".into()));
        project.apply("Claude", Event::Text("hej".into()));
        project.apply("Claude", Event::Activity("Czyta: a.rs".into()));
        let chat = &project.chats["Claude"];
        assert_eq!((chat.session.as_deref(), chat.activity()), (Some("s1"), "Czyta: a.rs"));
        assert!(matches!(&project.log[..], [p] if p.author == "Claude" && p.text == "hej"));
        assert_eq!((project.log[0].took, duration(12), duration(125)), (None, "12 s".into(), "2 min 5 s".into()));
        project.chats.get_mut("Claude").unwrap().started = Some(Instant::now());
        project.say("Claude", WHITE, "druga".into());
        assert_eq!(project.log[1].took, Some(0));
        project.log.pop();

        let mut config = project.config.clone();
        config.agents[0].model = "opus".into();
        project.change_config(config.clone()).unwrap();
        assert!(project.chats.contains_key("Claude"), "sam model nie kasuje rozmowy");
        config.agents[0].role = "Recenzent".into();
        project.change_config(config).unwrap();
        assert!(project.chats.is_empty(), "inna rola to nowa rozmowa");
    }

    #[test]
    fn projects_are_added_removed_and_saved() {
        let mut app = App::new(engine::load(None));
        app.path = std::env::temp_dir().join(format!("mysl-projects-{}.json", std::process::id()));
        let other = std::env::temp_dir();
        app.add_project(other.clone());
        app.add_project(other.clone());
        assert_eq!((app.projects.len(), app.current), (2, 1), "drugi raz tylko otwiera");
        app.persist();
        let saved = std::fs::read_to_string(&app.path).unwrap();
        assert_eq!(engine::load(Some(&saved)).unwrap()[1].folder, other);

        app.remove_project(1);
        app.remove_project(0);
        assert_eq!((app.projects.len(), app.current), (1, 0), "ostatni zostaje");
        let _ = std::fs::remove_file(&app.path);

        let mut broken = App::new(Err("mysl.json: zepsuty".into()));
        broken.path = app.path.clone();
        broken.add_project(other);
        broken.persist();
        assert!(!broken.path.exists(), "zepsutego pliku nie nadpisujemy");
    }
}

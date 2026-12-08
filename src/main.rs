#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use eframe::egui::{
    self, pos2, text::LayoutJob, vec2, Align2, Color32, FontData, FontDefinitions, FontFamily,
    FontId, Frame, Margin, Panel, Rect, ScrollArea, Sense, Stroke, TextFormat, Ui,
};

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
const PURPLE: Color32 = rgb(0x9b59b6);
const ORANGE: Color32 = rgb(0xc27c0e);
const PINK: Color32 = rgb(0xe91e63);
const BLUE: Color32 = rgb(0x5865f2);
const MENTION: Color32 = rgb(0xaeb6ff);

const SERVERS: &[(&str, u32, u32)] = &[
    ("D", 0x1e1f22, 0), ("M", 0x1565c0, 4), ("G", 0x2e86ab, 38), ("J", 0x8a5a00, 0),
    ("s", 0x222327, 0), ("a", 0x222327, 0), ("WI", 0x222327, 0), ("R", 0x8b1e1e, 7),
    ("k", 0x222327, 0), ("96", 0x9a7b00, 0), ("DE", 0x3a3a40, 0), ("UA", 0x222327, 0),
];

// (kategoria, [(kanał, nieprzeczytane)])
const CHANNELS: &[(&str, &[(&str, u32)])] = &[
    ("informacyjne", &[("✋witajka✋", 0), ("‼tu_wybierz_grupe‼", 0), ("📄ogloszenia📄", 0), ("nicki_do_gier", 0)]),
    ("Rozmowy", &[("ogólny", 2), ("integracja", 1), ("obgadywanie-zajęć", 0), ("memy", 0), ("praktyki-zawodowe", 1)]),
    ("Zajęcia", &[("inteligencja-obliczeniowa", 0), ("metodologia-badań", 0), ("analiza-danych", 0), ("zarządzanie-sieciami", 0), ("internet-rzeczy", 0)]),
];

// (rola, kolor, [(nick, status, opis)])
const MEMBERS: &[(&str, Color32, &[(&str, Color32, &str)])] = &[
    ("Administrator", rgb(0xe91e63), &[("Adam Admin 10001", GREEN, "")]),
    ("Grupa 1", PURPLE, &[
        ("Julia Testowa", GREEN, ""), ("Maciek", GREEN, ""), ("Piotr Próbny 10002", GREEN, "Skate fast, eat trash"),
        ("Remek Przykład", GREEN, ""), ("Szymon T.", RED, ""), ("Tomek 10003", YELLOW, ""), ("wizard", RED, ""),
    ]),
    ("Grupa 2", ORANGE, &[
        ("Artur Fikcyjny", YELLOW, ""), ("Dawid_10004", RED, "🎵 lo-fi"), ("Hubert Zmyślony", YELLOW, ""),
        ("Kuba Losowy", YELLOW, ""), ("Krzysiek K.", RED, ""), ("Mateusz M.", GREEN, ""), ("Melon", RED, ""),
    ]),
];

#[derive(Clone)]
enum Msg {
    Date(&'static str),
    /// tekst przed, nick, kolor nicku, tekst po, godzina
    Join(&'static str, &'static str, Color32, &'static str, &'static str),
    Boost(&'static str, &'static str),
    Post(Post),
}

#[derive(Clone, Default)]
struct Post {
    author: &'static str,
    color: Color32,
    tag: &'static str,
    time: &'static str,
    /// (autor, kolor, treść) wiadomości, na którą to odpowiedź
    reply: Option<(&'static str, Color32, &'static str)>,
    lines: Vec<String>,
    /// żółte tło, jak przy @here
    ping: bool,
}

fn post(author: &'static str, color: Color32, tag: &'static str, time: &'static str, lines: &[&str]) -> Post {
    Post { author, color, tag, time, lines: lines.iter().map(|l| l.to_string()).collect(), ..Default::default() }
}

/// Przykładowa rozmowa na #ogólny (osoby i treści zmyślone).
fn chat() -> Vec<Msg> {
    use Msg::{Date, Post as P};
    let wiz = |time, lines: &[&str]| post("wizard", ORANGE, "⚔ GLV", time, lines);
    let jar = |time, lines: &[&str]| post("JAREK", ORANGE, "🗡 GOG", time, lines);
    let julia = |time, lines: &[&str]| post("Julia_Testowa", PINK, "", time, lines);
    vec![
        Date("22 listopada 2026"),
        P(Post {
            reply: Some(("wizard", ORANGE, "A gdzie to można zrobić?")),
            ..jar("22 lis 2026 17:03", &["Profil - Ustawienia - aktywuj konto uczelniane", "a opis jest w pierwszym albo drugim ogłoszeniu"])
        }),
        P(wiz("22 lis 2026 17:13", &["korzystałeś już z tego? szybko stworzyło ci konto", "?"])),
        P(post("bubcio", WHITE, "", "22 lis 2026 17:14", &["Ktoś ma linka na te zdalne z sieci komputerowych?"])),
        P(wiz("22 lis 2026 17:14", &["@bubcio już raz napisałeś, nie musisz pisać parę razy, najlepiej zapytaj na kanale tego przedmiotu"])),
        P(Post {
            reply: Some(("wizard", ORANGE, "korzystałeś już z tego? szybko stworzyło ci konto")),
            ..jar("22 lis 2026 17:14", &["24 godziny na aktywację i potem tylko się logujesz", "mam założone ale nie testowałem"])
        }),
        P(Post {
            ping: true,
            ..julia("22 lis 2026 20:04", &["Zapraszam na kanał #integracja - organizujemy integrację dla informatyki, zapraszam wszystkich 😉 @here"])
        }),
        Date("23 listopada 2026"),
        P(post("Maciek", PINK, "", "23 lis 2026 07:47", &["@Julia_Testowa a czemu przed 6 grudnia? Nie było innego terminu?"])),
        P(julia("23 lis 2026 08:11", &["No już ciężko z terminami potem", "Coś po nowym roku jeszcze zorganizuję styczeń/luty", "Chyba że bardzo mało osób się zgłosi"])),
        P(post("Kuba Losowy", ORANGE, "", "23 lis 2026 19:01", &["mail do prowadzącego, żeby oddać projekt, to jest?"])),
        P(jar("23 lis 2026 20:18", &["Powinien sam wskoczyć jak wpiszesz w uczelnianego Outlooka", "W sensie w wybór kontaktów albo wejdziesz w profil w kalendarzu"])),
        P(wiz("23 lis 2026 20:20", &["Wgl tam się chyba pomylili @JAREK", "Nie nr albumu tylko normalnie to, czym się logujemy do Microsoftu, nie?"])),
        Date("24 listopada 2026"),
        P(jar("24 lis 2026 02:46", &["Tak, tym co się logujemy do MS"])),
    ]
}

struct App {
    channel: &'static str,
    logs: std::collections::HashMap<&'static str, Vec<Msg>>,
    draft: String,
    read: std::collections::HashSet<&'static str>,
}

impl Default for App {
    fn default() -> Self {
        use Msg::*;
        let hurra = "Hurra, dotarłeś(-aś), ";
        let dziki = "Pojawił się dziki użytkownik ";
        let welcome = vec![
            Date("17 marca 2026"),
            Join(hurra, "Kawosz", WHITE, "!", "17 mar 2026 19:31"),
            Date("18 marca 2026"),
            Join(hurra, "marta", WHITE, "!", "18 mar 2026 12:43"),
            Date("22 marca 2026"),
            Join(hurra, "wynalazca", WHITE, "!", "22 mar 2026 16:37"),
            Date("25 marca 2026"),
            Join(dziki, "Melon", ORANGE, ".", "25 mar 2026 09:25"),
            Date("7 kwietnia 2026"),
            Boost("JAREK", "7 kwi 2026 13:48"),
            Date("21 maja 2026"),
            Join("Witamy, ", "ser biały", GREEN, ". Mamy nadzieję, że masz ze sobą pizzę.", "21 maj 2026 10:49"),
            Date("26 września 2026"),
            Join("Cześć, ", "marcel_7", WHITE, ". Przywitaj się!", "26 wrz 2026 14:46"),
            Join("", "Dawid_10004", ORANGE, " jest tutaj.", "26 wrz 2026 14:57"),
            Date("27 września 2026"),
            Join("", "kowal farmer", WHITE, " właśnie wylądował(a).", "27 wrz 2026 18:39"),
            Date("11 października 2026"),
            Join("", "Ty", WHITE, " jest tutaj.", "11 paź 2026 18:04"),
            Date("2 grudnia 2026"),
            Join(dziki, "Marek Nowy 10005", WHITE, ".", "2 gru 2026 21:58"),
        ];
        let logs = [(CHANNELS[0].1[0].0, welcome), ("ogólny", chat())].into();
        Self { channel: "ogólny", logs, draft: String::new(), read: Default::default() }
    }
}

impl App {
    fn read_only(&self) -> bool {
        self.channel == CHANNELS[0].1[0].0
    }

    fn send(&mut self) {
        let text = self.draft.trim();
        if text.is_empty() || self.read_only() {
            return;
        }
        // ponytail: brak zegara (std nie zna strefy) i brak zapisu na dysk; chrono + serde, gdy potrzebne
        let log = self.logs.entry(self.channel).or_default();
        match log.last_mut() {
            // kolejna własna wiadomość dokleja się pod tym samym nagłówkiem
            Some(Msg::Post(p)) if p.author == "Ty" => p.lines.push(text.into()),
            _ => log.push(Msg::Post(post("Ty", WHITE, "", "teraz", &[text]))),
        }
        self.draft.clear();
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

fn avatar(ui: &Ui, center: egui::Pos2, name: &str, color: Color32) {
    ui.painter().circle_filled(center, 16.0, color.gamma_multiply(0.6));
    let initial: String = name.chars().take(1).collect();
    ui.painter().text(center, Align2::CENTER_CENTER, initial.to_uppercase(), bold(15.0), WHITE);
}

fn badge(ui: &Ui, center: egui::Pos2, n: u32) {
    let rect = Rect::from_center_size(center, vec2(if n > 9 { 22.0 } else { 16.0 }, 16.0));
    ui.painter().rect_filled(rect, 8, RED);
    ui.painter().text(center, Align2::CENTER_CENTER, n, bold(11.0), WHITE);
}

fn row(ui: &mut Ui, height: f32, sense: Sense) -> (Rect, egui::Response) {
    ui.allocate_exact_size(vec2(ui.available_width(), height), sense)
}

fn servers(ui: &mut Ui) {
    ScrollArea::vertical().id_salt("servers").show(ui, |ui| {
        for (i, &(name, color, unread)) in SERVERS.iter().enumerate() {
            let (r, _) = row(ui, 50.0, Sense::hover());
            let icon = Rect::from_center_size(r.center(), vec2(40.0, 40.0));
            ui.painter().rect_filled(icon, 12, rgb(color));
            ui.painter().text(icon.center(), Align2::CENTER_CENTER, name, bold(16.0), TEXT);
            if i == 1 {
                let pill = Rect::from_min_size(pos2(r.left() - 4.0, r.center().y - 20.0), vec2(8.0, 40.0));
                ui.painter().rect_filled(pill, 4, WHITE);
            }
            if unread > 0 {
                badge(ui, icon.right_bottom() - vec2(5.0, 5.0), unread);
            }
        }
    });
}

fn channels(ui: &mut Ui, app: &mut App) {
    let (head, _) = row(ui, 48.0, Sense::hover());
    label(ui, head.left_center() + vec2(16.0, 0.0), "INFN3(hybryda)_wszyscy  ▾", bold(16.0), WHITE);
    ui.painter().hline(head.x_range(), head.bottom(), Stroke::new(1.0, LINE));

    ScrollArea::vertical().id_salt("channels").show(ui, |ui| {
        for &(category, list) in CHANNELS {
            let (r, _) = row(ui, 34.0, Sense::hover());
            label(ui, r.left_bottom() + vec2(16.0, -10.0), &format!("{category} ▾"), font(14.0), MUTED);
            for &(name, unread) in list {
                let unread = if app.read.contains(name) { 0 } else { unread };
                let (r, resp) = row(ui, 36.0, Sense::click());
                resp.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, true, name));
                let active = app.channel == name;
                if active || resp.hovered() {
                    let bg = r.shrink2(vec2(8.0, 1.0));
                    ui.painter().rect_filled(bg, 8, if active { ACTIVE } else { HOVER });
                }
                let color = if active || unread > 0 { WHITE } else { MUTED };
                label(ui, r.left_center() + vec2(18.0, 0.0), "#", font(22.0), MUTED);
                label(ui, r.left_center() + vec2(44.0, 0.0), name, font(16.0), color);
                if unread > 0 {
                    badge(ui, r.right_center() - vec2(22.0, 0.0), unread);
                }
                if resp.clicked() {
                    app.channel = name;
                    app.draft.clear();
                }
            }
        }
    });
}

fn user_panel(ui: &mut Ui) {
    let (r, _) = row(ui, 56.0, Sense::hover());
    let c = r.left_center() + vec2(28.0, 0.0);
    avatar(ui, c, "Ty", GREEN);
    ui.painter().circle_filled(c + vec2(12.0, 12.0), 6.0, GREEN);
    label(ui, c + vec2(26.0, -9.0), "Ty", bold(14.0), WHITE);
    label(ui, c + vec2(26.0, 9.0), "Dostępny", font(12.0), MUTED);
    label(ui, r.right_center() - vec2(110.0, 0.0), "🎤    🎧    ⚙", font(17.0), TEXT);
}

fn members(ui: &mut Ui) {
    ScrollArea::vertical().id_salt("members").auto_shrink(false).show(ui, |ui| {
        for &(role, color, list) in MEMBERS {
            let (r, _) = row(ui, 40.0, Sense::hover());
            label(ui, r.left_bottom() + vec2(20.0, -12.0), &format!("{role} — {}", list.len()), font(14.0), MUTED);
            for &(name, status, about) in list {
                let (r, resp) = row(ui, 42.0, Sense::hover());
                if resp.hovered() {
                    ui.painter().rect_filled(r.shrink2(vec2(8.0, 1.0)), 8, HOVER);
                }
                let c = r.left_center() + vec2(32.0, 0.0);
                avatar(ui, c, name, color);
                ui.painter().circle_filled(c + vec2(11.0, 11.0), 7.0, CHAT);
                ui.painter().circle_filled(c + vec2(11.0, 11.0), 5.0, status);
                let up = if about.is_empty() { 0.0 } else { 8.0 };
                label(ui, c + vec2(28.0, -up), name, font(16.0), color);
                if !about.is_empty() {
                    label(ui, c + vec2(28.0, 10.0), about, font(12.0), MUTED);
                }
            }
        }
    });
}

/// Wiersz: ikonka w lewej kolumnie + zawijany tekst z kolorowanymi fragmentami.
fn line(ui: &mut Ui, icon: &str, icon_color: Color32, parts: &[(&str, FontId, Color32)]) {
    let mut job = LayoutJob::default();
    job.wrap.max_width = (ui.available_width() - 100.0).max(50.0);
    for (text, font_id, color) in parts {
        let format = TextFormat { font_id: font_id.clone(), color: *color, ..Default::default() };
        job.append(text, 0.0, format);
    }
    let galley = ui.painter().layout_job(job);
    let (r, resp) = row(ui, galley.size().y + 10.0, Sense::hover());
    if resp.hovered() {
        ui.painter().rect_filled(r, 0, rgb(0x1e1e22));
    }
    ui.painter().text(r.left_top() + vec2(44.0, 15.0), Align2::CENTER_CENTER, icon, font(18.0), icon_color);
    ui.painter().galley(r.left_top() + vec2(80.0, 5.0), galley, TEXT);
}

fn message(ui: &mut Ui, msg: &Msg) {
    match msg {
        Msg::Date(date) => {
            let (r, _) = row(ui, 42.0, Sense::hover());
            let galley = ui.painter().layout_no_wrap(date.to_string(), bold(12.0), MUTED);
            let half = galley.size().x / 2.0 + 8.0;
            let (x, y) = (r.center().x, r.center().y);
            ui.painter().hline(r.left() + 16.0..=x - half, y, Stroke::new(1.0, LINE));
            ui.painter().hline(x + half..=r.right() - 30.0, y, Stroke::new(1.0, LINE));
            ui.painter().galley(r.center() - galley.size() / 2.0, galley, MUTED);
        }
        Msg::Join(before, name, color, after, time) => line(ui, "→", GREEN, &[
            (before, font(16.0), MUTED),
            (name, bold(16.0), *color),
            (after, font(16.0), MUTED),
            (&format!("  {time}"), font(12.0), MUTED),
        ]),
        Msg::Boost(name, time) => line(ui, "♦", rgb(0xff73fa), &[
            (name, bold(16.0), ORANGE),
            (" właśnie wzmocnił(-a) serwer!", font(16.0), MUTED),
            (&format!("\n{time}"), font(12.0), MUTED),
        ]),
        Msg::Post(p) => chat_post(ui, p),
    }
}

/// Linia tekstu; słowa zaczynające się od @ lub # są podświetlone jak wzmianki.
fn rich(ui: &Ui, text: &str, width: f32) -> std::sync::Arc<egui::Galley> {
    let mut job = LayoutJob::default();
    job.wrap.max_width = width;
    for piece in text.split_inclusive(' ') {
        let word = piece.trim_end();
        let format = TextFormat { font_id: font(16.0), color: TEXT, ..Default::default() };
        if word.len() > 1 && word.starts_with(['@', '#']) {
            let mention = TextFormat { color: MENTION, background: rgb(0x2b2d4a), ..format.clone() };
            job.append(word, 0.0, mention);
            job.append(&piece[word.len()..], 0.0, format);
        } else {
            job.append(piece, 0.0, format);
        }
    }
    ui.painter().layout_job(job)
}

fn chat_post(ui: &mut Ui, p: &Post) {
    ui.add_space(14.0);
    let width = (ui.available_width() - 100.0).max(50.0);
    let lines: Vec<_> = p.lines.iter().map(|l| rich(ui, l, width)).collect();
    let top = if p.reply.is_some() { 24.0 } else { 0.0 };
    let height = top + 22.0 + lines.iter().map(|g| g.size().y + 4.0).sum::<f32>();
    let (r, resp) = row(ui, height, Sense::hover());
    let r = r.with_max_x(r.right() - 16.0);
    if p.ping {
        ui.painter().rect_filled(r.expand2(vec2(0.0, 3.0)), 0, rgb(0x2b251d));
        let bar = Rect::from_min_max(r.left_top() - vec2(0.0, 3.0), pos2(r.left() + 2.0, r.bottom() + 3.0));
        ui.painter().rect_filled(bar, 0, rgb(0xf0a020));
    } else if resp.hovered() {
        ui.painter().rect_filled(r, 0, rgb(0x1e1e22));
    }
    let x = r.left() + 80.0;
    let head = r.top() + top;
    if let Some((author, color, text)) = p.reply {
        let (y, stroke) = (r.top() + 10.0, Stroke::new(2.0, rgb(0x4a4b52)));
        ui.painter().vline(r.left() + 44.0, y..=head - 2.0, stroke);
        ui.painter().hline(r.left() + 44.0..=x - 6.0, y, stroke);
        ui.painter().circle_filled(pos2(x + 8.0, y), 8.0, color.gamma_multiply(0.6));
        let name = ui.painter().text(pos2(x + 22.0, y), Align2::LEFT_CENTER, format!("@{author}"), bold(14.0), color);
        let mut job = LayoutJob::simple_singleline(text.into(), font(14.0), rgb(0xb5b6bc));
        job.wrap = egui::text::TextWrapping::truncate_at_width((r.right() - name.right() - 20.0).max(20.0));
        let galley = ui.painter().layout_job(job);
        ui.painter().galley(pos2(name.right() + 8.0, y - galley.size().y / 2.0), galley, TEXT);
    }
    let c = pos2(r.left() + 40.0, head + 22.0);
    ui.painter().circle_filled(c, 20.0, p.color.gamma_multiply(0.6));
    let initial: String = p.author.chars().take(1).flat_map(char::to_uppercase).collect();
    ui.painter().text(c, Align2::CENTER_CENTER, initial, bold(18.0), WHITE);

    let name = ui.painter().text(pos2(x, head + 10.0), Align2::LEFT_CENTER, p.author, bold(16.0), p.color);
    let mut next = name.right() + 8.0;
    if !p.tag.is_empty() {
        let tag = ui.painter().layout_no_wrap(p.tag.into(), bold(11.0), TEXT);
        let bg = Rect::from_min_size(pos2(next, head + 2.0), vec2(tag.size().x + 10.0, 17.0));
        ui.painter().rect_filled(bg, 4, ACTIVE);
        ui.painter().galley(bg.center() - tag.size() / 2.0, tag, TEXT);
        next = bg.right() + 8.0;
    }
    label(ui, pos2(next, head + 11.0), p.time, font(12.0), MUTED);

    let mut y = head + 22.0;
    for galley in lines {
        let step = galley.size().y + 4.0;
        ui.painter().galley(pos2(x, y), galley, TEXT);
        y += step;
    }
}

/// Niebieski pasek „nowe wiadomości”; zwraca true po kliknięciu „Oznacz jako przeczytane”.
fn banner(ui: &mut Ui, unread: u32) -> bool {
    let (r, _) = row(ui, 34.0, Sense::hover());
    let r = r.with_min_x(r.left() + 8.0).with_max_x(r.right() - 16.0);
    ui.painter().rect_filled(r, egui::CornerRadius { sw: 8, se: 8, ..Default::default() }, BLUE);
    label(ui, r.left_center() + vec2(18.0, 0.0), &format!("Nowe wiadomości: {unread}"), bold(14.0), WHITE);
    let button = Rect::from_min_max(pos2(r.right() - 210.0, r.top()), r.max);
    let resp = ui.interact(button, ui.scope_id().with("read"), Sense::click());
    resp.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, true, "Oznacz jako przeczytane"));
    ui.painter().text(button.center(), Align2::CENTER_CENTER, "Oznacz jako przeczytane", bold(14.0), WHITE);
    resp.on_hover_cursor(egui::CursorIcon::PointingHand).clicked()
}

fn input(ui: &mut Ui, app: &mut App) {
    Frame::new().fill(INPUT).corner_radius(8).inner_margin(Margin::symmetric(18, 14)).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.horizontal(|ui| {
            ui.label(egui::RichText::new("+").size(24.0).color(MUTED));
            ui.add_space(12.0);
            let hint = if app.read_only() {
                "Nie masz uprawnień do wysyłania wiadomości na tym kanale.".to_string()
            } else {
                format!("Napisz na #{}", app.channel)
            };
            let enabled = !app.read_only();
            let edit = egui::TextEdit::singleline(&mut app.draft)
                .hint_text(hint)
                .font(font(16.0))
                .frame(Frame::NONE)
                .desired_width((ui.available_width() - 150.0).max(100.0));
            let resp = ui.add_enabled(enabled, edit);
            if enabled {
                ui.add_space(10.0);
                ui.label(egui::RichText::new("🎁   GIF   😊").size(17.0).color(MUTED));
            }
            if resp.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter)) {
                app.send();
                resp.request_focus();
            }
        });
    });
}

impl eframe::App for App {
    fn ui(&mut self, ui: &mut Ui, _: &mut eframe::Frame) {
        ui.spacing_mut().item_spacing = vec2(0.0, 0.0);
        let flat = |fill: Color32| Frame::new().fill(fill);
        let side = |p: Panel, width: f32| p.exact_size(width).resizable(false);

        side(Panel::left("left"), 344.0).frame(flat(RAIL)).show(ui, |ui| {
            Panel::bottom("user")
                .show_separator_line(false)
                .frame(flat(INPUT).corner_radius(8).outer_margin(8))
                .show(ui, user_panel);
            side(Panel::left("servers"), 80.0).show_separator_line(false).frame(flat(RAIL)).show(ui, servers);
            egui::CentralPanel::default().frame(flat(RAIL)).show(ui, |ui| channels(ui, self));
        });
        Panel::top("header").exact_size(48.0).frame(flat(CHAT)).show(ui, |ui| {
            let r = ui.max_rect();
            label(ui, r.left_center() + vec2(18.0, 0.0), "#", font(24.0), MUTED);
            label(ui, r.left_center() + vec2(52.0, 0.0), self.channel, bold(16.0), WHITE);
            label(ui, r.right_center() - vec2(130.0, 0.0), "🔔    📌    👥", font(17.0), MUTED);
        });
        side(Panel::right("members"), 264.0).frame(flat(CHAT)).show(ui, members);
        Panel::bottom("input")
            .show_separator_line(false)
            .frame(flat(CHAT).inner_margin(Margin::symmetric(10, 10)))
            .show(ui, |ui| input(ui, self));
        egui::CentralPanel::default().frame(flat(CHAT)).show(ui, |ui| {
            let unread = CHANNELS.iter().flat_map(|c| c.1).find(|c| c.0 == self.channel).map_or(0, |c| c.1);
            if unread > 0 && !self.read.contains(self.channel) && banner(ui, unread) {
                self.read.insert(self.channel);
            }
            let view = ui.available_height();
            ScrollArea::vertical().id_salt(self.channel).auto_shrink(false).stick_to_bottom(true).show(ui, |ui| {
                // Wiadomości przy dolnej krawędzi: odstęp liczony z wysokości z poprzedniej klatki.
                let id = egui::Id::unique(("height", self.channel));
                let last: f32 = ui.data(|d| d.get_temp(id)).unwrap_or(0.0);
                ui.add_space((view - last).max(0.0));
                let content = ui.scope(|ui| match self.logs.get(self.channel) {
                    Some(log) => log.iter().for_each(|m| message(ui, m)),
                    None => line(ui, "#", MUTED, &[(&format!("To początek kanału #{}.", self.channel), font(16.0), MUTED)]),
                });
                let height = content.response.rect.height();
                if height != last {
                    ui.data_mut(|d| d.insert_temp(id, height));
                    ui.ctx().request_repaint();
                }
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
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1280.0, 800.0])
            .with_min_inner_size([900.0, 500.0]),
        ..Default::default()
    };
    eframe::run_native("Discord – kanał", options, Box::new(|cc| {
        cc.egui_ctx.set_fonts(fonts());
        cc.egui_ctx.set_theme(egui::Theme::Dark);
        Ok(Box::new(App::default()))
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sending() {
        let mut app = App { channel: CHANNELS[0].1[0].0, draft: "hej".into(), ..Default::default() };
        let before = app.logs[app.channel].len();
        app.send();
        assert_eq!(app.logs[app.channel].len(), before, "kanał tylko do odczytu");

        app.channel = "memy";
        app.draft = "   ".into();
        app.send();
        assert!(!app.logs.contains_key("memy"));

        app.draft = " hej ".into();
        app.send();
        assert!(app.draft.is_empty());
        app.draft = "druga".into();
        app.send();
        assert!(matches!(&app.logs["memy"][..], [Msg::Post(p)] if p.lines == ["hej", "druga"]));
    }
}

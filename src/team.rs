//! Lista zespołu jak na Discordzie: role to grupy, a prawy klik na agencie zmienia rolę i model.
//! Każda zmiana zapisuje się od razu.

use crate::engine::{Agent, Config, Model, Role, Tool};
use crate::{bold, font, label, logo, role_color, row, Accounts, Project};
use crate::{ACTIVE, CHAT, GREEN, HOVER, MUTED, RED, YELLOW};
use eframe::egui::{
    self, containers::menu::{MenuConfig, SubMenuButton}, vec2, Color32, PopupCloseBehavior, RichText,
    ScrollArea, Sense, Ui,
};

pub struct RoleEditor {
    /// nazwa edytowanej roli; None = nowa
    original: Option<String>,
    name: String,
    instructions: String,
    error: String,
}

impl RoleEditor {
    pub fn new(role: Option<&Role>) -> Self {
        Self {
            original: role.map(|r| r.name.clone()),
            name: role.map(|r| r.name.clone()).unwrap_or_default(),
            instructions: role.map(|r| r.instructions.clone()).unwrap_or_default(),
            error: String::new(),
        }
    }
}

pub fn panel(ui: &mut Ui, app: &mut Project, accounts: &Accounts) {
    let config = app.config.clone();
    let mut new = config.clone();
    ScrollArea::vertical().id_salt("members").auto_shrink(false).show(ui, |ui| {
        for (i, role) in config.roles.iter().enumerate() {
            let members: Vec<&Agent> = config.agents.iter().filter(|a| a.role == role.name).collect();
            let resp = header(ui, &format!("{} — {}", role.name, members.len()), role_color(i));
            resp.context_menu(|ui| {
                if ui.button("Edytuj rolę i instrukcję").clicked() {
                    app.role_editor = Some(RoleEditor::new(Some(role)));
                }
                if ui.button(RichText::new("Usuń rolę").color(RED)).clicked() {
                    new.roles.retain(|r| r.name != role.name);
                    new.agents.iter_mut().filter(|a| a.role == role.name).for_each(|a| a.role.clear());
                }
            });
            for agent in members {
                member(ui, app, accounts, &config, &mut new, agent, role_color(i));
            }
        }
        let free: Vec<&Agent> =
            config.agents.iter().filter(|a| !config.roles.iter().any(|r| r.name == a.role)).collect();
        if !free.is_empty() {
            header(ui, &format!("Bez roli — {}", free.len()), MUTED);
            for agent in free {
                member(ui, app, accounts, &config, &mut new, agent, MUTED);
            }
        }

        ui.add_space(20.0);
        let hint = "Prawy klik na agencie: rola i model.\nPrawy klik na projekcie po lewej: nowy agent lub rola.";
        ui.horizontal(|ui| {
            ui.add_space(16.0);
            ui.add(egui::Label::new(RichText::new(hint).size(12.0).color(MUTED)).wrap());
        });
    });
    if new != config {
        if let Err(error) = app.change_config(new) {
            app.say("mysl", RED, error);
        }
    }
}

/// (czy już sprawdzone, czy zalogowany)
fn status(accounts: &Accounts, tool: Tool) -> (bool, bool) {
    let account = accounts.get(tool.name());
    (account.is_some(), account.is_some_and(|a| a.logged_in))
}

fn find_model<'a>(accounts: &'a Accounts, tool: Tool, id: &str) -> Option<&'a Model> {
    accounts.get(tool.name())?.models.iter().find(|m| m.id == id)
}

/// Poziomy wysiłku wybranego modelu, a gdy ich nie znamy, typowe dla narzędzia.
fn efforts_for(accounts: &Accounts, tool: Tool, model: &str) -> Vec<String> {
    match find_model(accounts, tool, model) {
        Some(model) => model.efforts.clone(),
        None => tool.efforts().iter().map(|e| e.to_string()).collect(),
    }
}

/// Czyści zapisany wysiłek, którego model nie przyjmuje (narzędzie odrzuciłoby wiadomość).
pub fn drop_wrong_efforts(config: &mut Config, accounts: &Accounts) {
    for agent in &mut config.agents {
        if find_model(accounts, agent.tool, &agent.model).is_some_and(|m| !m.efforts.contains(&agent.effort)) {
            agent.effort.clear();
        }
    }
}

/// Podmenu „Dodaj agenta”: tylko narzędzia, na których jesteś zalogowany.
pub fn add_agent_items(ui: &mut Ui, config: &mut Config, accounts: &Accounts) {
    for tool in Tool::ALL {
        let (known, logged) = status(accounts, tool);
        let text = match (known, logged) {
            (false, _) => format!("{} (sprawdzam…)", tool.title()),
            (_, false) => format!("{} (niezalogowany)", tool.title()),
            _ => tool.title().to_string(),
        };
        if ui.add_enabled(logged, egui::Button::new(text)).clicked() {
            let name = free_name(config, tool.title());
            let (model, effort, role) = Default::default();
            config.agents.push(Agent { name, tool, model, effort, role });
        }
    }
}

fn free_name(config: &Config, base: &str) -> String {
    (1..)
        .map(|n| if n == 1 { base.to_string() } else { format!("{base} {n}") })
        .find(|name| !config.agents.iter().any(|a| &a.name == name))
        .expect("liczb nie zabraknie")
}

fn header(ui: &mut Ui, text: &str, color: Color32) -> egui::Response {
    let (r, resp) = row(ui, 36.0, Sense::click());
    label(ui, r.left_bottom() + vec2(20.0, -11.0), text, bold(13.0), color.gamma_multiply(0.85));
    resp
}

fn member(
    ui: &mut Ui,
    app: &mut Project,
    accounts: &Accounts,
    config: &Config,
    new: &mut Config,
    agent: &Agent,
    color: Color32,
) {
    let (r, resp) = row(ui, 44.0, Sense::click());
    resp.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, true, &agent.name));
    let selected = app.selected == agent.name;
    if selected || resp.hovered() || resp.context_menu_opened() {
        ui.painter().rect_filled(r.shrink2(vec2(8.0, 1.0)), 8, if selected { ACTIVE } else { HOVER });
    }
    if resp.clicked() {
        app.selected = agent.name.clone();
    }

    let (known, logged) = status(accounts, agent.tool);
    let chat = app.chats.get(&agent.name).filter(|c| c.run.is_some());
    let known_model = find_model(accounts, agent.tool, &agent.model);
    let shown = known_model.map_or(agent.model.as_str(), |m| m.label.as_str());
    let model = shown.rsplit('/').next().unwrap_or_default();
    let (dot, about) = match chat {
        Some(chat) => (YELLOW, chat.activity().to_string()),
        None if known && !logged => (MUTED, "niezalogowany".into()),
        None => {
            let model = if model.is_empty() { "model domyślny" } else { model };
            let parts = [model, agent.effort.as_str()];
            let about = parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" · ");
            (if logged { GREEN } else { MUTED }, about)
        }
    };
    let c = r.left_center() + vec2(32.0, 0.0);
    logo(ui, c, 16.0, agent.tool);
    ui.painter().circle_filled(c + vec2(11.0, 11.0), 7.0, CHAT);
    ui.painter().circle_filled(c + vec2(11.0, 11.0), 5.0, dot);
    label(ui, c + vec2(28.0, -8.0), &agent.name, font(16.0), color);
    label(ui, c + vec2(28.0, 10.0), &about, font(12.0), MUTED);

    resp.context_menu(|ui| {
        ui.set_min_width(190.0);
        if ui.button("Wyślij wiadomość").clicked() {
            app.selected = agent.name.clone();
        }
        ui.separator();
        let Some(index) = new.agents.iter().position(|a| a.name == agent.name) else { return };

        ui.menu_button("Rola", |ui| {
            for (i, role) in config.roles.iter().enumerate() {
                let mut on = agent.role == role.name;
                let text = RichText::new(format!("⏺ {}", role.name)).color(role_color(i));
                if ui.checkbox(&mut on, text).changed() {
                    new.agents[index].role = if on { role.name.clone() } else { String::new() };
                }
            }
            ui.separator();
            if ui.button("+ Nowa rola…").clicked() {
                app.role_editor = Some(RoleEditor::new(None));
            }
        });

        let keep_open = MenuConfig::new().close_behavior(PopupCloseBehavior::CloseOnClickOutside);
        SubMenuButton::new("Model").config(keep_open).ui(ui, |ui| {
            ui.set_min_width(280.0);
            ui.add(egui::TextEdit::singleline(&mut app.model_filter).hint_text("szukaj…"));
            let typed = app.model_filter.trim().to_string();
            let mut pick = None;
            if ui.radio(agent.model.is_empty(), "domyślny").clicked() {
                pick = Some(String::new());
            }
            match accounts.get(agent.tool.name()) {
                None => {
                    ui.label("wczytuję listę…");
                }
                Some(account) => {
                    let filter = typed.to_lowercase();
                    let matches = |m: &&Model| format!("{} {}", m.id, m.label).to_lowercase().contains(&filter);
                    ScrollArea::vertical().max_height(420.0).show(ui, |ui| {
                        for model in account.models.iter().filter(matches) {
                            if ui.radio(agent.model == model.id, &model.label).clicked() {
                                pick = Some(model.id.clone());
                            }
                        }
                    });
                }
            }
            // model spoza listy (np. świeżo wydany) można wpisać ręcznie
            if !typed.is_empty() && ui.button(format!("użyj „{typed}”")).clicked() {
                pick = Some(typed);
            }
            if let Some(model) = pick {
                // wysiłek, którego nowy model nie zna, wraca do domyślnego
                let efforts = efforts_for(accounts, agent.tool, &model);
                if !efforts.contains(&agent.effort) {
                    new.agents[index].effort.clear();
                }
                new.agents[index].model = model;
                app.model_filter.clear();
                ui.close();
            }
        });

        ui.menu_button("Wysiłek", |ui| {
            if ui.radio(agent.effort.is_empty(), "domyślny").clicked() {
                new.agents[index].effort.clear();
            }
            for effort in efforts_for(accounts, agent.tool, &agent.model) {
                if ui.radio(agent.effort == effort, &effort).clicked() {
                    new.agents[index].effort = effort;
                }
            }
        });

        ui.separator();
        if ui.button("Dodaj kopię (np. z innym modelem)").clicked() {
            let name = free_name(new, agent.tool.title());
            new.agents.push(Agent { name, ..agent.clone() });
        }
        if ui.button(RichText::new("Usuń z zespołu").color(RED)).clicked() {
            new.agents.remove(index);
        }
    });
}

/// Małe okno nazwy i instrukcji roli.
pub fn role_window(ctx: &egui::Context, app: &mut Project) {
    let Some(editor) = &mut app.role_editor else { return };
    let config = &app.config;
    let (mut open, mut save) = (true, false);
    let title = if editor.original.is_some() { "Edytuj rolę" } else { "Nowa rola" };
    egui::Window::new(title).id(egui::Id::unique("role")).open(&mut open).collapsible(false).resizable(false).show(ctx, |ui| {
        ui.spacing_mut().item_spacing = vec2(8.0, 8.0);
        ui.add(egui::TextEdit::singleline(&mut editor.name).hint_text("Nazwa, np. Tester").desired_width(360.0));
        ui.add(
            egui::TextEdit::multiline(&mut editor.instructions)
                .hint_text("Co ta rola ma robić?")
                .desired_rows(4)
                .desired_width(360.0),
        );
        save = ui.button("Zapisz").clicked();
        if !editor.error.is_empty() {
            ui.label(RichText::new(&editor.error).color(RED));
        }
    });
    if save {
        let role = Role { name: editor.name.trim().to_string(), instructions: editor.instructions.clone() };
        let mut new = config.clone();
        match &editor.original {
            Some(original) => {
                // zmiana nazwy roli przenosi jej agentów
                new.agents.iter_mut().filter(|a| &a.role == original).for_each(|a| a.role = role.name.clone());
                new.roles.iter_mut().filter(|r| &r.name == original).for_each(|r| *r = role.clone());
            }
            None => new.roles.push(role),
        }
        match app.change_config(new) {
            Ok(()) => app.role_editor = None,
            Err(error) => {
                if let Some(editor) = &mut app.role_editor {
                    editor.error = error;
                }
            }
        }
    } else if !open {
        app.role_editor = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use egui::{pos2, Event, PointerButton, Pos2, RawInput, Shape};

    fn project() -> (Project, Accounts) {
        (Project::new(crate::engine::load(None).unwrap().remove(0)), Accounts::new())
    }

    /// Jedna klatka panelu bez okna; zwraca wszystkie narysowane napisy z ich pozycją.
    fn frame(ctx: &egui::Context, app: &mut (Project, Accounts), events: Vec<Event>) -> Vec<(String, Pos2)> {
        let screen_rect = Some(egui::Rect::from_min_size(Pos2::ZERO, vec2(900.0, 700.0)));
        let mut output = ctx.run_ui(RawInput { screen_rect, events, ..Default::default() }, |ui| {
            egui::Panel::right("members").exact_size(264.0).show(ui, |ui| panel(ui, &mut app.0, &app.1));
        });
        let text = |s: &egui::epaint::ClippedShape| match &s.shape {
            Shape::Text(t) => Some((t.galley.job.text.clone(), t.pos + vec2(2.0, 4.0))),
            _ => None,
        };
        output.textures_delta.clear(); // nie ma karty graficznej, która by je odebrała
        output.shapes.iter().filter_map(text).collect()
    }

    fn click(ctx: &egui::Context, app: &mut (Project, Accounts), pos: Pos2, button: PointerButton) -> Vec<(String, Pos2)> {
        let press = |pressed| Event::PointerButton { pos, button, pressed, modifiers: Default::default() };
        frame(ctx, app, vec![Event::PointerMoved(pos)]);
        frame(ctx, app, vec![press(true)]);
        frame(ctx, app, vec![press(false)]);
        frame(ctx, app, vec![])
    }

    #[test]
    fn right_click_opens_agent_menu() {
        let ctx = egui::Context::default();
        ctx.set_fonts(crate::fonts());
        let mut app = project();
        frame(&ctx, &mut app, vec![]);
        let shown = frame(&ctx, &mut app, vec![]);
        let find = |shown: &[(String, Pos2)], text: &str| shown.iter().find(|s| s.0 == text).map(|s| s.1);
        let claude = find(&shown, "Claude").expect("agent na liście");

        let menu = click(&ctx, &mut app, claude, PointerButton::Secondary);
        let texts: Vec<&str> = menu.iter().map(|s| s.0.as_str()).collect();
        for item in ["Wyślij wiadomość", "Rola", "Model", "Wysiłek", "Usuń z zespołu"] {
            assert!(texts.iter().any(|t| t.contains(item)), "brak „{item}” w {texts:?}");
        }
    }

    #[test]
    fn picking_role_and_model() {
        let ctx = egui::Context::default();
        ctx.set_fonts(crate::fonts());
        let mut app = project();
        app.1.insert("claude", crate::engine::Account { logged_in: true, models: vec![Model { id: "opus".into(), label: "opus".into(), efforts: vec![] }] });
        frame(&ctx, &mut app, vec![]);
        let shown = frame(&ctx, &mut app, vec![]);
        let find = |shown: &[(String, Pos2)], text: &str| {
            shown.iter().find(|s| s.0 == text).map(|s| s.1).unwrap_or_else(|| panic!("brak {text}: {shown:?}"))
        };
        let claude = find(&shown, "Claude");

        for (submenu, item) in [("Model", "opus"), ("Rola", "⏺ Recenzent")] {
            // agent może zmienić miejsce na liście po zmianie roli
            let shown = frame(&ctx, &mut app, vec![]);
            let agent = shown.iter().find(|s| s.0 == "Claude").map_or(claude, |s| s.1);
            let menu = click(&ctx, &mut app, agent, PointerButton::Secondary);
            let open = click(&ctx, &mut app, find(&menu, submenu), PointerButton::Primary);
            click(&ctx, &mut app, find(&open, item), PointerButton::Primary);
            click(&ctx, &mut app, pos2(10.0, 690.0), PointerButton::Primary); // zamknij menu
        }

        let agent = &app.0.config.agents[0];
        assert_eq!((agent.model.as_str(), agent.role.as_str()), ("opus", "Recenzent"));
    }

    #[test]
    fn free_names_do_not_repeat() {
        let config = project().0.config;
        assert_eq!(free_name(&config, "Claude"), "Claude 2");
        assert_eq!(free_name(&config, "Nowy"), "Nowy");
    }
}

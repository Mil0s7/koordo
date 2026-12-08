//! Okno „Role i modele”. Zmiany działają dopiero po „Zapisz”.

use crate::engine::{self, Config, Role, Tool};
use crate::{App, CONFIG, RED};
use eframe::egui::{self, RichText, ScrollArea};
use std::collections::HashMap;
use std::sync::mpsc::{channel, Receiver};

pub struct Editor {
    draft: Config,
    models: HashMap<&'static str, Vec<String>>,
    /// OpenCode odpowiada kilka sekund, więc jego lista dochodzi później
    opencode: Option<Receiver<Vec<String>>>,
    error: String,
}

impl Editor {
    pub fn new(config: Config) -> Self {
        let models = [Tool::Claude, Tool::Codex].map(|t| (t.name(), engine::models(t))).into();
        let (tx, rx) = channel();
        std::thread::spawn(move || tx.send(engine::models(Tool::OpenCode)));
        Self { draft: config, models, opencode: Some(rx), error: String::new() }
    }
}

pub fn window(ctx: &egui::Context, app: &mut App) {
    let Some(editor) = &mut app.editor else { return };
    if let Some(list) = editor.opencode.as_ref().and_then(|rx| rx.try_recv().ok()) {
        editor.models.insert(Tool::OpenCode.name(), list);
        editor.opencode = None;
    }
    if editor.opencode.is_some() {
        ctx.request_repaint_after(std::time::Duration::from_millis(300));
    }

    let mut open = true;
    let mut save = false;
    egui::Window::new("Role i modele").open(&mut open).collapsible(false).default_width(560.0).show(ctx, |ui| {
        ui.spacing_mut().item_spacing = egui::vec2(8.0, 6.0);
        ScrollArea::vertical().max_height(460.0).show(ui, |ui| {
            let mut remove = None;
            let only_one = editor.draft.roles.len() == 1;
            for (i, role) in editor.draft.roles.iter_mut().enumerate() {
                ui.push_id(i, |ui| {
                    ui.group(|ui| {
                        if fields(ui, role, &editor.models, only_one) {
                            remove = Some(i);
                        }
                    });
                });
            }
            if let Some(i) = remove {
                editor.draft.roles.remove(i);
            }
        });
        ui.horizontal(|ui| {
            if ui.button("+ Dodaj rolę").clicked() {
                let name = format!("Rola {}", editor.draft.roles.len() + 1);
                let (model, effort) = ("sonnet".into(), "medium".into());
                editor.draft.roles.push(Role { name, tool: Tool::Claude, model, effort, instructions: String::new() });
            }
            save = ui.button("Zapisz").clicked();
        });
        if !editor.error.is_empty() {
            ui.label(RichText::new(&editor.error).color(RED));
        }
    });

    if save {
        match editor.draft.save(std::path::Path::new(CONFIG)) {
            Ok(()) => {
                let config = editor.draft.clone();
                app.editor = None;
                app.replace_config(config);
            }
            Err(error) => editor.error = error,
        }
    } else if !open {
        app.editor = None;
    }
}

/// Pola jednej roli; zwraca true, gdy kliknięto „Usuń”.
fn fields(ui: &mut egui::Ui, role: &mut Role, models: &HashMap<&str, Vec<String>>, only_one: bool) -> bool {
    let mut remove = false;
    ui.horizontal(|ui| {
        ui.label("Nazwa");
        ui.add(egui::TextEdit::singleline(&mut role.name).desired_width(180.0));
        let before = role.tool;
        egui::ComboBox::from_id_salt("tool").selected_text(role.tool.name()).show_ui(ui, |ui| {
            for tool in Tool::ALL {
                ui.selectable_value(&mut role.tool, tool, tool.name());
            }
        });
        if role.tool != before {
            // model i wysiłek jednego narzędzia nie pasują do drugiego
            role.model.clear();
            role.effort.clear();
        }
        remove = ui.add_enabled(!only_one, egui::Button::new("Usuń")).clicked();
    });
    ui.horizontal(|ui| {
        ui.label("Model");
        ui.add(egui::TextEdit::singleline(&mut role.model).hint_text("domyślny").desired_width(260.0));
        let list = models.get(role.tool.name());
        egui::ComboBox::from_id_salt("model").selected_text("lista").width(60.0).height(300.0).show_ui(ui, |ui| {
            let Some(list) = list else {
                ui.label("wczytuję…");
                return;
            };
            // wpisany tekst filtruje listę; pełna nazwa z listy pokazuje znów wszystko
            let filter = if list.contains(&role.model) { "" } else { role.model.trim() }.to_lowercase();
            for model in list.iter().filter(|m| m.to_lowercase().contains(&filter)).cloned().collect::<Vec<_>>() {
                ui.selectable_value(&mut role.model, model.clone(), model);
            }
        });
        ui.label("Wysiłek");
        let shown = if role.effort.is_empty() { "domyślny" } else { &role.effort };
        egui::ComboBox::from_id_salt("effort").selected_text(shown).show_ui(ui, |ui| {
            for &effort in role.tool.efforts() {
                let text = if effort.is_empty() { "domyślny" } else { effort };
                ui.selectable_value(&mut role.effort, effort.to_string(), text);
            }
        });
    });
    ui.add(
        egui::TextEdit::multiline(&mut role.instructions)
            .hint_text("Co ta rola ma robić?")
            .desired_rows(2)
            .desired_width(f32::INFINITY),
    );
    remove
}

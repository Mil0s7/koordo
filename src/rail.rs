//! Pasek projektów po lewej (jak serwery na Discordzie) z przyciskiem dodawania.

use crate::{bold, rgb, role_color, row, team, App};
use crate::{ACTIVE, BLUE, RED, WHITE, YELLOW};
use eframe::egui::{self, pos2, vec2, Align2, Rect, RichText, ScrollArea, Sense, Ui};

pub fn rail(ui: &mut Ui, app: &mut App) {
    ScrollArea::vertical().id_salt("rail").show(ui, |ui| {
        ui.add_space(8.0);
        // kopia listy, bo menu może usunąć projekt w trakcie rysowania
        let projects: Vec<(String, String, bool)> = app
            .projects
            .iter()
            .map(|p| (p.name(), p.config.folder.display().to_string(), p.working()))
            .collect();
        for (i, (name, folder, working)) in projects.into_iter().enumerate() {
            let (r, resp) = row(ui, 50.0, Sense::click());
            resp.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, true, &name));
            let icon = Rect::from_center_size(r.center(), vec2(40.0, 40.0));
            let active = i == app.current;
            let color = if active { BLUE } else { role_color(i).gamma_multiply(0.5) };
            ui.painter().rect_filled(icon, if active || resp.hovered() { 12 } else { 20 }, color);
            let initials: String = name.chars().take(2).collect();
            ui.painter().text(icon.center(), Align2::CENTER_CENTER, initials, bold(16.0), WHITE);
            if active {
                let pill = Rect::from_min_size(pos2(r.left() - 4.0, r.center().y - 20.0), vec2(8.0, 40.0));
                ui.painter().rect_filled(pill, 4, WHITE);
            }
            if working {
                ui.painter().circle_filled(icon.right_bottom() - vec2(3.0, 3.0), 6.0, YELLOW);
            }
            if resp.clicked() {
                app.current = i;
            }
            resp.context_menu(|ui| project_menu(ui, app, i));
            resp.on_hover_text(format!("{name}\n{folder}"));
        }

        let (r, resp) = row(ui, 50.0, Sense::click());
        resp.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, true, "Dodaj projekt"));
        let icon = Rect::from_center_size(r.center(), vec2(40.0, 40.0));
        let hovered = resp.hovered();
        ui.painter().rect_filled(icon, if hovered { 12 } else { 20 }, if hovered { BLUE } else { ACTIVE });
        let plus = if hovered { WHITE } else { rgb(0xdfe0e2) };
        ui.painter().text(icon.center() - vec2(0.0, 2.0), Align2::CENTER_CENTER, "+", bold(26.0), plus);
        if resp.on_hover_text("Dodaj projekt").clicked() {
            let dialog = rfd::FileDialog::new().set_title("Wybierz folder projektu");
            if let Some(folder) = dialog.pick_folder() {
                app.add_project(folder);
            }
        }
    });
}

/// Menu pod prawym klikiem na projekcie (i pod jego nazwą).
pub fn project_menu(ui: &mut Ui, app: &mut App, index: usize) {
    let Some(project) = app.projects.get_mut(index) else { return };
    ui.set_min_width(180.0);
    let mut config = project.config.clone();
    ui.menu_button("Dodaj agenta", |ui| team::add_agent_items(ui, &mut config, &app.accounts));
    if config != project.config {
        if let Err(error) = project.change_config(config) {
            project.say("mysl", RED, error);
        }
        app.current = index;
    }
    if ui.button("Dodaj rolę…").clicked() {
        project.role_editor = Some(team::RoleEditor::new(None));
        app.current = index;
    }
    ui.separator();
    let remove = egui::Button::new(RichText::new("Usuń z listy").color(RED));
    let many = app.projects.len() > 1;
    if ui.add_enabled(many, remove).on_hover_text("Pliki projektu zostają na dysku.").clicked() {
        app.remove_project(index);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use egui::{Event, PointerButton, Pos2, RawInput, Shape};

    fn frame(ctx: &egui::Context, app: &mut App, events: Vec<Event>) -> Vec<(String, Pos2)> {
        let screen_rect = Some(Rect::from_min_size(Pos2::ZERO, vec2(900.0, 700.0)));
        let mut output = ctx.run_ui(RawInput { screen_rect, events, ..Default::default() }, |ui| {
            egui::Panel::left("rail").exact_size(72.0).show(ui, |ui| rail(ui, app));
            egui::Panel::left("channels").exact_size(240.0).show(ui, |ui| crate::channels(ui, app));
        });
        output.textures_delta.clear();
        let text = |s: &egui::epaint::ClippedShape| match &s.shape {
            Shape::Text(t) => Some((t.galley.job.text.clone(), t.pos + vec2(2.0, 4.0))),
            _ => None,
        };
        output.shapes.iter().filter_map(text).collect()
    }

    fn click(ctx: &egui::Context, app: &mut App, pos: Pos2, button: PointerButton) -> Vec<(String, Pos2)> {
        let press = |pressed| Event::PointerButton { pos, button, pressed, modifiers: Default::default() };
        frame(ctx, app, vec![Event::PointerMoved(pos)]);
        frame(ctx, app, vec![press(true)]);
        frame(ctx, app, vec![press(false)]);
        frame(ctx, app, vec![])
    }

    #[test]
    fn channel_list_can_be_dragged_wider_and_narrower() {
        let ctx = egui::Context::default();
        ctx.set_fonts(crate::fonts());
        let mut app = App::new(crate::engine::load(None));
        let width = std::cell::Cell::new(0.0);
        let mut run = |events: Vec<Event>| {
            let screen_rect = Some(Rect::from_min_size(Pos2::ZERO, vec2(900.0, 700.0)));
            let mut output = ctx.run_ui(RawInput { screen_rect, events, ..Default::default() }, |ui| {
                crate::channel_panel(ui, &mut app);
                width.set(ui.available_rect_before_wrap().left());
            });
            output.textures_delta.clear();
        };
        let mut drag = |from: f32, to: f32| {
            let button = |x: f32, pressed| Event::PointerButton {
                pos: pos2(x, 300.0),
                button: PointerButton::Primary,
                pressed,
                modifiers: Default::default(),
            };
            run(vec![Event::PointerMoved(pos2(from, 300.0))]);
            run(vec![button(from, true)]);
            run(vec![Event::PointerMoved(pos2(to, 300.0))]);
            run(vec![button(to, false)]);
            run(vec![]);
            width.get()
        };
        let start = drag(800.0, 800.0);
        let wider = drag(start, start + 100.0);
        assert!(wider > start + 80.0, "{start} -> {wider}");
        let narrower = drag(wider, 10.0);
        assert!((narrower - 180.0).abs() < 3.0, "dolna granica: {narrower}");
        let widest = drag(narrower, 890.0);
        assert!((widest - 420.0).abs() < 3.0, "górna granica: {widest}");
    }

    #[test]
    fn project_menu_opens_from_icon_and_name() {
        let mut configs = crate::engine::load(None).unwrap();
        configs[0].folder = "C:/qq-projekt".into();
        for (target, button) in [
            ("qq", PointerButton::Secondary),
            ("qq-projekt", PointerButton::Primary),
            ("qq-projekt", PointerButton::Secondary),
        ] {
            let ctx = egui::Context::default();
            ctx.set_fonts(crate::fonts());
            let mut app = App::new(Ok(configs.clone()));
            app.accounts.insert("claude", crate::engine::Account { logged_in: true, models: vec![] });
            frame(&ctx, &mut app, vec![]);
            let shown = frame(&ctx, &mut app, vec![]);
            let find = |shown: &[(String, Pos2)], text: &str| {
                shown.iter().find(|s| s.0 == text).map(|s| s.1).unwrap_or_else(|| panic!("brak {text}: {shown:?}"))
            };
            let menu = click(&ctx, &mut app, find(&shown, target), button);
            assert!(menu.iter().any(|s| s.0 == "Dodaj rolę…"), "{target} {button:?}: brak menu");
            find(&menu, "Dodaj rolę…");
            let sub = click(&ctx, &mut app, find(&menu, "Dodaj agenta"), PointerButton::Primary);
            click(&ctx, &mut app, find(&sub, "Claude"), PointerButton::Primary);
            let names: Vec<&str> = app.projects[0].config.agents.iter().map(|a| a.name.as_str()).collect();
            assert!(names.contains(&"Claude 2"), "{target} {button:?}: {names:?}");
        }
    }
}

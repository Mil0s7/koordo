//! Skille zapisane w folderach narzędzi: w projekcie i w katalogu domowym. Tylko do pokazania na liście.

use serde::Serialize;
use std::path::Path;

#[derive(Debug, Serialize)]
pub struct Skill {
    pub name: String,
    pub description: String,
    /// z projektu, nie globalny
    pub project: bool,
}

const FOLDERS: [&str; 5] = [".claude/skills", ".agents/skills", ".codex/skills", ".opencode/skills", ".config/opencode/skills"];

/// Ta sama nazwa w kilku miejscach to jedna pozycja; wygrywa ta z projektu.
pub fn list(project: &Path, home: &Path) -> Vec<Skill> {
    let mut found: Vec<Skill> = Vec::new();
    for (root, in_project) in [(project, true), (home, false)] {
        for folder in FOLDERS {
            let Ok(entries) = std::fs::read_dir(root.join(folder)) else { continue };
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                let Ok(text) = std::fs::read_to_string(entry.path().join("SKILL.md")) else { continue };
                if found.iter().all(|s| s.name != name) {
                    found.push(Skill { name, description: description(&text), project: in_project });
                }
            }
        }
    }
    found.sort_by(|a, b| a.name.cmp(&b.name));
    found
}

/// Opis z nagłówka SKILL.md: w jednej linii albo w bloku pod `description: |`.
fn description(text: &str) -> String {
    let mut lines = text.lines();
    let Some(first) = lines.find_map(|l| l.strip_prefix("description:")) else { return String::new() };
    let first = first.trim();
    let value = if matches!(first, "" | "|" | ">" | "|-" | ">-") { lines.next().unwrap_or_default().trim() } else { first };
    value.trim_matches(['"', '\'']).chars().take(300).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_and_global() {
        let dir = std::env::temp_dir().join(format!("koordo-skills-{}", std::process::id()));
        let add = |path: &str, text: &str| {
            let folder = dir.join(path);
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join("SKILL.md"), text).unwrap();
        };
        add("p/.claude/skills/deploy", "---\nname: deploy\ndescription: \"Wdraża\"\n---");
        add("h/.claude/skills/deploy", "---\ndescription: globalny\n---");
        add("h/.codex/skills/review", "---\ndescription: |\n  Przegląda kod\n---");
        let found = list(&dir.join("p"), &dir.join("h"));
        let _ = std::fs::remove_dir_all(&dir);
        let found: Vec<_> = found.iter().map(|s| (s.name.as_str(), s.description.as_str(), s.project)).collect();
        assert_eq!(found, [("deploy", "Wdraża", true), ("review", "Przegląda kod", false)]);
    }
}

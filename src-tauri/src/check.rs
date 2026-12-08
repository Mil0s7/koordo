//! Sprawdzenia po pracy programisty. Uruchamia je koordo, bo model potrafi napisać „działa” bez sprawdzenia.

use crate::engine;
use serde::Serialize;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime};

#[derive(Serialize)]
pub struct Check {
    name: String,
    ok: bool,
    /// końcówka wyjścia, tylko gdy nie przeszło
    output: String,
}

#[derive(Serialize)]
pub struct Report {
    files: Vec<String>,
    checks: Vec<Check>,
    note: Option<String>,
}

/// Skrypty z package.json; zapamiętane przed pracą agenta.
pub fn scripts(folder: &Path) -> serde_json::Value {
    let text = std::fs::read_to_string(folder.join("package.json")).unwrap_or_default();
    serde_json::from_str::<serde_json::Value>(text.trim_start_matches('\u{feff}')).unwrap_or_default()["scripts"].take()
}

const SKIP: [&str; 10] = [".git", ".koordo", ".next", ".turbo", ".vercel", "build", "coverage", "dist", "node_modules", "target"];

/// Pliki zmienione od `since`, bez zależności i wyników budowania.
fn changed(root: &Path, dir: &Path, since: SystemTime, found: &mut Vec<String>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        // ponytail: pierwsze 50 wystarcza recenzentowi; resztę zobaczy przez git
        if found.len() >= 50 {
            return;
        }
        let (name, path) = (entry.file_name().to_string_lossy().into_owned(), entry.path());
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            if !SKIP.contains(&name.as_str()) {
                changed(root, &path, since, found);
            }
        } else if !name.ends_with(".tsbuildinfo") && !["next-env.d.ts", "historia.json", "koordo.json"].contains(&name.as_str()) && meta.modified().is_ok_and(|at| at >= since) {
            found.push(path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/"));
        }
    }
}

fn run(folder: &Path, program: &str, args: &[&str]) -> Check {
    let name = args.last().map(|a| a.to_string()).unwrap_or_default();
    let name = if program == "cargo" { format!("cargo {name}") } else { name };
    let fail = |output: String| Check { name: name.clone(), ok: false, output };
    let mut command = Command::new(program);
    command.args(args).current_dir(folder).env("CI", "1").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // bez okna konsoli
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => return fail(error.to_string()),
    };
    // oba potoki czytamy od razu, inaczej proces stanie na pełnym buforze
    let read = |mut pipe: Box<dyn Read + Send>| std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = pipe.read_to_end(&mut bytes);
        String::from_utf8_lossy(&bytes).into_owned()
    });
    let out = read(Box::new(child.stdout.take().expect("stdout jest potokiem")));
    let err = read(Box::new(child.stderr.take().expect("stderr jest potokiem")));
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if started.elapsed() < Duration::from_secs(300) => std::thread::sleep(Duration::from_millis(100)),
            _ => break None,
        }
    };
    let Some(status) = status else {
        engine::kill_tree(&mut child);
        return fail(engine::tr("Did not finish within 5 minutes.", "Nie skończyło się w 5 minut.").into());
    };
    if status.success() {
        return Check { name, ok: true, output: String::new() };
    }
    let all = out.join().unwrap_or_default() + &err.join().unwrap_or_default();
    let lines: Vec<&str> = all.lines().filter(|l| !l.trim().is_empty()).collect();
    fail(lines[lines.len().saturating_sub(40)..].join("\n"))
}

/// `before` to skrypty sprzed pracy agenta: gdy je zmienił, koordo ich sam nie uruchamia.
pub fn verify(folder: &Path, since: SystemTime, before: Option<serde_json::Value>) -> Report {
    let mut files = Vec::new();
    // czas pliku bywa o kilkanaście ms w tyle za zegarem
    changed(folder, folder, since - Duration::from_millis(100), &mut files);
    let mut report = Report { files, checks: Vec::new(), note: None };
    if report.files.is_empty() {
        return report;
    }
    let now = scripts(folder);
    if before.is_some_and(|before| before != now) {
        let note = engine::tr(
            "The agent changed the scripts in package.json, so I will not run them myself. Look them over.",
            "Agent zmienił skrypty w package.json, więc nie uruchamiam ich sam. Przejrzyj je.",
        );
        report.note = Some(note.into());
        return report;
    }
    let npm = if cfg!(windows) { "npm.cmd" } else { "npm" };
    let mut commands: Vec<(&str, Vec<&str>)> = ["typecheck", "lint", "test", "build"]
        .into_iter()
        .filter(|name| now[*name].as_str().is_some_and(|script| !script.contains("no test specified")))
        .map(|name| (npm, vec!["run", name]))
        .collect();
    if folder.join("Cargo.toml").is_file() {
        commands.push(("cargo", vec!["test"]));
    }
    for (program, args) in commands {
        let check = run(folder, program, &args);
        let ok = check.ok;
        report.checks.push(check);
        // po pierwszym błędzie reszta tylko wydłuża czekanie
        if !ok {
            break;
        }
    }
    report
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_changes_and_refuses_new_scripts() {
        let dir = std::env::temp_dir().join(format!("koordo-check-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::write(dir.join("stary.js"), "x").unwrap();
        std::thread::sleep(Duration::from_millis(300));
        let since = SystemTime::now();
        assert!(verify(&dir, since, None).files.is_empty());
        std::fs::write(dir.join("node_modules/paczka.js"), "x").unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"build":"node zle.js"}}"#).unwrap();
        let report = verify(&dir, since, Some(serde_json::Value::Null));
        assert_eq!(report.files, ["package.json"]);
        assert!(report.checks.is_empty() && report.note.is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

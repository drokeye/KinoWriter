//! The project library: a folder per project, a JSON file per script, snapshots beside them.
//! Every name from the UI is checked here, so nothing can reach outside the library.

use crate::store;
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

pub const EXT: &str = "kwr";
const ARCHIVE: &str = ".archive";
const SNAPSHOTS: &str = ".snapshots";
const DAY: u64 = 86_400_000;

#[derive(Serialize)]
pub struct Script {
    pub name: String,
    pub modified: u64,
}
#[derive(Serialize)]
pub struct Project {
    pub name: String,
    pub archived: bool,
    pub scripts: Vec<Script>,
}
#[derive(Serialize)]
pub struct Opened {
    pub data: String,
    pub modified: u64,
}
#[derive(Serialize)]
pub struct Snapshot {
    pub id: String,
    pub label: String,
    pub time: u64,
}

type Result<T> = std::result::Result<T, String>;
fn text<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

pub fn check_name(name: &str) -> Result<&str> {
    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.as_bytes()[3].is_ascii_digit());
    let bad = name.is_empty()
        || name.chars().count() > 80
        || name != name.trim()
        || name.starts_with('.')
        || name.ends_with('.')
        || name.chars().any(|c| c.is_control() || "<>:\"/\\|?*".contains(c));
    if bad || reserved {
        Err(format!("\"{name}\" cannot be used as a name"))
    } else {
        Ok(name)
    }
}

pub fn project_dir(root: &Path, project: &str) -> Result<PathBuf> {
    Ok(root.join(check_name(project)?))
}
pub fn script_path(root: &Path, project: &str, script: &str) -> Result<PathBuf> {
    Ok(project_dir(root, project)?.join(format!("{}.{EXT}", check_name(script)?)))
}
fn snapshot_dir(root: &Path, project: &str, script: &str) -> Result<PathBuf> {
    Ok(project_dir(root, project)?.join(SNAPSHOTS).join(check_name(script)?))
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}
fn modified(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64)
}

fn scripts(dir: &Path) -> Vec<Script> {
    let mut list: Vec<Script> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == EXT))
        .filter_map(|p| {
            Some(Script { name: p.file_stem()?.to_str()?.to_owned(), modified: modified(&p) })
        })
        .collect();
    list.sort_by(|a, b| b.modified.cmp(&a.modified));
    list
}

pub fn list(root: &Path) -> Vec<Project> {
    let mut out = Vec::new();
    for (dir, archived) in [(root.to_path_buf(), false), (root.join(ARCHIVE), true)] {
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else { continue };
            if name.starts_with('.') || !entry.path().is_dir() {
                continue;
            }
            out.push(Project { scripts: scripts(&entry.path()), name, archived });
        }
    }
    out.sort_by_key(|p| std::cmp::Reverse(p.scripts.first().map_or(0, |s| s.modified)));
    out
}

pub fn open(root: &Path, project: &str, script: &str) -> Result<Opened> {
    let path = script_path(root, project, script)?;
    Ok(Opened { data: fs::read_to_string(&path).map_err(text)?, modified: modified(&path) })
}

pub fn create(root: &Path, project: &str, script: &str, data: &str) -> Result<u64> {
    let path = script_path(root, project, script)?;
    if path.exists() {
        return Err(format!("\"{script}\" already exists"));
    }
    store::save(&path, data).map_err(text)?;
    Ok(modified(&path))
}

/// `expected` is the time the UI last saw. A different file means someone else changed it.
pub fn save(root: &Path, project: &str, script: &str, data: &str, expected: Option<u64>) -> Result<u64> {
    let path = script_path(root, project, script)?;
    if let Some(expected) = expected {
        if path.exists() && modified(&path) != expected {
            return Err("conflict".into());
        }
    }
    store::save(&path, data).map_err(text)?;
    Ok(modified(&path))
}

fn refuse_existing(path: &Path) -> Result<()> {
    if path.exists() {
        Err("That name is already used".into())
    } else {
        Ok(())
    }
}

pub fn rename(root: &Path, project: &str, script: Option<&str>, to: &str) -> Result<()> {
    match script {
        Some(script) => {
            let (from_path, to_path) = (script_path(root, project, script)?, script_path(root, project, to)?);
            refuse_existing(&to_path)?;
            fs::rename(from_path, to_path).map_err(text)?;
            let history = snapshot_dir(root, project, script)?;
            if history.exists() {
                fs::rename(history, snapshot_dir(root, project, to)?).map_err(text)?;
            }
            Ok(())
        }
        None => {
            let to_path = project_dir(root, to)?;
            refuse_existing(&to_path)?;
            fs::rename(project_dir(root, project)?, to_path).map_err(text)
        }
    }
}

pub fn archive(root: &Path, project: &str, archived: bool) -> Result<()> {
    let (live, shelf) = (project_dir(root, project)?, root.join(ARCHIVE).join(check_name(project)?));
    let (from, to) = if archived { (live, shelf) } else { (shelf, live) };
    refuse_existing(&to)?;
    fs::create_dir_all(to.parent().unwrap_or(root)).map_err(text)?;
    fs::rename(from, to).map_err(text)
}

/// What a delete request refers to; the caller sends it to the system's trash.
pub fn target(root: &Path, project: &str, script: Option<&str>, archived: bool) -> Result<PathBuf> {
    let base = if archived { root.join(ARCHIVE) } else { root.to_path_buf() };
    match script {
        Some(s) => script_path(&base, project, s),
        None => project_dir(&base, project),
    }
}

/// Project and script names whose text contains the query.
pub fn search(root: &Path, query: &str) -> Vec<(String, String)> {
    let query = query.to_lowercase();
    let mut hits = Vec::new();
    for project in list(root).into_iter().filter(|p| !p.archived) {
        for script in project.scripts {
            let found = open(root, &project.name, &script.name)
                .is_ok_and(|o| o.data.to_lowercase().contains(&query))
                || script.name.to_lowercase().contains(&query)
                || project.name.to_lowercase().contains(&query);
            if found {
                hits.push((project.name.clone(), script.name));
            }
        }
    }
    hits
}

pub fn snapshot(root: &Path, project: &str, script: &str, data: &str, label: &str) -> Result<()> {
    let dir = snapshot_dir(root, project, script)?;
    let time = now();
    let file = if label.is_empty() { format!("{time}.{EXT}") } else { format!("{time}-{}.{EXT}", check_name(label)?) };
    store::save(&dir.join(file), data).map_err(text)?;
    // store::save keeps a .bak of an overwritten file; snapshots are never overwritten
    let all = snapshots(root, project, script)?;
    for old in thin(&all, time) {
        let _ = fs::remove_file(dir.join(format!("{old}.{EXT}")));
    }
    Ok(())
}

pub fn snapshots(root: &Path, project: &str, script: &str) -> Result<Vec<Snapshot>> {
    let dir = snapshot_dir(root, project, script)?;
    let mut all: Vec<Snapshot> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let id = e.file_name().to_str()?.strip_suffix(&format!(".{EXT}"))?.to_owned();
            let (time, label) = id.split_once('-').unwrap_or((&id, ""));
            Some(Snapshot { time: time.parse().ok()?, label: label.to_owned(), id })
        })
        .collect();
    all.sort_by_key(|s| std::cmp::Reverse(s.time));
    Ok(all)
}

/// Unnamed snapshots: all from the last day, then the newest of each day, at most 200.
fn thin(all: &[Snapshot], now: u64) -> Vec<String> {
    let mut kept = 0;
    let mut last_day = None;
    let mut drop = Vec::new();
    for s in all.iter().filter(|s| s.label.is_empty()) {
        let old = now.saturating_sub(s.time) > DAY;
        let day = s.time / DAY;
        if kept >= 200 || (old && last_day == Some(day)) {
            drop.push(s.id.clone());
        } else {
            kept += 1;
            last_day = Some(day);
        }
    }
    drop
}

pub fn read_snapshot(root: &Path, project: &str, script: &str, id: &str) -> Result<String> {
    fs::read_to_string(snapshot_dir(root, project, script)?.join(format!("{}.{EXT}", check_name(id)?))).map_err(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kinowriter-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn names_cannot_leave_the_library() {
        for bad in ["", "..", "../x", "a/b", "a\\b", "C:", ".hidden", "CON", "com1.txt", " x", "x.", &"y".repeat(81)] {
            assert!(check_name(bad).is_err(), "{bad:?}");
        }
        for good in ["My Film", "Episode 1 - Pilot", "Cont'd (2)"] {
            assert!(check_name(good).is_ok(), "{good:?}");
        }
    }

    #[test]
    fn save_refuses_to_cover_an_outside_change() {
        let root = temp("conflict");
        let at = create(&root, "P", "S", "one").unwrap();
        assert!(create(&root, "P", "S", "again").is_err());
        let at = save(&root, "P", "S", "two", Some(at)).unwrap();
        assert_eq!(save(&root, "P", "S", "three", Some(at.wrapping_sub(5))).unwrap_err(), "conflict");
        assert_eq!(open(&root, "P", "S").unwrap().data, "two");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn list_rename_archive_search_and_history() {
        let root = temp("library");
        create(&root, "Film", "Draft", "a print shop").unwrap();
        snapshot(&root, "Film", "Draft", "old words", "first").unwrap();
        rename(&root, "Film", Some("Draft"), "Final").unwrap();
        assert_eq!(snapshots(&root, "Film", "Final").unwrap()[0].label, "first");
        assert_eq!(search(&root, "PRINT"), [("Film".to_owned(), "Final".to_owned())]);
        archive(&root, "Film", true).unwrap();
        assert!(list(&root)[0].archived);
        assert!(search(&root, "print").is_empty());
        archive(&root, "Film", false).unwrap();
        rename(&root, "Film", None, "Feature").unwrap();
        assert_eq!(list(&root)[0].name, "Feature");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn old_snapshots_thin_to_one_a_day_and_named_ones_stay() {
        let s = |time: u64, label: &str| Snapshot { id: format!("{time}{label}"), label: label.into(), time };
        let now = 10 * DAY;
        let all = [s(now - 1, ""), s(now - 2, ""), s(3 * DAY + 9, ""), s(3 * DAY + 5, ""), s(3 * DAY + 1, "keep")];
        assert_eq!(thin(&all, now), [format!("{}", 3 * DAY + 5)]);
    }
}

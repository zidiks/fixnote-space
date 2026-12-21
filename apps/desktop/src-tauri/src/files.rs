//! Saving files the UI produced (exports) through the native "Save as" dialog.

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

fn is_valid_slug(slug: &str) -> bool {
    !slug.is_empty()
        && slug.len() <= 128
        && slug
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
}

fn is_symlink(path: &Path) -> bool {
    std::fs::symlink_metadata(path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
}

fn reject_symlink(path: &Path) -> Result<(), String> {
    if is_symlink(path) {
        return Err(format!(
            "refusing to operate on symlink: {}",
            path.display()
        ));
    }
    Ok(())
}

fn same_path(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        a.to_string_lossy()
            .eq_ignore_ascii_case(&b.to_string_lossy())
    } else {
        a == b
    }
}

fn is_forbidden_project_dir(dir: &Path) -> bool {
    let Ok(canon) = dir.canonicalize() else {
        return true;
    };
    // Filesystem roots such as `/` or `C:\`.
    if canon.parent().is_none() {
        return true;
    }
    let exact_env_vars: &[&str] = if cfg!(windows) {
        &[
            "USERPROFILE",
            "APPDATA",
            "LOCALAPPDATA",
            "PROGRAMFILES",
            "PROGRAMFILES(X86)",
            "PROGRAMDATA",
            "PUBLIC",
        ]
    } else {
        &["HOME"]
    };
    for var in exact_env_vars {
        if let Some(val) = std::env::var_os(var) {
            let env_path = PathBuf::from(val);
            if let Ok(env_canon) = env_path.canonicalize() {
                if same_path(&canon, &env_canon) {
                    return true;
                }
            }
        }
    }
    if cfg!(windows) {
        for var in ["SYSTEMROOT", "WINDIR"] {
            if let Some(val) = std::env::var_os(var) {
                if let Ok(sys_canon) = PathBuf::from(val).canonicalize() {
                    if canon
                        .to_string_lossy()
                        .to_ascii_lowercase()
                        .starts_with(&sys_canon.to_string_lossy().to_ascii_lowercase())
                    {
                        return true;
                    }
                }
            }
        }
    } else {
        let exact_unix = [
            "/",
            "/home",
            "/Users",
            "/usr",
            "/bin",
            "/sbin",
            "/var",
            "/Library",
            "/Applications",
            "/private",
            "/root",
        ];
        if exact_unix.iter().any(|p| canon == Path::new(p)) {
            return true;
        }
        let prefix_unix = ["/etc", "/System", "/proc", "/sys", "/dev"];
        if prefix_unix.iter().any(|p| canon.starts_with(Path::new(p))) {
            return true;
        }
    }
    false
}

#[derive(Serialize)]
pub struct ProjectLinkStatus {
    pub exists: bool,
    pub configured: bool,
    pub file: Option<String>,
}

#[derive(Serialize)]
pub struct LinkedProjectResult {
    pub path: String,
    pub file: String,
    pub added: bool,
}

#[derive(Deserialize)]
pub struct ProjectSkillFile {
    pub slug: String,
    pub content: String,
}

#[derive(Serialize)]
pub struct SyncProjectSkillsResult {
    pub written: Vec<String>,
    pub removed: Vec<String>,
    pub excluded: bool,
}

const RULE_FILES: &[&str] = &[
    "AGENTS.md",
    ".cursorrules",
    "CLAUDE.md",
    ".cursor/rules/fixnote.mdc",
    ".github/copilot-instructions.md",
];

/// Checks whether a linked local project directory still exists on disk and whether one of the
/// standard agent instruction files references Fixnote skills (`list_skills`).
#[tauri::command]
pub fn check_project_link(path: String) -> ProjectLinkStatus {
    let dir = Path::new(path.trim());
    if !dir.is_dir() {
        return ProjectLinkStatus {
            exists: false,
            configured: false,
            file: None,
        };
    }
    for rel in RULE_FILES {
        let candidate = dir.join(rel);
        if let Ok(text) = std::fs::read_to_string(&candidate) {
            let lower = text.to_lowercase();
            if lower.contains("list_skills") || lower.contains("fixnote skills") {
                return ProjectLinkStatus {
                    exists: true,
                    configured: true,
                    file: Some((*rel).to_string()),
                };
            }
        }
    }
    ProjectLinkStatus {
        exists: true,
        configured: false,
        file: None,
    }
}

#[derive(Serialize, Deserialize, Default)]
struct ManagedSkillsManifest {
    #[serde(default)]
    folders: BTreeMap<String, Vec<String>>,
}

/// Opens a native folder picker for a local project directory, then idempotently appends the
/// Fixnote Skills snippet to universal `AGENTS.md` (creating it if needed).
/// Supports linking multiple Fixnote folders (e.g. Company Standards + Project folder) into the
/// same `AGENTS.md` without duplicating the `## Fixnote Skills` heading.
#[tauri::command]
pub async fn link_project_folder(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    snippet: String,
) -> Result<Option<LinkedProjectResult>, String> {
    if window.label() != "main" {
        return Err("unauthorized window".into());
    }
    tokio::task::spawn_blocking(move || {
        let Some(picked) = app.dialog().file().blocking_pick_folder() else {
            return Ok(None);
        };
        let dir = picked.into_path().map_err(|e| e.to_string())?;
        reject_symlink(&dir)?;
        if is_forbidden_project_dir(&dir) {
            return Err("Refusing to link a system or home root directory".into());
        }
        let path_str = dir.to_string_lossy().into_owned();

        let target_rel = "AGENTS.md";
        let target_path = dir.join(target_rel);
        reject_symlink(&target_path)?;
        let existing = std::fs::read_to_string(&target_path).unwrap_or_default();
        let snippet_trimmed = snippet.trim();
        // Extract the instruction body line (without the `## Fixnote Skills` heading) for per-folder dedup.
        let body_line = snippet_trimmed
            .lines()
            .find(|l| !l.trim().is_empty() && !l.trim_start().starts_with('#'))
            .map(str::trim)
            .unwrap_or(snippet_trimmed);

        if existing.contains(snippet_trimmed) || existing.contains(body_line) {
            return Ok(Some(LinkedProjectResult {
                path: path_str,
                file: target_rel.to_string(),
                added: false,
            }));
        }

        let trimmed = existing.trim_end();
        let has_heading = trimmed.to_lowercase().contains("## fixnote skills");
        let next = if trimmed.is_empty() {
            format!("{}\n", snippet_trimmed)
        } else if has_heading {
            // Already linked to another Fixnote folder: append just the new folder's instruction line.
            format!("{}\n{}\n", trimmed, body_line)
        } else {
            format!("{}\n\n{}\n", trimmed, snippet_trimmed)
        };
        reject_symlink(&target_path)?;
        std::fs::write(&target_path, next).map_err(|e| e.to_string())?;

        Ok(Some(LinkedProjectResult {
            path: path_str,
            file: target_rel.to_string(),
            added: true,
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Syncs active Fixnote skills of a folder into `<project>/.agents/skills/<slug>/SKILL.md` so
/// IDEs (Antigravity, Cursor, Codex, etc.) show them natively in their Customize / Skills UI.
/// Tracks managed slugs per `folder_id` in `.fixnote-managed.json` so multiple Fixnote folders
/// (e.g. Company Standards + Project folder) can safely sync into the same project without
/// clobbering each other or deleting user-authored skills.
#[tauri::command]
pub fn sync_project_skills(
    window: tauri::WebviewWindow,
    path: String,
    folder_id: String,
    skills: Vec<ProjectSkillFile>,
) -> Result<SyncProjectSkillsResult, String> {
    if window.label() != "main" {
        return Err("unauthorized window".into());
    }
    sync_project_skills_inner(&path, &folder_id, skills)
}

fn sync_project_skills_inner(
    path: &str,
    folder_id: &str,
    skills: Vec<ProjectSkillFile>,
) -> Result<SyncProjectSkillsResult, String> {
    let dir = Path::new(path.trim());
    if !dir.is_dir() {
        return Err("Project folder not found on disk".into());
    }
    reject_symlink(dir)?;
    if is_forbidden_project_dir(dir) {
        return Err("Refusing to sync skills into a system or home root directory".into());
    }
    let agents_dir = dir.join(".agents");
    reject_symlink(&agents_dir)?;
    let skills_root = agents_dir.join("skills");
    reject_symlink(&skills_root)?;
    std::fs::create_dir_all(&skills_root).map_err(|e| e.to_string())?;
    let skills_root_canon = skills_root.canonicalize().map_err(|e| e.to_string())?;

    let folder_key = if folder_id.trim().is_empty() {
        "default".to_string()
    } else {
        folder_id.trim().to_string()
    };

    let manifest_path = skills_root.join(".fixnote-managed.json");
    reject_symlink(&manifest_path)?;
    let mut manifest: ManagedSkillsManifest = match std::fs::read_to_string(&manifest_path) {
        Ok(raw) => serde_json::from_str::<ManagedSkillsManifest>(&raw).unwrap_or_else(|_| {
            // Backwards-compatible migration from flat `["slug1", "slug2"]` array.
            let legacy = serde_json::from_str::<Vec<String>>(&raw).unwrap_or_default();
            let mut folders = BTreeMap::new();
            if !legacy.is_empty() {
                folders.insert(folder_key.clone(), legacy);
            }
            ManagedSkillsManifest { folders }
        }),
        Err(_) => ManagedSkillsManifest::default(),
    };

    let prev_managed: HashSet<String> = manifest
        .folders
        .get(&folder_key)
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|s| is_valid_slug(s))
        .collect();

    let other_folders_slugs: HashSet<String> = manifest
        .folders
        .iter()
        .filter(|(k, _)| *k != &folder_key)
        .flat_map(|(_, slugs)| slugs.iter().filter(|s| is_valid_slug(s)).cloned())
        .collect();

    let mut next_managed: Vec<String> = Vec::new();
    let mut next_set: HashSet<String> = HashSet::new();
    let mut written: Vec<String> = Vec::new();

    for sk in skills {
        let slug = sk.slug.trim();
        // Strict safe single-segment slug check to prevent path traversal.
        if !is_valid_slug(slug) {
            continue;
        }
        let target_dir = skills_root.join(slug);
        reject_symlink(&target_dir)?;
        let target_file = target_dir.join("SKILL.md");
        reject_symlink(&target_file)?;
        let existing = std::fs::read_to_string(&target_file).ok();
        if existing.as_deref() != Some(sk.content.as_str()) {
            std::fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;
            reject_symlink(&target_file)?;
            std::fs::write(&target_file, sk.content).map_err(|e| e.to_string())?;
            written.push(slug.to_string());
        }
        if next_set.insert(slug.to_string()) {
            next_managed.push(slug.to_string());
        }
    }

    let mut removed: Vec<String> = Vec::new();
    for old_slug in prev_managed {
        if !is_valid_slug(&old_slug) {
            continue;
        }
        if !next_set.contains(&old_slug) && !other_folders_slugs.contains(&old_slug) {
            let old_dir = skills_root.join(&old_slug);
            if is_symlink(&old_dir) {
                continue;
            }
            if old_dir.is_dir() {
                if let Ok(old_canon) = old_dir.canonicalize() {
                    if old_canon.parent() == Some(skills_root_canon.as_path()) {
                        let _ = std::fs::remove_dir_all(&old_dir);
                        removed.push(old_slug);
                    }
                }
            }
        }
    }

    let prev_vec = manifest
        .folders
        .get(&folder_key)
        .cloned()
        .unwrap_or_default();
    if next_managed.is_empty() {
        manifest.folders.remove(&folder_key);
    } else {
        manifest.folders.insert(folder_key, next_managed.clone());
    }

    if !written.is_empty()
        || !removed.is_empty()
        || prev_vec != next_managed
        || !manifest_path.is_file()
    {
        reject_symlink(&manifest_path)?;
        let json = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;
        std::fs::write(&manifest_path, json).map_err(|e| e.to_string())?;
    }

    // Best-effort: keep synced local skills out of git status via `.git/info/exclude`.
    let mut excluded = false;
    let git_dir = dir.join(".git");
    let git_info_dir = git_dir.join("info");
    if !is_symlink(&git_dir) && !is_symlink(&git_info_dir) && git_info_dir.is_dir() {
        let exclude_path = git_info_dir.join("exclude");
        if !is_symlink(&exclude_path) {
            let current = std::fs::read_to_string(&exclude_path).unwrap_or_default();
            if !current.lines().any(|l| l.trim() == ".agents/skills/") {
                let trimmed = current.trim_end();
                let updated = if trimmed.is_empty() {
                    ".agents/skills/\n".to_string()
                } else {
                    format!("{}\n.agents/skills/\n", trimmed)
                };
                if !is_symlink(&exclude_path) && std::fs::write(&exclude_path, updated).is_ok() {
                    excluded = true;
                }
            } else {
                excluded = true;
            }
        }
    }

    Ok(SyncProjectSkillsResult {
        written,
        removed,
        excluded,
    })
}

/// Body: raw file bytes. Header `x-file-name`: suggested name, percent-encoded.
/// Returns false when the user cancels the dialog.
#[tauri::command]
pub async fn save_file(app: tauri::AppHandle, request: Request<'_>) -> Result<bool, String> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let bytes = data.clone();
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(|v| percent_decode_str(v).decode_utf8_lossy().into_owned())
        .unwrap_or_else(|| "export".into());
    let extension = name.rsplit_once('.').map(|(_, ext)| ext.to_owned());

    tokio::task::spawn_blocking(move || {
        let mut dialog = app.dialog().file().set_file_name(&name);
        if let Some(ext) = &extension {
            dialog = dialog.add_filter(ext.to_uppercase(), &[ext.as_str()]);
        }
        let Some(target) = dialog.blocking_save_file() else {
            return Ok(false);
        };
        let path = target.into_path().map_err(|e| e.to_string())?;
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_skill_slugs() {
        assert!(is_valid_slug("fixnote-content"));
        assert!(is_valid_slug("a_1-b"));
        assert!(!is_valid_slug(""));
        assert!(!is_valid_slug(".."));
        assert!(!is_valid_slug("../escape"));
        assert!(!is_valid_slug("a/b"));
        assert!(!is_valid_slug("a\\b"));
        assert!(!is_valid_slug("Upper"));
    }

    #[test]
    fn rejects_traversal_in_manifest_old_slugs() {
        let root = std::env::temp_dir().join(format!(
            "fixnote-files-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let victim = root.join("victim");
        let skills_root = root.join(".agents").join("skills");
        std::fs::create_dir_all(&victim).unwrap();
        std::fs::create_dir_all(&skills_root).unwrap();
        std::fs::write(victim.join("keep.txt"), "important").unwrap();
        std::fs::write(
            skills_root.join(".fixnote-managed.json"),
            r#"{"folders":{"f1":["../../victim"]}}"#,
        )
        .unwrap();

        let res = sync_project_skills_inner(root.to_str().unwrap(), "f1", vec![]).unwrap();
        assert!(res.removed.is_empty());
        assert!(victim.join("keep.txt").is_file());

        let _ = std::fs::remove_dir_all(&root);
    }
}

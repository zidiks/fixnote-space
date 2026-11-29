//! Saving files the UI produced (exports) through the native "Save as" dialog.

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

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
    snippet: String,
) -> Result<Option<LinkedProjectResult>, String> {
    let Some(picked) = app.dialog().file().blocking_pick_folder() else {
        return Ok(None);
    };
    let dir = picked.into_path().map_err(|e| e.to_string())?;
    let path_str = dir.to_string_lossy().into_owned();

    let target_rel = "AGENTS.md";
    let target_path = dir.join(target_rel);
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
    std::fs::write(&target_path, next).map_err(|e| e.to_string())?;

    Ok(Some(LinkedProjectResult {
        path: path_str,
        file: target_rel.to_string(),
        added: true,
    }))
}

/// Syncs active Fixnote skills of a folder into `<project>/.agents/skills/<slug>/SKILL.md` so
/// IDEs (Antigravity, Cursor, Codex, etc.) show them natively in their Customize / Skills UI.
/// Tracks managed slugs per `folder_id` in `.fixnote-managed.json` so multiple Fixnote folders
/// (e.g. Company Standards + Project folder) can safely sync into the same project without
/// clobbering each other or deleting user-authored skills.
#[tauri::command]
pub fn sync_project_skills(
    path: String,
    folder_id: String,
    skills: Vec<ProjectSkillFile>,
) -> Result<SyncProjectSkillsResult, String> {
    let dir = Path::new(path.trim());
    if !dir.is_dir() {
        return Err("Project folder not found on disk".into());
    }
    let skills_root = dir.join(".agents").join("skills");
    std::fs::create_dir_all(&skills_root).map_err(|e| e.to_string())?;

    let folder_key = if folder_id.trim().is_empty() {
        "default".to_string()
    } else {
        folder_id.trim().to_string()
    };

    let manifest_path = skills_root.join(".fixnote-managed.json");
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
        .collect();

    let other_folders_slugs: HashSet<String> = manifest
        .folders
        .iter()
        .filter(|(k, _)| *k != &folder_key)
        .flat_map(|(_, slugs)| slugs.iter().cloned())
        .collect();

    let mut next_managed: Vec<String> = Vec::new();
    let mut next_set: HashSet<String> = HashSet::new();
    let mut written: Vec<String> = Vec::new();

    for sk in skills {
        let slug = sk.slug.trim();
        // Strict safe single-segment slug check to prevent path traversal.
        if slug.is_empty()
            || !slug
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
        {
            continue;
        }
        let target_dir = skills_root.join(slug);
        let target_file = target_dir.join("SKILL.md");
        let existing = std::fs::read_to_string(&target_file).ok();
        if existing.as_deref() != Some(sk.content.as_str()) {
            std::fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;
            std::fs::write(&target_file, sk.content).map_err(|e| e.to_string())?;
            written.push(slug.to_string());
        }
        if next_set.insert(slug.to_string()) {
            next_managed.push(slug.to_string());
        }
    }

    let mut removed: Vec<String> = Vec::new();
    for old_slug in prev_managed {
        if !next_set.contains(&old_slug) && !other_folders_slugs.contains(&old_slug) {
            let old_dir = skills_root.join(&old_slug);
            if old_dir.is_dir() {
                let _ = std::fs::remove_dir_all(&old_dir);
                removed.push(old_slug);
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
        let json = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;
        std::fs::write(&manifest_path, json).map_err(|e| e.to_string())?;
    }

    // Best-effort: keep synced local skills out of git status via `.git/info/exclude`.
    let mut excluded = false;
    let git_info_dir = dir.join(".git").join("info");
    if git_info_dir.is_dir() {
        let exclude_path = git_info_dir.join("exclude");
        let current = std::fs::read_to_string(&exclude_path).unwrap_or_default();
        if !current.lines().any(|l| l.trim() == ".agents/skills/") {
            let trimmed = current.trim_end();
            let updated = if trimmed.is_empty() {
                ".agents/skills/\n".to_string()
            } else {
                format!("{}\n.agents/skills/\n", trimmed)
            };
            if std::fs::write(&exclude_path, updated).is_ok() {
                excluded = true;
            }
        } else {
            excluded = true;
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
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(|v| percent_decode_str(v).decode_utf8_lossy().into_owned())
        .unwrap_or_else(|| "export".into());
    let extension = name.rsplit_once('.').map(|(_, ext)| ext.to_owned());

    let mut dialog = app.dialog().file().set_file_name(&name);
    if let Some(ext) = &extension {
        dialog = dialog.add_filter(ext.to_uppercase(), &[ext.as_str()]);
    }
    let Some(target) = dialog.blocking_save_file() else {
        return Ok(false);
    };
    let path = target.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, data).map_err(|e| e.to_string())?;
    Ok(true)
}

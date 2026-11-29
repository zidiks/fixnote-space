//! Saving files the UI produced (exports) through the native "Save as" dialog.

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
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

/// Opens a native folder picker for a local project directory, then idempotently appends the
/// Fixnote Skills snippet to universal `AGENTS.md` (creating it if needed).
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
    let lower = existing.to_lowercase();
    if lower.contains("list_skills") || lower.contains("fixnote skills") {
        return Ok(Some(LinkedProjectResult {
            path: path_str,
            file: target_rel.to_string(),
            added: false,
        }));
    }

    let trimmed = existing.trim_end();
    let next = if trimmed.is_empty() {
        format!("{}\n", snippet.trim())
    } else {
        format!("{}\n\n{}\n", trimmed, snippet.trim())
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
/// Only touches slugs recorded in `.fixnote-managed.json` (never deletes user-authored skills),
/// and adds `.agents/skills/` to `.git/info/exclude` when inside a git repo.
#[tauri::command]
pub fn sync_project_skills(
    path: String,
    skills: Vec<ProjectSkillFile>,
) -> Result<SyncProjectSkillsResult, String> {
    let dir = Path::new(path.trim());
    if !dir.is_dir() {
        return Err("Project folder not found on disk".into());
    }
    let skills_root = dir.join(".agents").join("skills");
    std::fs::create_dir_all(&skills_root).map_err(|e| e.to_string())?;

    let manifest_path = skills_root.join(".fixnote-managed.json");
    let prev_managed: HashSet<String> = std::fs::read_to_string(&manifest_path)
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .unwrap_or_default()
        .into_iter()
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
        if !next_set.contains(&old_slug) {
            let old_dir = skills_root.join(&old_slug);
            if old_dir.is_dir() {
                let _ = std::fs::remove_dir_all(&old_dir);
                removed.push(old_slug);
            }
        }
    }

    if !written.is_empty() || !removed.is_empty() || !manifest_path.is_file() {
        let json = serde_json::to_string_pretty(&next_managed).map_err(|e| e.to_string())?;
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

//! Saving files the UI produced (exports) through the native "Save as" dialog.

use percent_encoding::percent_decode_str;
use serde::Serialize;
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

const RULE_FILES: &[&str] = &[
    "CLAUDE.md",
    "AGENTS.md",
    ".cursorrules",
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
/// Fixnote Skills snippet to the first existing agent rules file (`CLAUDE.md`, `AGENTS.md`,
/// `.cursorrules`) or creates `AGENTS.md` if none exists.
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

    // If any rules file already mentions Fixnote skills, keep it untouched.
    for rel in RULE_FILES {
        let candidate = dir.join(rel);
        if let Ok(text) = std::fs::read_to_string(&candidate) {
            let lower = text.to_lowercase();
            if lower.contains("list_skills") || lower.contains("fixnote skills") {
                return Ok(Some(LinkedProjectResult {
                    path: path_str,
                    file: (*rel).to_string(),
                    added: false,
                }));
            }
        }
    }

    // Otherwise append to the first existing rules file, or create AGENTS.md.
    let target_rel = ["CLAUDE.md", "AGENTS.md", ".cursorrules"]
        .into_iter()
        .find(|rel| dir.join(rel).is_file())
        .unwrap_or("AGENTS.md");
    let target_path = dir.join(target_rel);
    let existing = std::fs::read_to_string(&target_path).unwrap_or_default();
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

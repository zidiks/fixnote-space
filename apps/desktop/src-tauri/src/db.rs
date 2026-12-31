//! Generic SQLite access for the UI. The schema and every query live in packages/core; this module
//! only moves SQL and values across the IPC boundary over one connection.

use std::path::Path;
use std::sync::Mutex;

use base64::Engine;
use rusqlite::config::DbConfig;
use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use rusqlite::limits::Limit;
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection};
use serde_json::{json, Map, Value};
use tauri::Manager;

/// Blobs cross IPC as `{"$blob64": "<base64>"}` (with legacy `{"$blob": [u8, ...]}` input support).
const BLOB_KEY: &str = "$blob";
const BLOB64_KEY: &str = "$blob64";
/// Cap the WAL file after checkpoints so bulk operations don't leave unbounded journals on disk.
const JOURNAL_SIZE_LIMIT: i64 = 64 * 1024 * 1024;

pub struct Db(pub Mutex<Connection>);

fn install_authorizer(conn: &Connection) -> rusqlite::Result<()> {
    conn.authorizer(Some(|ctx: AuthContext<'_>| -> Authorization {
        match ctx.action {
            // Normal `VACUUM` internally runs `ATTACH '' AS vacuum_db` / `DETACH vacuum_db`.
            // Block any non-empty target (including `VACUUM INTO '<path>'` and `ATTACH ':memory:'`).
            AuthAction::Attach { filename } if !filename.is_empty() => Authorization::Deny,
            AuthAction::Detach { database_name } if database_name != "vacuum_db" => {
                Authorization::Deny
            }
            AuthAction::Function { function_name }
                if function_name.eq_ignore_ascii_case("load_extension") =>
            {
                Authorization::Deny
            }
            _ => Authorization::Allow,
        }
    }))
}

pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
    // Allow 1 attached DB slot for SQLite's internal `VACUUM` temp DB (`ATTACH '' AS vacuum_db`),
    // while `install_authorizer` blocks all non-empty `ATTACH` and `VACUUM INTO` targets.
    conn.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 1)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    conn.pragma_update(None, "journal_size_limit", JOURNAL_SIZE_LIMIT)?;
    conn.pragma_update(None, "temp_store", "MEMORY")?;
    // 16 MiB page cache keeps hot note/FTS indexes in RAM; `shrink_conn` releases unused pages on tray hide.
    conn.pragma_update(None, "cache_size", -16000)?;
    conn.set_prepared_statement_cache_capacity(64);
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    install_authorizer(&conn)?;
    Ok(conn)
}

fn shrink_conn(conn: &Connection) {
    let _ = conn.execute_batch("PRAGMA shrink_memory; PRAGMA wal_checkpoint(PASSIVE);");
}

/// Releases unused SQLite cache pages and passively checkpoints the WAL in the background when
/// hiding the window to the tray.
pub fn shrink_memory(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(db) = app.try_state::<Db>() {
            if let Ok(conn) = db.0.lock() {
                shrink_conn(&conn);
            }
        }
    });
}

fn to_sql(value: &Value) -> Result<SqlValue, String> {
    Ok(match value {
        Value::Null => SqlValue::Null,
        Value::Bool(b) => SqlValue::Integer(i64::from(*b)),
        Value::Number(n) => match n.as_i64() {
            Some(i) => SqlValue::Integer(i),
            None => SqlValue::Real(n.as_f64().ok_or("number out of range")?),
        },
        Value::String(s) => SqlValue::Text(s.clone()),
        Value::Object(o) => {
            if let Some(Value::String(b64)) = o.get(BLOB64_KEY) {
                let decoded = base64::engine::general_purpose::STANDARD
                    .decode(b64)
                    .map_err(|_| "invalid base64 blob")?;
                SqlValue::Blob(decoded)
            } else if let Some(Value::Array(bytes)) = o.get(BLOB_KEY) {
                SqlValue::Blob(
                    bytes
                        .iter()
                        .map(|b| {
                            b.as_u64()
                                .and_then(|b| u8::try_from(b).ok())
                                .ok_or("blob byte out of range")
                        })
                        .collect::<Result<_, _>>()?,
                )
            } else {
                return Err("unsupported object parameter".into());
            }
        }
        Value::Array(_) => return Err("array parameters are not supported".into()),
    })
}

fn from_sql(value: ValueRef<'_>) -> Value {
    match value {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => json!(i),
        ValueRef::Real(f) => json!(f),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => {
            json!({ BLOB64_KEY: base64::engine::general_purpose::STANDARD.encode(b) })
        }
    }
}

fn bind(params: &[Value]) -> Result<Vec<SqlValue>, String> {
    params.iter().map(to_sql).collect()
}

/// Runs one statement to completion and returns the number of changed rows.
/// Statements that yield rows (some PRAGMAs) are fine; the rows are discarded.
pub fn execute(conn: &Connection, sql: &str, params: &[Value]) -> Result<u64, String> {
    let values = bind(params)?;
    let mut stmt = conn.prepare_cached(sql).map_err(|e| e.to_string())?;
    let mut rows = stmt
        .query(params_from_iter(values))
        .map_err(|e| e.to_string())?;
    while rows.next().map_err(|e| e.to_string())?.is_some() {}
    Ok(conn.changes())
}

pub fn query(
    conn: &Connection,
    sql: &str,
    params: &[Value],
) -> Result<Vec<Map<String, Value>>, String> {
    let values = bind(params)?;
    let mut stmt = conn.prepare_cached(sql).map_err(|e| e.to_string())?;
    let names: Vec<String> = stmt.column_names().into_iter().map(String::from).collect();
    let mut rows = stmt
        .query(params_from_iter(values))
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let mut obj = Map::with_capacity(names.len());
        for (i, name) in names.iter().enumerate() {
            obj.insert(
                name.clone(),
                from_sql(row.get_ref(i).map_err(|e| e.to_string())?),
            );
        }
        out.push(obj);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        Connection::open_in_memory().unwrap()
    }

    #[test]
    fn round_trips_values() {
        let c = mem();
        execute(
            &c,
            "CREATE TABLE t (i INTEGER, r REAL, s TEXT, b BLOB, n)",
            &[],
        )
        .unwrap();
        let changed = execute(
            &c,
            "INSERT INTO t VALUES (?, ?, ?, ?, ?)",
            &[
                json!(42),
                json!(1.5),
                json!("héllo"),
                json!({ "$blob": [0, 255, 7] }),
                Value::Null,
            ],
        )
        .unwrap();
        assert_eq!(changed, 1);
        let rows = query(&c, "SELECT * FROM t", &[]).unwrap();
        assert_eq!(
            Value::Object(rows[0].clone()),
            json!({ "i": 42, "r": 1.5, "s": "héllo", "b": { "$blob64": "AP8H" }, "n": null })
        );
        // Also accepts $blob64 on input.
        execute(
            &c,
            "INSERT INTO t VALUES (?, ?, ?, ?, ?)",
            &[
                json!(43),
                json!(2.5),
                json!("b64"),
                json!({ "$blob64": "AP8H" }),
                Value::Null,
            ],
        )
        .unwrap();
        let rows = query(&c, "SELECT b FROM t WHERE i = 43", &[]).unwrap();
        assert_eq!(rows[0]["b"], json!({ "$blob64": "AP8H" }));
    }

    #[test]
    fn has_fts5_with_unicode_tokenizer() {
        let c = mem();
        execute(
            &c,
            "CREATE VIRTUAL TABLE f USING fts5(body, tokenize = 'unicode61 remove_diacritics 2')",
            &[],
        )
        .unwrap();
        execute(
            &c,
            "INSERT INTO f VALUES (?), (?)",
            &[json!("Привет мир"), json!("Canción")],
        )
        .unwrap();
        let hits = query(
            &c,
            "SELECT body FROM f WHERE f MATCH ?",
            &[json!("\"прив\"*")],
        )
        .unwrap();
        assert_eq!(hits.len(), 1);
        let hits = query(
            &c,
            "SELECT body FROM f WHERE f MATCH ?",
            &[json!("\"cancion\"*")],
        )
        .unwrap();
        assert_eq!(hits.len(), 1);
    }

    #[test]
    fn execute_tolerates_statements_that_return_rows() {
        let c = mem();
        execute(&c, "PRAGMA user_version = 3", &[]).unwrap();
        execute(&c, "PRAGMA journal_mode", &[]).unwrap();
        let rows = query(&c, "PRAGMA user_version", &[]).unwrap();
        assert_eq!(rows[0]["user_version"], json!(3));
    }

    #[test]
    fn transactions_span_calls_on_one_connection() {
        let c = mem();
        execute(&c, "CREATE TABLE t (x)", &[]).unwrap();
        execute(&c, "BEGIN IMMEDIATE", &[]).unwrap();
        execute(&c, "INSERT INTO t VALUES (1)", &[]).unwrap();
        execute(&c, "ROLLBACK", &[]).unwrap();
        assert!(query(&c, "SELECT * FROM t", &[]).unwrap().is_empty());
    }

    #[test]
    fn rejects_bad_parameters() {
        let c = mem();
        assert!(execute(&c, "SELECT ?", &[json!([1, 2])]).is_err());
        assert!(execute(&c, "SELECT ?", &[json!({ "$blob": [256] })]).is_err());
        assert!(execute(&c, "SELEKT", &[]).is_err());
    }

    #[test]
    fn open_applies_hardening_and_shrink_works() {
        let path = std::env::temp_dir().join(format!(
            "fixnote-db-test-{}-{}.db",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let c = open(&path).unwrap();
        let limit = query(&c, "PRAGMA journal_size_limit", &[]).unwrap();
        assert_eq!(limit[0]["journal_size_limit"], json!(JOURNAL_SIZE_LIMIT));
        // SQLITE_LIMIT_ATTACHED = 0 + authorizer block ATTACH DATABASE and VACUUM INTO.
        assert!(execute(&c, "ATTACH DATABASE ':memory:' AS other", &[]).is_err());
        let vac_target = path.with_extension("vacuum.db");
        assert!(execute(&c, &format!("VACUUM INTO '{}'", vac_target.display()), &[]).is_err());
        assert!(!vac_target.exists());
        // Normal VACUUM and standard queries still work.
        execute(&c, "VACUUM", &[]).unwrap();
        shrink_conn(&c);
        drop(c);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(path.with_extension("db-wal"));
        let _ = std::fs::remove_file(path.with_extension("db-shm"));
    }
}

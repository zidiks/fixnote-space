import type { Lang } from '../i18n'

export const SCHEMA_VERSION = 23
export const SPEC_VERSION = '1.0'

export interface SpecFact {
  label: string
  value: string
}

export interface ColumnDoc {
  name: string
  type: string
  note: string
}

export interface TableDoc {
  id: string
  name: string
  summary: string
  columns: readonly ColumnDoc[]
}

export interface InternalTableDoc {
  name: string
  purpose: string
}

export interface WriteRule {
  title: string
  body: string
}

export interface ExampleDoc {
  title: string
  lang: string
  code: string
}

export interface SpecContent {
  eyebrow: string
  headline: string
  lead: string
  keyFactsTitle: string
  keyFacts: readonly SpecFact[]
  locationsTitle: string
  locationsIntro: string
  locationsRows: readonly { platform: string; path: string }[]
  blobsTitle: string
  blobsBody: string
  connectionTitle: string
  connectionPoints: readonly string[]
  tablesTitle: string
  tablesIntro: string
  colHeaders: { column: string; type: string; description: string }
  tables: readonly TableDoc[]
  conventionsTitle: string
  conventions: readonly string[]
  writeTitle: string
  writeIntro: string
  writeRules: readonly WriteRule[]
  internalTitle: string
  internalIntro: string
  internalHeaders: { table: string; purpose: string }
  internalTables: readonly InternalTableDoc[]
  examplesTitle: string
  examplesIntro: string
  examples: readonly ExampleDoc[]
  ddlTitle: string
  ddlIntro: string
  ddlToggle: string
  licenseTitle: string
  licenseBody: string
  relatedTitle: string
  relatedLinks: readonly { label: string; href: string }[]
}

export const DDL_V23 = `-- Fixnote local database schema (PRAGMA user_version = 23)
-- Core user-data tables, indexes, and triggers

CREATE TABLE folders (
  id           TEXT PRIMARY KEY,
  parent_id    TEXT REFERENCES folders(id),
  name         TEXT NOT NULL,
  sort         REAL NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  deleted_at   INTEGER,
  sync_version INTEGER NOT NULL DEFAULT 0,
  dirty        INTEGER NOT NULL DEFAULT 1,
  local_rev    INTEGER NOT NULL DEFAULT 1,
  shared_id    TEXT
);
CREATE INDEX folders_dirty ON folders(dirty) WHERE dirty = 1;

CREATE TABLE notes (
  id             TEXT PRIMARY KEY,
  folder_id      TEXT REFERENCES folders(id),
  type           TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text', 'daily')),
  daily_date     TEXT,
  title          TEXT NOT NULL DEFAULT '',
  content        TEXT NOT NULL DEFAULT '',
  search_text    TEXT NOT NULL DEFAULT '',
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  edited_at      INTEGER,
  deleted_at     INTEGER,
  pinned_at      INTEGER,
  pin_updated_at INTEGER,
  sync_version   INTEGER NOT NULL DEFAULT 0,
  dirty          INTEGER NOT NULL DEFAULT 1,
  local_rev      INTEGER NOT NULL DEFAULT 1,
  base_content   TEXT,
  indexed_at     INTEGER,
  indexed_hash   TEXT,
  shared_id      TEXT
);
CREATE UNIQUE INDEX notes_daily_date ON notes(daily_date)
  WHERE daily_date IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX notes_recent ON notes(updated_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX notes_edited ON notes(edited_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX notes_folder ON notes(folder_id, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX notes_dirty  ON notes(dirty) WHERE dirty = 1;

CREATE VIRTUAL TABLE notes_fts USING fts5(
  title, search_text,
  content = 'notes', content_rowid = 'rowid',
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER notes_fts_insert AFTER INSERT ON notes BEGIN
  INSERT INTO notes_fts(rowid, title, search_text)
    VALUES (new.rowid, new.title, new.search_text);
END;

CREATE TRIGGER notes_fts_delete AFTER DELETE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, search_text)
    VALUES ('delete', old.rowid, old.title, old.search_text);
END;

CREATE TRIGGER notes_fts_update AFTER UPDATE OF title, search_text ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, search_text)
    VALUES ('delete', old.rowid, old.title, old.search_text);
  INSERT INTO notes_fts(rowid, title, search_text)
    VALUES (new.rowid, new.title, new.search_text);
END;

CREATE TRIGGER notes_edited_insert AFTER INSERT ON notes WHEN NEW.edited_at IS NULL BEGIN
  UPDATE notes SET edited_at = NEW.updated_at WHERE id = NEW.id;
END;

CREATE TRIGGER notes_edited_content AFTER UPDATE OF content ON notes
  WHEN NEW.content IS NOT OLD.content AND NEW.edited_at IS OLD.edited_at
BEGIN
  UPDATE notes SET edited_at = NEW.updated_at WHERE id = NEW.id;
END;

CREATE TABLE attachments (
  id         TEXT PRIMARY KEY,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  uploaded   INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

CREATE TABLE note_comments (
  id         TEXT PRIMARY KEY,
  note_id    TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  thread_id  TEXT NOT NULL,
  payload    TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX note_comments_note ON note_comments(note_id);`

const SQL_READ = `SELECT n.id, f.name AS folder, n.title, n.content, n.updated_at
FROM notes n
LEFT JOIN folders f ON f.id = n.folder_id
WHERE n.deleted_at IS NULL
ORDER BY COALESCE(n.edited_at, n.updated_at) DESC;`

const SQL_INSERT = `PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

INSERT INTO notes (
  id, folder_id, type, title, content, search_text,
  created_at, updated_at, dirty, local_rev
) VALUES (
  '5f0c1e9a-7b2d-4c61-9d3e-2a8f41c7b0d5',
  NULL,
  'text',
  'Meeting notes',
  '# Meeting notes\n\n- Ship database spec',
  'Meeting notes Ship database spec',
  unixepoch('now') * 1000,
  unixepoch('now') * 1000,
  1,
  1
);`

const SQL_UPDATE = `PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

UPDATE notes
SET title       = 'Meeting notes (updated)',
    content     = '# Meeting notes\n\n- Shipped database spec',
    search_text = 'Meeting notes Shipped database spec',
    updated_at  = unixepoch('now') * 1000,
    dirty       = 1,
    local_rev   = local_rev + 1
WHERE id = '5f0c1e9a-7b2d-4c61-9d3e-2a8f41c7b0d5'
  AND deleted_at IS NULL;`

const SQL_SOFT_DELETE = `UPDATE notes
SET daily_date = NULL,
    deleted_at = unixepoch('now') * 1000,
    updated_at = unixepoch('now') * 1000,
    dirty      = 1,
    local_rev  = local_rev + 1
WHERE id = '5f0c1e9a-7b2d-4c61-9d3e-2a8f41c7b0d5';`

const PYTHON_EXPORT = `import pathlib, sqlite3

db_path = pathlib.Path.home() / "Library/Application Support/space.fixnote.app/fixnote.db"
out_dir = pathlib.Path("./fixnote-export")
out_dir.mkdir(exist_ok=True)

conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
conn.row_factory = sqlite3.Row

for row in conn.execute("SELECT id, title, content FROM notes WHERE deleted_at IS NULL"):
    slug = (row["title"] or row["id"]).replace("/", "-").strip()[:80]
    (out_dir / f"{slug}.md").write_text(row["content"], encoding="utf-8")`

export const SPEC_CONTENT: Record<Lang, SpecContent> = {
  en: {
    eyebrow: `Format specification · v${SPEC_VERSION} (schema v${SCHEMA_VERSION})`,
    headline: 'fixnote.db format specification',
    lead: 'Fixnote stores your notes in a standard, unencrypted local SQLite 3 database alongside raw attachment files. Any script, editor, or tool can read and edit your notes directly — without the Fixnote app, an account, or permission.',
    keyFactsTitle: 'Specification summary',
    keyFacts: [
      { label: 'Container', value: 'Standard SQLite 3 (WAL mode, UTF-8, unencrypted on disk)' },
      {
        label: 'Schema version',
        value: `PRAGMA user_version = ${SCHEMA_VERSION} (append-only migrations)`,
      },
      { label: 'Note body format', value: 'Plain GitHub-Flavored Markdown (UTF-8 TEXT)' },
      { label: 'Attachments', value: 'Raw files in blobs/att_<id> referenced as attachment:<id>' },
      {
        label: 'External edit detection',
        value: 'Desktop polls PRAGMA data_version and reloads live',
      },
      { label: 'Spec license', value: 'CC0 1.0 Universal (Public Domain — implement freely)' },
    ],
    locationsTitle: '1. File layout and locations',
    locationsIntro:
      'On desktop, Fixnote keeps the database and attachments inside its standard application data directory. You can override the database path with the FIXNOTE_DB environment variable (used by fixnote-mcp and scripts).',
    locationsRows: [
      { platform: 'Windows', path: '%APPDATA%\\space.fixnote.app\\fixnote.db' },
      { platform: 'macOS', path: '~/Library/Application Support/space.fixnote.app/fixnote.db' },
      { platform: 'Linux', path: '$XDG_DATA_HOME/space.fixnote.app/fixnote.db (~/.local/share/…)' },
      { platform: 'Override (env)', path: 'FIXNOTE_DB=/path/to/fixnote.db' },
    ],
    blobsTitle: 'Attachment files (blobs/)',
    blobsBody:
      'Binary attachments (images, PDFs, audio) live in a flat blobs/ directory next to fixnote.db. An attachment with id "<id>" has logical key "att/<id>" and is stored on disk as blobs/att_<id> (any character outside [A-Za-z0-9._-] is replaced with "_", and leading dots are stripped). Write new files atomically to "<target>.part" and rename into place so concurrent readers never observe partial bytes.',
    connectionTitle: '2. Connection and versioning',
    connectionPoints: [
      'Open with standard SQLite 3 (3.35+). The desktop app runs in WAL mode (PRAGMA journal_mode = WAL), so external tools can safely read and write while Fixnote is running.',
      'Set PRAGMA foreign_keys = ON and PRAGMA busy_timeout = 5000 before writing. Keep fixnote.db-wal and fixnote.db-shm next to fixnote.db when the database is open.',
      `Check PRAGMA user_version (currently ${SCHEMA_VERSION}). Migrations are strictly append-only; never downgrade user_version, and ignore unknown columns or tables for forward compatibility.`,
      'When another process commits to fixnote.db, SQLite increments PRAGMA data_version. The running Fixnote desktop app polls data_version while visible (and on window focus) to refresh the UI, re-index embeddings, and trigger sync automatically.',
    ],
    tablesTitle: '3. Core user-data tables',
    tablesIntro:
      'Four tables hold all user-authored content: folders, notes, attachments, and note_comments. Everything else in fixnote.db is a derived index, cache, or sync state.',
    colHeaders: { column: 'Column', type: 'Type', description: 'Meaning' },
    tables: [
      {
        id: 'notes',
        name: 'notes',
        summary: 'Every personal, daily, skill, and shared note. Body text is plain Markdown.',
        columns: [
          { name: 'id', type: 'TEXT PK', note: 'Unique note identifier (UUID v4 string).' },
          {
            name: 'folder_id',
            type: 'TEXT',
            note: 'References folders(id), or NULL for Inbox (root).',
          },
          { name: 'type', type: 'TEXT', note: "'text' (standard note) or 'daily' (daily note)." },
          {
            name: 'daily_date',
            type: 'TEXT',
            note: "YYYY-MM-DD when type = 'daily'; NULL otherwise. Unique among active rows.",
          },
          { name: 'title', type: 'TEXT', note: 'Plain-text title derived from the note heading.' },
          { name: 'content', type: 'TEXT', note: 'Full note body in UTF-8 Markdown (GFM).' },
          {
            name: 'search_text',
            type: 'TEXT',
            note: 'Plain text indexed by notes_fts (raw Markdown is also accepted).',
          },
          { name: 'created_at', type: 'INTEGER', note: 'Creation timestamp in Unix milliseconds.' },
          {
            name: 'updated_at',
            type: 'INTEGER',
            note: 'Last modification timestamp in Unix milliseconds (used by sync & indexer).',
          },
          {
            name: 'edited_at',
            type: 'INTEGER',
            note: 'Last content edit timestamp in Unix ms. Maintained automatically by triggers.',
          },
          {
            name: 'deleted_at',
            type: 'INTEGER',
            note: 'NULL for active notes; Unix ms timestamp for soft-deleted notes.',
          },
          {
            name: 'pinned_at / pin_updated_at',
            type: 'INTEGER',
            note: 'Unix ms when pinned (NULL if unpinned) and when pin state last changed.',
          },
          {
            name: 'sync_version / dirty / local_rev / base_content',
            type: 'INT / TEXT',
            note: 'Sync bookkeeping. Set dirty = 1 and increment local_rev on every local edit.',
          },
          {
            name: 'indexed_at / indexed_hash',
            type: 'INT / TEXT',
            note: 'Local embedding state. Indexer re-runs whenever indexed_at IS NULL OR indexed_at < updated_at.',
          },
          {
            name: 'shared_id',
            type: 'TEXT',
            note: 'NULL for personal notes; non-NULL when linked to a collaborative Yjs note in shared_docs.',
          },
        ],
      },
      {
        id: 'folders',
        name: 'folders',
        summary: 'Hierarchical folder tree via self-referencing parent_id.',
        columns: [
          { name: 'id', type: 'TEXT PK', note: 'Unique folder identifier (UUID v4 string).' },
          { name: 'parent_id', type: 'TEXT', note: 'Parent folders(id), or NULL for top-level.' },
          { name: 'name', type: 'TEXT', note: 'Display name of the folder.' },
          { name: 'sort', type: 'REAL', note: 'Ordering weight among siblings (default 0).' },
          {
            name: 'created_at / updated_at / deleted_at',
            type: 'INTEGER',
            note: 'Unix millisecond timestamps; deleted_at is NULL while active.',
          },
          {
            name: 'sync_version / dirty / local_rev',
            type: 'INTEGER',
            note: 'Sync bookkeeping. Set dirty = 1 and increment local_rev on local edits.',
          },
          {
            name: 'shared_id',
            type: 'TEXT',
            note: 'NULL for personal folders; links to shared_folders when shared.',
          },
        ],
      },
      {
        id: 'attachments',
        name: 'attachments',
        summary: 'Metadata for binary files stored in blobs/att_<id>.',
        columns: [
          {
            name: 'id',
            type: 'TEXT PK',
            note: 'Attachment identifier referenced as attachment:<id> in Markdown.',
          },
          { name: 'mime', type: 'TEXT', note: 'MIME type, e.g. image/png or application/pdf.' },
          { name: 'size', type: 'INTEGER', note: 'File size in bytes.' },
          { name: 'created_at', type: 'INTEGER', note: 'Creation timestamp in Unix milliseconds.' },
          {
            name: 'uploaded',
            type: 'INTEGER',
            note: '0 = local only; 1 = encrypted copy uploaded to sync.',
          },
        ],
      },
      {
        id: 'note_comments',
        name: 'note_comments',
        summary: 'Fragment comment threads attached to personal notes.',
        columns: [
          { name: 'id', type: 'TEXT PK', note: 'Unique comment identifier.' },
          { name: 'note_id', type: 'TEXT', note: 'References notes(id) ON DELETE CASCADE.' },
          { name: 'thread_id', type: 'TEXT', note: 'Groups replies belonging to the same thread.' },
          {
            name: 'payload',
            type: 'TEXT',
            note: 'JSON payload with anchor quote and comment body.',
          },
          {
            name: 'updated_at',
            type: 'INTEGER',
            note: 'Last update timestamp in Unix milliseconds.',
          },
        ],
      },
    ],
    conventionsTitle: 'Content conventions',
    conventions: [
      'Attachments in Markdown use the URI scheme attachment:<id>, e.g. ![diagram](attachment:8b2c...) or [report.pdf](attachment:91af...).',
      'All timestamps across the database are 64-bit integers in Unix epoch milliseconds.',
      'Agent Skills are regular rows in notes whose Markdown starts with YAML frontmatter containing "fixnote: skill".',
    ],
    writeTitle: '4. Rules for external writers',
    writeIntro:
      'Read-only tools can query notes and folders directly with standard SQL. Tools that create, edit, or delete notes should follow these six rules so full-text search, semantic indexing, and optional E2EE sync stay consistent:',
    writeRules: [
      {
        title: '1. Bump updated_at (Unix ms)',
        body: 'Always set updated_at to the current time in Unix milliseconds. The semantic indexer detects stale embeddings whenever indexed_at IS NULL OR indexed_at < updated_at, and sync uses updated_at for conflict resolution.',
      },
      {
        title: '2. Mark dirty = 1 and increment local_rev',
        body: 'On INSERT, use dirty = 1, local_rev = 1. On UPDATE, set dirty = 1, local_rev = local_rev + 1. Sync only pushes rows where dirty = 1 and checks local_rev so an in-flight push never drops a concurrent edit.',
      },
      {
        title: '3. Keep search_text populated',
        body: 'SQLite triggers automatically update the notes_fts virtual table when title or search_text changes. Write stripped plain text (or raw Markdown — the unicode61 tokenizer handles it cleanly) into search_text.',
      },
      {
        title: '4. Soft-delete instead of DELETE',
        body: 'Set deleted_at = <now_ms>, updated_at = <now_ms>, dirty = 1, local_rev = local_rev + 1 (and daily_date = NULL for daily notes). Hard DELETE removes the tombstone needed to propagate deletion to other synced devices.',
      },
      {
        title: '5. Let triggers maintain FTS5 and edited_at',
        body: 'Do not write to notes_fts directly — notes_fts_insert, notes_fts_update, and notes_fts_delete keep it in sync automatically. Likewise, notes_edited_insert and notes_edited_content set edited_at from updated_at whenever content changes.',
      },
      {
        title: '6. Respect shared notes (shared_id IS NOT NULL)',
        body: "Shared notes sync through Yjs (shared_docs) rather than personal sync. Fixnote reconciles external edits to editable shared notes by comparing notes.content against shared_docs.projected. Do not modify rows where shared_docs.role = 'view'.",
      },
    ],
    internalTitle: '5. Internal and derived tables (safe to ignore)',
    internalIntro:
      'These tables store local caches, AI indexes, or sync metadata. External readers and editors can ignore them completely.',
    internalHeaders: { table: 'Table', purpose: 'Role' },
    internalTables: [
      {
        name: 'notes_fts',
        purpose: 'FTS5 full-text index over notes(title, search_text), maintained by triggers.',
      },
      {
        name: 'chunks',
        purpose: 'Local semantic embedding vectors per note passage (recomputed on device).',
      },
      {
        name: 'image_text / image_text_fts',
        purpose: 'Local OCR text extracted from image attachments and its FTS5 index.',
      },
      { name: 'link_previews', purpose: 'Cached Open Graph metadata for URLs inside notes.' },
      {
        name: 'chat_messages / ai_actions / tidy_suggestions',
        purpose: 'Local assistant chat history, undo log for AI/MCP edits, and tidy proposals.',
      },
      {
        name: 'shared_docs / shared_folders / shared_files',
        purpose: 'Yjs CRDT state and keys for collaboratively shared notes and folders.',
      },
      {
        name: 'sync_conflicts',
        purpose: 'Local list of unresolved three-way merge conflict copies.',
      },
      {
        name: 'skill_revisions / skill_proposals / skill_usage',
        purpose: 'Local version history, agent edit proposals, and 28-day usage stats for skills.',
      },
      {
        name: 'kv',
        purpose: 'Local key-value settings (sync cursor, embedding model id, assistant memory).',
      },
    ],
    examplesTitle: '6. Working examples',
    examplesIntro:
      'Copy-paste queries and a zero-dependency Python exporter that work against any fixnote.db file.',
    examples: [
      { title: 'Read all active notes (SQLite)', lang: 'sql', code: SQL_READ },
      { title: 'Insert a note safely (SQLite)', lang: 'sql', code: SQL_INSERT },
      { title: 'Edit a note safely (SQLite)', lang: 'sql', code: SQL_UPDATE },
      { title: 'Soft-delete a note (SQLite)', lang: 'sql', code: SQL_SOFT_DELETE },
      {
        title: 'Export all notes to Markdown files (Python 3)',
        lang: 'python',
        code: PYTHON_EXPORT,
      },
    ],
    ddlTitle: '7. Complete core DDL (schema v23)',
    ddlIntro:
      'Exact SQL definitions for the user-data tables, indexes, and triggers as shipped in Fixnote (PRAGMA user_version = 23).',
    ddlToggle: 'Show full SQL schema (v23)',
    licenseTitle: '8. License and open interfaces',
    licenseBody:
      'This specification is dedicated to the public domain under CC0 1.0 Universal. You may write parsers, exporters, editors, backup scripts, or sync tools for fixnote.db without permission or attribution. In addition to direct SQLite access, Fixnote supports open MCP (fixnote-mcp) and one-click Markdown export.',
    relatedTitle: 'Related documentation',
    relatedLinks: [
      { label: 'Security & local-first architecture', href: '/security/' },
      { label: 'Model Context Protocol (MCP) in Fixnote', href: '/features/mcp/' },
      { label: 'Import & Markdown export', href: '/features/import-export/' },
      { label: 'Download Fixnote', href: '/download/' },
    ],
  },
  ru: {
    eyebrow: `Спецификация формата · v${SPEC_VERSION} (схема v${SCHEMA_VERSION})`,
    headline: 'Спецификация формата fixnote.db',
    lead: 'Fixnote хранит заметки в обычной незашифрованной локальной базе SQLite 3 рядом с сырыми файлами вложений. Любой скрипт, редактор или инструмент может напрямую читать и редактировать заметки — без приложения Fixnote, аккаунта и разрешений.',
    keyFactsTitle: 'Кратко о формате',
    keyFacts: [
      {
        label: 'Контейнер',
        value: 'Стандартный SQLite 3 (WAL-режим, UTF-8, без шифрования на диске)',
      },
      {
        label: 'Версия схемы',
        value: `PRAGMA user_version = ${SCHEMA_VERSION} (миграции только append-only)`,
      },
      { label: 'Формат текста заметок', value: 'Чистый GitHub-Flavored Markdown (UTF-8 TEXT)' },
      { label: 'Вложения', value: 'Обычные файлы в blobs/att_<id>, ссылки вида attachment:<id>' },
      {
        label: 'Отслеживание внешних правок',
        value: 'Десктоп проверяет PRAGMA data_version и обновляется сам',
      },
      { label: 'Лицензия спецификации', value: 'CC0 1.0 Universal (общественное достояние)' },
    ],
    locationsTitle: '1. Расположение файлов на диске',
    locationsIntro:
      'На десктопе Fixnote хранит базу данных и папку вложений в стандартной директории данных приложения. Путь к базе можно переопределить переменной окружения FIXNOTE_DB (её используют fixnote-mcp и скрипты).',
    locationsRows: [
      { platform: 'Windows', path: '%APPDATA%\\space.fixnote.app\\fixnote.db' },
      { platform: 'macOS', path: '~/Library/Application Support/space.fixnote.app/fixnote.db' },
      { platform: 'Linux', path: '$XDG_DATA_HOME/space.fixnote.app/fixnote.db (~/.local/share/…)' },
      { platform: 'Переопределение (env)', path: 'FIXNOTE_DB=/path/to/fixnote.db' },
    ],
    blobsTitle: 'Файлы вложений (blobs/)',
    blobsBody:
      'Бинарные вложения (изображения, PDF, аудио) лежат в плоской папке blobs/ рядом с fixnote.db. Вложение с идентификатором "<id>" имеет логический ключ "att/<id>" и сохраняется на диске как blobs/att_<id> (символы вне [A-Za-z0-9._-] заменяются на "_", ведущие точки убираются). Новые файлы записывайте атомарно через "<target>.part" с последующим переименованием, чтобы параллельный читатель не увидел недописанный файл.',
    connectionTitle: '2. Подключение и версионирование',
    connectionPoints: [
      'Открывайте базу любым стандартным клиентом SQLite 3 (3.35+). Десктоп работает в режиме WAL (PRAGMA journal_mode = WAL), поэтому сторонние инструменты могут безопасно читать и писать параллельно с запущенным Fixnote.',
      'Перед записью включайте PRAGMA foreign_keys = ON и PRAGMA busy_timeout = 5000. Пока база открыта, не удаляйте и не перемещайте файлы fixnote.db-wal и fixnote.db-shm отдельно от fixnote.db.',
      `Проверяйте PRAGMA user_version (текущая версия — ${SCHEMA_VERSION}). Миграции строго append-only: не понижайте user_version и игнорируйте неизвестные колонки и таблицы для прямой совместимости.`,
      'Когда другой процесс делает COMMIT в fixnote.db, SQLite увеличивает PRAGMA data_version. Запущенный Fixnote опрашивает data_version (пока окно видимо и при фокусе) и автоматически обновляет интерфейс, запускает переиндексацию эмбеддингов и синхронизацию.',
    ],
    tablesTitle: '3. Основные таблицы данных пользователя',
    tablesIntro:
      'Все пользовательские данные хранятся в четырёх таблицах: folders, notes, attachments и note_comments. Остальные таблицы в fixnote.db — это производные индексы, локальный кэш или служебное состояние синка.',
    colHeaders: { column: 'Колонка', type: 'Тип', description: 'Назначение' },
    tables: [
      {
        id: 'notes',
        name: 'notes',
        summary:
          'Все личные, ежедневные, общие заметки и скиллы. Текст хранится в чистом Markdown.',
        columns: [
          {
            name: 'id',
            type: 'TEXT PK',
            note: 'Уникальный идентификатор заметки (строка UUID v4).',
          },
          {
            name: 'folder_id',
            type: 'TEXT',
            note: 'Ссылка на folders(id) или NULL для «Входящих» (корень).',
          },
          {
            name: 'type',
            type: 'TEXT',
            note: "'text' (обычная заметка) или 'daily' (ежедневная заметка).",
          },
          {
            name: 'daily_date',
            type: 'TEXT',
            note: "Дата YYYY-MM-DD при type = 'daily', иначе NULL. Уникальна среди активных записей.",
          },
          { name: 'title', type: 'TEXT', note: 'Заголовок заметки в plain text.' },
          { name: 'content', type: 'TEXT', note: 'Полный текст заметки в UTF-8 Markdown (GFM).' },
          {
            name: 'search_text',
            type: 'TEXT',
            note: 'Текст для индексации в notes_fts (допускается записывать и сырой Markdown).',
          },
          { name: 'created_at', type: 'INTEGER', note: 'Время создания в миллисекундах Unix.' },
          {
            name: 'updated_at',
            type: 'INTEGER',
            note: 'Время последнего изменения в миллисекундах Unix (используется синком и индексатором).',
          },
          {
            name: 'edited_at',
            type: 'INTEGER',
            note: 'Время последней правки текста в мс Unix. Обновляется триггерами автоматически.',
          },
          {
            name: 'deleted_at',
            type: 'INTEGER',
            note: 'NULL для активных заметок; время мягкого удаления (soft delete) в мс Unix.',
          },
          {
            name: 'pinned_at / pin_updated_at',
            type: 'INTEGER',
            note: 'Время закрепления (NULL, если не закреплена) и время последнего изменения статуса.',
          },
          {
            name: 'sync_version / dirty / local_rev / base_content',
            type: 'INT / TEXT',
            note: 'Служебные поля синка. При каждой локальной правке ставьте dirty = 1 и увеличивайте local_rev.',
          },
          {
            name: 'indexed_at / indexed_hash',
            type: 'INT / TEXT',
            note: 'Состояние локальных эмбеддингов. Индексатор пересчитывает заметку при indexed_at IS NULL OR indexed_at < updated_at.',
          },
          {
            name: 'shared_id',
            type: 'TEXT',
            note: 'NULL для личных заметок; идентификатор общей заметки Yjs из shared_docs.',
          },
        ],
      },
      {
        id: 'folders',
        name: 'folders',
        summary: 'Дерево папок через ссылку на родителя parent_id.',
        columns: [
          { name: 'id', type: 'TEXT PK', note: 'Уникальный идентификатор папки (UUID v4).' },
          {
            name: 'parent_id',
            type: 'TEXT',
            note: 'Ссылка на родительскую folders(id) или NULL для корня.',
          },
          { name: 'name', type: 'TEXT', note: 'Название папки.' },
          {
            name: 'sort',
            type: 'REAL',
            note: 'Порядок сортировки среди соседних папок (по умолчанию 0).',
          },
          {
            name: 'created_at / updated_at / deleted_at',
            type: 'INTEGER',
            note: 'Временные метки в мс Unix; deleted_at = NULL для активных папок.',
          },
          {
            name: 'sync_version / dirty / local_rev',
            type: 'INTEGER',
            note: 'Служебные поля синка. Ставьте dirty = 1 и увеличивайте local_rev при локальных правках.',
          },
          {
            name: 'shared_id',
            type: 'TEXT',
            note: 'NULL для личных папок; ссылка на shared_folders для общих.',
          },
        ],
      },
      {
        id: 'attachments',
        name: 'attachments',
        summary: 'Метаданные бинарных файлов из blobs/att_<id>.',
        columns: [
          {
            name: 'id',
            type: 'TEXT PK',
            note: 'Идентификатор вложения, используемый в Markdown как attachment:<id>.',
          },
          { name: 'mime', type: 'TEXT', note: 'MIME-тип, например image/png или application/pdf.' },
          { name: 'size', type: 'INTEGER', note: 'Размер файла в байтах.' },
          { name: 'created_at', type: 'INTEGER', note: 'Время создания в миллисекундах Unix.' },
          {
            name: 'uploaded',
            type: 'INTEGER',
            note: '0 — только локально; 1 — зашифрованная копия загружена в синк.',
          },
        ],
      },
      {
        id: 'note_comments',
        name: 'note_comments',
        summary: 'Ветки комментариев к фрагментам личных заметок.',
        columns: [
          { name: 'id', type: 'TEXT PK', note: 'Уникальный идентификатор комментария.' },
          { name: 'note_id', type: 'TEXT', note: 'Ссылка на notes(id) ON DELETE CASCADE.' },
          { name: 'thread_id', type: 'TEXT', note: 'Идентификатор ветки обсуждения.' },
          {
            name: 'payload',
            type: 'TEXT',
            note: 'JSON с привязанной цитатой и текстом комментария.',
          },
          { name: 'updated_at', type: 'INTEGER', note: 'Время последнего обновления в мс Unix.' },
        ],
      },
    ],
    conventionsTitle: 'Соглашения в контенте',
    conventions: [
      'Ссылки на вложения в Markdown используют схему attachment:<id>, например ![схема](attachment:8b2c...) или [отчёт.pdf](attachment:91af...).',
      'Все временные метки в базе — целые 64-битные числа в миллисекундах Unix (Unix epoch ms).',
      'Скиллы для ИИ-агентов (Agent Skills) — это обычные строки в notes, начинающиеся с YAML frontmatter с полем «fixnote: skill».',
    ],
    writeTitle: '4. Правила безопасной записи для сторонних инструментов',
    writeIntro:
      'Для чтения достаточно обычных SQL-запросов. Инструменты, которые создают, редактируют или удаляют заметки, должны соблюдать шесть правил, чтобы полнотекстовый поиск, векторная индексация и опциональный E2EE-синк оставались согласованными:',
    writeRules: [
      {
        title: '1. Обновляйте updated_at (мс Unix)',
        body: 'Всегда записывайте текущее время в миллисекундах Unix. Векторный индексатор находит устаревшие заметки по условию indexed_at IS NULL OR indexed_at < updated_at, а синк опирается на updated_at при разрешении конфликтов.',
      },
      {
        title: '2. Ставьте dirty = 1 и увеличивайте local_rev',
        body: 'При INSERT указывайте dirty = 1, local_rev = 1. При UPDATE — dirty = 1, local_rev = local_rev + 1. Синк отправляет на сервер только строки с dirty = 1 и сверяет local_rev, чтобы не потерять параллельную правку.',
      },
      {
        title: '3. Обновляйте search_text',
        body: 'Триггеры SQLite автоматически обновляют виртуальную таблицу notes_fts при изменении title или search_text. Записывайте в search_text очищенный текст (или сырой Markdown — токенизатор unicode61 корректно проиндексирует слова и так).',
      },
      {
        title: '4. Используйте мягкое удаление (soft delete) вместо DELETE',
        body: 'Проставляйте deleted_at = <now_ms>, updated_at = <now_ms>, dirty = 1, local_rev = local_rev + 1 (и daily_date = NULL для ежедневных заметок). Физический DELETE удалит маркер, по которому синк удаляет заметку на других устройствах.',
      },
      {
        title: '5. Не пишите в notes_fts и edited_at вручную',
        body: 'Триггеры notes_fts_insert, notes_fts_update и notes_fts_delete сами поддерживают FTS5-индекс. Триггеры notes_edited_insert и notes_edited_content автоматически обновляют edited_at из updated_at при изменении content.',
      },
      {
        title: '6. Учитывайте общие заметки (shared_id IS NOT NULL)',
        body: "Общие заметки синхронизируются через Yjs (shared_docs), а не через личный синк. Fixnote сам переносит внешние правки редактируемых общих заметок в Yjs-документ, сравнивая notes.content с shared_docs.projected. Не редактируйте строки, у которых shared_docs.role = 'view'.",
      },
    ],
    internalTitle: '5. Внутренние и производные таблицы (можно игнорировать)',
    internalIntro:
      'Эти таблицы содержат локальные кэши, ИИ-индексы или служебное состояние синхронизации. Сторонние читатели и редакторы могут полностью их игнорировать.',
    internalHeaders: { table: 'Таблица', purpose: 'Назначение' },
    internalTables: [
      {
        name: 'notes_fts',
        purpose:
          'Полнотекстовый индекс FTS5 по notes(title, search_text), поддерживается триггерами.',
      },
      {
        name: 'chunks',
        purpose:
          'Локальные векторные эмбеддинги фрагментов заметок (пересчитываются на устройстве).',
      },
      {
        name: 'image_text / image_text_fts',
        purpose: 'Локальный OCR-текст с изображений и его FTS5-индекс.',
      },
      { name: 'link_previews', purpose: 'Локальный кэш карточек ссылок (Open Graph).' },
      {
        name: 'chat_messages / ai_actions / tidy_suggestions',
        purpose:
          'Локальная история чата ассистента, журнал отмены правок ИИ/MCP и предложения разбора.',
      },
      {
        name: 'shared_docs / shared_folders / shared_files',
        purpose: 'Состояние Yjs CRDT и ключи для общих заметок и папок.',
      },
      { name: 'sync_conflicts', purpose: 'Локальный список копий при конфликтах слияния.' },
      {
        name: 'skill_revisions / skill_proposals / skill_usage',
        purpose:
          'Локальная история версий, предложения правок от агентов и статистика скиллов за 28 дней.',
      },
      {
        name: 'kv',
        purpose:
          'Локальные пары ключ-значение (курсор синка, модель эмбеддингов, память ассистента).',
      },
    ],
    examplesTitle: '6. Рабочие примеры',
    examplesIntro:
      'Готовые SQL-запросы и скрипт экспорта на стандартном Python 3 без зависимостей.',
    examples: [
      { title: 'Прочитать все активные заметки (SQLite)', lang: 'sql', code: SQL_READ },
      { title: 'Безопасно создать заметку (SQLite)', lang: 'sql', code: SQL_INSERT },
      { title: 'Безопасно отредактировать заметку (SQLite)', lang: 'sql', code: SQL_UPDATE },
      { title: 'Мягко удалить заметку (SQLite)', lang: 'sql', code: SQL_SOFT_DELETE },
      {
        title: 'Экспортировать все заметки в .md файлы (Python 3)',
        lang: 'python',
        code: PYTHON_EXPORT,
      },
    ],
    ddlTitle: '7. Полный DDL основных таблиц (схема v23)',
    ddlIntro:
      'Точные SQL-определения пользовательских таблиц, индексов и триггеров из Fixnote (PRAGMA user_version = 23).',
    ddlToggle: 'Показать полную SQL-схему (v23)',
    licenseTitle: '8. Лицензия и открытые интерфейсы',
    licenseBody:
      'Эта спецификация передана в общественное достояние по лицензии CC0 1.0 Universal. Вы можете свободно писать парсеры, экспортёры, редакторы, скрипты бэкапа и любые инструменты для fixnote.db без разрешений и указания авторства. Помимо прямого доступа к SQLite, в Fixnote есть открытый MCP-сервер (fixnote-mcp) и экспорт всех заметок в Markdown.',
    relatedTitle: 'Связанные разделы',
    relatedLinks: [
      { label: 'Безопасность и local-first архитектура', href: '/security/' },
      { label: 'Model Context Protocol (MCP) в Fixnote', href: '/features/mcp/' },
      { label: 'Импорт и экспорт в Markdown', href: '/features/import-export/' },
      { label: 'Скачать Fixnote', href: '/download/' },
    ],
  },
  es: {
    eyebrow: `Especificación de formato · v${SPEC_VERSION} (esquema v${SCHEMA_VERSION})`,
    headline: 'Especificación del formato fixnote.db',
    lead: 'Fixnote guarda tus notas en una base de datos local estándar SQLite 3 sin cifrar junto a los archivos adjuntos sin procesar. Cualquier script, editor o herramienta puede leer y editar tus notas directamente, sin la aplicación Fixnote, sin cuenta y sin permiso.',
    keyFactsTitle: 'Resumen de la especificación',
    keyFacts: [
      { label: 'Contenedor', value: 'SQLite 3 estándar (modo WAL, UTF-8, sin cifrar en disco)' },
      {
        label: 'Versión del esquema',
        value: `PRAGMA user_version = ${SCHEMA_VERSION} (migraciones solo aditivas)`,
      },
      { label: 'Formato del contenido', value: 'Markdown estándar (GFM, UTF-8 TEXT)' },
      {
        label: 'Adjuntos',
        value: 'Archivos sin procesar en blobs/att_<id>, citados como attachment:<id>',
      },
      {
        label: 'Cambios externos',
        value: 'La app de escritorio vigila PRAGMA data_version y recarga en vivo',
      },
      {
        label: 'Licencia de la spec',
        value: 'CC0 1.0 Universal (Dominio público — implementa libremente)',
      },
    ],
    locationsTitle: '1. Estructura y ubicación de archivos',
    locationsIntro:
      'En escritorio, Fixnote guarda la base de datos y los adjuntos en su directorio estándar de datos. Puedes sobrescribir la ruta con la variable de entorno FIXNOTE_DB (usada por fixnote-mcp y scripts).',
    locationsRows: [
      { platform: 'Windows', path: '%APPDATA%\\space.fixnote.app\\fixnote.db' },
      { platform: 'macOS', path: '~/Library/Application Support/space.fixnote.app/fixnote.db' },
      { platform: 'Linux', path: '$XDG_DATA_HOME/space.fixnote.app/fixnote.db (~/.local/share/…)' },
      { platform: 'Variable (env)', path: 'FIXNOTE_DB=/ruta/a/fixnote.db' },
    ],
    blobsTitle: 'Archivos adjuntos (blobs/)',
    blobsBody:
      'Los adjuntos binarios (imágenes, PDF, audio) viven en una carpeta plana blobs/ junto a fixnote.db. Un adjunto con id "<id>" tiene la clave lógica "att/<id>" y se guarda en disco como blobs/att_<id> (los caracteres fuera de [A-Za-z0-9._-] se reemplazan por "_" y se eliminan los puntos iniciales). Escribe archivos nuevos de forma atómica en "<destino>.part" y renómbralos al terminar.',
    connectionTitle: '2. Conexión y versionado',
    connectionPoints: [
      'Abre el archivo con cualquier cliente estándar de SQLite 3 (3.35+). La app usa modo WAL (PRAGMA journal_mode = WAL), por lo que herramientas externas pueden leer y escribir mientras Fixnote está abierto.',
      'Activa PRAGMA foreign_keys = ON y PRAGMA busy_timeout = 5000 antes de escribir. Mantén fixnote.db-wal y fixnote.db-shm junto a fixnote.db mientras la base esté abierta.',
      `Comprueba PRAGMA user_version (actualmente ${SCHEMA_VERSION}). Las migraciones son estrictamente aditivas; no reduzcas user_version e ignora columnas o tablas desconocidas.`,
      'Cuando otro proceso hace COMMIT en fixnote.db, SQLite incrementa PRAGMA data_version. Fixnote consulta data_version periódicamente (y al enfocar la ventana) para refrescar la interfaz, reindexar embeddings y sincronizar.',
    ],
    tablesTitle: '3. Tablas principales de datos del usuario',
    tablesIntro:
      'Cuatro tablas almacenan todo el contenido creado por el usuario: folders, notes, attachments y note_comments. El resto de tablas en fixnote.db son índices derivados, caché local o estado de sincronización.',
    colHeaders: { column: 'Columna', type: 'Tipo', description: 'Descripción' },
    tables: [
      {
        id: 'notes',
        name: 'notes',
        summary:
          'Todas las notas personales, diarias, skills y compartidas. El cuerpo es Markdown puro.',
        columns: [
          { name: 'id', type: 'TEXT PK', note: 'Identificador único de la nota (UUID v4).' },
          {
            name: 'folder_id',
            type: 'TEXT',
            note: 'Referencia a folders(id), o NULL para Bandeja de entrada.',
          },
          { name: 'type', type: 'TEXT', note: "'text' (nota estándar) o 'daily' (nota diaria)." },
          {
            name: 'daily_date',
            type: 'TEXT',
            note: "YYYY-MM-DD cuando type = 'daily'; NULL en otro caso. Única entre filas activas.",
          },
          { name: 'title', type: 'TEXT', note: 'Título en texto plano derivado del encabezado.' },
          { name: 'content', type: 'TEXT', note: 'Cuerpo completo en UTF-8 Markdown (GFM).' },
          {
            name: 'search_text',
            type: 'TEXT',
            note: 'Texto indexado por notes_fts (también se acepta Markdown sin procesar).',
          },
          {
            name: 'created_at',
            type: 'INTEGER',
            note: 'Marca temporal de creación en milisegundos Unix.',
          },
          {
            name: 'updated_at',
            type: 'INTEGER',
            note: 'Última modificación en milisegundos Unix (usada por sincronización e indexador).',
          },
          {
            name: 'edited_at',
            type: 'INTEGER',
            note: 'Última edición del contenido en ms Unix. Mantenida por triggers automáticamente.',
          },
          {
            name: 'deleted_at',
            type: 'INTEGER',
            note: 'NULL para notas activas; ms Unix para notas eliminadas (soft delete).',
          },
          {
            name: 'pinned_at / pin_updated_at',
            type: 'INTEGER',
            note: 'Momento en que se fijó (NULL si no está fijada) y último cambio de estado.',
          },
          {
            name: 'sync_version / dirty / local_rev / base_content',
            type: 'INT / TEXT',
            note: 'Control de sincronización. Pon dirty = 1 e incrementa local_rev en cada edición local.',
          },
          {
            name: 'indexed_at / indexed_hash',
            type: 'INT / TEXT',
            note: 'Estado de embeddings locales. El indexador se ejecuta si indexed_at IS NULL OR indexed_at < updated_at.',
          },
          {
            name: 'shared_id',
            type: 'TEXT',
            note: 'NULL en notas personales; referencia al documento Yjs en shared_docs si es compartida.',
          },
        ],
      },
      {
        id: 'folders',
        name: 'folders',
        summary: 'Árbol jerárquico de carpetas mediante parent_id.',
        columns: [
          { name: 'id', type: 'TEXT PK', note: 'Identificador único de la carpeta (UUID v4).' },
          {
            name: 'parent_id',
            type: 'TEXT',
            note: 'Referencia a folders(id) o NULL en el nivel raíz.',
          },
          { name: 'name', type: 'TEXT', note: 'Nombre visible de la carpeta.' },
          {
            name: 'sort',
            type: 'REAL',
            note: 'Peso de ordenación entre carpetas hermanas (por defecto 0).',
          },
          {
            name: 'created_at / updated_at / deleted_at',
            type: 'INTEGER',
            note: 'Marcas temporales en ms Unix; deleted_at es NULL mientras esté activa.',
          },
          {
            name: 'sync_version / dirty / local_rev',
            type: 'INTEGER',
            note: 'Control de sincronización. Pon dirty = 1 e incrementa local_rev al editar.',
          },
          {
            name: 'shared_id',
            type: 'TEXT',
            note: 'NULL en carpetas personales; enlaza con shared_folders.',
          },
        ],
      },
      {
        id: 'attachments',
        name: 'attachments',
        summary: 'Metadatos de los archivos binarios guardados en blobs/att_<id>.',
        columns: [
          {
            name: 'id',
            type: 'TEXT PK',
            note: 'Identificador citado en Markdown como attachment:<id>.',
          },
          {
            name: 'mime',
            type: 'TEXT',
            note: 'Tipo MIME, por ejemplo image/png o application/pdf.',
          },
          { name: 'size', type: 'INTEGER', note: 'Tamaño del archivo en bytes.' },
          { name: 'created_at', type: 'INTEGER', note: 'Marca temporal de creación en ms Unix.' },
          {
            name: 'uploaded',
            type: 'INTEGER',
            note: '0 = solo local; 1 = copia cifrada subida a sincronización.',
          },
        ],
      },
      {
        id: 'note_comments',
        name: 'note_comments',
        summary: 'Hilos de comentarios de fragmentos en notas personales.',
        columns: [
          { name: 'id', type: 'TEXT PK', note: 'Identificador único del comentario.' },
          { name: 'note_id', type: 'TEXT', note: 'Referencia a notes(id) ON DELETE CASCADE.' },
          { name: 'thread_id', type: 'TEXT', note: 'Agrupa respuestas del mismo hilo.' },
          {
            name: 'payload',
            type: 'TEXT',
            note: 'JSON con la cita anclada y el texto del comentario.',
          },
          { name: 'updated_at', type: 'INTEGER', note: 'Última actualización en ms Unix.' },
        ],
      },
    ],
    conventionsTitle: 'Convenciones del contenido',
    conventions: [
      'Los adjuntos en Markdown usan el esquema attachment:<id>, p. ej. ![diagrama](attachment:8b2c...) o [informe.pdf](attachment:91af...).',
      'Todas las marcas temporales de la base son enteros de 64 bits en milisegundos Unix.',
      'Las Agent Skills son filas normales en notes cuyo Markdown empieza con frontmatter YAML que contiene "fixnote: skill".',
    ],
    writeTitle: '4. Reglas para escritura externa',
    writeIntro:
      'Para lectura basta con consultas SQL estándar. Las herramientas que crean, editan o eliminan notas deben seguir estas seis reglas para mantener la búsqueda, los embeddings y la sincronización cifrada al día:',
    writeRules: [
      {
        title: '1. Actualiza updated_at (ms Unix)',
        body: 'Asigna siempre la hora actual en milisegundos Unix. El indexador semántico detecta cambios cuando indexed_at IS NULL OR indexed_at < updated_at, y la sincronización usa updated_at para resolver conflictos.',
      },
      {
        title: '2. Marca dirty = 1 e incrementa local_rev',
        body: 'En INSERT usa dirty = 1, local_rev = 1. En UPDATE usa dirty = 1, local_rev = local_rev + 1. La sincronización solo sube filas con dirty = 1 y comprueba local_rev para no perder ediciones concurrentes.',
      },
      {
        title: '3. Mantén actualizado search_text',
        body: 'Los triggers de SQLite actualizan notes_fts automáticamente cuando cambian title o search_text. Escribe texto plano (o Markdown sin procesar: el tokenizador unicode61 lo indexa sin problema).',
      },
      {
        title: '4. Usa borrado lógico (soft delete) en lugar de DELETE',
        body: 'Actualiza deleted_at = <now_ms>, updated_at = <now_ms>, dirty = 1, local_rev = local_rev + 1 (y daily_date = NULL en notas diarias) para que el borrado se propague a otros dispositivos.',
      },
      {
        title: '5. Deja que los triggers mantengan FTS5 y edited_at',
        body: 'No escribas en notes_fts directamente: los triggers notes_fts_* lo sincronizan solos. De igual modo, notes_edited_insert y notes_edited_content actualizan edited_at desde updated_at al cambiar content.',
      },
      {
        title: '6. Respeta las notas compartidas (shared_id IS NOT NULL)',
        body: "Las notas compartidas se sincronizan mediante Yjs (shared_docs). Fixnote integra ediciones externas comparando notes.content con shared_docs.projected. No edites filas con shared_docs.role = 'view'.",
      },
    ],
    internalTitle: '5. Tablas internas y derivadas (pueden ignorarse)',
    internalIntro:
      'Estas tablas guardan cachés locales, índices de IA o estado interno de sincronización. Lectores y editores externos pueden ignorarlas por completo.',
    internalHeaders: { table: 'Tabla', purpose: 'Función' },
    internalTables: [
      {
        name: 'notes_fts',
        purpose: 'Índice FTS5 sobre notes(title, search_text), mantenido por triggers.',
      },
      {
        name: 'chunks',
        purpose: 'Vectores de embeddings locales por pasaje (recalculados en el dispositivo).',
      },
      {
        name: 'image_text / image_text_fts',
        purpose: 'Texto OCR local extraído de imágenes y su índice FTS5.',
      },
      { name: 'link_previews', purpose: 'Caché local de metadatos Open Graph para enlaces.' },
      {
        name: 'chat_messages / ai_actions / tidy_suggestions',
        purpose: 'Historial del chat local, registro de deshacer para IA/MCP y sugerencias.',
      },
      {
        name: 'shared_docs / shared_folders / shared_files',
        purpose: 'Estado Yjs CRDT y claves de notas y carpetas compartidas.',
      },
      { name: 'sync_conflicts', purpose: 'Lista local de copias por conflicto de fusión.' },
      {
        name: 'skill_revisions / skill_proposals / skill_usage',
        purpose: 'Historial local, propuestas de agentes y uso de skills en 28 días.',
      },
      {
        name: 'kv',
        purpose: 'Ajustes locales clave-valor (cursor de sync, modelo de embeddings, memoria).',
      },
    ],
    examplesTitle: '6. Ejemplos funcionales',
    examplesIntro:
      'Consultas listas para copiar y un exportador en Python 3 sin dependencias externas.',
    examples: [
      { title: 'Leer todas las notas activas (SQLite)', lang: 'sql', code: SQL_READ },
      { title: 'Insertar una nota de forma segura (SQLite)', lang: 'sql', code: SQL_INSERT },
      { title: 'Editar una nota de forma segura (SQLite)', lang: 'sql', code: SQL_UPDATE },
      { title: 'Borrado lógico de una nota (SQLite)', lang: 'sql', code: SQL_SOFT_DELETE },
      {
        title: 'Exportar todas las notas a archivos Markdown (Python 3)',
        lang: 'python',
        code: PYTHON_EXPORT,
      },
    ],
    ddlTitle: '7. DDL completo de tablas principales (esquema v23)',
    ddlIntro:
      'Definiciones SQL exactas de las tablas de datos de usuario, índices y triggers en Fixnote (PRAGMA user_version = 23).',
    ddlToggle: 'Mostrar esquema SQL completo (v23)',
    licenseTitle: '8. Licencia e interfaces abiertas',
    licenseBody:
      'Esta especificación se dedica al dominio público bajo CC0 1.0 Universal. Puedes escribir lectores, exportadores, editores o scripts de respaldo para fixnote.db sin permiso ni atribución. Además del acceso directo a SQLite, Fixnote ofrece MCP abierto (fixnote-mcp) y exportación a Markdown.',
    relatedTitle: 'Documentación relacionada',
    relatedLinks: [
      { label: 'Seguridad y arquitectura local-first', href: '/security/' },
      { label: 'Model Context Protocol (MCP) en Fixnote', href: '/features/mcp/' },
      { label: 'Importación y exportación a Markdown', href: '/features/import-export/' },
      { label: 'Descargar Fixnote', href: '/download/' },
    ],
  },
}

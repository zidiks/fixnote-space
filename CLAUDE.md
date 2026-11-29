# Fixnote — working notes for Claude

Read docs/CONCEPT.md before larger changes; section 10 lists decisions already made.

## Conventions

- pnpm workspaces + Turborepo. Internal packages are source-only (`exports` point at `src/*.ts`).
- TypeScript strict, no `any`. Biome formats and lints: run `pnpm format` before committing.
- Domain logic goes in `packages/core` and must not import React or platform APIs. Anything that
  differs between desktop and web goes behind an interface in `packages/core/src/platform.ts`
  with one adapter in `platform-web` and one in `platform-tauri`.
- Rust in `apps/desktop/src-tauri` only for what the browser can't do well (SQLite, keychain,
  files, fetching pages without CORS, WebView2 settings). No domain logic in Rust.
- Every UI string goes through `@fixnote/i18n`. Add the key to `en.ts`, then `es.ts` and `ru.ts`;
  the locale test fails on missing keys or placeholders.
- UI components: shadcn style in `packages/ui`, Tailwind 4 tokens in `packages/ui/src/styles.css`.
  Use semantic color tokens (`bg-card`, `text-muted-foreground`), not raw palette colors.
- A button that waits for something (the server, a long task) gets `loading` (spinner, same size,
  no second click); with several actions in one place, only the clicked one spins. Waiting that is
  not a button shows `Spinner` next to its text. Nothing may look frozen.
- Hotkeys: Mod = Ctrl on Windows/Linux, ⌘ on macOS. Windows is the primary desktop target. Match
  letters by physical key (`e.code`, see `hotkeys.ts`), never only by `e.key`: users type in RU/ES layouts.
  App shortcuts run through `useShortcut(action, …)` (`lib/shortcuts.ts`): bindings are the person's
  own (Settings → Shortcuts, kv `shortcuts`, per device) or the defaults in `hotkeys.ts`; tooltips
  use `useShortcutLabel`. System-wide ones (desktop) are registered from `DesktopTray` through
  `global_shortcuts` (`shortcuts.rs`, global-shortcut plugin) and run the tray actions.
- Local DB: schema and all SQL live in `packages/core` (`db/schema.ts`, `notes/repo.ts`). Append
  migrations, never edit a shipped one. Inside `db.transaction(fn)` use only the `tx` argument;
  calling the driver itself there deadlocks.
- TanStack Query: per-call `mutate(…, { onSuccess })` callbacks do not run if the component has
  unmounted; anything that must happen later (undo in a toast) goes through the repo directly.
- Sync: every local write must go through `NotesRepo` so rows get `dirty = 1, local_rev + 1`.
  Editor saves pass the text the edit started from (`updateContent(id, text, { base })`) so a change
  that sync applied meanwhile is merged, not overwritten. Server schema changes = new file in
  `supabase/migrations/`; test RLS and RPCs on a local Postgres before pushing.
- A note's time (`updatedAt` in the app, `edited_at` in SQL) moves only when its text changes;
  `updated_at` moves with any change and settles moves and deletes in sync. Triggers keep `edited_at`
  unless a writer sets it; sync carries it (`editedAt`, server `notes.edited_at`), so a moved or
  pulled note keeps its time. A shared note's text taken in from the server gets the time it was
  saved there (`shared_notes.updated_at`, `updatedAt` of `state`/`versions`), never the time of the
  sync; Telegram notes get the time the message was sent. Lists join their pages with `joinPages` (each note once, re-sorted):
  pages refetched after a sync can overlap.
- Picking notes in a list (`lib/selection.ts`, `SelectionBar`): a long press or Ctrl/⌘+click
  starts it, clicks then check and uncheck; bulk pin, move, tidy up, delete (Undo; shared notes
  are left out). Back and Escape stop it. A note card (or the picked notes) drags onto a folder
  in the sidebar (`lib/note-drag.ts`, not on touch; Undo). Delete (⌫/⌘⌫ on a Mac) removes the
  card or sidebar folder last clicked or focused (`data-note-id`/`data-folder-id`,
  `lib/delete-key.ts`), or the picked notes; it asks first and Enter confirms (`focusConfirm`).
  Alt+←/→ is back/forward except on a Mac (word jumps there); ⌘H/⌘W go to the macOS app menu.
- Two layouts, chosen per device (`useUi().layout`, kept with the theme in `fixnote.ui`):
  `assistant` (Home with large cards, a note opens in place) and `notes` (like Bear: sidebar, a
  column of compact cards `NoteColumn`, the open note; phones show one at a time). The column
  lists `listOf(route, back)` (the last list in the history), so no extra state; Today and the
  big-card Home (`overview` route) are routes too. Lists share `useNoteList` and `useNotePress`.
  `LayoutOnboarding` asks once while no layout is stored (new and earlier users), only when no
  other dialog is open; closing keeps `assistant`. Settings → General changes it.
- Server traffic: changes from other devices arrive over Realtime, so the app's own sync is a
  safety net (`SYNC_SAFETY` 10 min, `SYNC_HIDDEN` 15 min out of sight, every minute only without
  Realtime; `account.ts`). Never put a table with big rows (sealed documents) in the Realtime
  publication: shared notes and folders signal through `sync_pulses` (`*_sync_pulses.sql`), and a
  shared sync reads `versions()` first and fetches a document (`state`, `folderLayout`) only when
  its version moved. Typing in a shared note saves its server copy after a pause (`SAVE_PAUSE`).
- Shared note keys: the key the server gives an account (its member row, or the folder's) is the
  note's. `share()` takes the server's key when the note was already shared; a device whose key
  differs takes the right one and re-seals (`checkKey`), and the owner saves over a document nobody
  can open and gives every member the key again (`rewrap`). A note that cannot be opened is
  reported (`unreadable`) and never stops the sync of the others.
- Sync conflicts: an edit in the same lines on two devices keeps the server version and makes a copy;
  the copy is recorded in the local `sync_conflicts` table and settled with `repo.settleConflict`
  (banner and compare dialog: `ConflictBanner`). Two daily notes for one date are merged
  (`mergeDailyNotes`, deterministic so devices converge), the one with the larger id is deleted.
- Try sync UI without Supabase: `pnpm dev` + `?dev-backend` (code 123456).
- Assistant: retrieval in `packages/core/src/ai`, LLM client/prompt/citations in `packages/ai`,
  app wiring in `apps/web/src/lib/assistant`. Before retrieval one short call (`planSearch`) rewrites
  the message as a standalone question with the last turns in mind (FTS and embeddings use it, never
  the expansion keywords, which only add FTS words) and says whether new notes are needed at all
  (`search: false`: a few fragments only). Model output is rendered as React elements only
  (`AnswerText`), never as HTML. The LLM key stays in the `llm-proxy` edge function.
- The assistant is an agent: it calls the note tools of `packages/core/src/agent` (`NoteTools`,
  `NOTE_TOOL_SPECS`; the MCP server uses the same ones, so a tool added there reaches both) in a
  loop (`apps/web/src/lib/assistant/agent.ts`). It remembers the thread until "new chat" like Claude
  Code (`packages/ai/src/context.ts`): each answer's tool steps (`chat_messages.trace`) go back as
  real tool messages, earlier `[n]` become note names; past `clearAt` of the budget
  (`contextLimits()` in `llm.ts`, per model) old tool results become a stub (mark `chat.cleared`,
  only moves forward: the prompt's start stays cacheable), past `compactAt` the oldest turns become
  a structured summary (`chat.summary`) that opens the history, never the system prompt; a failed
  summary drops nothing. Only the last step's text is the answer. `search_notes` in the chat is
  hybrid (semantic + expansion through `NoteToolsOptions`), like the look-up before each answer.
  What it knows about the user (kv `assistant.memory`, per device, Settings → AI, removed by
  `forgetLocalNotes`) goes with the rules; its `remember` tool is the assistant's own (not in
  `NOTE_TOOL_SPECS`: MCP clients must not write what the in-app assistant obeys), logged in
  `AuditLog` (`chat.memory`, `ai_actions.memory`) and listed with the answer's changes. Deleting, and more than a few
  changes in one answer, always ask; in "ask" mode every change asks. Each answer lists its changes
  (`chat_messages.actions`) with Undo all. llm-proxy takes tools; a step that only returns tool
  results is not a new request, and cached prompt tokens count a tenth. Fixnote AI has two levels
  (Settings → AI, `useLlm().level`): medium = `LLM_MODEL` (deepseek-flash, thinking off), hard =
  `LLM_MODEL_HARD` (deepseek-v4-pro, thinking on; tokens weighed by `LLM_HARD_WEIGHT`). A thinking
  model gets its `reasoning_content` back with every earlier call and answer (DeepSeek with tools
  refuses the request otherwise); when an earlier turn has none, the provider's 400 makes the agent
  send the history as text (`fallback`). Each
  turn carries the folder list (`tools.folders()`); `search_notes` and `list_recent` take `folder`.
  A change to a note open on screen goes through `registerOpenNote` (`lib/assistant/open-notes.ts`):
  solo it is one editor step that types in (`editor/ai-typing.ts`); in a shared note it is written
  into the live Yjs document, and the awareness field `ai` shows "Fixnote AI · asked by …" in LiveBar.
- Logo (brand/README.md): the designer's two SVGs and `brand/strokes.json` are the source;
  `pnpm logo` makes `packages/ui/src/logo/data.gen.ts`, the icon SVGs and `brand/logo-motion.html`
  and checks that the strokes open the whole logo (`pnpm icons` then makes every PNG). `<Logo>`
  (`@fixnote/ui`) shows the `fn` mark or the word and plays the motion of `logo/logo.css` between
  them; each pen stroke is a mask, and a stroke that crosses another line carries a `block`, so no
  square shows at crossings. The word's `f` is the mark's `f`: never let them differ.
- `packages/ui/src/bloub/engine` is vendored (MIT) and excluded from Biome; do not edit or round
  its numbers, update by copying from upstream (see its README).
- AI never changes a note without an explicit accept unless the user picked "Accept edits" or "Auto"
  in Settings → AI (`useLlm().mode`); then the change applies with an Undo toast and still goes to
  `AuditLog`. Changes are shown as diffs (`AiEdit.tsx`, prompts in `packages/ai/src/edit.ts`). The dev backend's fake LLM recognizes edit, expansion,
  agent and summary requests by the markers exported from `@fixnote/ai`; keep them in the prompts.
- Attachments: Markdown `![](attachment:<id>)` (images) or `[name](attachment:<id> "1.2 MB")` (other
  files; the title is the size, so id regexes must allow a title),
  bytes in the platform `BlobStore`, one encrypted blob per file in Storage
  (`packages/core/src/attachments`). Images are block nodes; the custom paragraph in
  `editor/paragraph.ts` keeps images that share a line with text. Drops onto the window go through
  `DropLayer` (`lib/drop.ts`): into the open note, else a new note.
- Capture (Telegram): the bot only seals and queues (`supabase/functions/telegram-bot`); notes are
  made on the device (`packages/core/src/capture`). The payload format lives in both places.
  Discord (`functions/discord-bot`): a user-installed app, since plain messages need the Gateway;
  "Save to Fixnote" on a message, `/save`, `/disconnect` as signed HTTP interactions (deferred
  answer, `EdgeRuntime.waitUntil`); Connect is Discord's OAuth with `state` = the capture code,
  back to `…/discord-bot/oauth`; commands are registered with `register.ts`. The browser
  extension (`apps/extension`, MV3, `pnpm --filter @fixnote/extension build` → dist) seals in
  the browser and posts to `functions/capture-extension`. It connects like an AI app: its options
  page asks (`/request`: id, secret, short code), opens `app.fixnote.space/?extension=<id>` (or
  `fixnote://extension?id=`), the app confirms in `ExtensionConnectDialog` (code shown on both
  sides, `*_extension_requests.sql`), and `/poll` with the secret then gives the token, whose
  SHA-256 is the `capture_links` row (not OAuth: such a token would also open the remote MCP).
  `__devCapture.extensionRequest()` opens the dialog with `?dev-backend`. Social networks' own Save buttons are matched by rules
  in `apps/landing/public/extension/sites.json` (same as `DEFAULT_SITES`, a test checks), per site
  opt-in. Channels: `*_capture_channels.sql`; `__devCapture.send(payload, channel)` with
  `?dev-backend`.
- Links are notes (`packages/core/src/links/note.ts`): `# Title`, the URL alone on the next line,
  the quote, the description, the page text folded in `<details>`; `linkUrlOf`/`LINK_SQL` tell a
  link from the text (no column, no sync change), `NoteSummary.url`, filter `links`, the Links
  route with topics = folders holding links (`LinksBar`). A captured link (payload `link`, or a
  message that is only a URL) goes through `lib/link-save.ts`: same page (`normalizeUrl`) → no
  copy; else `placeLink` (two moves of a site's links to one folder win; embeddings when semantic
  search is on, else word overlap; else one model call names a topic under "Links", never on Free
  or local-only; else Links/Misc; shared folders never). The toast's Change (`LinkMoveDialog`)
  moves it, records a lesson (kv `links.lessons`) and drops a topic folder made for it if empty.
- Speech and embeddings run in the webview on both platforms (transformers.js workers in
  `platform-web`); the Rust side only fetches pages, streams HTTP for the user's own LLM key,
  stores files, holds keys and edits MCP client configs. Every on-device model is listed in
  `packages/core/src/models.ts` (Settings → Advanced shows size, download, remove); the Whisper model
  the person picked is kept by the speech client (`setModel`).
- Dictation is cut at pauses while recording (`Segmenter` in `lib/voice/segments.ts`, fed by
  `Recorder` at 16 kHz; pieces of 10–20 s, a forced cut at the quietest place) and each piece is
  transcribed right away, so only the last one is left when the person stops. Speech never leaves the
  device, and there is no spoken reply (decided: CONCEPT.md §10). One worker
  (`platform-web/src/speech`) runs Silero VAD first (no speech → no text), then Russian on GigaAM v3
  (CTC, own log-mel in `features.ts`, matched to onnx-asr) and other languages on Whisper. The
  language is the one asked for, else the last dictation's, else the app's; GigaAM unsure (low
  confidence, Latin text) or Whisper hearing Russian hands over to the other model. Whisper pieces get
  a prompt (`speechPrompt`: folder names and names from notes, `speechWords`, then the text so far);
  every transcript goes through `cleanTranscript` (subtitle credits, sound tags, loops). The default
  Whisper is `fast` (`accurate` with WebGPU and a Russian interface); after two slow Whisper
  dictations out of three the app offers the next lighter one once (`noteSpeed` in `voice.ts`).
- Call notes (desktop: Windows, macOS 14.2+): the chevron on "Voice note" → "Call summary". The mic
  (`Recorder`, "me") and what the computer plays (`platform.systemAudio`, `system_audio.rs`: WASAPI
  loopback on Windows; on macOS a Core Audio tap whose API is looked up with `dlsym`, never linked,
  so the app still starts on older macOS; 16 kHz PCM over a Channel, pauses put back) are cut at pauses and transcribed
  on the device during the call (`lib/voice/call.ts`); `dropEcho`, turns and the note's Markdown are
  in core `calls/`, the prompt in `packages/ai/src/call.ts`. The note has only the parts the call
  had; the transcript is folded in `<details>` (`editor/details.ts`). No audio is kept.
- Text in images (OCR, on the device, Free): Tesseract via tesseract.js (`platform-web/src/ocr`; its
  language data is fetched into Cache Storage and handed over through tesseract.js's own idb cache,
  never downloaded by it). Read in the background (`lib/ocr.ts`) into `image_text` (+ FTS), which
  note search, the assistant's retrieval and `get_note` include; right-click an image → "Text from
  image". Local and derived: not synced, forgotten with the notes.
- Every AI change to a note goes through `AuditLog` (`packages/core/src/ai/audit.ts`), so it shows
  in Settings → AI and can be undone. LLM calls go through `llm()` in
  `apps/web/src/lib/assistant/llm.ts` (Fixnote AI, the user's key, or Ollama). In local-only mode
  nothing may reach our server: no sync, Telegram, sharing or Fixnote AI.
- MCP server: `apps/mcp`; its tools are `NoteTools` from core (writes only through `NotesRepo`, every
  change in `AuditLog`, folders too) behind a gate that reads the user's settings. Images and files: it reads and writes the desktop app's `blobs/` folder
  (`apps/mcp/src/blobs.ts` names files exactly like `blobs.rs`); an attachment is visible only
  through a note the client may see. Each call checks the `mcp.access` level and the `mcp.scope` kv (see
  `packages/core/src/mcp.ts`); outside the scope a note or folder must look like it does not exist.
  Build the desktop sidecar with `pnpm --filter @fixnote/mcp build:sea` (build.rs uses a
  placeholder otherwise).
- Remote MCP (ChatGPT, claude.ai; docs/remote-mcp.md): `apps/relay` is a Cloudflare Worker
  (`mcp.fixnote.space`, MCP Streamable HTTP, JSON answers) with one SQLite-backed Durable Object per
  account holding the devices' hibernatable WebSockets. It stores no note content and no keys (one
  exception: the reviewers' demo account in `DEMO_ACCOUNTS` gets a `DemoDevice` with demo notes,
  `apps/relay/src/demo.ts`, answering when none of its devices is online): each
  `tools/call` goes to exactly one device (desktop, then freshest sync; a read retries once on the
  next device, a change never), which runs it with core `RemoteExecutor` (`NoteTools`: reading, and
  creating and changing notes and creating folders when `mcp.access` allows writing; never
  deleting or renaming; at most
  `CHANGE_LIMIT` changes per 10 min; device `mcp.scope` ∩ the account's remote scope kept by the
  relay as ids). A change is never sent to a second device.
  The device side is `RemoteBridge` (core) started by `lib/remote-mcp/bridge.ts` when Remote access
  is on (kv `mcp.remote`, per device), signed in, not Free, not local-only. OAuth is Supabase Auth's
  OAuth 2.1 server (`[auth.oauth_server]`). Its consent step `/oauth/consent` is `ConnectPage`, a
  page of its own (no local DB, no account, like `PaidPage`): "Approve in the Fixnote app" opens
  `fixnote://connect?authorization_id=…` (core `remote-mcp/connect.ts`), the app shows
  `ConnectDialog` (always asks: any page can open the link; client, can/cannot, redirect host),
  answers Supabase with its own session and posts the redirect to the relay
  (`POST /api/consent/<id>`, `ConsentHandoff` DO: redirect only, 2 min, read once); the page polls
  `GET /consent/<id>` and goes back. The email code sign-in on the page (this tab only) is the
  fallback and the phone path. With `?dev-backend`, links reach an app tab over BroadcastChannel
  (`&dev-signed-out` ignores the stored session on the page). AI-app tokens carry
  `client_id` and are refused by PostgREST, RLS, Storage, Realtime and edge functions
  (`*_remote_mcp.sql`, `_shared/auth.ts`) except `remote_mcp_allowed()`: a new RLS table needs the
  `"no oauth clients"` restrictive policy too. Protocol types live in
  `packages/core/src/remote-mcp/protocol.ts` (the relay imports only that, as
  `@fixnote/core/remote-mcp`). Keep the relay within Workers Free: hibernation, auto-answered pings,
  few row writes. Try it with `?dev-backend` (in-page relay, `fixnoteRemote.call(...)`).
- Phones (web): the browser/OS back button drives the in-app history (`lib/nav-history.ts`, web
  only); in-app back goes through `navBack()`, never `goBack()` directly. An overlay that back should
  close uses `useBackLayer(open, close)` (and `data-back-layer` on Radix dialog content); other
  Radix dialogs and menus are closed by back with an Escape. The app is sized to `visualViewport`
  (`lib/viewport.ts`, the iOS keyboard) inside the safe areas; inputs are 16px on touch (iOS zoom).
  Hover-only controls need a `pointer-coarse:` variant; `isTouch()` for behaviour.
- Closing the desktop window hides it to the tray / menu bar (`tray.rs`); a second launch only shows
  the running app (single-instance plugin, registered first). The icon's menu comes from the
  webview (`DesktopTray`: language, dictation and call state → `tray_menu`; actions come back as
  `tray-action`): open, new note, voice note, today, search, record/finish a call, quit. Quit asks
  first while a call records (`quit-requested`).
- The desktop window starts hidden (`visible: false`) and shows once the app drew its first frame
  (`appShown()` in `lib/shown.ts` → `window_ready`; Rust shows it after 3 s anyway), so it never
  opens blank or in the wrong theme. The last plan is kept on the device (`fixnote.plan`) and the Pro
  card waits for the account to load.
- Microsoft Store build: the same exe packed as MSIX by CI (`apps/desktop/msix`). When packaged
  (`store::packaged()` in Rust, `store` in `app_info`) the app never updates itself and MCP clients
  get the `fixnote-mcp` alias path instead of the exe next to the app. Folders the app shares with
  other programs must be listed in the manifest's `ExcludedDirectories`, or Windows virtualizes them.
- Apple Notes import (macOS desktop): `apple_notes.rs` asks the Notes app over JXA (`osascript`,
  `NSAppleEventsUsageDescription`; "denied" when Automation is off) for folders and batches of
  notes as HTML; `lib/apple-notes.ts` turns them into Markdown with the note schema, then core
  `planConverted` + `runImport`. Try it with `?dev-backend` (`apple-notes-dev.ts`, `&apple-denied`).
- Repeating tasks live in the task line (`- [ ] Call mom 🔁 weekly:mon`, rules in
  `packages/core/src/notes/recurrence.ts`); a new daily note gets the tasks due that day
  (`getOrCreateDaily`), and a changed rule reaches existing later days via `applyRecurrence`.
- Shared notes (people by email, roles edit/view): server tables and RPCs in
  `supabase/migrations/*_shared_notes.sql`, logic in `packages/core/src/shared-notes` (`SharedNotes`:
  share, invite, save with version + CRDT merge, sync), live editing in `packages/core/src/collab`
  (`CollabSession`) over private Realtime channels `shared:<id>` (`backend.collab`; BroadcastChannel
  with `?dev-backend`). A shared note is a normal `notes` row with `shared_id` (Markdown for search,
  cards, AI) plus `shared_docs` (Yjs state; `projected` detects edits made outside the editor; the
  editor saves document and Markdown together with `saveDoc`, which takes such edits in). Shared
  notes never go through the personal sync. Markdown ⇄ Yjs via `lib/shared/projector.ts`.
  Invitations must be accepted (`accepted` column, the bell in `Notifications.tsx`) and expire after
  `INVITE_DAYS`; role changes reach an open note through `onSharedSync`. Others' carets: `LiveCarets`
  (overlay) + `RemoteFade`. Shared folders (`*_shared_folders.sql`): a folder key seals the name and
  each note's key; a member's copy is a local folder with `folders.shared_id` (kept out of the
  personal sync, subfolders too); its subfolders and each note's place are a Yjs layout document
  (`shared-notes/layout.ts`, `*_shared_folder_layout.sql`). `MemorySharedServer` in core mirrors
  the SQL rules for tests and `?dev-backend`:
  change both together.
  Files in shared notes: `shared/<shared id>/<file id>` in Storage, sealed with the note key
  (`encryptSharedAttachment`), uploaded by `SharedNotes.pushFiles` on each sync and fetched through
  `attachmentSource()` (own copy first, then `SharedNotes.fileSource()`); they count against the
  note owner's storage (`*_shared_files.sql`) and storage-cleanup leaves them alone.
  View only means nothing may change: `NotesRepo` throws `ReadOnlyError` for such notes and folders
  (every writer goes through it); only the shared sync writes, with `fromSharing`. The UI hides what
  would change them (`note.readOnly`, `folder.shared === 'view'`).
- A device's notes belong to one account (`account.owner` in kv, `ownerEmail` in the account
  store). Signing out keeps them and the binding (offline use goes on); another account can sign in
  only after "Unbind device" (`unbindDevice` → `forgetLocalNotes` in core: notes and everything
  made from them, device settings stay), which warns about changes not synced yet
  (`unsyncedChanges`). Anything new stored per account must be removed there too.
- The recovery phrase shows only after a code sent to the account's email (`RecoveryPhrase` in
  `AccountSection.tsx`, `sendCheckCode`/`checkCode` on the backend; `123456` with `?dev-backend`).
- Plans: Free = on the device, Pro = through our server (sync push, Fixnote AI, sharing, links,
  capture, files). The server enforces it (`*_plans.sql`: triggers, storage policy, `ai_allowance`
  in `llm-proxy`); the app only explains (`lib/plan.ts`, `PlanSection`, `ProCard`, `withPro`). On
  Free, sync only downloads (`engine.sync({ push: false })`). `MemorySharedServer.isPro` and
  `lib/account/dev-plan.ts` mirror the rules: change them together with the SQL. Payments: Suby
  (`functions/billing` opens the checkout, `functions/suby-webhook` sets `subscriptions` from the
  subscription Suby reports; `_shared/suby.ts`). The Suby key never leaves the edge functions.
  Settings → Billing (`PlanSection`, `lib/billing.ts`) manages it through `billing` actions:
  `overview` (subscription and payments as Suby has them), `receipt` (PDF, own payments only),
  `switch`/`keep-plan` (the other plan from the period end: crypto has no card to charge now) and
  `cancel` (Pro until the period end; cannot be undone, only subscribed again). `devBilling` in
  `dev-plan.ts` fakes it for `?dev-backend`.
  Cards go through ListoPays instead (the person picks Card or Crypto; `_shared/listopays.ts`): no
  subscriptions, a payment buys a prepaid month/year from the end of the paid time
  (`subscriptions.prepaid_until`, which suby-webhook never writes; `my_plan().status` 'prepaid').
  `billing` `card-checkout` opens a `card_orders` row and the payment page; `listopays-webhook`
  (checked with the private key in the body, no signature) settles it only through
  `card_order_paid` (our order, currency, amount at least the order's, once). ListoPays' return
  pages are static (`?billing=…&via=card` → `PaidPage`), so the device that paid polls
  `order-status` (`lib/card-payment.ts`, `CardPaymentDialog`); a reminder shows 3 days before the
  end. No Suby checkout while card time runs, no card checkout while Suby renews.
  After paying, Suby sends the browser back to the web app (`?billing=success`) or, when bought in
  the desktop app, to `?billing=…&to=app` (`PaidPage`: no local DB, no account), which opens the
  app with `fixnote://billing/…` (deep-link plugin, `deep_link.rs`; the scheme is in
  tauri.conf.json and the MSIX manifest). Only the device that started the payment shows
  `PaymentDialog` (`lib/payment.ts`); any page can open a fixnote:// link, so it only ever checks.
  The beta is only a label (`my_plan().beta`); nothing depends on it (`*_beta_label.sql`).
  The trial is the account's choice, no card (`begin_trial()` in `*_trial_on_request.sql`; the
  `Paywall` offer once after sign-in, the Pro card, Settings → Plan); none for `disposable_domains`,
  1 GB of files. Files of accounts that never paid leave the server
  `free_files_days` after Pro ended (`functions/storage-cleanup`, pg_cron); before that the app
  keeps a local copy (`Attachments.keepLocal`). Never delete anything of an account that paid.
- Shared links: the key lives only in the URL fragment; never send it or the plaintext to the
  server. The share page (`SharePage`, `/?s=<id>#<key>`) must not open the local DB or the account.
- Edge function tests: `deno test -A` in each function folder (deno is not a repo dependency).
- Metrics: a daily report in Telegram (`functions/metrics-digest`, 09:00 Minsk by pg_cron, once a
  day by `metrics_claim`; cohorts on Mondays). The bot's /today, /yesterday, /week (its webhook,
  with `METRICS_WEBHOOK_SECRET`, answered only in the report's chat) claim nothing, so the daily
  report stays. Counts only, never content, emails or names. SQL in
  `*_metrics.sql`: `account_days` (note pushes, sessions refreshed by an open app every hour),
  `plan_events` (trial/paid/renewed/canceled from a trigger on `subscriptions`), `ai_usage.hard_requests`.
  The site's numbers come from Cloudflare (Web Analytics visits, requests to `/download/*`),
  downloads from GitHub release counters.
- Landing and blog: `apps/landing` (Astro, static, fixnote.space: English at the root, Spanish under `/es/`; retired `/ru/` URLs 301 to English in `public/_redirects`;
  the app is app.fixnote.space). Its copy
  lives in `apps/landing/src/i18n` (en is the reference, es must match its shape), not in
  `@fixnote/i18n`. Keep pages script-free apart from the small inline scripts in `Base.astro` and
  the home sections, and the hero's live app (`HeroApp.astro` + `src/scripts/hero`, one deferred
  module: the served markup is frame 0, carets are inline in the text, plays only on screen, never
  with reduced motion); only claim what the app does. The search cards (`views/home/recall`) are CSS
  keyframes written at build time (`lib/anim.ts`: transform/opacity only, typed letters each with
  their own caret), paused until on screen. Analytics only on the site: Cloudflare Web Analytics
  (no cookies, no banner) and GA4 only after the consent banner (`src/data/analytics.ts`, privacy
  section `cookies`: change them together); no Yandex Metrika (the audience is the EU and the US);
  the app has none and stays `noindex`. schema.org data comes from `src/lib/schema.ts`
  (fixed `@id`s); each page's Open Graph picture is drawn after the build from its <title> and the
  `og` prop of `Base` (`og.mjs`), and changed pages go to IndexNow after the deploy
  (`indexnow.mjs`). Blog authors: `src/data/authors.ts`, real people only. SEO plan, keyword
  core and service setup: `docs/SEO.md`, `docs/seo/`. No GitHub links on the site: downloads go through
  `/download/*` in `public/_redirects`. Blog posts: `src/content/blog/<lang>/<slug>.md`, one
  `translationKey` per article across languages.

## Verify before pushing

```bash
pnpm check                      # lint + typecheck + test
pnpm --filter @fixnote/web build
pnpm --filter @fixnote/landing build
(cd apps/desktop/src-tauri && cargo clippy --all-targets -- -D warnings)
```

## Fixnote Skills
Before starting a task, call Fixnote MCP `list_skills(folder: "FixNote")` and load any relevant skill with `get_skill`.

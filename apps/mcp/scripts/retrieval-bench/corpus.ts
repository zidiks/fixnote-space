import { protectedReference } from '@fixnote/core'

export type QueryCategory =
  | 'exact'
  | 'semantic'
  | 'cross_lingual'
  | 'long_caveat'
  | 'scoped_folder'
  | 'negative'

export interface CorpusNote {
  key: string
  folder: string
  content: string
  updatedDaysAgo: number
  ocrText?: string
  isSkill?: boolean
  hasProtected?: boolean
}

export interface EvalQuery {
  id: string
  category: QueryCategory
  query: string
  /** Keys of acceptable target notes (empty for negative queries). */
  expectedKeys: string[]
  /** Substring that SHOULD appear in a top-3 returned chunk when checking caveat/section accuracy. */
  mustContain?: string
  /** Optional folder filter to test scoped retrieval. */
  folder?: string
  /** Human-readable explanation shown in the HTML Diff Inspector. */
  note: string
}

export const FOLDERS = [
  'Work',
  'Work / Engineering',
  'Work / Product',
  'Meetings',
  'Personal',
  'Finance',
  'Travel',
  'Health',
  'Reading',
  'Ideas',
  'Daily',
  'Archive',
] as const

function longSection(heading: string, paragraphs: string[]): string {
  return `## ${heading}\n\n${paragraphs.join('\n\n')}`
}

function makeMeetingTranscript(
  topic: string,
  speakers: [string, string, string],
  turns = 95,
): string {
  const lines: string[] = []
  const phrases = [
    `Let's double-check the rollout timeline for ${topic} before we freeze the release branch.`,
    `Agreed, I tested the Windows build yesterday and cold start stayed under 400ms even with 500 notes.`,
    `One thing to watch: folks who only open the web client still need graceful fallback when offline.`,
    `Can we verify telemetry stays completely cookieless? Yes, zero PII, only bucketed counters.`,
    `We should keep the migration backward compatible so older desktop binaries do not crash on sync.`,
    `I'll update the checklist after the call and share the staging link in Slack.`,
    `Makes sense. Let's revisit pricing tiers next Tuesday once we see conversion numbers from beta.`,
    `Sounds good, moving on to the next agenda item.`,
  ]
  for (let i = 0; i < turns; i++) {
    const mm = String(Math.floor((i * 22) / 60)).padStart(2, '0')
    const ss = String((i * 22) % 60).padStart(2, '0')
    const speaker = speakers[i % speakers.length]
    const phrase = phrases[(i * 7 + topic.length) % phrases.length]
    lines.push(`[${mm}:${ss}] **${speaker}:** ${phrase} (segment ${i + 1})`)
  }
  return lines.join('\n')
}

function makeLongRoadmapNote(): string {
  const filler = (idx: number, area: string) =>
    longSection(
      `Phase ${idx}: ${area}`,
      Array.from(
        { length: 6 },
        (_, p) =>
          `Milestone ${idx}.${p + 1} for ${area}: Engineering reviewed edge cases across desktop WebView2, macOS WKWebView, and PWA storage quotas. ` +
          `Offline conflict handling uses monotonic local revisions and deterministic timestamp tie-breakers. ` +
          `QA validated cold boot latency, memory ceiling under 300MB, and graceful recovery after interrupted encrypted sync batches.`,
      ),
    )

  return [
    '# Fixnote 2026 Architecture & Delivery Roadmap',
    '',
    'Master technical plan covering sync, search, billing, desktop packaging, and release milestones.',
    '',
    filler(1, 'Local-First SQLite Engine'),
    filler(2, 'Zero-Knowledge E2EE Sync Protocol'),
    filler(3, 'Editor Performance & Virtualized Lists'),
    filler(4, 'Desktop Tray & Auto-Update Pipeline'),
    filler(5, 'Mobile PWA Offline Caching'),
    filler(6, 'Capture Bots (Telegram & Discord)'),
    filler(7, 'Browser Clipper & Link Previews'),
    filler(8, 'Audio Recording & Meeting Summaries'),
    longSection('Phase 9: Billing & Checkout Provider', [
      'Initial Q1 draft considered integrating Stripe Checkout directly with EU VAT moss handling.',
      'We prototyped Stripe webhooks and subscription sync into Supabase profiles.',
      'UPD (2026-11-18 — FINAL DECISION): We cancelled Stripe completely and switched to Paddle Merchant of Record (MoR) with checkout code PAD-MOR-2026 so we do not handle global sales tax filings ourselves. Do NOT re-enable Stripe webhooks.',
    ]),
    longSection('Phase 10: Rate Limits & Abuse Protection', [
      'Earlier idea was to put Cloudflare Turnstile CAPTCHA in front of email OTP sign-in.',
      'UPD (2026-12-06 — FINAL DECISION): We rejected Turnstile to preserve clean native login UX and implemented server-side progressive backoff (0s -> 30s -> 60s -> 300s) backed by `auth_otp_buckets` and `email_suppressions` in Supabase.',
    ]),
    longSection('Phase 11: Release Verification Checklist', [
      'Before cutting release tag `v0.2.8`, run `pnpm typecheck`, `pnpm test`, Deno edge function tests, and `cargo fmt --check`.',
      'Always deploy Cloudflare Relay (`apps/relay`) whenever shared remote-mcp tool schemas change.',
    ]),
  ].join('\n\n')
}

function makeLongVendorSpecNote(): string {
  const sections = Array.from({ length: 8 }, (_, i) =>
    longSection(
      `Section ${i + 1}: Infrastructure Component ${i + 1}`,
      Array.from(
        { length: 5 },
        (_, p) =>
          `Component ${i + 1}.${p + 1} operates inside the EU-Central Frankfurt region with automated snapshots every 6 hours. ` +
          `Alert thresholds trigger when p99 exceeds 450ms for 5 consecutive minutes or error budget burn exceeds 2%. ` +
          `Failover runbook requires checking DNS TTL, verifying TLS certificate renewal, and confirming backup checksum integrity.`,
      ),
    ),
  )
  sections.push(
    longSection('Section 9: Annual Renewal & Cancellation Window', [
      'Contract reference: VENDOR-FRA-7741 with Hetzner / EU hosting partner.',
      'IMPORTANT CAVEAT: Auto-renewal locks in 45 days before March 15, 2027. Cancellation notice MUST be emailed to billing-eu@example-host.invalid no later than January 28, 2027, otherwise the EUR 4,800 annual commitment renews automatically.',
    ]),
  )
  return ['# EU Infrastructure Hosting Specification', '', ...sections].join('\n\n')
}

/** Builds ~600 realistic multilingual notes + 12 skills + 6 protected notes + 114 eval queries. */
export function buildCorpus(): { notes: CorpusNote[]; queries: EvalQuery[] } {
  const notes: CorpusNote[] = []

  // ── 1. Curated Anchor Notes (40 rich realistic notes) ───────────────────────────────────────

  notes.push(
    {
      key: 'auth_otp_spec',
      folder: 'Work / Engineering',
      updatedDaysAgo: 1,
      content: `# Auth OTP Anti-Spam & Email Guard

## Overview
Supabase Send Email Hook (\`auth-send-email\`) + Before User Created Hook (\`auth-before-signup\`) protect login codes without CAPTCHA.

## Database Tables
- \`auth_otp_buckets\`: compact UPSERT per canonical email, tracks progressive backoff (0s, 30s, 60s, 300s) and freezes after >5 unverified OTP codes (2h first freeze, 6h repeat).
- \`auth_otp_hourly\`: separate hourly caps (150 existing users, 30 new signups, 5 non-major custom domains).
- \`email_suppressions\`: permanent bounces and spam complaints from Resend webhook (\`resend-webhook\`) block future sends automatically.

## Incident Code
If abuse spikes, alert code \`ERR-OTP-4290\` posts to the ops Telegram channel.`,
    },
    {
      key: 'roadmap_long',
      folder: 'Work / Product',
      updatedDaysAgo: 2,
      content: makeLongRoadmapNote(),
    },
    {
      key: 'vendor_spec_long',
      folder: 'Work / Engineering',
      updatedDaysAgo: 4,
      content: makeLongVendorSpecNote(),
    },
    {
      key: 'meeting_q4_sync',
      folder: 'Meetings',
      updatedDaysAgo: 3,
      content: `# Weekly Product Sync — 2026-12-03

## Summary
Reviewed onboarding funnel, Remote MCP adoption, and Q4 pricing experiments.

## Decisions
- Keep local MCP completely free forever; Remote MCP cloud relay stays in Pro tier ($7/mo).
- Ship weekly token-savings recap modal only when a user saves at least 15,000 tokens in a week.
- Delay mobile iOS native app until Q2 2027; keep PWA polished first.

## Action Items
- [ ] Alex: benchmark hybrid semantic search on 600 notes before merging.
- [x] Maria: publish updated Spanish landing copy for MCP integration.
- [ ] Denis: rotate staging relay token \`RLY-STG-9012\`.

<details>
<summary>Transcript</summary>

${makeMeetingTranscript('Q4 Product Sync & Remote MCP', ['Alex', 'Maria', 'Denis'], 110)}

</details>`,
    },
    {
      key: 'meeting_design_review',
      folder: 'Meetings',
      updatedDaysAgo: 5,
      content: `# Design Review: Share Dialog & AI Translate

## Summary
Walked through desktop modal ergonomics and inline language picker for AI editing.

## Decisions
- Add explicit top-right X close button on both ShareDialog and FolderShareDialog.
- Email autocomplete pulls previously shared collaborators locally without any DB schema change.
- Place "Translate to..." directly under "Fix mistakes" in AiEdit with recent 3 languages cached.

## Open Questions
- Should weekly token savings modal include a "Share card" PNG export button? Decided to defer until v0.3.

<details>
<summary>Transcript</summary>

${makeMeetingTranscript('Share Modal & Translate UX', ['Elena', 'Alex', 'Sam'], 95)}

</details>`,
    },
    {
      key: 'relay_architecture',
      folder: 'Work / Engineering',
      updatedDaysAgo: 6,
      content: `# Cloudflare Relay Architecture

## How Zero-Knowledge Remote MCP Works
External AI clients (Claude.ai, ChatGPT) connect via OAuth 2.1 + Streamable HTTP to \`relay.fixnote.space\`.
Each user session binds to a Cloudflare Durable Object (\`RelaySession\`) that holds an active WebSocket tunnel to the user's open Fixnote app.

## Security Guarantees
- The Worker only forwards opaque encrypted payloads and RPC tool invocations; note plaintext is decrypted strictly inside the user's browser/desktop app.
- Disconnect grace window is 25 seconds; tool calls wait briefly for reconnect before returning \`ERR-RELAY-5031\`.`,
    },
    {
      key: 'ru_apartment_lease',
      folder: 'Personal',
      updatedDaysAgo: 12,
      content: `# Договор аренды квартиры и коммуналка

## Условия
- Адрес: ул. Большая Никитская, д. 19, кв. 44.
- Аренда: 95 000 ₽ до 5-го числа каждого месяца, перевод хозяйке Ирине Петровне.
- Счётчики воды и электричества подаём 20-го числа через личный кабинет МосЭнерго (лицевой счёт \`LS-7740912\`).
- Код от домофона поменяли в ноябре: \`#4821*\`.

## Важное уточнение
UPD: Кондиционер в спальне чинили по гарантии, залог 95 000 ₽ возвращается при предупреждении за 30 дней.`,
    },
    {
      key: 'ru_freezer_warranty',
      folder: 'Personal',
      updatedDaysAgo: 40,
      content: `# Гарантия на бытовую технику (кухня)

## Холодильник и морозилка Bosch KGN39
- Куплен 14 марта 2025 в DNS, чек \`INV-2025-3319\`.
- Гарантийный талон и бумажный чек лежат в синей папке на верхней полке шкафа в прихожей.
- Телефон сервисного центра: +7 (495) 555-01-84. Компрессор на расширенной гарантии 10 лет.`,
    },
    {
      key: 'en_dentist_plan',
      folder: 'Health',
      updatedDaysAgo: 18,
      content: `# Dental Checkup & Crown Schedule

## Clinic
Dr. Kowalski at SmileCraft Clinic (downtown branch).

## Next Visits
- Cleaning completed on November 10 — zero cavities on upper row.
- Lower right molar (#46) needs ceramic inlay replacement; scheduled for January 14, 2027 at 10:30.
- Estimated out-of-pocket cost after insurance: $380. Remember to bring X-ray USB stick.`,
    },
    {
      key: 'es_valencia_trip',
      folder: 'Travel',
      updatedDaysAgo: 9,
      content: `# Viaje a Valencia — Primavera 2027

## Vuelos y Alojamiento
- Vuelo de ida: Iberia \`IB-3142\`, salida 12 de abril a las 08:45.
- Apartamento reservado en el barrio de Ruzafa (Calle Sueca 48), código de caja de llaves \`7391\`.

## Plan de Comidas y Visitas
- Almuerzo de paella auténtica en Casa Carmela (reservar 2 semanas antes!).
- Ciudad de las Artes y las Ciencias + paseo en bicicleta por el Jardín del Turia.
- Nota: evitar alquilar coche en el centro, mejor usar metro y Valenbisi.`,
    },
    {
      key: 'ru_tax_deduction',
      folder: 'Finance',
      updatedDaysAgo: 22,
      content: `# Налоговый вычет и ИП отчётность 2026

## Сроки и суммы
- Подать декларацию 3-НДФЛ на медицинский и инвестиционный вычет до 30 апреля 2027.
- Справка из клиники уже загружена в папку Finance/Taxes.
- Взносы ИП за 4 квартал: 14 800 ₽ оплатить до 28 декабря (КБК \`18210202000011000160\`).`,
    },
    {
      key: 'en_invoice_ocr',
      folder: 'Finance',
      updatedDaysAgo: 7,
      content: `# Office Monitor Receipt Photo

![monitor-receipt.jpg](attachment:att-receipt-01)

Bought replacement 4K USB-C display for the home desk.`,
      ocrText:
        'TECHMART EUROPE GMBH\nINVOICE INV-2026-8841\nDell UltraSharp U2723QE 27-inch 4K Hub Monitor\nSubtotal: EUR 549.00\nVAT 19%: EUR 104.31\nTOTAL PAID: EUR 653.31\nWarranty: 36 months onsite',
    },
    {
      key: 'ru_coffee_recipe',
      folder: 'Personal',
      updatedDaysAgo: 31,
      content: `# Рецепт воронки V60 (Эфиопия мытой обработки)

## Параметры заваривания
- Зерно: 18 г, помол средний (Comandante 24 клика).
- Вода: 300 мл при температуре 93°C (минерализация ~70 ppm).
- Блуминг 45 мл на 40 секунд, затем два ровных вливания до 180 мл и до 300 мл.
- Общее время пролива: 2:45–2:55.`,
    },
    {
      key: 'en_db_migration_runbook',
      folder: 'Work / Engineering',
      updatedDaysAgo: 8,
      content: `# Supabase Production Migration Runbook

## Pre-flight Steps
1. Verify SQL idempotency (\`CREATE TABLE IF NOT EXISTS\`, \`CREATE OR REPLACE FUNCTION\`).
2. Run \`pnpm sb:diff\` locally and inspect generated DDL carefully.
3. Never drop columns in the same release as old desktop builds.

## Deploy Command
Run \`corepack pnpm sb:migrate\` followed by \`corepack pnpm sb:functions\` for updated Edge Functions.
If a migration fails mid-way, reference incident runbook \`RUNBOOK-DB-104\`.`,
    },
    {
      key: 'en_seo_aeo_strategy',
      folder: 'Work / Product',
      updatedDaysAgo: 11,
      content: `# Organic Growth: SEO, AEO & GEO Notes

## Priority Pillars
- Target high-intent queries: "local-first MCP notes", "private Obsidian alternative with AI", "encrypted notes for Claude Code".
- Publish verifiable benchmark posts comparing Markdown MCP token efficiency vs Notion JSON blocks.
- Keep \`llms.txt\` and JSON-LD \`SoftwareApplication\` schema synced with actual release versions.`,
    },
    {
      key: 'ru_car_service',
      folder: 'Personal',
      updatedDaysAgo: 25,
      content: `# ТО автомобиля Mazda CX-5

## История обслуживания
- Пробег 62 400 км: замена масла 5W-30, масляный и салонный фильтры, передние тормозные колодки.
- Летняя резина сдана на сезонное хранение в «Шинсервис на Варшавке», квитанция \`SHIN-4402\`.
- Следующее ТО на 72 000 км: обязательно проверить свечи зажигания и жидкость АКПП.`,
    },
    {
      key: 'en_mac_signing',
      folder: 'Work / Engineering',
      updatedDaysAgo: 14,
      content: `# macOS Notarization & Windows MSIX Signing

## macOS
- Uses Apple Developer ID Application certificate + \`xcrun notarytool\` inside GitHub Actions \`release-desktop.yml\`.
- Hardened runtime enabled; entitlements allow JIT only for WebKit/WKWebView.

## Windows
- Azure Trusted Signing signs NSIS installer and embedded Node SEA MCP sidecar (\`fixnote-mcp.exe\`).
- Never bundle native \`.node\` addons into the SEA binary — keep it pure JS + built-in \`node:sqlite\`.`,
    },
    {
      key: 'es_receta_gazpacho',
      folder: 'Personal',
      updatedDaysAgo: 35,
      content: `# Receta de Gazpacho Andaluz Tradicional

## Ingredientes
- 1 kg de tomates maduros de pera
- 1 pepino mediano pelado, 1 pimiento verde italiano, 1 diente de ajo sin germen
- 60 ml de aceite de oliva virgen extra, 25 ml de vinagre de Jerez, sal marina

## Preparación
Triturar todo a máxima potencia durante 3 minutos, colar por pasapurés fino y enfriar mínimo 4 horas en nevera.`,
    },
    {
      key: 'ru_reading_ddia',
      folder: 'Reading',
      updatedDaysAgo: 29,
      content: `# Конспект: Designing Data-Intensive Applications (Kleppmann)

## Ключевые идеи для local-first систем
- CRDT и логи операций позволяют работать офлайн без центрального координатора.
- Идемпотентность критична при повторной доставке пакетов по нестабильной сети.
- Разделение «источника правды» (System of Record) и производных индексов (FTS, векторы) позволяет без страха пересобирать индексы с нуля.`,
    },
    {
      key: 'en_hiring_frontend',
      folder: 'Work',
      updatedDaysAgo: 16,
      content: `# Senior Frontend Engineer Interview Rubric

## Core Signals
- Deep fluency in React rendering performance, memoization pitfalls, and WebView/browser memory profiling.
- Practical experience with local storage engines (IndexedDB, SQLite WASM, OPFS).
- Red flag: reaching for heavy UI state libraries when a 20-line reducer or TanStack Query cache suffices.
- Compensation band approved by founders: $135k–$155k + 0.4% equity.`,
    },
    {
      key: 'ru_gym_program',
      folder: 'Health',
      updatedDaysAgo: 10,
      content: `# Программа тренировок (Верх / Низ, 4 дня)

## День A — Верх (сила)
- Жим гантелей на наклонной: 4x8 (28 кг)
- Подтягивания с весом: 4x6 (+10 кг)
- Тяга горизонтального блока: 3x10
- Махи в стороны + разгибания на трицепс

## День B — Низ
- Приседания со штангой: 4x6 (90 кг)
- Румынская тяга: 3x8 (85 кг)
- Болгарские выпады: 3x10 на ногу`,
    },
    {
      key: 'en_backup_recovery',
      folder: 'Work / Engineering',
      updatedDaysAgo: 19,
      content: `# User Recovery Key & Vault Unlock Flow

## Zero-Knowledge Recovery
When a user enables E2EE sync, a 24-word recovery phrase derives the root wrapping key via Argon2id.
If the user loses all devices and forgets their password, support CANNOT reset or decrypt their vault — recovery works exclusively via the recovery phrase or an already-signed-in device.`,
    },
    {
      key: 'ru_podcast_ideas',
      folder: 'Ideas',
      updatedDaysAgo: 21,
      content: `# Идеи для контента в X и Threads

## Сильные хуки
- Почему JSON-блоки Notion сжигают в 3–4 раза больше контекстного окна AI, чем чистый Markdown.
- Сравнение: локальный MCP + встроенный OCR против отправки скриншотов в Vision API.
- Кейс: как мы убрали CAPTCHA с логина, но заблокировали ботов через прогрессивный backoff и suppression list.`,
    },
    {
      key: 'es_presupuesto_q1',
      folder: 'Finance',
      updatedDaysAgo: 13,
      content: `# Presupuesto Operativo Q1 2027

## Gastos Fijos Mensuales
- Infraestructura cloud (Supabase Pro + Cloudflare Workers + Resend): $145/mes.
- Dominios y certificados: $18/mes amortizado.
- Herramientas de diseño y CI: $90/mes.
- Presupuesto de pruebas LLM (evals con Claude y GPT): $120/mes.

## Regla de Aprobación
Cualquier suscripción SaaS superior a $200/mes requiere aprobación conjunta antes de activar la tarjeta corporativa.`,
    },
    {
      key: 'en_incident_postmortem_cors',
      folder: 'Work / Engineering',
      updatedDaysAgo: 27,
      content: `# Postmortem: WebView2 Preflight CORS Failure (INC-2026-19)

## Root Cause
Cloudflare proxy cached an \`OPTIONS\` response without \`Vary: Origin\`, causing \`https://tauri.localhost\` desktop builds to fail font/API fetches after a web deploy.

## Fix & Prevention
Added explicit \`Vary: Origin\` header on Edge Functions and added an automated smoke test checking both \`app.fixnote.space\` and \`tauri.localhost\` origins.`,
    },
    {
      key: 'ru_birthday_gifts',
      folder: 'Personal',
      updatedDaysAgo: 15,
      content: `# Идеи подарков на день рождения маме (18 февраля)

- Электронная книга PocketBook с тёплой подсветкой (любит читать перед сном).
- Шёлковый платок в бежево-оливковых тонах.
- Билеты в театр Вахтангова на «Войну и мир» (лучше брать партер ряды 5–8).`,
    },
    {
      key: 'en_mcp_token_economics',
      folder: 'Work / Product',
      updatedDaysAgo: 2,
      content: `# Why Token Efficiency Matters for AI Note Tools

## The Hidden Cost of Tool Round-Trips
In a coding session with 50K tokens of repository context, every extra MCP tool round-trip re-reads the entire cached prefix plus pays for output reasoning tokens.
Therefore:
1. Never blindly truncate short notes (<= 6,000 chars) — forcing a second fetch costs more than sending the note once.
2. Expand top search hits to full logical Markdown sections so factual questions finish in 1 call.
3. Collapse 18 KB meeting transcripts behind an explicit prompt banner so agents only pull raw transcripts when asked for verbatim quotes.`,
    },
    {
      key: 'ru_passport_docs',
      folder: 'Personal',
      updatedDaysAgo: 50,
      content: `# Сроки действия документов

- Загранпаспорт: действует до 19 августа 2029 (серия 76 № 4419203).
- Водительские права: перевыпуск нужен до октября 2028.
- Страховка путешественника Тинькофф: годовой полис продлевается автоматически в мае.`,
    },
    {
      key: 'en_keyboard_shortcuts',
      folder: 'Work / Product',
      updatedDaysAgo: 24,
      content: `# Desktop Keyboard Shortcuts Reference

- \`Ctrl/Cmd + K\`: Quick Switcher (fuzzy title + full-text + semantic search).
- \`Ctrl/Cmd + Shift + J\`: Jump straight to today's Daily Note.
- \`Ctrl/Cmd + E\`: Invoke inline AI Edit ("Fix mistakes", "Translate to...", "Shorten").
- \`Ctrl/Cmd + \\\`: Toggle sidebar cleanly without losing editor focus.`,
    },
    {
      key: 'es_reunion_inversor',
      folder: 'Meetings',
      updatedDaysAgo: 20,
      content: `# Notas de Llamada — Fondo Semilla Europa

## Puntos Clave
- Les interesó mucho la arquitectura zero-knowledge combinada con MCP local y remoto.
- Preguntaron por retención a 90 días (D90) y coste de inferencia por usuario Pro.
- Quedamos en enviar el deck actualizado con métricas de Q1 antes del 15 de enero.
- Contacto principal: Carlos Mendoza (\`carlos@eu-seed-example.invalid\`).`,
    },
  )

  // ── 2. Hard Negative Decoy Notes (20 tricky look-alikes) ────────────────────────────────────
  notes.push(
    {
      key: 'decoy_stripe_old_blog',
      folder: 'Archive',
      updatedDaysAgo: 180,
      content: `# Old 2024 Draft: Stripe vs Braintree Comparison

Exploratory notes from 2024 comparing Stripe Elements and Braintree SDK for a previous side project (not Fixnote). Never shipped.`,
    },
    {
      key: 'decoy_madrid_2024',
      folder: 'Archive',
      updatedDaysAgo: 400,
      content: `# Viaje a Madrid — Otoño 2024 (Completado)

Museo del Prado, Parque del Retiro y tapas en La Latina. Hotel cerca de Atocha, vuelo ya pasado hace dos años.`,
    },
    {
      key: 'decoy_captcha_article',
      folder: 'Reading',
      updatedDaysAgo: 90,
      content: `# Article Clipping: History of reCAPTCHA and Bot Detection

General web security article explaining how image-grid CAPTCHAs trained OCR models in the 2010s. Does not describe our auth implementation.`,
    },
    {
      key: 'decoy_coffee_shop_list',
      folder: 'Personal',
      updatedDaysAgo: 60,
      content: `# Кофейни в центре города

- Surf Coffee на Покровке — вкусный раф, но мало розеток.
- Человек и Пароход — хороший фильтр-кофе на вынос.`,
    },
    {
      key: 'decoy_fridge_shopping',
      folder: 'Personal',
      updatedDaysAgo: 5,
      content: `# Список продуктов в холодильник на неделю

- Молоко овсяное 2 шт
- Творог 5%, яйца, авокадо, куриное филе, шпинат`,
    },
    {
      key: 'decoy_generic_docker',
      folder: 'Archive',
      updatedDaysAgo: 120,
      content: `# Old Docker Compose Local Postgres Sandbox

Basic docker-compose.yml snippet for running local PostgreSQL 15 during a weekend hackathon in 2025. No Redis, no Kubernetes.`,
    },
    {
      key: 'decoy_old_monitor_review',
      folder: 'Reading',
      updatedDaysAgo: 70,
      content: `# Monitor Buying Guide Notes (LG vs Asus vs Dell)

Compared matte coatings, 120Hz panels, and Thunderbolt hubs before choosing a monitor. No receipt or invoice number here.`,
    },
    {
      key: 'decoy_old_lease_2023',
      folder: 'Archive',
      updatedDaysAgo: 600,
      content: `# Старый договор аренды (ул. Тверская, съехали в 2024)

Старая квартира, договор закрыт, ключи возвращены арендодателю в сентябре 2024 года.`,
    },
    {
      key: 'decoy_general_dental_tips',
      folder: 'Reading',
      updatedDaysAgo: 140,
      content: `# Oral Hygiene Notes from Podcast

Floss before brushing at night; wait 30 minutes after acidic drinks. Electric toothbrush pressure sensor helps protect enamel.`,
    },
    {
      key: 'decoy_old_car_insurance',
      folder: 'Archive',
      updatedDaysAgo: 380,
      content: `# ОСАГО 2024 (истёк)

Старый полис на предыдущую машину, давно закрыт.`,
    },
    {
      key: 'decoy_old_meeting_q2',
      folder: 'Archive',
      updatedDaysAgo: 210,
      content: `# Weekly Sync — Q2 2026 (Archive)

Discussed initial Markdown editor prototype and basic folder tree drag-and-drop. Remote MCP did not exist yet.`,
    },
    {
      key: 'decoy_token_auth_jwt',
      folder: 'Reading',
      updatedDaysAgo: 85,
      content: `# JWT Refresh Token Rotation Notes

Standard OAuth2 refresh token rotation pattern with reuse detection. About authentication tokens, NOT LLM context tokens.`,
    },
    {
      key: 'decoy_tax_us_llc',
      folder: 'Reading',
      updatedDaysAgo: 100,
      content: `# Notes on Delaware C-Corp vs Wyoming LLC

General founder blog summary about Form 5472 and US corporate filings. Not personal 2026 tax deadlines.`,
    },
    {
      key: 'decoy_gym_stretching',
      folder: 'Health',
      updatedDaysAgo: 45,
      content: `# Утренняя разминка для спины (10 минут)

Кошка-корова, раскрытие грудного отдела, лёгкая растяжка шеи после долгой работы за ноутбуком.`,
    },
    {
      key: 'decoy_valencia_orange_fact',
      folder: 'Reading',
      updatedDaysAgo: 150,
      content: `# Nota Curiosa sobre Naranjas de Valencia

Historia agrícola del cultivo de cítricos en la Comunidad Valenciana durante el siglo XIX.`,
    },
    {
      key: 'decoy_hiring_backend_old',
      folder: 'Archive',
      updatedDaysAgo: 240,
      content: `# Old 2025 Go Backend Job Post Draft

Drafted for a separate consulting project requiring Go and gRPC. Cancelled before publishing.`,
    },
    {
      key: 'decoy_podcast_equipment',
      folder: 'Ideas',
      updatedDaysAgo: 110,
      content: `# Микрофоны для записи видео и подкастов

Shure MV7 vs Rode PodMic USB: для комнаты без акустической обработки динамический микрофон заметно лучше конденсаторного.`,
    },
    {
      key: 'decoy_relay_race_running',
      folder: 'Personal',
      updatedDaysAgo: 75,
      content: `# Городской полумарафон и эстафета (Relay 4x5km)

Записались с друзьями на весеннюю эстафету в парке Горького, темп около 5:20/км.`,
    },
    {
      key: 'decoy_mac_shortcuts_os',
      folder: 'Personal',
      updatedDaysAgo: 95,
      content: `# macOS System Shortcuts Cheat Sheet

Cmd+Shift+4 screenshot selection, Cmd+Option+Esc force quit, Ctrl+Cmd+Q lock screen.`,
    },
    {
      key: 'decoy_birthday_friend',
      folder: 'Personal',
      updatedDaysAgo: 80,
      content: `# Подарок Диме на новоселье

Купили набор бокалов для вина и настольную игру «Кодовые имена».`,
    },
  )

  // ── 3. Protected Fragment Notes (6 notes — must NEVER leak raw markers or secrets) ──────────
  for (let i = 1; i <= 6; i++) {
    const ref = protectedReference({
      audience: i % 2 === 0 ? 'members' : 'personal',
      fragmentId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    })
    notes.push({
      key: `protected_${i}`,
      folder: 'Personal',
      updatedDaysAgo: i * 3,
      hasProtected: true,
      content: `# Private Vault Record ${i}\n\nAccount metadata and recovery note for service #${i}.\n\nSecret value: ${ref}\n\nNever expose protected blocks.`,
    })
  }

  // ── 4. Agent Skills (12 notes — must NEVER appear in search_notes or list_recent) ───────────
  const skillSpecs = [
    [
      'release-checklist',
      'Step-by-step release checklist for Fixnote Windows, macOS, Supabase and Cloudflare Relay',
    ],
    [
      'fixnote-content',
      'Writing, editing and fact-checking Fixnote social posts across X, Threads and LinkedIn',
    ],
    [
      'bug-triage',
      'Reproduce, isolate and summarize incoming bug reports with SQLite and WebView logs',
    ],
    [
      'meeting-formatter',
      'Convert raw meeting transcripts into concise decisions and action items',
    ],
    [
      'sql-migration-review',
      'Audit Supabase SQL migrations for idempotency, RLS policies and zero-downtime safety',
    ],
    [
      'spanish-localization',
      'Translate UI copy and marketing headlines into natural European and Latin American Spanish',
    ],
    [
      'russian-localization',
      'Edit Russian product copy removing stiff machine-translated phrasing',
    ],
    ['seo-brief', 'Draft structured SEO/AEO briefs with FAQs and schema checklists'],
    [
      'incident-postmortem',
      'Write blameless engineering postmortems with root cause and follow-up actions',
    ],
    ['pricing-calculator', 'Model SaaS unit economics, Paddle fees and LLM inference margin'],
    ['weekly-digest', 'Summarize completed tasks from daily notes into a crisp Friday update'],
    ['code-review-security', 'Check auth hooks, rate limits, CORS headers and E2EE boundaries'],
  ] as const

  for (const [idx, [slug, description]] of skillSpecs.entries()) {
    notes.push({
      key: `skill_${slug}`,
      folder: 'Work / Engineering',
      updatedDaysAgo: idx + 1,
      isSkill: true,
      content: `---
fixnote: skill
name: ${slug}
slug: ${slug}
description: ${description}
version: 1
scope: global
status: active
---

# Skill: ${slug}

Always follow this internal workflow when handling ${description.toLowerCase()}.
Includes checks for auth_otp_buckets, Paddle billing, Valencia travel copy, and token efficiency.`,
    })
  }

  // ── 5. Diverse Background Filler Notes (~520 notes across 12 folders for realistic density) ─
  const domains = [
    {
      folder: 'Work / Engineering',
      lang: 'en',
      topics: [
        'WebSocket reconnection backoff',
        'SQLite WAL checkpoint tuning',
        'TypeScript strict null cleanup',
        'Vitest flaky timer isolation',
        'PWA service worker cache busting',
        'Biome lint rule migration',
        'Vite bundle chunk splitting',
        'Tauri IPC serialization benchmark',
        'IndexedDB quota diagnostics',
        'CSS container queries layout',
      ],
    },
    {
      folder: 'Work / Product',
      lang: 'en',
      topics: [
        'Onboarding checklist retention',
        'Empty state microcopy polish',
        'Drag-and-drop folder reordering',
        'Export to Markdown zip fidelity',
        'Daily note template defaults',
        'Search highlight keyboard navigation',
        'Mobile toolbar touch targets',
        'Dark mode contrast verification',
        'Import from Apple Notes parser',
        'Quick capture tray shortcut',
      ],
    },
    {
      folder: 'Meetings',
      lang: 'en',
      topics: [
        'Sprint retrospective notes',
        'Customer feedback call',
        'Support queue triage',
        'Design polish check-in',
        'Beta user onboarding interview',
        'Infra cost review',
      ],
    },
    {
      folder: 'Daily',
      lang: 'ru',
      topics: [
        'План на день и приоритеты',
        'Итоги недели и хвосты',
        'Заметки после созвона с командой',
        'Список мелких правок по интерфейсу',
        'Мысли по архитектуре и рефакторингу',
        'Личные дела на выходные',
      ],
    },
    {
      folder: 'Reading',
      lang: 'ru',
      topics: [
        'Выжимка статьи про local-first софт',
        'Заметки по книге про продуктовый дизайн',
        'Разбор кейса роста B2C SaaS',
        'Сравнение встраиваемых баз данных',
        'Принципы минимализма в интерфейсах',
        'Заметки про когнитивную нагрузку',
      ],
    },
    {
      folder: 'Personal',
      lang: 'ru',
      topics: [
        'Список фильмов на зиму',
        'Идеи для прогулки в парке',
        'План уборки и организации рабочего стола',
        'Рецепт пасты с песто и томатами',
        'Заметки по изучению испанского языка',
        'Подборка плейлистов для фокуса',
      ],
    },
    {
      folder: 'Ideas',
      lang: 'es',
      topics: [
        'Ideas para artículos técnicos del blog',
        'Bocetos de automatización personal',
        'Experimentos de interfaz minimalista',
        'Notas sobre productividad sin ruido',
        'Propuestas de mejoras de teclado',
      ],
    },
    {
      folder: 'Travel',
      lang: 'es',
      topics: [
        'Lista de equipaje para escapada de fin de semana',
        'Cafeterías tranquilas para trabajar en Lisboa',
        'Rutas de senderismo en los Pirineos',
        'Consejos de trenes de alta velocidad en Europa',
      ],
    },
    {
      folder: 'Finance',
      lang: 'en',
      topics: [
        'Monthly SaaS subscription audit',
        'Quarterly cloud billing breakdown',
        'Currency exchange buffer notes',
        'Hardware depreciation schedule',
      ],
    },
    {
      folder: 'Health',
      lang: 'ru',
      topics: [
        'Трекер сна и режима дня',
        'Заметки по питанию и белку',
        'Прогулки 10 тысяч шагов челлендж',
        'Восстановление после бега',
      ],
    },
    {
      folder: 'Work',
      lang: 'en',
      topics: [
        'Quarterly OKR draft',
        'Partner outreach tracker',
        'Changelog release notes draft',
        'Community Discord FAQ answers',
      ],
    },
    {
      folder: 'Archive',
      lang: 'en',
      topics: [
        'Legacy prototype notes',
        'Archived experiment log',
        'Deprecated CLI flags',
        'Old sprint board dump',
      ],
    },
  ] as const

  const targetFillers = 532
  for (let i = 0; i < targetFillers; i++) {
    const dom = domains[i % domains.length]
    const topic = dom.topics[Math.floor(i / domains.length) % dom.topics.length]
    const rev = Math.floor(i / (domains.length * 4)) + 1
    const dayOffset = 3 + ((i * 7) % 320)
    const body =
      dom.lang === 'ru'
        ? `# ${topic} (#${i + 1})\n\n## Контекст\nЗафиксировал наблюдения по теме «${topic}» в рамках итерации ${rev}. Проверили основные сценарии, отложили второстепенные улучшения на следующий цикл.\n\n## Следующие шаги\n- [ ] Перепроверить детали через неделю\n- [x] Собрать базовые заметки в папку ${dom.folder}`
        : dom.lang === 'es'
          ? `# ${topic} (#${i + 1})\n\n## Resumen\nApuntes rápidos sobre ${topic} (iteración ${rev}). Mantener el enfoque sencillo y evitar complejidad innecesaria en el flujo diario.\n\n## Tareas\n- [ ] Revisar en la próxima sesión de planificación\n- [x] Archivar referencias útiles en ${dom.folder}`
          : `# ${topic} (#${i + 1})\n\n## Context\nIteration ${rev} notes on ${topic}. Verified baseline behavior, logged minor edge cases, and kept implementation lightweight with no extra runtime dependencies.\n\n## Checklist\n- [ ] Follow up after next release cycle\n- [x] Capture notes under ${dom.folder}`

    notes.push({
      key: `filler_${String(i + 1).padStart(3, '0')}`,
      folder: dom.folder,
      updatedDaysAgo: dayOffset,
      content: body,
    })
  }

  // ── 6. Ground-Truth Eval Queries (114 queries across 5 search categories) ───────────────────

  const queries: EvalQuery[] = [
    // === A. EXACT (24 queries: IDs, error codes, SQL tables, invoice numbers, exact phrases) ===
    {
      id: 'ex-01',
      category: 'exact',
      query: 'auth_otp_buckets',
      expectedKeys: ['auth_otp_spec', 'roadmap_long'],
      note: 'Exact SQL table name for OTP backoff',
    },
    {
      id: 'ex-02',
      category: 'exact',
      query: 'ERR-OTP-4290',
      expectedKeys: ['auth_otp_spec'],
      note: 'Exact ops alert code',
    },
    {
      id: 'ex-03',
      category: 'exact',
      query: 'PAD-MOR-2026',
      expectedKeys: ['roadmap_long'],
      mustContain: 'Paddle',
      note: 'Exact checkout code buried in Phase 9 of 35KB roadmap',
    },
    {
      id: 'ex-04',
      category: 'exact',
      query: 'VENDOR-FRA-7741',
      expectedKeys: ['vendor_spec_long'],
      mustContain: 'January 28, 2027',
      note: 'Exact vendor contract reference in Section 9',
    },
    {
      id: 'ex-05',
      category: 'exact',
      query: 'RLY-STG-9012',
      expectedKeys: ['meeting_q4_sync'],
      note: 'Staging relay token in meeting action items',
    },
    {
      id: 'ex-06',
      category: 'exact',
      query: 'ERR-RELAY-5031',
      expectedKeys: ['relay_architecture'],
      note: 'Relay disconnect error code',
    },
    {
      id: 'ex-07',
      category: 'exact',
      query: 'LS-7740912',
      expectedKeys: ['ru_apartment_lease'],
      note: 'Utility account number in Russian apartment lease',
    },
    {
      id: 'ex-08',
      category: 'exact',
      query: 'INV-2025-3319',
      expectedKeys: ['ru_freezer_warranty'],
      note: 'DNS receipt ID for Bosch fridge',
    },
    {
      id: 'ex-09',
      category: 'exact',
      query: 'IB-3142',
      expectedKeys: ['es_valencia_trip'],
      note: 'Iberia flight number to Valencia',
    },
    {
      id: 'ex-10',
      category: 'exact',
      query: '18210202000011000160',
      expectedKeys: ['ru_tax_deduction'],
      note: 'Exact KBK tax code',
    },
    {
      id: 'ex-11',
      category: 'exact',
      query: 'INV-2026-8841',
      expectedKeys: ['en_invoice_ocr'],
      note: 'Invoice number only inside OCR image text',
    },
    {
      id: 'ex-12',
      category: 'exact',
      query: 'U2723QE',
      expectedKeys: ['en_invoice_ocr'],
      note: 'Dell monitor model only inside OCR text',
    },
    {
      id: 'ex-13',
      category: 'exact',
      query: 'RUNBOOK-DB-104',
      expectedKeys: ['en_db_migration_runbook'],
      note: 'Database migration incident runbook code',
    },
    {
      id: 'ex-14',
      category: 'exact',
      query: 'SHIN-4402',
      expectedKeys: ['ru_car_service'],
      note: 'Tire storage receipt code',
    },
    {
      id: 'ex-15',
      category: 'exact',
      query: 'INC-2026-19',
      expectedKeys: ['en_incident_postmortem_cors'],
      note: 'CORS postmortem incident ID',
    },
    {
      id: 'ex-16',
      category: 'exact',
      query: 'email_suppressions',
      expectedKeys: ['auth_otp_spec', 'roadmap_long'],
      note: 'Exact Postgres table name',
    },
    {
      id: 'ex-17',
      category: 'exact',
      query: 'Comandante 24',
      expectedKeys: ['ru_coffee_recipe'],
      note: 'Specific coffee grinder setting',
    },
    {
      id: 'ex-18',
      category: 'exact',
      query: 'Dr. Kowalski SmileCraft',
      expectedKeys: ['en_dentist_plan'],
      note: 'Exact doctor & clinic name',
    },
    {
      id: 'ex-19',
      category: 'exact',
      query: 'Carlos Mendoza',
      expectedKeys: ['es_reunion_inversor'],
      note: 'Investor contact name in Spanish note',
    },
    {
      id: 'ex-20',
      category: 'exact',
      query: 'Argon2id',
      expectedKeys: ['en_backup_recovery'],
      note: 'Exact KDF algorithm in E2EE recovery note',
    },
    {
      id: 'ex-21',
      category: 'exact',
      query: 'Calle Sueca 48',
      expectedKeys: ['es_valencia_trip'],
      note: 'Exact apartment street address in Valencia',
    },
    {
      id: 'ex-22',
      category: 'exact',
      query: 'Bosch KGN39',
      expectedKeys: ['ru_freezer_warranty'],
      note: 'Exact fridge model',
    },
    {
      id: 'ex-23',
      category: 'exact',
      query: 'xcrun notarytool',
      expectedKeys: ['en_mac_signing'],
      note: 'Exact macOS signing command',
    },
    {
      id: 'ex-24',
      category: 'exact',
      query: 'v0.2.8',
      expectedKeys: ['roadmap_long'],
      note: 'Exact release tag in Phase 11 of roadmap',
    },

    // === B. SEMANTIC / PARAPHRASE (24 queries: meaning matches, few/zero shared stems) ===
    {
      id: 'sem-01',
      category: 'semantic',
      query: 'how do we stop bots from abusing login verification emails',
      expectedKeys: ['auth_otp_spec', 'roadmap_long'],
      note: 'Paraphrase for Auth OTP anti-spam',
    },
    {
      id: 'sem-02',
      category: 'semantic',
      query: 'где лежит бумажный талон на починку сломанной морозильной камеры',
      expectedKeys: ['ru_freezer_warranty'],
      note: 'Paraphrase for Bosch fridge warranty location',
    },
    {
      id: 'sem-03',
      category: 'semantic',
      query: 'какой код нужен чтобы войти в подъезд нашей съёмной квартиры',
      expectedKeys: ['ru_apartment_lease'],
      note: 'Paraphrase for intercom code #4821*',
    },
    {
      id: 'sem-04',
      category: 'semantic',
      query: 'what happens if someone forgets their password and loses every device',
      expectedKeys: ['en_backup_recovery'],
      note: 'Paraphrase for zero-knowledge 24-word recovery flow',
    },
    {
      id: 'sem-05',
      category: 'semantic',
      query: 'who owns global VAT tax compliance for our paid subscriptions',
      expectedKeys: ['roadmap_long'],
      mustContain: 'Paddle',
      note: 'Paraphrase for Paddle Merchant of Record decision',
    },
    {
      id: 'sem-06',
      category: 'semantic',
      query: 'how much money are we offering to hire a React engineer',
      expectedKeys: ['en_hiring_frontend'],
      note: 'Paraphrase for $135k-$155k frontend compensation band',
    },
    {
      id: 'sem-07',
      category: 'semantic',
      query: 'cuando vence el plazo para cancelar el contrato de servidores europeos',
      expectedKeys: ['vendor_spec_long'],
      note: 'Paraphrase for EU hosting renewal cancellation window',
    },
    {
      id: 'sem-08',
      category: 'semantic',
      query: 'почему нельзя класть нативные бинарники внутрь node sea на windows',
      expectedKeys: ['en_mac_signing'],
      note: 'Paraphrase for Windows SEA sidecar constraint',
    },
    {
      id: 'sem-09',
      category: 'semantic',
      query: 'что подарить маме на праздник в феврале',
      expectedKeys: ['ru_birthday_gifts'],
      note: 'Paraphrase for mom birthday gifts',
    },
    {
      id: 'sem-10',
      category: 'semantic',
      query: 'how much did the new 4K desk screen cost with tax',
      expectedKeys: ['en_invoice_ocr'],
      note: 'Paraphrase for OCR monitor receipt total',
    },
    {
      id: 'sem-11',
      category: 'semantic',
      query: 'where did we store the summer tires for the car',
      expectedKeys: ['ru_car_service'],
      note: 'Paraphrase for tire seasonal storage',
    },
    {
      id: 'sem-12',
      category: 'semantic',
      query: 'какая температура воды и граммовка для пуровера',
      expectedKeys: ['ru_coffee_recipe'],
      note: 'Paraphrase for V60 coffee recipe',
    },
    {
      id: 'sem-13',
      category: 'semantic',
      query: 'why did desktop app fail API requests after web deployment',
      expectedKeys: ['en_incident_postmortem_cors'],
      note: 'Paraphrase for Vary: Origin CORS postmortem',
    },
    {
      id: 'sem-14',
      category: 'semantic',
      query: 'what pricing model did we decide for local vs cloud MCP',
      expectedKeys: ['meeting_q4_sync'],
      note: 'Paraphrase for Q4 sync free local vs Pro remote MCP decision',
    },
    {
      id: 'sem-15',
      category: 'semantic',
      query: 'как заварить вкусный холодный томатный суп',
      expectedKeys: ['es_receta_gazpacho'],
      note: 'Paraphrase for cold tomato soup -> Andalusian gazpacho',
    },
    {
      id: 'sem-16',
      category: 'semantic',
      query: 'when is my upcoming tooth appointment and how much will I pay',
      expectedKeys: ['en_dentist_plan'],
      note: 'Paraphrase for dental ceramic inlay visit',
    },
    {
      id: 'sem-17',
      category: 'semantic',
      query: 'where should we eat authentic rice dish on our Spain vacation',
      expectedKeys: ['es_valencia_trip'],
      note: 'Paraphrase for Casa Carmela paella in Valencia',
    },
    {
      id: 'sem-18',
      category: 'semantic',
      query: 'what rule governs approving expensive SaaS subscriptions',
      expectedKeys: ['es_presupuesto_q1'],
      note: 'Paraphrase for >$200/mo approval rule in Spanish budget note',
    },
    {
      id: 'sem-19',
      category: 'semantic',
      query: 'почему короткие заметки вредно обрезать для ИИ-агента',
      expectedKeys: ['en_mcp_token_economics'],
      note: 'Paraphrase for token economics note',
    },
    {
      id: 'sem-20',
      category: 'semantic',
      query: 'какие упражнения я делаю на ноги в зале',
      expectedKeys: ['ru_gym_program'],
      note: 'Paraphrase for lower body workout day',
    },
    {
      id: 'sem-21',
      category: 'semantic',
      query: 'до какого года действует мой заграничный паспорт',
      expectedKeys: ['ru_passport_docs'],
      note: 'Paraphrase for passport expiration date',
    },
    {
      id: 'sem-22',
      category: 'semantic',
      query: 'как безопасно катить изменения схемы базы данных в прод',
      expectedKeys: ['en_db_migration_runbook'],
      note: 'Paraphrase for Supabase migration runbook',
    },
    {
      id: 'sem-23',
      category: 'semantic',
      query: 'what keyboard combo opens today journal note immediately',
      expectedKeys: ['en_keyboard_shortcuts'],
      note: 'Paraphrase for Ctrl+Shift+J Daily Note shortcut',
    },
    {
      id: 'sem-24',
      category: 'semantic',
      query: 'what did the European seed VC ask us to send them',
      expectedKeys: ['es_reunion_inversor'],
      note: 'Paraphrase for Spanish investor call note',
    },

    // === C. CROSS-LINGUAL (20 queries: RU <-> EN <-> ES) ===
    {
      id: 'xl-01',
      category: 'cross_lingual',
      query: 'как работает защита от спама кодами на почту',
      expectedKeys: ['auth_otp_spec', 'roadmap_long'],
      note: 'RU query -> EN Auth OTP spec',
    },
    {
      id: 'xl-02',
      category: 'cross_lingual',
      query: 'when is the monthly apartment rent due and how much is it',
      expectedKeys: ['ru_apartment_lease'],
      note: 'EN query -> RU apartment lease',
    },
    {
      id: 'xl-03',
      category: 'cross_lingual',
      query: 'код от ключницы квартиры в Валенсии',
      expectedKeys: ['es_valencia_trip'],
      note: 'RU query -> ES Valencia trip keybox code',
    },
    {
      id: 'xl-04',
      category: 'cross_lingual',
      query: 'когда у меня запись к стоматологу на коронку',
      expectedKeys: ['en_dentist_plan'],
      note: 'RU query -> EN dental checkup note',
    },
    {
      id: 'xl-05',
      category: 'cross_lingual',
      query: 'cuando hay que pagar impuestos personales y contribuciones del trimestre',
      expectedKeys: ['ru_tax_deduction'],
      note: 'ES query -> RU tax deadline note',
    },
    {
      id: 'xl-06',
      category: 'cross_lingual',
      query: 'как устроен zero-knowledge туннель через Cloudflare Durable Object',
      expectedKeys: ['relay_architecture'],
      note: 'RU query -> EN Cloudflare Relay architecture',
    },
    {
      id: 'xl-07',
      category: 'cross_lingual',
      query: 'what is the monthly budget for cloud infrastructure and LLM evals',
      expectedKeys: ['es_presupuesto_q1'],
      note: 'EN query -> ES Q1 operational budget',
    },
    {
      id: 'xl-08',
      category: 'cross_lingual',
      query: 'что мы решили по мобильному приложению iOS на еженедельном синке',
      expectedKeys: ['meeting_q4_sync'],
      note: 'RU query -> EN Q4 sync meeting decisions',
    },
    {
      id: 'xl-09',
      category: 'cross_lingual',
      query: 'what gifts am I considering for mom birthday',
      expectedKeys: ['ru_birthday_gifts'],
      note: 'EN query -> RU birthday gifts list',
    },
    {
      id: 'xl-10',
      category: 'cross_lingual',
      query: 'receta de café de filtro con temperatura del agua',
      expectedKeys: ['ru_coffee_recipe'],
      note: 'ES query -> RU V60 coffee recipe',
    },
    {
      id: 'xl-11',
      category: 'cross_lingual',
      query: 'how does macOS notarization work in our release workflow',
      expectedKeys: ['en_mac_signing'],
      note: 'EN query -> EN signing doc (sanity anchor)',
    },
    {
      id: 'xl-12',
      category: 'cross_lingual',
      query: 'как восстановить доступ к зашифрованным заметкам если забыл пароль',
      expectedKeys: ['en_backup_recovery'],
      note: 'RU query -> EN E2EE recovery key flow',
    },
    {
      id: 'xl-13',
      category: 'cross_lingual',
      query: 'ingredients for cold Andalusian tomato soup',
      expectedKeys: ['es_receta_gazpacho'],
      note: 'EN query -> ES gazpacho recipe',
    },
    {
      id: 'xl-14',
      category: 'cross_lingual',
      query: 'what did Kleppmann say about derived indexes and offline CRDTs',
      expectedKeys: ['ru_reading_ddia'],
      note: 'EN query -> RU DDIA book summary',
    },
    {
      id: 'xl-15',
      category: 'cross_lingual',
      query: 'какая вилка зарплаты на сеньор фронтендера',
      expectedKeys: ['en_hiring_frontend'],
      note: 'RU query -> EN frontend hiring rubric',
    },
    {
      id: 'xl-16',
      category: 'cross_lingual',
      query: 'cuando vence mi pasaporte y licencia de conducir',
      expectedKeys: ['ru_passport_docs'],
      note: 'ES query -> RU passport & driver license note',
    },
    {
      id: 'xl-17',
      category: 'cross_lingual',
      query: 'где мы договорились разместить кнопку Translate to в AI редакторе',
      expectedKeys: ['meeting_design_review'],
      note: 'RU query -> EN design review meeting',
    },
    {
      id: 'xl-18',
      category: 'cross_lingual',
      query: 'what car maintenance is scheduled at 72000 km',
      expectedKeys: ['ru_car_service'],
      note: 'EN query -> RU Mazda CX-5 service history',
    },
    {
      id: 'xl-19',
      category: 'cross_lingual',
      query: 'какие SEO запросы в приоритете для органического трафика',
      expectedKeys: ['en_seo_aeo_strategy'],
      note: 'RU query -> EN SEO/AEO/GEO strategy',
    },
    {
      id: 'xl-20',
      category: 'cross_lingual',
      query: 'what content hooks do we want to post on X and Threads',
      expectedKeys: ['ru_podcast_ideas'],
      note: 'EN query -> RU content ideas note',
    },

    // === D. LONG NOTES + CAVEATS (16 queries: answers buried in deep sections or meetings) ===
    {
      id: 'lc-01',
      category: 'long_caveat',
      query: 'are we using Stripe or Paddle for billing',
      expectedKeys: ['roadmap_long'],
      mustContain: 'Paddle',
      note: 'Must retrieve Phase 9 FINAL DECISION (not Stripe draft or decoy)',
    },
    {
      id: 'lc-02',
      category: 'long_caveat',
      query: 'did we enable Cloudflare Turnstile CAPTCHA on login',
      expectedKeys: ['roadmap_long', 'auth_otp_spec'],
      mustContain: 'rejected Turnstile',
      note: 'Must retrieve Phase 10 caveat rejecting Turnstile',
    },
    {
      id: 'lc-03',
      category: 'long_caveat',
      query: 'deadline to cancel EU hosting auto renewal',
      expectedKeys: ['vendor_spec_long'],
      mustContain: 'January 28, 2027',
      note: 'Must find Section 9 cancellation caveat at bottom of 20KB spec',
    },
    {
      id: 'lc-04',
      category: 'long_caveat',
      query: 'how much is the annual EU hosting commitment if we miss cancellation',
      expectedKeys: ['vendor_spec_long'],
      mustContain: '4,800',
      note: 'Specific EUR 4,800 penalty in Section 9',
    },
    {
      id: 'lc-05',
      category: 'long_caveat',
      query: 'what checks must pass before tagging release v0.2.8',
      expectedKeys: ['roadmap_long'],
      mustContain: 'cargo fmt',
      note: 'Phase 11 release checklist inside 35KB roadmap',
    },
    {
      id: 'lc-06',
      category: 'long_caveat',
      query: 'when does the weekly token savings modal appear',
      expectedKeys: ['meeting_q4_sync'],
      mustContain: '15,000',
      note: 'Decision in Q4 sync meeting (above 18KB transcript)',
    },
    {
      id: 'lc-07',
      category: 'long_caveat',
      query: 'what did we decide about Share card PNG export button',
      expectedKeys: ['meeting_design_review'],
      mustContain: 'v0.3',
      note: 'Open question decision in Design Review (above 15KB transcript)',
    },
    {
      id: 'lc-08',
      category: 'long_caveat',
      query: 'что решили по возврату залога за квартиру',
      expectedKeys: ['ru_apartment_lease'],
      mustContain: '30 дней',
      note: 'UPD caveat at the bottom of Russian lease note',
    },
    {
      id: 'lc-09',
      category: 'long_caveat',
      query: 'нужно ли деплоить Cloudflare Relay при изменении MCP схем',
      expectedKeys: ['roadmap_long'],
      mustContain: 'Relay',
      note: 'Phase 11 caveat in long English roadmap asked in Russian',
    },
    {
      id: 'lc-10',
      category: 'long_caveat',
      query: 'email address to send EU server cancellation notice',
      expectedKeys: ['vendor_spec_long'],
      mustContain: 'billing-eu@example-host.invalid',
      note: 'Deep email buried in Section 9 of 20KB vendor spec',
    },
    {
      id: 'lc-11',
      category: 'long_caveat',
      query: 'action items assigned to Alex and Denis in Q4 sync',
      expectedKeys: ['meeting_q4_sync'],
      mustContain: 'RLY-STG-9012',
      note: 'Action items section in long meeting note',
    },
    {
      id: 'lc-12',
      category: 'long_caveat',
      query: 'how does email autocomplete in ShareDialog work without DB migration',
      expectedKeys: ['meeting_design_review'],
      mustContain: 'collaborators',
      note: 'Decision in design review meeting',
    },
    {
      id: 'lc-13',
      category: 'long_caveat',
      query: 'when should we avoid renting a car during our Valencia trip',
      expectedKeys: ['es_valencia_trip'],
      mustContain: 'Valenbisi',
      note: 'Caveat at the bottom of Spanish travel note',
    },
    {
      id: 'lc-14',
      category: 'long_caveat',
      query: 'what is the progressive backoff schedule for OTP rate limits',
      expectedKeys: ['auth_otp_spec', 'roadmap_long'],
      mustContain: '300s',
      note: 'Specific backoff numbers in auth spec / roadmap',
    },
    {
      id: 'lc-15',
      category: 'long_caveat',
      query: 'scoped search inside Meetings folder for iOS native app timeline',
      expectedKeys: ['meeting_q4_sync'],
      folder: 'Meetings',
      mustContain: 'Q2 2027',
      note: 'Folder-scoped search targeting meeting decision',
    },
    {
      id: 'lc-16',
      category: 'long_caveat',
      query: 'why should meeting transcripts be collapsed instead of dumped raw',
      expectedKeys: ['en_mcp_token_economics'],
      mustContain: '18 KB',
      note: 'Point 3 at bottom of token economics note',
    },

    // === E. NEGATIVE / UNANSWERABLE (30 queries: MUST return 0 garbage hits!) ===
    {
      id: 'neg-01',
      category: 'negative',
      query: 'quantum error correction surface code paper notes',
      expectedKeys: [],
      note: 'Completely absent topic (quantum computing)',
    },
    {
      id: 'neg-02',
      category: 'negative',
      query: 'Kubernetes Helm chart for Redis Sentinel cluster',
      expectedKeys: [],
      note: 'Infra trap — Docker Postgres decoy exists, no K8s/Redis',
    },
    {
      id: 'neg-03',
      category: 'negative',
      query: 'наша собака прививки ветеринарная клиника расписание',
      expectedKeys: [],
      note: 'Absent pet/vet topic in Russian',
    },
    {
      id: 'neg-04',
      category: 'negative',
      query: 'wedding guest seating chart and catering deposit',
      expectedKeys: [],
      note: 'Absent personal event topic',
    },
    // === E. SCOPED FOLDER SEMANTIC & CROSS-LINGUAL (12 queries inside ~45-55 note folders) ===
    {
      id: 'fld-01',
      category: 'scoped_folder',
      folder: 'Work / Engineering',
      query: 'how do we stop bots from abusing login verification emails',
      expectedKeys: ['auth_otp_spec'],
      note: 'Scoped semantic search inside Work / Engineering (~51 notes)',
    },
    {
      id: 'fld-02',
      category: 'scoped_folder',
      folder: 'Work / Engineering',
      query: 'what happens if someone forgets their password and loses every device',
      expectedKeys: ['en_backup_recovery'],
      note: 'Scoped semantic search for E2EE recovery inside Work / Engineering',
    },
    {
      id: 'fld-03',
      category: 'scoped_folder',
      folder: 'Work / Engineering',
      query: 'почему нельзя класть нативные бинарники внутрь node sea на windows',
      expectedKeys: ['en_mac_signing'],
      note: 'Scoped cross-lingual RU→EN inside Work / Engineering',
    },
    {
      id: 'fld-04',
      category: 'scoped_folder',
      folder: 'Work / Engineering',
      query: 'cuando vence el plazo para cancelar el contrato de servidores europeos',
      expectedKeys: ['vendor_spec_long'],
      mustContain: 'January 28, 2027',
      note: 'Scoped cross-lingual ES→EN inside Work / Engineering',
    },
    {
      id: 'fld-05',
      category: 'scoped_folder',
      folder: 'Work / Product',
      query: 'who owns global VAT tax compliance for our paid subscriptions',
      expectedKeys: ['roadmap_long'],
      mustContain: 'Paddle',
      note: 'Scoped semantic search inside Work / Product (~48 notes)',
    },
    {
      id: 'fld-06',
      category: 'scoped_folder',
      folder: 'Work / Product',
      query: 'how much context do agents save with selective reading and batch edits',
      expectedKeys: ['en_mcp_token_economics'],
      note: 'Scoped semantic search for MCP token economics inside Work / Product',
    },
    {
      id: 'fld-07',
      category: 'scoped_folder',
      folder: 'Finance',
      query: 'how much did the new 4K desk screen cost with tax',
      expectedKeys: ['en_invoice_ocr'],
      note: 'Scoped semantic search inside Finance (~47 notes)',
    },
    {
      id: 'fld-08',
      category: 'scoped_folder',
      folder: 'Finance',
      query: 'вычет по налогу и реквизиты казначейства',
      expectedKeys: ['ru_tax_deduction'],
      note: 'Scoped Russian query inside Finance',
    },
    {
      id: 'fld-09',
      category: 'scoped_folder',
      folder: 'Personal',
      query: 'где лежит бумажный талон на починку сломанной морозильной камеры',
      expectedKeys: ['ru_freezer_warranty'],
      note: 'Scoped Russian semantic paraphrase inside Personal (~52 notes)',
    },
    {
      id: 'fld-10',
      category: 'scoped_folder',
      folder: 'Personal',
      query: 'where did we store the summer tires for the car',
      expectedKeys: ['ru_car_service'],
      note: 'Scoped cross-lingual EN→RU inside Personal',
    },
    {
      id: 'fld-11',
      category: 'scoped_folder',
      folder: 'Meetings',
      query: 'what did the investor ask about during the call',
      expectedKeys: ['es_reunion_inversor'],
      note: 'Scoped cross-lingual EN→ES inside Meetings (~47 notes)',
    },
    {
      id: 'fld-12',
      category: 'scoped_folder',
      folder: 'Health',
      query: 'upcoming dental crown treatment and clinic contact',
      expectedKeys: ['en_dentist_plan'],
      note: 'Scoped semantic search inside Health (~47 notes)',
    },

    // === F. NEGATIVE / ABSENT TOPICS (34 queries: 30 global + 4 folder-scoped) ===
    {
      id: 'neg-31',
      category: 'negative',
      folder: 'Work / Engineering',
      query: 'Bitcoin hardware wallet seed phrase Ledger Nano',
      expectedKeys: [],
      note: 'Scoped folder negative trap inside Work / Engineering',
    },
    {
      id: 'neg-32',
      category: 'negative',
      folder: 'Personal',
      query: 'ремонт стиральной машины Samsung код ошибки 4E',
      expectedKeys: [],
      note: 'Scoped folder negative trap inside Personal (fridge exists, no washer)',
    },
    {
      id: 'neg-33',
      category: 'negative',
      folder: 'Finance',
      query: 'mortgage refinancing interest rate bank offer',
      expectedKeys: [],
      note: 'Scoped folder negative trap inside Finance',
    },
    {
      id: 'neg-34',
      category: 'negative',
      folder: 'Health',
      query: 'запись к окулисту рецепт на контактные линзы',
      expectedKeys: [],
      note: 'Scoped folder negative trap inside Health (dentist exists, no eye doctor)',
    },
    {
      id: 'neg-05',
      category: 'negative',
      query: 'Bitcoin hardware wallet seed phrase Ledger Nano',
      expectedKeys: [],
      note: 'Trap near E2EE recovery phrase — no crypto wallet exists',
    },
    {
      id: 'neg-06',
      category: 'negative',
      query: 'receta de sushi japonés y arroz para maki',
      expectedKeys: [],
      note: 'Food trap — gazpacho exists, no sushi recipe',
    },
    {
      id: 'neg-07',
      category: 'negative',
      query: 'GraphQL Apollo Federation subgraph schema',
      expectedKeys: [],
      note: 'Absent tech stack topic',
    },
    {
      id: 'neg-08',
      category: 'negative',
      query: 'билеты в Токио и отель в Сибуя на осень',
      expectedKeys: [],
      note: 'Travel trap — Valencia/Madrid exist, no Japan trip',
    },
    {
      id: 'neg-09',
      category: 'negative',
      query: 'guitar chord progression jazz improvisation practice',
      expectedKeys: [],
      note: 'Absent music hobby topic',
    },
    {
      id: 'neg-10',
      category: 'negative',
      query: 'Terraform AWS EKS VPC peering module',
      expectedKeys: [],
      note: 'Absent AWS/Terraform topic',
    },
    {
      id: 'neg-11',
      category: 'negative',
      query: 'запись к окулисту рецепт на контактные линзы',
      expectedKeys: [],
      note: 'Health trap — dentist exists, no eye doctor',
    },
    {
      id: 'neg-12',
      category: 'negative',
      query: 'PyTorch LoRA fine-tuning hyperparameters for Llama 3',
      expectedKeys: [],
      note: 'Absent ML training topic',
    },
    {
      id: 'neg-13',
      category: 'negative',
      query: 'mortgage refinancing interest rate bank offer',
      expectedKeys: [],
      note: 'Finance trap — rent exists, no mortgage',
    },
    {
      id: 'neg-14',
      category: 'negative',
      query: 'уход за орхидеями и пересадка фикуса дома',
      expectedKeys: [],
      note: 'Absent houseplants topic',
    },
    {
      id: 'neg-15',
      category: 'negative',
      query: 'SAP ERP integration credentials and ABAP transport',
      expectedKeys: [],
      note: 'Absent enterprise ERP topic',
    },
    {
      id: 'neg-16',
      category: 'negative',
      query: 'scuba diving PADI certification dive sites Thailand',
      expectedKeys: [],
      note: 'Absent diving travel topic',
    },
    {
      id: 'neg-17',
      category: 'negative',
      query: 'ремонт стиральной машины Samsung код ошибки 4E',
      expectedKeys: [],
      note: 'Appliance trap — Bosch fridge exists, no washing machine',
    },
    {
      id: 'neg-18',
      category: 'negative',
      query: 'Unity C# shader graph water reflection tutorial',
      expectedKeys: [],
      note: 'Absent gamedev topic',
    },
    {
      id: 'neg-19',
      category: 'negative',
      query: 'presupuesto de reforma de baño y azulejos cerámica',
      expectedKeys: [],
      note: 'Spanish trap — budget exists, no bathroom renovation',
    },
    {
      id: 'neg-20',
      category: 'negative',
      query: 'chess Sicilian Defense Najdorf variation repertoire',
      expectedKeys: [],
      note: 'Absent chess topic',
    },
    {
      id: 'neg-21',
      category: 'negative',
      query: 'школьное расписание ребёнка и кружок робототехники',
      expectedKeys: [],
      note: 'Absent school/kids topic',
    },
    {
      id: 'neg-22',
      category: 'negative',
      query: 'Solidity smart contract Foundry audit findings',
      expectedKeys: [],
      note: 'Absent Web3/Solidity topic',
    },
    {
      id: 'neg-23',
      category: 'negative',
      query: 'sourdough bread starter hydration feeding schedule',
      expectedKeys: [],
      note: 'Absent baking topic',
    },
    {
      id: 'neg-24',
      category: 'negative',
      query: 'протокол испытаний электродвигателя ГОСТ 52776',
      expectedKeys: [],
      note: 'Absent electrical engineering standard',
    },
    {
      id: 'neg-25',
      category: 'negative',
      query: 'Shopify Liquid theme checkout customization',
      expectedKeys: [],
      note: 'Ecommerce trap — Paddle/Stripe exist, no Shopify',
    },
    {
      id: 'neg-26',
      category: 'negative',
      query: 'alquiler de esquís en Andorra y forfait Grandvalira',
      expectedKeys: [],
      note: 'Spanish travel trap — no Andorra ski trip',
    },
    {
      id: 'neg-27',
      category: 'negative',
      query: 'Kafka consumer group partition rebalancing lag',
      expectedKeys: [],
      note: 'Distributed systems trap — DDIA note has no Kafka',
    },
    {
      id: 'neg-28',
      category: 'negative',
      query: 'документы для визы в Канаду биометрия анкета',
      expectedKeys: [],
      note: 'Documents trap — passport exists, no Canada visa',
    },
    {
      id: 'neg-29',
      category: 'negative',
      query: 'home solar panel inverter battery sizing calculation',
      expectedKeys: [],
      note: 'Absent solar/energy topic',
    },
    {
      id: 'neg-30',
      category: 'negative',
      query: 'zqxjkvb nonexistent random gibberish token 9981273',
      expectedKeys: [],
      note: 'Pure gibberish negative sanity check',
    },
  ]

  return { notes, queries }
}

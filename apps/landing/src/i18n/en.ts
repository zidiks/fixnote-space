import type { Part } from './types'

/**
 * English copy: the reference for es.ts, which must have the same shape (see Dict).
 */
export const en = {
  meta: {
    siteName: 'Fixnote',
    home: {
      title: 'Encrypted Notes & Private AI Memory with MCP | Fixnote',
      description:
        'End-to-end encrypted notes with local search, offline voice and MCP. Private memory for AI assistants, under keys only you hold. Free, no account.',
    },
    features: {
      title: 'Encrypted AI Notes, Local Search & MCP Features | Fixnote',
      description:
        'End-to-end encrypted notes with local semantic search, PDF & image OCR, offline voice dictation, bot-free call summaries, and MCP for AI agents.',
    },
    security: {
      title: 'End-to-End Encrypted Notes & Private AI Security | Fixnote',
      description:
        'How Fixnote encrypts notes on your device (XChaCha20-Poly1305), what stays zero-knowledge in sync and MCP relay, and what reaches your AI provider.',
    },
    spec: {
      title: 'fixnote.db Open SQLite Format Specification | Fixnote',
      description:
        'Public CC0 specification for Fixnote’s local SQLite database (fixnote.db) and attachment files: schema v23, read/write rules, triggers, and working SQL/Python examples.',
    },
    privacy: {
      title: 'Privacy Policy & Zero-Knowledge Data Handling | Fixnote',
      description:
        'What data Fixnote has, why it needs it and how to delete it. What stays on your device, what the encrypted server sees, and how to remove your account.',
    },
    terms: {
      title: 'Terms of Service | Fixnote',
      description:
        'Terms for using Fixnote Free and Pro, end-to-end encrypted sync, recovery phrases, and Local or Remote MCP connections.',
    },
    faq: {
      title: 'Fixnote FAQ: price, privacy, offline work and MCP | Fixnote',
      description:
        'Answers to what people ask before installing Fixnote: is it free, who can read my notes, does it work offline, what the assistant and MCP see, how to move notes in.',
    },
    download: {
      title: 'Download Encrypted AI Notes for Windows, Mac & Web | Fixnote',
      description:
        'Download Fixnote for Windows and macOS (Apple Silicon and Intel) or open the web app. End-to-end encrypted notes with local MCP. Free, no account needed.',
    },
    blog: {
      title: 'Note-Taking, AI & Privacy Blog | Fixnote',
      description:
        'How to keep notes you can find again, how end-to-end encryption works and how an assistant helps you remember.',
    },
    releaseNotes: {
      title: 'Fixnote Release Notes & Desktop/Web Changelog | Fixnote',
      description:
        'Every Fixnote version in order: what was added and what was fixed in the Windows and macOS apps and the web app.',
    },
    setup: {
      title: 'How to Install on Windows & macOS | Fixnote',
      description:
        'How to download and install Fixnote, what to do about the macOS and SmartScreen warnings on first launch, and how to turn on Pro.',
    },
    windows: {
      title: 'Notes App for Windows 10 & 11, Free & Offline | Fixnote',
      description:
        'A note-taking app for Windows 10 and 11: bot-free call summaries, offline dictation, system-wide shortcuts, MCP for Claude and encryption. Free to use.',
    },
    notFound: { title: 'Page not found | Fixnote', description: 'This page does not exist.' },
  },

  nav: {
    home: 'Home',
    features: 'Features',
    security: 'Security',
    spec: 'Database Spec',
    blog: 'Blog',
    download: 'Download',
    pricing: 'Pricing',
    faq: 'FAQ',
    open: 'Open',
    overview: 'Overview',
    tools: 'Tools',
    compare: 'Compare',
    menu: 'Menu',
    releaseNotes: 'What’s new',
    setup: 'Install',
    comparisons: 'Comparisons',
    skip: 'Skip to content',
    language: 'Language',
    windows: 'Fixnote for Windows',
    tidy: 'Tidy up',
    integrations: 'Integrations',
    search: 'Search',
    privacy: 'Privacy',
    help: 'Help',
  },

  hero: {
    eyebrow: 'Private notes with an assistant',
    subtitle: 'Write it your way. Find it instantly.',
    lead: 'Type it, say it or send it on Telegram. The assistant answers from your notes and shows where each answer came from.',
    download: 'Download',
    downloadFor: { mac: 'Download for macOS', windows: 'Download for Windows' },
    more: 'Learn more',
    platforms: 'Windows, macOS and the web · Free, no account needed',
    shotAlt: 'Fixnote: today’s notes and an assistant answering with links to notes',
  },

  intro: {
    line1: 'Private notes for you',
    line2: 'and your AI agents.',
    lead: 'End-to-end encrypted on your device.\nSearch locally and give compatible AI assistants lasting memory over MCP.',
    download: 'Download',
    tryBrowser: 'Try in browser',
    free: 'Free to use',
    noAccount: 'No account required',
    shotAlt:
      'Fixnote: a shared trip note edited by several people, and the assistant finding related notes',
    offline: { title: 'Works offline', text: 'Write and search your notes without internet.' },
    together: { title: 'Edit together', text: 'Share notes and see changes in real time.' },
    encrypted: {
      title: 'End-to-end encrypted',
      text: 'Your synced notes are encrypted before\nleaving your device.',
    },
    refine: {
      title: 'Refine with AI',
      text: 'Rewrite, shorten, or improve text right in your notes.',
    },
    moveIn: {
      title: 'Bring your notes over',
      text: 'Import from Bear, Notion, Obsidian, and more.',
    },
    eyebrow: 'Experience',
    title1: 'Local-first notes.',
    title2: 'Encrypted by default.',
    sub: 'Fast offline notes that sync end-to-end encrypted\nand stay ready as private context for your AI.',
  },

  /** The animated "Your notes, one prompt away." scene (OnePromptAway.astro, scripts/integrations). */
  onePromptAway: {
    sidebar: {
      search: 'Search',
      home: 'Home',
      today: 'Today',
      links: 'Links',
      tidy: 'Tidy up',
      folders: 'Folders',
      work: 'Work',
      projects: 'Projects',
      meetings: 'Meetings',
      personal: 'Personal',
      ideas: 'Ideas',
      reading: 'Reading',
      design: 'Design',
      dev: 'Development',
    },
    noteTitle: 'Market Opportunity',
    breadcrumb: { folder: 'Market research', note: 'Competitive landscape' },
    edited: { before: 'Edited by Sofia · just now', claude: 'Edited by Claude · just now' },
    note: [
      {
        kind: 'p' as const,
        group: 'intro' as const,
        pass: 0 as const,
        text:
          'The market is crowded with tools that record, transcribe, and summarize meetings.\n' +
          'But the real challenge begins afterward: turning conversations into decisions,\n' +
          'clear ownership, and meaningful progress.',
      },
      {
        kind: 'p' as const,
        group: 'intro' as const,
        pass: 0 as const,
        text: 'The opportunity is to move beyond meeting summaries and help teams turn discussions into action.',
      },
      { kind: 'h2' as const, group: 's1' as const, pass: 1 as const, text: 'Key market insights' },
      {
        kind: 'h3' as const,
        group: 's1' as const,
        pass: 1 as const,
        item: 1,
        text: 'Summaries are becoming a standard feature',
      },
      {
        kind: 'desc' as const,
        group: 's1' as const,
        pass: 1 as const,
        item: 1,
        text:
          'Most competitors focus on transcription accuracy, AI summaries, and searchable meeting history.\n' +
          'These features are useful but increasingly difficult to differentiate.',
      },
      {
        kind: 'h3' as const,
        group: 's1' as const,
        pass: 1 as const,
        item: 2,
        text: 'Follow-through remains a major pain point',
      },
      {
        kind: 'desc' as const,
        group: 's1' as const,
        pass: 1 as const,
        item: 2,
        text:
          'Teams often leave meetings with unclear responsibilities, scattered action items,\n' +
          'and decisions that are difficult to track.',
      },
      {
        kind: 'h3' as const,
        group: 's1' as const,
        pass: 1 as const,
        item: 3,
        text: 'Trust influences adoption',
      },
      {
        kind: 'desc' as const,
        group: 's1' as const,
        pass: 1 as const,
        item: 3,
        text: 'Recording consent, data privacy, and control over shared information remain important considerations, particularly for larger teams.',
      },
      {
        kind: 'h2' as const,
        group: 's2' as const,
        pass: 2 as const,
        text: 'Recommended launch experiments',
      },
      {
        kind: 'h3' as const,
        group: 's2' as const,
        pass: 2 as const,
        item: 1,
        text: 'Decision-first summaries',
      },
      {
        kind: 'desc' as const,
        group: 's2' as const,
        pass: 2 as const,
        item: 1,
        text: 'Test recaps organized around decisions and next steps, rather than chronological notes.',
      },
      {
        kind: 'h3' as const,
        group: 's2' as const,
        pass: 2 as const,
        item: 2,
        text: 'Workflow integrations',
      },
      {
        kind: 'desc' as const,
        group: 's2' as const,
        pass: 2 as const,
        item: 2,
        text: 'Test recaps organized around decisions and next steps, rather than chronological notes.',
      },
    ],
    draft: [
      { kind: 'h2' as const, text: 'Key market insights' },
      { kind: 'h3' as const, text: 'Transcription is table stakes' },
      {
        kind: 'desc' as const,
        text: 'Every competitor records and transcribes meetings; accuracy alone no longer sets a product apart.',
      },
      { kind: 'h3' as const, text: 'Users ask for next steps' },
      {
        kind: 'desc' as const,
        text: 'In interviews, people asked for clear action items more often than for better summaries.',
      },
    ],
    chatTitle: 'Market research',
    share: 'Share',
    placeholder: 'Ask App',
    exchanges: [
      {
        prompt: 'Rewrite Key market insights using my AI meeting tools research.',
        reply: "Done! I've rewritten Key market insights in Market Opportunity.",
      },
      {
        prompt: 'Now add launch experiments we could test next.',
        reply: 'Added two launch experiments: decision-first summaries and workflow integrations.',
      },
    ],
  },

  /** The animated "Refine with AI" card in the Experience collage (RefineCard.astro, scripts/refine). */
  refineCard: {
    title: 'Japan trip — April 2027',
    subtitle: 'Tokyo · Hakone · Kyoto · Osaka  ·  Apr 2–14, 12 days',
    diff: [
      { kind: 'same' as const, text: 'Cherry blossom season, so ' },
      { kind: 'del' as const, text: 'everything books' },
      { kind: 'ins' as const, text: 'hotels and trains book' },
      { kind: 'same' as const, text: ' up ' },
      { kind: 'del' as const, text: 'early' },
      { kind: 'ins' as const, text: 'months ahead' },
      { kind: 'same' as const, text: '.' },
    ],
    line2: 'Flights and the first Tokyo nights need to be locked in before December.',
    before: 'Before we go',
    tasks: [
      { text: 'Book flights to Tokyo Haneda', done: true },
      { text: 'Renew passports', done: true },
      { text: 'Get a 14-day JR Pass', done: false, soft: true },
      { text: 'Reserve teamLab Planets tickets for Apr 4', done: false, soft: true },
      { text: 'Order eSIMs for everyone', done: false },
    ],
    menu: {
      prompt: 'Ask AI to edit this text…',
      items: ['Rewrite', 'Shorten', 'Reformat', 'Fix mistakes'],
      more: ['New note from this', 'Delete'],
    },
    panel: {
      accept: 'Accept',
      discard: 'Discard',
      tryAgain: 'Try again',
      esc: 'Esc',
    },
  },

  /** The animated "Tidy up" card (TidyCard.astro, scripts/tidy): demo notes only. */
  tidyCard: {
    place: 'Tidy up',
    title: 'Tidy up',
    history: 'History',
    scan: 'Scan',
    acceptAll: 'Accept all',
    accept: 'Accept',
    compare: 'Compare',
    merge: 'Merge',
    status: {
      s6: '6 suggestions',
      s5: '5 suggestions',
      s3: '3 suggestions',
      s2: '2 suggestions',
      scanning: 'Scanning…',
    },
    sections: {
      folders: 'Folders',
      titles: 'Titles',
      duplicates: 'Duplicates',
    },
    folders: [
      {
        note: 'Call the service center about the washing machine, ticket 48213',
        from: 'No folder',
        fromIcon: 'inbox' as const,
        to: 'Personal',
      },
      {
        note: 'Onboarding idea: show the view picker only after the first note',
        from: 'No folder',
        fromIcon: 'inbox' as const,
        to: 'Ideas',
      },
      {
        note: 'Coworking Wi-Fi password: ask the admin on the second floor',
        from: 'Personal',
        fromIcon: 'folder' as const,
        to: 'Work',
      },
    ],
    titles: [
      {
        before: 'Call the service center about the washing machine, ticket 48213',
        after: 'Call the service center',
      },
      {
        before: 'Coworking Wi-Fi password: ask the admin on the second floor',
        after: 'Coworking Wi-Fi password',
      },
    ],
    duplicate: {
      hint: 'Unique content from the second note will be added to the first',
      a: { title: 'Fixnote 2.0 launch plan', meta: 'Projects · Nov 12 · stays' },
      b: { title: '2.0 launch — tasks', meta: 'No folder · Nov 3 · to trash' },
    },
    menu: {
      search: 'Find folder',
      current: 'Current',
      newFolder: 'New folder…',
      items: [
        { label: 'No folder', icon: 'inbox' as const, hint: true },
        { label: 'Work' },
        { label: 'Projects', indent: true },
        { label: 'Meetings', indent: true },
        { label: 'Personal', ai: true },
        { label: 'Ideas' },
        { label: 'Reading' },
        { label: 'Links' },
      ],
    },
  },

  /** The animated app under the hero (HeroApp.astro, scripts/hero): demo notes only. */
  heroApp: {
    people: { alex: 'Alex', sofia: 'Sofia', ben: 'Ben' },
    sidebar: {
      search: 'Search',
      home: 'Home',
      today: 'Today',
      links: 'Links',
      tidy: 'Tidy up',
      folders: 'Folders',
      work: 'Work',
      projects: 'Projects',
      meetings: 'Meetings',
      personal: 'Personal',
      ideas: 'Ideas',
      travel: 'Travel',
      trip: 'Iceland 2027',
      weekend: 'Lisbon weekend',
    },
    shared: 'Shared note',
    edited: [
      'Edited by Alex · 2 min ago',
      'Edited by Sofia · just now',
      'Edited by Sofia and Ben · just now',
      'Edited by Sofia, Ben, Alex · just now',
    ],
    title: 'Iceland trip — September 2027',
    subtitle: 'Reykjavík · South Coast · Sep 6–12 · 7 days',
    lead: 'A week together in Iceland. ',
    intro: 'Keep the route flexible and leave room for weather changes.',
    introTo: 'Keep the route flexible and choose stays with flexible cancellation.',
    before: 'Before we go',
    tasks: [
      'Book flights to Keflavík',
      'Check passport expiry dates',
      'Compare rental cars',
      'Reserve the first night in Reykjavík',
      'Download offline maps',
    ],
    route: 'Route',
    stops: [
      {
        place: 'Reykjavík',
        text: 'arrival and an easy first evening.',
        find: '',
        to: '',
        append: '',
      },
      {
        place: 'Golden Circle',
        text: 'one full day.',
        find: 'one full day',
        to: 'one relaxed day with time for stops',
        append: '',
      },
      {
        place: 'Vík',
        text: '3 nights as our South Coast base.',
        find: '3 nights',
        to: '2 nights',
        append: ' Leave time for the coast and keep the second afternoon flexible.',
      },
      {
        place: 'Reykjavík',
        text: 'final night before the flight.',
        find: 'flight.',
        to: 'flight, close to the airport bus stop. Keep the last evening free.',
        append: '',
      },
    ],
    footer: { before: 'Budget and bookings live in ', link: 'Iceland trip budget', after: '.' },
    weather: {
      heading: 'Weather backup',
      text: 'Keep one day flexible so we can adjust the route if the weather changes. Save an indoor option for a rainy afternoon in Reykjavík.',
      find: 'an indoor option',
      to: 'a museum or café',
    },
    packing: {
      heading: 'Shared packing',
      text: 'Bring waterproof layers and a spare charging cable. We can share one camera tripod and keep the packing list in this note.',
    },
    booking: {
      heading: 'Booking details',
      text: 'Save confirmation numbers and pickup instructions here so everyone can find them.',
    },
    checklist: {
      title: 'Driving checklist',
      source: 'Source:',
      insert: ' and save the booking number',
    },
    assistant: {
      title: 'Assistant',
      placeholder: 'Ask, or ask me to do something…',
      q1: 'Find my saved notes about stays near Vík and driving in Iceland.',
      q2: 'Turn the driving note into a short checklist and add it below the route.',
      searching: 'Looking through your notes…',
      found: 'Found 3 relevant notes',
      p1: 'I found three saved notes for this trip: stays near Vík, a driving checklist, and your shared budget.',
      p2: 'The stays note includes flexible-booking options. The driving checklist covers pickup, offline maps, and checks before each driving day.',
      preparing: 'Preparing a checklist…',
      ready: 'Checklist ready',
      intro: 'Here’s a short checklist based on Iceland driving checklist:',
      items: [
        'Confirm the rental pickup details.',
        'Download offline maps.',
        'Check road and weather conditions before each driving day.',
      ],
      add: 'Add to note',
      added: 'Added',
      sources: [
        { title: 'South Coast stays', meta: 'Travel · Jun 2026' },
        { title: 'Iceland driving checklist', meta: 'Travel · Aug 2026' },
        { title: 'Iceland trip budget', meta: 'Travel · Sep 2026' },
      ],
    },
  },

  landing: {
    faq: {
      eyebrow: 'FAQ',
      title1: 'Everything you',
      title2: 'need to know',
      title3: 'before\ngetting started.',
      contact: 'Contact us',
      items: [
        {
          q: 'Is Fixnote really free?',
          a: 'Yes. Everything that runs on your device is free, with no time limit and no account required — including notes, search, offline dictation, and the local MCP server for Claude Desktop, Cursor, and Codex. Pro adds encrypted sync, collaboration, Fixnote AI, and remote MCP for ChatGPT and claude.ai.',
        },
        {
          q: 'Do I need Pro to connect my notes over MCP?',
          a: 'Local MCP (Claude Desktop, Cursor, Codex, and other desktop clients) is free and runs on your computer with no account. Remote MCP (ChatGPT, claude.ai, and web AI apps via mcp.fixnote.space) is part of Pro.',
        },
        {
          q: 'Can I use Fixnote without the internet?',
          a: 'Yes. Write, search, and organize your notes on your device without a connection. Sync and cloud features need the internet.',
        },
        {
          q: 'Who can read my notes?',
          a: "Your synced notes are encrypted on your device, and Fixnote's servers can't read them. If you use cloud AI, the information needed for your request is sent to your chosen provider.",
        },
        {
          q: 'Can I import my existing notes?',
          a: 'Yes. Import from Bear, Notion, Obsidian, or a Markdown folder. Apple Notes import is available on macOS. You can export your notes to Markdown at any time.',
        },
        {
          q: 'What happens if I cancel Pro?',
          a: 'Your notes stay on your devices. You keep Pro until the end of your paid period, then return to Free. Cloud features are paused until you renew.',
        },
        {
          q: 'What happens if Fixnote’s servers go down or I delete my account?',
          a: 'Your notes stay on your device in a local SQLite database along with your attachments. The desktop app, search, local AI (ONNX or Ollama), local MCP server (fixnote-mcp), and Markdown export keep working without an account and without our servers. Only cloud sync and remote features stop.',
        },
        {
          q: 'Which devices does Fixnote support?',
          a: 'Fixnote is available for Windows, macOS, and in your browser. You can also use the web app on your phone.',
        },
      ],
    },
    closing: {
      title: 'Turn scattered thoughts\ninto something useful.',
    },
    footer: {
      question: 'A question about Fixnote?',
      write: 'Write to',
      contact: 'Contact us',
    },
    tidy: {
      eyebrow: 'Tidy up',
      title1: 'Save now.',
      title2: 'Sort later.',
      lead: 'Don’t worry about organizing every note.\nFixnote helps you tidy things up when you need it.',
      items: [
        {
          title: 'Smarter folders',
          text: 'Get suggestions for where your notes belong.',
        },
        {
          title: 'Duplicate cleanup',
          text: 'Find similar notes and decide what to keep.',
        },
        {
          title: 'Better titles',
          text: 'Turn unclear titles into something meaningful.',
        },
      ],
      link: 'Explore Tidy up',
      alt: 'Tidy up in Fixnote: suggested folders, titles and duplicates, each with Accept',
    },
    integrations: {
      eyebrow: 'MCP & AI memory',
      title: 'Your notes, one prompt away.',
      lead: 'Connect Fixnote as private memory for ChatGPT, Claude, Cursor, and Codex over MCP.\nSearch, create, and update notes right from the AI tools you already use.',
      tools: 'Supported tools',
      mcp: {
        title: 'Powered by MCP',
        text: 'Connect compatible AI tools to your notes without copying information between apps.',
        link: 'How MCP works',
      },
      control: {
        title: 'You’re in control',
        text: 'Choose which notes connected tools can access and what they’re allowed to do.',
        link: 'How permissions work',
      },
      alt: 'Fixnote encrypted notes connected to Claude, Cursor, and ChatGPT over MCP',
    },
    recall: {
      title1: 'Remember the idea.',
      title2: 'Not the exact words.',
      lead: 'Search by meaning, across languages, and inside images, PDFs, and documents.\nNo exact wording required.',
      meaning: {
        title: 'Search by meaning',
        text: 'Find notes without remembering the exact words.',
        link: 'Explore semantic search',
      },
      languages: {
        title: 'Across languages',
        text: 'Search across English, Spanish, and Russian notes.',
        link: 'Explore multilingual search',
      },
      images: {
        title: 'Text in images & PDFs',
        text: 'Find notes by words inside screenshots, multi-page PDFs, Word docs, and spreadsheets.',
        link: 'Explore image search',
      },
      keys: {
        title: 'Search in a keystroke',
        text: 'Search your notes with a quick keyboard shortcut.',
        link: 'Explore keyboard shortcuts',
      },
      voice: {
        title: 'Search voice notes',
        text: 'Find ideas you recorded, even if you never typed them.',
        link: 'Explore voice notes',
      },
      /** What the animated cards show (Recall.astro, views/home/recall): demo notes only. */
      demo: {
        search: 'Search',
        esc: 'Esc',
        notes: 'Notes',
        meaning: {
          query: 'feedback',
          similar: 'Similar in meaning',
          // [word] is highlighted as a match.
          hits: [
            {
              title: 'Design [feedback]',
              text: 'Notes from the team. Reviewed the latest screens',
            },
            { title: 'November 12', text: 'Collected [feedback] on the new homepage layout' },
          ],
          related: [
            {
              title: 'Design review',
              text: 'Discussed the latest interface updates. The team suggested simplifying the navigation.',
            },
            {
              title: 'Product improvements',
              text: 'Users find the onboarding confusing. Consider reducing the number of steps.',
            },
            {
              title: 'Meeting notes',
              text: 'Reviewed the prototype together. Agreed to improve readability and adjust the layout.',
            },
          ],
        },
        voice: [
          {
            phrase: 'launch timeline',
            notes: [
              'Launch planning call',
              'Product launch brainstorm',
              'Marketing timeline',
              'Release checklist discussion',
              'Launch retrospective',
            ],
          },
          {
            phrase: 'website feedback',
            notes: [
              'Homepage review',
              'Website feedback session',
              'Navigation improvements',
              'Landing page discussion',
              'Design team catch-up',
            ],
          },
          {
            phrase: 'next sprint priorities',
            notes: [
              'Sprint planning call',
              'Next sprint priorities',
              'Backlog review',
              'Engineering team sync',
              'Product roadmap discussion',
            ],
          },
        ],
        images: {
          query: 'morning',
          hits: [
            { title: 'App design ideas', text: 'Screenshot attached' },
            { title: 'Weekend photos', text: 'Photo attached' },
            { title: 'Wallet app', text: 'Screenshot attached' },
          ],
        },
        languages: {
          query: 'travel plans',
          home: 'Home',
          travel: 'Travel',
          list: [
            { title: 'Reading list', text: 'Books and essays to read over the next few weeks.' },
            {
              title: 'Desk setup ideas',
              text: 'Find a desk lamp, tidy up the cables, and add a bookshelf.',
            },
            {
              title: 'Receta de pasta',
              text: 'Tomates, albahaca y una salsa sencilla para la cena.',
            },
            {
              title: 'Website feedback',
              text: 'Simplify the navigation and make the main action easier to find.',
            },
          ],
          hits: [
            {
              title: 'Weekend in Copenhagen',
              text: 'Train tickets, hotel check-in, and places to visit on Saturday.',
            },
            {
              title: 'Viaje a Barcelona',
              text: 'Reservar el hotel, guardar los billetes y preparar el itinerario.',
            },
          ],
          // The open note: the first list note before the search, the second hit after it.
          before: [
            {
              heading: 'Next up',
              text: 'Start with a short novel and finish the essay collection.',
            },
            {
              heading: 'Recommendations',
              text: 'Ask friends for a book they would happily read again.',
            },
          ],
          after: [
            {
              heading: 'Antes de salir',
              text: 'Confirmar la reserva del hotel y guardar los billetes en el móvil.',
            },
            {
              heading: 'Durante el viaje',
              text: 'Visitar el barrio Gótico y dejar tiempo para pasear.',
            },
          ],
        },
        keys: {
          query: 'project ideas',
          key: 'command',
          hits: [
            {
              title: 'Landing page ideas',
              text: 'A simpler hero, clearer benefits, and a short product demo.',
            },
            {
              title: 'Onboarding improvements',
              text: 'Reduce setup steps and help new users reach their first note.',
            },
            {
              title: 'Weekend photography',
              text: 'Try a small photo series about light, texture, and everyday objects.',
            },
          ],
        },
      },
    },
    privacy: {
      eyebrow: 'Privacy & control',
      title1: 'Decide where your notes live,',
      title2: 'what gets shared, and how AI works',
      title3: 'with your information.',
      toggle: {
        title: 'Only on this device',
        text: 'Cloud service can be enabled separately.',
        activeText: 'Your notes stay here. No cloud sync or sharing.',
      },
      provider: {
        title: 'Choose your provider',
        text: 'Fixnote AI, your own key, or Ollama',
        activeTitle: 'Run AI locally',
        activeText: 'Use Ollama to keep AI processing on your device.',
      },
      local: {
        title: 'Keep it local',
        text: 'Keep your notes on your device without cloud sync or an account.',
        link: 'Explore local-only mode',
      },
      terms: {
        title: 'AI on your terms',
        text: 'Use Fixnote AI, bring your own API key, or run AI locally with Ollama.',
        link: 'Compare AI options',
      },
      synced: {
        title: 'Private, even when synced',
        text: 'Your notes are encrypted before syncing.\nNot even Fixnote can read them.',
        link: 'How encryption works',
      },
    },
    voice: {
      title1: 'Taking notes should feel\nas natural as having a thought.',
      title2: 'Just write it down or say it out loud.',
      eyebrow: 'Voice capture',
      title: 'Just say it. Save it.',
      text: 'Speak your thoughts. Fixnote turns them into searchable notes.',
      link: 'Explore voice notes',
    },
    plans: {
      eyebrow: 'Pricing',
      title1: 'Start free.',
      title2: 'Upgrade when you need more.',
      lead: 'Everything you need for everyday notes is free.\nUpgrade to Pro for encrypted sync, collaboration, and cloud-powered features.',
      monthly: 'Monthly',
      annually: 'Annually',
      free: {
        name: 'Free',
        price: '$0',
        note: 'Free forever',
        noAccount: 'No account required.',
        items: [
          'Unlimited notes',
          'Offline access',
          'Smart search',
          'Voice dictation',
          'Import and export',
        ],
        button: 'Download Fixnote',
      },
      pro: {
        name: 'Pro',
        month: '$7 / month',
        year: '$60 / year',
        perYear: '$60 yearly',
        perMonth: '$5 a month',
        cancel: 'Cancel anytime',
        items: [
          'Everything in Free',
          'Encrypted sync',
          'Fixnote AI',
          'Shared notes and folders',
          'Integrations',
          '20 GB encrypted storage',
        ],
        button: 'Upgrade to Pro',
      },
    },
  },

  tiles: [
    {
      id: 'ai',
      eyebrow: 'Fixnote AI',
      title: 'Ask your notes.\nGet an answer.',
      text: 'The assistant searches by meaning in three languages and answers with links to your notes. Only your question and the notes it needs go to the model.',
      alt: 'The Fixnote assistant in dark mode answering a question about a vacation with links to two notes',
    },
    {
      id: 'calls',
      eyebrow: 'Calls',
      title: 'Call summaries.\nRight on your computer.',
      text: 'Your mic and your computer’s sound are transcribed on the device during the call. The note keeps a summary, decisions and tasks.',
      alt: 'A call note with Summary, Decisions and Tasks and a folded transcript',
    },
    {
      id: 'daily',
      eyebrow: 'Daily note',
      title: 'Today’s tasks.\nRepeats show up on their own.',
      text: 'Ctrl+D opens the daily note. A task with a repeat rule, like “every Sunday”, appears on the right day by itself.',
      alt: 'A daily note with tasks, two of them repeating weekly and monthly',
    },
    {
      id: 'search',
      eyebrow: 'Search',
      title: 'Any language.\nAny keyboard layout.',
      text: '“телеграм” finds “Telegram”, “розыгрыш” finds “giveaway”. Search opens from anywhere with Ctrl+K or ⌘K.',
      alt: 'Fixnote search with the matching notes and the word highlighted',
    },
  ],

  features: {
    headline: 'Type it, say it, forward it.\nIt all becomes a note.',
    now: 'Now showing',
    show: 'Show',
    items: [
      {
        id: 'voice',
        title: 'Voice',
        text: 'Dictation is recognized on your computer as you speak. The recording goes nowhere.',
        alt: 'A new voice note being recorded, the text appearing as you speak',
      },
      {
        id: 'telegram',
        title: 'Telegram',
        text: 'Forward text, a voice message or a photo to the bot. Only your app can read them.',
        alt: 'Fixnote settings, Integrations, with the Telegram bot connection',
      },
      {
        id: 'tidy',
        title: 'Tidy up',
        text: 'Suggests titles and folders and finds duplicates. Nothing changes without your OK.',
        alt: 'Tidy up in Fixnote with suggestions to accept or dismiss',
      },
      {
        id: 'folders',
        title: 'Folders',
        text: 'Folders inside folders, filters by type and period, cards or a list.',
        alt: 'The Travel folder with two notes',
      },
    ],
  },

  reasons: {
    headline: 'A few more reasons\nto keep your notes here.',
    label: 'Why Fixnote',
    items: [
      {
        id: 'models',
        title: 'Fixnote AI, your own key\nor Ollama.',
        alt: 'AI settings: Fixnote AI, your own key or Ollama on your computer',
      },
      {
        id: 'import',
        title: 'Move in from Notion,\nBear and Obsidian.',
        alt: 'Fixnote settings, Data, with import and export',
      },
      {
        id: 'offline',
        title: 'Works offline\nand without an account.',
        alt: 'Fixnote settings, Advanced, with the models that run on the device',
      },
      {
        id: 'dark',
        title: 'Light and dark.\nJust like your system.',
        alt: 'The Fixnote home screen in dark mode',
      },
      {
        id: 'languages',
        title: 'English, Spanish\nand Russian.',
        alt: 'Fixnote general settings: language and theme',
      },
    ],
    privacy: {
      title: 'All of it encrypted\nwith a key that only\nyou have.',
      link: 'How we protect your notes',
    },
    prev: 'Previous',
    next: 'Next',
  },

  tools: {
    headline: 'Everything notes need.\nIn one app.',
    compare: 'Compare with other apps',
    label: 'Fixnote tools',
    items: [
      {
        id: 'checklists',
        title: 'Checklists',
        text: 'Tasks right in the text. The card shows how many are done.',
        caption: 'A counter on the card',
      },
      {
        id: 'tables',
        title: 'Tables',
        text: 'A budget, a shopping list, a schedule: rows and columns in a note.',
        caption: 'Markdown tables',
      },
      {
        id: 'daily',
        title: 'Daily note',
        text: 'Today’s tasks and notes in one place.',
        caption: 'Ctrl+D',
      },
      {
        id: 'calls',
        title: 'Call summary',
        text: 'Summary, decisions, tasks and the transcript folded away.',
        caption: 'Windows and macOS 14.2+',
      },
      {
        id: 'folders',
        title: 'Folders',
        text: 'Nested folders, filters and sorting.',
        caption: 'Cards or a list',
      },
      {
        id: 'search',
        title: 'Search',
        text: 'By words, by meaning and by the text in images.',
        caption: 'Ctrl+K',
      },
      {
        id: 'dark',
        title: 'Dark mode',
        text: 'Follows your system or switches by hand.',
        caption: 'Like your system',
      },
    ],
  },

  blogTeaser: {
    headline: 'From the blog.',
    all: 'All articles',
    label: 'Articles',
    minutes: 'min read',
  },

  compare: {
    headline: 'Which notes app\nis right for you?',
    lead: 'Fixnote next to Notion, Obsidian, Evernote, Apple Notes and Joplin: what each one does and what it costs.',
    more: 'Best AI note-taking apps in 2026',
    included: 'Included',
    limited: 'Limited',
    missing: 'Not offered',
    swipe: 'Swipe to see every app',
    free: 'Free',
    perMonth: 'from {price}/mo',
    rows: {
      free: { label: 'Free with unlimited notes', note: 'No time limit' },
      noAccount: { label: 'Works without an account', note: '' },
      windows: { label: 'Windows app', note: '' },
      web: { label: 'Works in a browser', note: '' },
      e2ee: { label: 'End-to-end encrypted sync', note: 'The server keeps only ciphertext' },
      assistant: { label: 'Assistant answers from your notes', note: 'Ask in your own words' },
      ownModel: { label: 'Your own AI key or a local model', note: 'No plugins needed' },
      dictation: { label: 'Dictation on the device', note: 'Your voice stays offline' },
      calls: { label: 'Call summaries', note: 'Decisions and tasks after a call' },
      telegram: { label: 'Notes from Telegram', note: '' },
      mcp: { label: 'Notes in Claude and Cursor over MCP', note: '' },
    },
    footnote:
      'Based on each vendor’s own site and help pages as of October 2026. A check means the app has the feature on at least one plan (Notion AI and AI Meeting Notes come with Notion Business). Price of the cheapest paid plan, billed monthly. Names and icons belong to their owners.',
    detailed: 'Detailed comparisons',
    vsLink: 'Fixnote vs {name}',
  },

  pricing: {
    headline: 'Try Pro.',
    lead: '7 days free, no card needed. Then $7 a month or $60 a year.',
    name: 'Fixnote Pro',
    kind: 'Subscription',
    price: '$7',
    year: '$60 a year',
    period: 'a month. Cancel any time.',
    button: 'Try it',
    free: 'Only need your device? Free costs nothing and never runs out.',
    freeLink: 'Download',
    includedTitle: 'What’s in Pro.',
    included: [
      { id: 'sync', title: 'Sync', text: 'Your notes on all your devices, encrypted.' },
      {
        id: 'ai',
        title: 'Fixnote AI',
        text: 'The assistant without your own key, with a monthly allowance.',
      },
      { id: 'shared', title: 'Shared notes', text: 'Notes and folders with people, by email.' },
      { id: 'links', title: 'Links', text: 'A link to a note that our server can’t read.' },
      {
        id: 'telegram',
        title: 'Telegram bot',
        text: 'Whatever you forward to the bot becomes a note.',
      },
      {
        id: 'files',
        title: '20 GB of files',
        text: 'Images and files on the server, encrypted too.',
      },
    ],
  },

  steps: {
    headline: 'Up and running in a minute.',
    items: [
      {
        title: 'Download',
        text: 'The installer for Windows or macOS. Or open the web version in your browser.',
      },
      {
        title: 'Write',
        text: 'Your first note needs no sign-up. Sign in to use Web Clipper or Pro.',
      },
      {
        title: 'Find',
        text: 'Ctrl+K finds a note by any word, and the assistant answers questions about what you wrote.',
      },
    ],
    all: 'All installers',
  },

  download: {
    windows: { name: 'Windows', detail: 'Windows 10 and 11, 64-bit', button: 'Download .exe' },
    macArm: {
      name: 'macOS · Apple Silicon',
      detail: 'Macs with M1 and later',
      button: 'Download .dmg',
    },
    macIntel: {
      name: 'macOS · Intel',
      detail: 'Macs with Intel processors',
      button: 'Download .dmg',
    },
    web: { name: 'Web', detail: 'Chrome, Edge, Safari, Firefox', button: 'Open' },
    macNoteTitle: 'First launch on a Mac',
    macNote:
      'Until the app is notarized by Apple, macOS may say it is damaged. Drag Fixnote to Applications and run this once in Terminal:',
    windowsNoteTitle: 'First launch on Windows',
    windowsNote:
      'Windows may show a SmartScreen warning: click “More info” and then “Run anyway”. A signed installer is coming later.',
  },

  faqPage: {
    eyebrow: 'FAQ',
    headline: 'Questions we get before installing.',
    lead: 'Short answers to what people ask most, and the page that explains each one in full.',
  },
  faq: {
    headline: 'Questions? Answers.',
    more: 'Still have a question? Write to us at',
    items: [
      {
        q: 'Do I need an account?',
        a: 'No. Fixnote works on your device without signing up and without internet. Sign in to use the free Web Clipper. Pro adds sync between devices, Fixnote AI, shared notes and links.',
      },
      {
        q: 'Who can read my notes?',
        a: 'Only you. Notes are encrypted on your device with a key that stays with you: in your system keychain and in your 12-word recovery phrase. The server stores only ciphertext.',
      },
      {
        q: 'What does the assistant see?',
        a: 'Only your question, your folder names and the notes the assistant found or opened to answer it, never your whole library. In the desktop app you can use Ollama, and then nothing goes online.',
      },
      {
        q: 'How much does Fixnote cost?',
        a: 'Everything that runs on your device is free, with no time limit. Pro is $7 a month or $60 a year, and you can try it for 7 days without a card.',
      },
      {
        q: 'What happens to my notes when Pro ends?',
        a: 'They stay on your devices. Sync only downloads changes, and the rest of what goes through the server is off until you renew.',
      },
      {
        q: 'What happens if Fixnote’s servers go down or I delete my account?',
        a: 'Your notes stay on your device in a local SQLite database along with your attachments. The desktop app, search, local AI (ONNX or Ollama), local MCP server (fixnote-mcp), and Markdown export keep working without an account and without our servers. Only cloud sync and remote features stop.',
      },
      {
        q: 'What if I lose my 12-word phrase?',
        a: 'Devices where you are already signed in keep your notes, and from there you can add a new device without the phrase. If you lose both the phrase and every device, no one can recover the notes, including us.',
      },
      {
        q: 'Can I move my notes from Notion, Bear or Obsidian?',
        a: 'Yes. Import understands a Markdown folder (Obsidian too), a Bear backup and a Notion export, and keeps folders, dates and images. On a Mac you can bring in Apple Notes too. You can export everything back to Markdown at any time.',
      },
      {
        q: 'Which languages does Fixnote support?',
        a: 'The app is in English, Spanish and Russian. Search and the assistant understand notes that mix these languages, including transliteration and slang.',
      },
    ],
  },

  media: {
    play: 'Play video',
    pause: 'Pause video',
  },

  cta: {
    title: 'Try Fixnote',
    text: 'Free, no account needed: Windows, macOS and the web.',
    download: 'Download',
    open: 'Open in the browser',
  },

  notes: [
    'Search runs on your device. With Fixnote AI, the question and the passages found pass through our server to the model provider and are not stored. With your own key, requests go straight to the service you chose; with Ollama they stay on your computer.',
    'Free works without an account and has no time limit, including local MCP on your computer. An account is needed for Pro: encrypted sync, Fixnote AI, shared notes, links, remote MCP (ChatGPT, claude.ai), the Telegram bot, and files on the server.',
    'Call summaries are in the app for Windows and for macOS 14.2 and later. No audio is kept.',
    'The Pro trial starts in the app after you sign in. No card needed; when the week ends, the account goes back to Free unless you subscribe.',
  ],

  consent: {
    title: 'Cookies and analytics',
    stats: 'Statistics only',
    text: 'Allow PostHog EU to measure views, time and clicks? With site statistics on, a one-time code in the link can connect your visit to an app session only if you also agree in the app. “Allow all” adds cookies from Google Analytics and the X pixel.',
    more: 'How it works',
    accept: 'Allow all',
    decline: 'No thanks',
    settings: 'Cookies',
  },

  footer: {
    notes: 'Footnotes',
    breadcrumbs: 'Breadcrumbs',
    directory: 'Site directory',
    explore: 'Explore',
    product: 'Fixnote',
    download: 'Download',
    allPosts: 'All articles',
    support: 'Help',
    webApp: 'Web app',
    rss: 'RSS',
    privacy: 'Privacy',
    terms: 'Terms',
    email: 'Write to us',
    help: 'A question about Fixnote? Write to ',
    rights: 'All rights reserved.',
    compare: 'Comparisons',
    guide: 'Best note-taking apps',
  },

  featuresIndex: {
    eyebrow: 'Features',
    headline: 'Everything Fixnote does',
    lead: 'Each feature has its own page: how it works, what reaches the server, and when another app is the better fit.',
    groups: {
      ai: 'Assistant and AI',
      capture: 'Capture and import',
      find: 'Search',
      organize: 'Organize',
      together: 'Sync and sharing',
      privacy: 'Privacy',
    },
    plan: { free: 'Free', pro: 'Pro', both: 'Free and Pro' },
  },

  featurePage: {
    problem: 'The problem',
    privacy: 'Privacy notes',
    privacyLink: 'Read the privacy policy',
    faq: 'Questions',
    related: 'More features',
    all: 'All features',
    plan: 'Plan',
  },

  vsPage: {
    eyebrow: 'Comparison',
    differ: 'Where they differ',
    feature: 'Feature',
    choose: 'How to choose',
    why: 'Why choose Fixnote',
    still: 'When {name} still makes sense',
    verdict: 'Verdict',
    faq: 'Questions',
    more: 'More comparisons',
    matrix: 'Every app side by side on the home page',
  },

  securityPage: {
    eyebrow: 'Security',
    headline: [
      'Your notes are',
      '\n',
      'readable only by',
      { text: 'you', tone: 'green' },
    ] satisfies Part[],
    lead: 'Fixnote is built so that you don’t have to trust us: encryption happens on your device, and the server stores only what it cannot read.',
    sections: [
      {
        title: 'Encrypted on your device',
        text: 'When you create an account, Fixnote generates a random key and shows it to you as 12 words. Every note is encrypted on the device (XChaCha20-Poly1305) with a fresh key, wrapped with your account key. The ciphertext is bound to its note, so the server cannot swap one note for another.',
      },
      {
        title: 'What the server stores',
        text: 'Encrypted notes, folders and attachments, what sync needs to line devices up (version numbers, created and edited dates, which note is a daily note), and your email address for sign-in codes. Note text, folder names and images are never on the server in readable form.',
      },
      {
        title: 'What the assistant sees',
        text: 'Searching your notes happens on your device. Only the question and the unmasked passages the assistant found or opened are sent to the language model. Choose Fixnote AI (passed to the model provider without storing notes), your own API key (sent straight to OpenAI, OpenRouter, Groq or DeepSeek), or run fully on your device with the built-in local ONNX LLM or Ollama — in that mode, nothing leaves your computer.',
      },
      {
        title: 'MCP for AI agents (Local and Remote)',
        text: 'Local MCP (Free, for Claude Desktop, Claude Code, Cursor and Codex) runs on your computer against your local database and never touches our servers. Remote MCP (Pro, mcp.fixnote.space for ChatGPT and claude.ai) holds no encryption keys and stores no note content: it relays requests in memory to an open Fixnote desktop or web app, where your device decrypts the notes and enforces your folder scope. Whatever scoped text you allow an external AI client to read is then processed by that client’s model under its own terms.',
      },
      {
        title: 'Protected Fragments',
        text: 'Sensitive lines inside a note — such as API keys, passwords or client IDs — can be marked as Protected Fragments. They are encrypted separately and replaced with a placeholder before search indexing, built-in AI, Local or Remote MCP, exports and shared links.',
      },
      {
        title: 'Voice and Telegram',
        text: 'Speech is recognized by a Whisper model right on your device. The Telegram bot never stores messages in readable form: it seals them with your public key at once, and only your app can open them.',
      },
      {
        title: 'A new device without typing the phrase',
        text: 'You can add a new device from one where you are already signed in: both screens show the same six-digit code, and the key goes only to the new device, encrypted.',
      },
      {
        title: 'Links to notes',
        text: 'When you share a note, the copy is encrypted with a key that lives only in the part of the link after “#”. Browsers never send that part to a server, so the server stores a copy it cannot read. You can turn the link off at any time.',
      },
      {
        title: 'Fully local',
        text: 'Fixnote works without an account and without internet. The desktop app has an Only on this device mode: it turns off sync, Telegram and links, and the assistant works only through Ollama.',
      },
      {
        title: 'If our servers go down or you leave',
        text: 'Your access to your notes never depends on our servers or an active account. On desktop, notes and attachments live in your local SQLite database and blobs folder, and your encryption keys stay with you. If our servers are unreachable or you delete your account, you can still open, search, and edit your notes locally, connect any MCP client via the local MCP server (fixnote-mcp), use local AI (ONNX or Ollama) or your own API key without vendor lock-in, and export everything to plain Markdown files at any time.',
      },
    ],
    stored: 'What the server stores for a note',
  },

  downloadPage: {
    eyebrow: 'Download',
    headline: ['Fixnote for', { text: 'your', tone: 'brand' }, 'devices'] satisfies Part[],
    lead: 'Pick the installer for your system or open the web version. Once you sign in, notes sync between all your devices.',
    windows: 'What Fixnote does on Windows',
    pickTitle: 'Which installer to pick',
    pick: 'On a Mac with an Apple chip, take the Apple silicon build; the Intel build is for older Macs and runs on Apple chips only through Rosetta, which is slower. On Windows, one .exe serves both 10 and 11. If you just want to read your notes on someone else’s computer, open the web version and sign in: nothing to install.',
    afterTitle: 'What you get once it is installed',
    after: [
      'One app for writing and finding notes, not another browser tab. A keyboard shortcut opens Fixnote over any window, search keeps working without internet, and your notes stay in a local database on your computer that exports to Markdown anytime.',
      'The free version has no time limit and needs no account: install it and write. Pro adds sync between your devices, Fixnote AI and shared notes, and the 7-day trial starts without a card.',
      'The desktop app updates itself, and the web version is always the latest build.',
    ],
    bringTitle: 'Bring your notes with you',
    bring:
      'Import reads a Markdown folder (an Obsidian vault included), a Bear backup and a Notion export, and keeps folders, dates and images; on a Mac it takes Apple Notes too. Everything can go back out to Markdown whenever you want.',
    bringMore: 'How import and export work',
    requirementsTitle: 'System requirements',
    requirements: [
      'Windows 10 or 11 (64-bit); WebView2 installs automatically',
      'macOS 11 Big Sur or later',
      'For dictation: about 80 MB for the speech model',
      'For search by meaning: about 120 MB for the language model',
    ],
  },

  blogPage: {
    more: 'More articles',
    eyebrow: 'Blog',
    headline: ['Notes', { text: 'about notes', tone: 'brand' }] satisfies Part[],
    lead: 'How to write thoughts down so you can find them later, and how Fixnote works inside.',
    read: 'Read',
    minutes: 'min',
    back: 'All articles',
    published: 'Published',
    updated: 'Updated',
    author: 'Author',
    authorPosts: 'Articles',
    empty: 'Articles are coming soon.',
    otherLanguages: 'This article in other languages',
  },

  privacyPage: {
    eyebrow: 'Privacy',
    title: 'Privacy policy',
    updated: 'Updated December 26, 2026',
    lead: 'Fixnote encrypts your notes before syncing them. We do not sell your data or show ads. This policy explains what each feature sends, who processes it and how to delete it.',
    sections: [
      {
        title: 'Without an account',
        text: [
          'Fixnote works without an account. Your notes, attachments and settings then stay on your device only. In Only on this device mode the desktop app sends nothing to our server.',
        ],
      },
      {
        title: 'Account',
        text: [
          "Signing in needs an email address, where we send a code. We store the address, your account's public key (so people can send you invitations and Telegram messages) and session data that keeps you signed in.",
        ],
      },
      {
        title: 'Notes and sync',
        text: [
          'Notes, folders and attachments are encrypted on your device with a key only you have. The server stores them encrypted, along with sync data: version numbers, creation and edit dates and whether a note is a daily note. We cannot read the contents.',
        ],
      },
      {
        title: 'Shared notes and folders',
        text: [
          "When you invite someone, we store their email address, role and invitation date. Members see each other's addresses. Note text, folder names and the images and files in shared notes are encrypted with a key only the members have. Edits made together also pass through the server encrypted.",
        ],
      },
      {
        title: 'Note links',
        text: [
          'A linked copy of a note is encrypted with a key kept in the part of the link after “#”. Browsers do not send that part to the server, so we store a copy we cannot read. You can turn a link off at any time.',
        ],
      },
      {
        title: 'Assistant',
        text: [
          'Search across your notes runs on your device. When you ask Fixnote AI, your question and the matching note excerpts pass through our server to a language model provider to get the answer. We do not store or log what is in these requests.',
          'With your own key, requests go straight to the service you chose and follow its terms. With Ollama everything stays on your computer.',
        ],
      },
      {
        title: 'AI apps (remote access)',
        text: [
          'If you connect an AI app such as ChatGPT or Claude to Fixnote, its requests come to our server mcp.fixnote.space and are passed to your device where Fixnote is open. The device decrypts the notes and answers, and the answer with the notes it needs passes through our server to that app. Requests and answers only pass through memory: we do not store or log them. The server has no keys to your notes. When you approve the connection in the Fixnote app, the server keeps the address back to the AI app for at most two minutes, until the connect page in your browser picks it up.',
          'We keep only what is needed to run it: which apps you connected, when they last asked, which access you revoked, and the ids of the folders and notes you let them see. You can revoke access in Settings → Integrations. What the AI app receives is then handled under its provider’s own rules.',
        ],
      },
      {
        title: 'Voice',
        text: ['Speech is recognized on your device. The recording is not sent anywhere.'],
      },
      {
        title: 'Telegram',
        text: [
          'If you connect the bot, messages reach us from Telegram and are sealed with your public key right away. We keep them sealed until your app picks them up, and we keep the link between your account and the chat. Telegram itself handles messages under its own terms.',
        ],
      },
      {
        id: 'web-clipper',
        title: 'Fixnote Web Clipper',
        text: [
          'When you open Fixnote Web Clipper, it reads the active tab locally to show a preview. Saving a Note sends the title and URL with the selected passage. If nothing is selected, the clip can include the available text, description, formatting, links, author, date, site name, capture time and media. Link sends the address and, when available, the title. The keyboard shortcut and context menu save directly. The separate image command saves the image URL. Private pages and URLs can contain sensitive information.',
          'When you save a note with media, the extension may request images, audio and video from the sites that host them. These sites see the requests and your IP address. The extension omits cookies and the Referer header from these requests. It encrypts attachments in your browser before sending them to Fixnote. If a file is unavailable, the note may keep a link.',
          'On X (including Twitter), Reddit, YouTube and Instagram, a script can recognize a click on the site’s save button. This feature is off by default. If you enable a site, a matching click sends the post address, site identifier and available title and text. Your browser may sync these switches. The extension checks fixnote.space for updated button rules. It does not collect a history of the pages you visit. Saving from X can also include the author, date, formatting, links and media in the post.',
          'Connecting sends a browser and operating system label to Fixnote. Fixnote remembers the app session that last approved a browser. On Free, only that session can import pending links, quotes and article text. Media, automatic social saves and sync across devices require Pro. The request is valid for ten minutes. The browser stores a temporary request secret, then a connection token, your public key and plan status. Fixnote stores the browser label and a hash of the token linked to your account. The token can submit clips but cannot read your notes. Our server uses IP addresses to limit connection requests.',
          'The extension encrypts each clip in the browser with your public key. Supabase holds the encrypted item with your account ID, source channel and arrival time until your app retrieves and removes it. After decryption, Fixnote may ask your configured AI model to choose a folder using the title, domain, up to 600 characters of context, folder names and examples of past moves. A cloud model receives those details. The Assistant and Other services sections explain model providers and link previews.',
          'Disconnect in extension settings or revoke access in Fixnote under Settings → Integrations. Revocation stops new submissions. Items already sent may still arrive. Delete imported notes in Fixnote. Remove the extension to clear its local data. For account deletion, see Keeping and deleting data below.',
          'Fixnote’s use and transfer of information received from Chrome APIs complies with the Chrome Web Store User Data Policy, including its Limited Use requirements. We use extension data to provide the features described here. We do not sell it or use it for advertising.',
        ],
      },
      {
        title: 'Other services',
        text: [
          'Account data and encrypted notes are stored with Supabase, and sign-in emails are sent by Resend. Card payments for Pro are processed by ListoPays and crypto payments by Suby: we get the status of the payment or subscription, never the card details.',
          'The app downloads its search and speech models from Hugging Face. Link cards in the browser are fetched through our server (URLs are not logged), and directly in the desktop app. The desktop app checks for updates at fixnote.space and GitHub; the Microsoft Store version gets them from the Store.',
        ],
      },
      {
        title: 'Optional app analytics',
        id: 'app-analytics',
        text: [
          'Usage analytics is off by default in the web and desktop apps. You can turn it on or off at any time in Settings → Data, separately in each browser and desktop app. It stays off in “Only on this device” mode. Your choice has no effect on features or gifts.',
          'With your permission, our server sends selected events to PostHog EU to help us see where people get stuck. For example, we can see when someone starts entering an email address, requests a sign-in code, records a call or claims a gift. Events can include the part of the app, step, outcome, repeated attempts, approximate duration, platform, operating system, app version, language and, for gift links, the source and ad variant.',
          'When the app hits an error, it may also send a technical error report containing the error type, a sanitized technical message, stack trace, app area, operating system, platform and version. Emails, tokens, URL parameters and fragments, IDs and local user folder paths are stripped before sending. Note text and call transcripts are never included.',
          'A random ID groups events in one session, which ends when you close or reload the app or after 30 minutes of inactivity. A separate random code creates a pseudonymous profile in PostHog EU and links sessions in the same browser or desktop app. When you sign in, our server issues a shared random code to merge activity across devices where you enabled analytics for the same account. Both codes change at least every 90 days.',
          'A one-time code can link a website visit to a web app session or follow a gift from the web app to the desktop app. This requires permission at both ends of each link.',
          'Turning analytics off stops new events from that browser or app. Changing codes or turning analytics off does not erase past events. PostHog receives no Fixnote account ID, email address, sign-in or gift codes, notes, typed text or searches. We do not record your screen or forward your IP address or User-Agent header to PostHog.',
        ],
      },
      {
        title: 'Service statistics and gift links',
        text: [
          'Separately, our server counts signups, subscriptions and gift activations. For gift links tagged for X ads, the browser keeps a random visit ID in the tab. For up to seven days, our server can match the visit and ad variant to a new account or gift activation to avoid counting the same action twice. These reports send only totals to PostHog EU.',
        ],
      },
      {
        title: 'Website cookies and analytics',
        id: 'cookies',
        text: [
          'The app has no ads. We do not sell your data or share app activity with advertisers. Your cookie choices on fixnote.space are separate from app analytics.',
          'Cloudflare, which serves the fixnote.space website, counts visits without cookies (Cloudflare Web Analytics): which pages are read, the site people come from, their country and browser. It does not identify you, so it needs no consent. Clicks on Download are counted from the requests to our download links.',
          'With permission, our server sends PostHog EU a random visitor ID (localStorage, rotated every 90 days and cleared on withdrawal), a tab identifier (sessionStorage), page path, campaign tags, referring domain, country, device category, language, clicks, scroll depth and viewing times. We do not forward your IP.',
          'If you allow site statistics, we temporarily add a one-time transition code and the random site visitor ID to the link when you open the web app. The app removes them from the address right away and joins the site visit to your pseudonymous PostHog EU profile only if you also allow analytics in the app. Your browser remembers your choice for this site. You can change it under Cookies in the footer.',
          '“Allow all” also loads Google Analytics and the X conversion pixel. Both use cookies to measure visits to this site. Neither receives your notes or app activity.',
        ],
      },
      {
        title: 'Keeping and deleting data',
        text: [
          'We keep your data while you have an account. You can export your notes at any time: Settings → Data.',
          'One exception: if an account has never paid for Pro, the server copy of its images and files is removed 90 days after its Pro trial ends. The app says so a month before and keeps the files on your devices. Nothing is removed for anyone who has paid.',
          'To delete your account and everything linked to it on the server, email us from the address you sign in with. We delete the data within 30 days. Notes on your devices stay with you.',
        ],
      },
      {
        title: 'Children',
        text: [
          'Fixnote is not meant for children under 13, and we do not knowingly collect their data.',
        ],
      },
      {
        title: 'Changes',
        text: ['If this policy changes, we will update this page and the date at the top.'],
      },
    ],
    contact: 'Questions about your data and deletion requests:',
  },

  termsPage: {
    eyebrow: 'Terms',
    title: 'Terms of service',
    updated: 'Updated November 29, 2026',
    lead: 'Plain terms for using Fixnote on Windows, macOS, the web, and over Local or Remote MCP.',
    sections: [
      {
        title: 'Using Fixnote',
        text: [
          'Fixnote is a note-taking app for personal and team notes. You keep full ownership of everything you write, attach or store in Fixnote.',
          'Local notes are free without an account. Saving links, quotes and article text with Web Clipper requires a free account. To use Pro features such as encrypted sync, shared notes, Fixnote AI, Telegram and Discord capture and Remote MCP, you need an account and a valid subscription or prepaid period.',
        ],
      },
      {
        title: 'Your keys and recovery phrase',
        text: [
          'Synced notes are end-to-end encrypted on your device using a key represented as a 12-word recovery phrase. We do not store your recovery phrase and cannot reset or recover it for you.',
          'Keep a safe backup of your recovery phrase. If you lose both your devices and your phrase, your synced encrypted notes cannot be decrypted.',
        ],
      },
      {
        title: 'Connected AI assistants and MCP',
        text: [
          'Local MCP runs on your computer; Remote MCP (mcp.fixnote.space) relays requests to your open Fixnote device without storing note content or keys.',
          'When you connect a third-party AI client such as ChatGPT, Claude, Cursor or Codex, any note content within the folders you allow is sent to that provider under its own terms and privacy policy. You control folder scope, access level and Protected Fragments in Fixnote.',
        ],
      },
      {
        title: 'Plans, billing and cancellation',
        text: [
          'Pro is available as a monthly or yearly plan. You can cancel a recurring subscription at any time in Settings → Billing; Pro stays active until the end of the paid period.',
          'If you stop paying for Pro, your local notes stay on your devices and remain exportable in Markdown at any time.',
        ],
      },
      {
        title: 'Acceptable use',
        text: [
          'Do not abuse the service, attempt to disrupt our servers or relay, bypass plan limits, or use Fixnote for unlawful activity. We may suspend accounts that threaten service stability or security.',
        ],
      },
      {
        title: 'Availability and liability',
        text: [
          'We aim to keep Fixnote reliable, but the software and cloud services are provided "as is" without warranties of uninterrupted availability. To the fullest extent permitted by law, our liability is limited to the fees you paid for Fixnote in the twelve months before a claim.',
        ],
      },
      {
        title: 'Changes to these terms',
        text: [
          'We may update these terms as Fixnote evolves. When we do, we will update the date at the top of this page.',
        ],
      },
    ],
    contact: 'Questions about these terms:',
  },

  releasePage: {
    eyebrow: 'What’s new',
    title: 'Fixnote release notes',
    lead: 'What each version added and fixed. The desktop app updates itself, and the web app is always the latest.',
    version: 'Version',
    latest: 'Latest',
    site: 'Website only: nothing changed in the app.',
  },

  setupPage: {
    eyebrow: 'Install',
    title: 'How to install Fixnote',
    lead: 'Download the installer, answer your system once on first launch, and sign in if you want Pro.',
    steps: [
      {
        title: 'Download Fixnote',
        text: 'Pick the installer for Windows or for your Mac: Apple silicon (M1 and later) or Intel. On a Mac, open the .dmg and drag Fixnote into Applications.',
      },
      {
        title: 'Open it the first time',
        text: 'Until Fixnote is notarized by Apple, macOS asks about it on first launch, and Windows may show SmartScreen. You answer once; after that it opens like any other app and updates itself.',
      },
      {
        title: 'Sign in if you want Pro',
        text: 'Fixnote works right away without an account. For sync, Fixnote AI and shared notes, sign in with your email in Settings → Account & sync. The 7-day Pro trial needs no card; you subscribe in Settings → Billing, and Pro works at once on every device of the account.',
      },
    ],
    macTitle: 'My Mac says Fixnote can’t be opened',
    mac: [
      'macOS 15 Sequoia and later: open System Settings → Privacy & Security, scroll down and click Open Anyway.',
      'macOS 14 Sonoma or earlier: in Finder, right-click Fixnote, choose Open and confirm.',
      'If macOS says the app is damaged, run this once in Terminal:',
    ],
    windowsTitle: 'If Windows shows SmartScreen',
    windows:
      'Click More info, then Run anyway. SmartScreen shows this window for programs that don’t have a publisher signature yet.',
    afterTitle: 'What happens next',
    after: [
      {
        title: 'The language models arrive in the background',
        text: 'Dictation needs a speech model of about 80 MB and search by meaning needs a language model of about 120 MB. Both download from Hugging Face the first time you use them, and the app stays usable while they do: nothing blocks your typing.',
      },
      {
        title: 'Your notes stay on your computer',
        text: 'Notes are Markdown — headings, checklists, tables, images and files — and they live on your device, so they open without internet and without an account. Signing in turns on sync: notes are encrypted on the device with XChaCha20-Poly1305 before they leave, and the key stays with you.',
      },
      {
        title: 'An AI assistant can read them',
        text: 'Fixnote has an MCP server built in, so Claude Desktop, Cursor, Codex and ChatGPT can search your notes instead of you retyping them. You pick the access level — read only by default — and which folders each app may see.',
      },
      {
        title: 'The second device takes one sign-in',
        text: 'Install Fixnote there, sign in with the same email in Settings → Account & sync, and your notes arrive. Pro covers the whole account, not one machine.',
      },
    ],
    help: 'Can’t get it installed? Write to',
    helpAfter: 'with a screenshot of the system message.',
  },

  windowsPage: {
    eyebrow: 'Windows',
    headline: 'A notes app for your Windows PC',
    lead: 'Fixnote is a note-taking app for Windows 10 and 11 that works offline and without an account. It writes up your calls with no bot in the meeting, turns dictation into text on your own computer and opens with a shortcut over any window.',
    facts: 'Windows 10 and 11, 64-bit · Free, no time limit · No account needed',
    shotAlt: 'Fixnote on Windows: today’s notes and the assistant answering with links to notes',
    sections: [
      {
        id: 'calls',
        title: 'Call summaries with no bot in the call',
        text: 'Zoom, Teams, Telegram or any other app: Fixnote takes the computer’s sound through WASAPI, the standard Windows audio interface, and your microphone. No bot joins, no drivers, no extensions. Speech is transcribed on your computer while you talk, and after “Finish” the model writes a summary, decisions and tasks. No audio is kept.',
        link: 'How call summaries work',
      },
      {
        id: 'shortcuts',
        title: 'Shortcuts from any window and a tray icon',
        text: 'Fixnote does not need to stay on screen. Closing the window hides it in the tray, and the system-wide shortcuts work while a browser or an editor is in front. The tray icon’s menu has a new note, a voice note, today’s note, search and call recording. Shortcuts inside the app follow the key’s place on the keyboard, so Ctrl+K works in any layout. You can change each one in Settings → Shortcuts.',
        link: 'How search works',
      },
      {
        id: 'voice',
        title: 'Dictation without the internet',
        text: 'A voice note is transcribed on your computer while you speak: the recording is cut at pauses, so the text is almost ready when you finish. The sound goes nowhere. The speech model downloads once, and after that dictation works offline. Russian is recognized by GigaAM, English and Spanish by Whisper.',
        link: 'More about voice notes',
      },
      {
        id: 'mcp',
        title: 'Your notes in Claude, Cursor and Codex',
        text: 'The Windows app has its own MCP server. The “Add to Claude Desktop”, “Add to Cursor” and “Add to Codex” buttons in Settings → Fixnote MCP write it into that app’s settings for you. You pick the access level and the folders it can see, and every change lands in the AI log, where you can undo it. The server runs on your computer, with no account, on the free plan.',
        link: 'How to connect the MCP server',
      },
      {
        id: 'privacy',
        title: 'Encryption, and a mode with no server at all',
        text: 'For sync, notes are encrypted on your computer, and the key is kept in Windows Credential Manager and in a 12-word recovery phrase. The server stores only ciphertext. Want notes that never leave the computer? “Only on this device” turns off everything that reaches our server, and the assistant runs on Ollama.',
        link: 'How the encryption works',
      },
      {
        id: 'markdown',
        title: 'Markdown, import and your other devices',
        text: 'Notes are Markdown: headings, checklists, tables, images and files. You can bring them in from a Markdown or Obsidian folder, a Bear backup or a Notion export, and export everything back to Markdown at any time. With Pro, the same notes sync with your Mac and the web app.',
        link: 'Importing and exporting notes',
      },
    ],
    shortcutsTitle: 'System-wide shortcuts by default',
    shortcuts: [
      { keys: 'Ctrl+Alt+N', text: 'New note' },
      { keys: 'Ctrl+Alt+R', text: 'Voice note' },
      { keys: 'Ctrl+Alt+K', text: 'Search' },
      { keys: 'Ctrl+Alt+Space', text: 'Show or hide Fixnote' },
    ],
    installTitle: 'Installing and updates',
    install:
      'The .exe installer sets Fixnote up on Windows 10 and 11 (64-bit) and adds WebView2 if it is missing. After that the app updates itself. On first launch Windows may show SmartScreen: click “More info”, then “Run anyway”. A Microsoft Store version is on its way: the Store signs it, updates come through the Store, and it shares notes with the version from this site.',
    setup: 'How to install Fixnote',
    compareTitle: 'Fixnote and other note-taking apps',
    compareText:
      'How Fixnote differs from Notion, Obsidian, Evernote and Joplin on Windows, and what to use instead of Apple Notes when your computer is not a Mac.',
    faq: [
      {
        q: 'Does Windows have a notes app?',
        a: 'It has Notepad and Sticky Notes, which are enough for a line or two. Fixnote is for when notes pile up: folders, a daily note, search by meaning, an assistant that answers from your notes, and call summaries.',
      },
      {
        q: 'Is Fixnote for Windows free?',
        a: 'Yes. Everything that runs on your computer is free with no time limit: notes, search, dictation, call summaries with your own key or Ollama, local MCP (Claude Desktop, Cursor, Codex), import and export. Pro, at $7 a month, adds encrypted sync, Fixnote AI, shared notes, remote MCP (ChatGPT, claude.ai), and the Telegram bot.',
      },
      {
        q: 'Does Fixnote work on Windows 10?',
        a: 'Yes, on Windows 10 and 11, 64-bit. The installer adds WebView2, which the app’s window runs on, if it is missing.',
      },
      {
        q: 'Can I use Fixnote on both Windows and Mac?',
        a: 'Yes. There are apps for Windows and macOS and a web app. With Pro, notes sync between them end-to-end encrypted.',
      },
      {
        q: 'Does Fixnote work offline?',
        a: 'Yes. Notes are stored on your computer, and search and dictation run there too. You need the internet once to download the models, and for what goes through the server: sync and Fixnote AI.',
      },
    ],
  },

  notFound: {
    title: 'This page does not exist',
    text: 'The link may be outdated. Start from the home page.',
    home: 'Home',
  },
}

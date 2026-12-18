# Aurivita Ad Factory

A local-first, full-stack production pipeline for automating vertical (`9:16`) long-form drama video ads for **Aurivita Cayenne Pepper**. It turns an uploaded script (`.pdf`, `.docx`, or plain text) into a structured storyboard, dependency-ordered reference stills, voice-consistent multi-clip generations, automated audio/vision QC, colour-matched assembly, hook variants, and clean exports ready for external captioning.

![Node.js](https://img.shields.io/badge/Node.js-ESM-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![Express](https://img.shields.io/badge/Express-4.19-000000?logo=express&logoColor=white)
![Python](https://img.shields.io/badge/Python-faster--whisper%20%7C%20pypdf-3776AB?logo=python&logoColor=white)
![FFmpeg](https://img.shields.io/badge/FFmpeg-ffmpeg--static-007808?logo=ffmpeg&logoColor=white)

## Key Capabilities

- **Word-for-Word Script Ingestion & Planning (Stages 1–3):** Extracts dialogue, beats, cast, locations, and embedded brief images from `.pdf` (`pypdf`), `.docx` (`mammoth`), or `.txt` files. Optionally analyzes reference videos into written shot/style rules only (`MODELS.useRefVideo = false` — reference video files are never forwarded to video generation), builds a clip-by-clip plan with a live cost quote and a 10% remake buffer, and pauses for explicit approval before spending video credits.
- **Dependency-Ordered Reference Stills (Stage 4):** Generates cast, wardrobe, location, and look stills in topological dependency order (base faces/sets first, derived looks afterward) via **FlowPilot MCP** (Nano Banana 3 on Google Flow, 4K download) with automatic fallback to Revana `nano-banana-pro`. Each still undergoes a Claude vision check (up to 3 attempts) and automatic FFmpeg black-bar trimming.
- **Deterministic Prompt Compilation & Voice Continuity (Stages 5–6):** Harvests 2–5 second calm voice samples between generation waves so characters keep the same voice across scenes. Compiles prompts in a fixed section order (`WHO'S WHO -> COMMON -> PRODUCT -> GUIDELINES -> POSITIONS -> REQUIRED CHANGE -> SOUND -> SHOT LIST -> PRONUNCIATION`) capped at 20,000 characters, enforcing acronym/brand pronunciation rules, consistent scene blocking, blank readable surfaces, and no background music.
- **Idempotent, Crash-Safe Video Generation (Stage 7):** Generates `4–45 s` `9:16` clips with native audio on **Revana** using **HappyWan (Wan 4)** (`happywan`, default `720p`) over either REST (`https://api.revana.si/v1`) or MCP (`https://revana.si/api/mcp`, for single-voice-sample clips). Deduplicates uploads by SHA-1 hash, downscales images over `20 MB` to `2560 px` JPEG, persists an idempotency key (`<out>.id`) before submission, enforces a `max_cost_usd` cap, flushes every charge to `spend.log` with `fsyncSync`, checks Revana balance and free disk space (`>= 4 GB`) before each wave, and automatically resumes interrupted runs on server restart without paying twice.
- **Automated Audio & Vision QC (Stage 8):** Transcribes each clip locally with `faster-whisper` (`small.en`, CPU `int8`), computes LCS alignment against scripted tokens, performs unprompted shot-window re-checks for short/shouted lines, detects black frames, frozen frames, silence, and shot cuts, and runs a Claude vision review on contact sheets. Story-breaking flaws trigger a single automatic remake within the reserved 10% remake budget.
- **Automated Post-Production & Hook Variants (Stages 9–13):** Generates targeted `3–6 s` image-to-video replacement shots where needed, applies safe edit fixes (cut, blur, mute with ambient room-tone fill — guarding against freezing or replacing over speech), colour-matches every clip gently against its location's reference still plus a shared honey-amber/teal-green house grade, trims excess dead air, normalizes to `720x1280` at `24 fps` (`-16 LUFS` per clip, `-14 LUFS` master), builds one full cut per alternate hook (`H1`, `H2`, `H3`, ...), writes `report.md`, and exports clean uncaptioned files (`<ad>.1.mp4`, `<ad>.2.mp4`, ...) for the external OnCue captioning workflow (`MODELS.textCards = false`).
- **Interactive Studio Web UI & Live SSE Updates:** React 18 + Vite client streaming batched `600 ms` updates over `/api/events`. Includes per-ad **Storyboard**, **Production**, **Review** (timestamped notes on versioned cuts and per-clip take history with AI-triaged `Plan fix` / `Run fix`), **Spend**, **Script**, and **Brief** tabs, plus global **Product** sheet, **Style Library**, **Memory** (self-consolidating production rules), **Spend**, and **Settings** views.
- **CLI Utilities, Blender 3D Blocking & CapCut Export (`tools/`):** Operator scripts for targeted resends, isolated line-clip generation and audio lay-in, spend log rebuilding, shot splitting, procedural 3D blocking layout rendering in Blender 5.x over the MCP socket (`127.0.0.1:9876`, with 9 reusable set JSONs), and CapCut timeline export.

## System Architecture

```mermaid
flowchart TB
  subgraph clientLayer ["Web Client - React 18 and Vite"]
    ui["Studio UI - port 5191 dev / dist"]
    views["Pages - Ads, Product, Library, Memory, Spend, Settings"]
    sseClient["EventSource Listener - 600 ms batch"]
  end

  subgraph serverLayer ["Backend Server - Node.js and Express - port 3991"]
    api["REST API - /api/*"]
    sseSrv["SSE Stream - /api/events"]
    staticSrv["Media Server - /files allowlist"]
    orch["Factory Orchestrator - server/factory/run.js"]
    modules["Pipeline Modules - planner, compiler, qc, grade, edit, review"]
    py["Python Workers - transcribe.py, pdfextract.py, sheet.py"]
    ff["FFmpeg - ffmpeg-static"]
  end

  subgraph toolsLayer ["CLI and 3D Blocking Tools"]
    cli["Operator Scripts - tools/*.mjs"]
    blender["Blender 5.x Layout Bridge - TCP 127.0.0.1:9876"]
    sets["Procedural Set Specs - tools/blender/sets/*.json"]
    capcut["CapCut Export Scripts - capcut.py"]
  end

  subgraph storageLayer ["Local File Storage - data/ - gitignored"]
    cfg["settings.json and revana-uploads.json"]
    proj["projects/*.json and activity/*.jsonl"]
    renders["renders/id/factory/ - clips, stills, qc, out, spend.log"]
    kb["product/, library.json, memory.json"]
  end

  subgraph externalLayer ["External and Local AI Services"]
    claude["Claude - claude -p CLI or Anthropic API"]
    flow["FlowPilot MCP - 127.0.0.1:8001/mcp/ - Google Flow"]
    revana["Revana - REST and MCP - HappyWan Wan 4"]
    oncue["OnCue Export Folder - clean hook MP4s"]
  end

  ui --> views
  views -->|"HTTP JSON / multipart"| api
  views -->|"Media playback"| staticSrv
  sseSrv -->|"Live events"| sseClient

  api --> orch
  orch --> modules
  orch --> sseSrv
  modules --> py
  modules --> ff

  cli --> modules
  cli --> blender
  sets --> blender
  cli --> capcut

  modules --> cfg
  modules --> proj
  modules --> renders
  modules --> kb
  staticSrv --> renders
  staticSrv --> kb

  modules -->|"Structured JSON / Vision"| claude
  modules -->|"Streamable HTTP JSON-RPC"| flow
  modules -->|"REST /v1 or MCP"| revana
  renders --> oncue

  classDef uiNode fill:#1f6f78,stroke:#13484e,color:#ffffff
  classDef srvNode fill:#2d4059,stroke:#1a2636,color:#ffffff
  classDef toolNode fill:#6c5ce7,stroke:#4834d4,color:#ffffff
  classDef storeNode fill:#4a5568,stroke:#2d3748,color:#ffffff
  classDef extNode fill:#b7791f,stroke:#744210,color:#ffffff

  class ui,views,sseClient uiNode
  class api,sseSrv,staticSrv,orch,modules,py,ff srvNode
  class cli,blender,sets,capcut toolNode
  class cfg,proj,renders,kb storeNode
  class claude,flow,revana,oncue extNode
```

## End-to-End Ad Production Pipeline

```mermaid
flowchart LR
  subgraph phase1 ["Plan and Quote - Stages 1 to 3"]
    s1["1. Read Script - ingest.js"]
    s2["2. Study Reference - reference.js"]
    s3["3. Plan and Quote - planner.js"]
    gate{"User Approves Quote?"}
    s1 --> s2 --> s3 --> gate
  end

  subgraph optional ["Optional Pre-Flight"]
    stillsOnly["Stills-Only Run - base or all"]
    testRun["Test Clip - 6 to 30 s"]
  end

  subgraph phase2 ["Assets and Waves - Stages 4 to 8"]
    s4["4. Reference Stills - stills.js"]
    s5["5. Harvest Voices - voices.js"]
    s6["6. Compile Prompts - compiler.js"]
    s7["7. Generate Clips - provider.js"]
    s8["8. Whisper and Vision QC - qc.js"]
    remake{"Story Flaw and Budget?"}
    more{"More Voice Waves?"}
    s4 --> s5 --> s6 --> s7 --> s8 --> remake
    remake -->|"Yes - 1 remake"| s6
    remake -->|"No / Pass"| more
    more -->|"Yes"| s5
  end

  subgraph phase3 ["Post and Delivery - Stages 9 to 13"]
    s9["9. Replacement Shots - edit fixes"]
    s10["10. Grade and Assemble - FFmpeg"]
    s11["11. Text Cards - off by default"]
    s12["12. Hook Variants - H1, H2, H3"]
    s13["13. Report and OnCue Export"]
    s9 --> s10 --> s11 --> s12 --> s13
  end

  subgraph phase4 ["Review Loop"]
    rev["Review UI - timed notes"]
    triage["Plan Fix and Run Fix - review.js"]
    rev --> triage
    triage -->|"Re-cut / Remake"| s10
  end

  gate -->|"Stills first"| stillsOnly
  gate -->|"Test first"| testRun
  stillsOnly --> gate
  testRun --> gate
  gate -->|"Approve"| s4
  more -->|"All clips done"| s9
  s13 --> rev

  classDef plan fill:#2b6cb0,stroke:#1a365d,color:#ffffff
  classDef gateNode fill:#b7791f,stroke:#744210,color:#ffffff
  classDef gen fill:#2f855a,stroke:#1c4532,color:#ffffff
  classDef post fill:#553c9a,stroke:#322659,color:#ffffff
  classDef review fill:#9b2c2c,stroke:#63171b,color:#ffffff

  class s1,s2,s3 plan
  class gate,remake,more,stillsOnly,testRun gateNode
  class s4,s5,s6,s7,s8 gen
  class s9,s10,s11,s12,s13 post
  class rev,triage review
```

## Factory Run State Lifecycle

Every project tracks its execution state in `data/projects/<id>.json` (`factory.status`). On server startup, `recoverAfterRestart()` in `server/index.js` resumes active non-paused runs after 3 seconds and collects in-flight Revana jobs via their saved `.id` files.

```mermaid
stateDiagram-v2
  [*] --> planning : POST prepare or replan
  planning --> awaiting_approval : quote ready
  planning --> error : failure or restart

  awaiting_approval --> testing : POST test
  testing --> awaiting_approval : test complete or restart
  awaiting_approval --> running : POST approve
  awaiting_approval --> planning : POST prepare or replan

  running --> paused : POST pause or low disk
  running --> needs_balance : Revana balance below wave cost
  running --> error : missing clips or policy stop
  running --> resuming : server restarted
  running --> done : stages 4 to 13 finished

  resuming --> running : auto-resume after 3 s
  paused --> running : POST resume
  needs_balance --> running : POST resume after top-up
  error --> running : POST resume
  error --> planning : POST prepare or replan
  done --> [*]
```

## Repository Structure

```text
Aurivita-Ad-Factory/
├── .env.example                  # Environment variable template
├── .gitignore                    # Excludes data/, keys, builds, media, and caches
├── settings.example.json         # Template for data/settings.json
├── package.json                  # Scripts and Node.js dependencies (ESM)
├── package-lock.json             # Locked npm dependency tree
├── README.md
├── client/                       # React 18 + Vite web application
│   ├── index.html
│   ├── vite.config.js            # Dev server on 5191, proxies /api and /files to 3991
│   ├── public/favicon.svg
│   └── src/
│       ├── App.jsx               # Hash router, collapsible rail, SSE pulse batching
│       ├── api.js                # REST fetch wrapper and EventSource hook
│       ├── main.jsx
│       ├── ui.jsx                # Shared UI components, modals, ImagePeek viewer
│       ├── styles.css
│       └── views/
│           ├── Projects.jsx      # Ads dashboard and script upload
│           ├── Project.jsx       # Sticky per-ad tab container
│           ├── Product.jsx       # Brand product sheet manager
│           ├── Library.jsx       # Reference ad style library and distillation
│           ├── Memory.jsx        # Learned and manual production rules
│           ├── Spend.jsx         # Cross-project spend breakdown
│           ├── Settings.jsx      # API keys, runner checks, default resolution
│           └── project/          # Storyboard, Production, Review, AdSpend, Script, Brief
├── server/
│   ├── index.js                  # Express API (port 3991), SSE, /files allowlist, recovery
│   ├── brand.js                  # Brand facts, pronunciations, model switches, pricing
│   ├── factory/                  # 13-stage drama-ad production pipeline
│   │   ├── run.js                # prepare, replan, testRun, makeStillsRun, approveAndRun, assembleFull
│   │   ├── ingest.js             # Stage 1: script parsing and brief image extraction
│   │   ├── reference.js          # Stage 2: reference video -> written style guide
│   │   ├── planner.js            # Stage 3: clip plan, still list, and cost quoting
│   │   ├── stills.js             # Stage 4: dependency-ordered stills + vision check
│   │   ├── flowpilot.js          # FlowPilot Streamable HTTP MCP client
│   │   ├── voices.js             # Stage 5: calm voice-sample harvesting
│   │   ├── compiler.js           # Stage 6: deterministic HappyWan prompt assembly
│   │   ├── blocking.js           # Persistent per-scene spatial blocking
│   │   ├── pronounce.js          # Acronym, brand pronunciation, and accent rules
│   │   ├── sound.js              # No-music / natural room-tone rules
│   │   ├── ost.js                # On-screen text scrubbing and card placement
│   │   ├── provider.js           # Stage 7: Revana REST and MCP client (idempotent)
│   │   ├── qc.js                 # Stage 8: Whisper LCS + FFmpeg + Claude vision QC
│   │   ├── edit.js               # Stages 9-10: fixes, normalization, dead-air trim, join
│   │   ├── grade.js              # Reference-still colour matching + house grade
│   │   ├── captions.js           # Stage 11: optional ASS caption/card renderer
│   │   ├── report.js             # Stage 13: production report.md generator
│   │   ├── review.js             # Versioned cuts, timed notes, AI-triaged fix runs
│   │   ├── productsheet.js       # Product shots and composite sheet management
│   │   ├── storyboard.js         # Read-only storyboard payload builder
│   │   ├── takes.js              # Timeline-ordered per-clip take history
│   │   ├── spendview.js          # Per-ad spend log view
│   │   ├── refvideo.js           # Reference video helper (disabled when useRefVideo=false)
│   │   ├── voiceover.js          # Mechanism / 3D explanation voice-over helper
│   │   ├── details.js            # Factory state payload for UI
│   │   └── util.js               # Shared helpers, disk check, concurrency pool, Whisper/PDF
│   ├── lib/                      # Shared services and storage helpers
│   │   ├── store.js              # JSON persistence under data/ and settings masking
│   │   ├── claude.js             # Claude Code CLI (claude -p) + Anthropic SDK wrapper
│   │   ├── pipeline.js           # EventEmitter, live project map, logging, legacy helpers
│   │   ├── ffmpeg.js             # ffmpeg-static execution, probe, frame/audio extraction
│   │   ├── videoProvider.js      # Revana catalog, balance, and legacy generation client
│   │   ├── costs.js              # Live quoting and credit conversion helpers
│   │   ├── library.js            # Reference library analysis and style distillation
│   │   ├── memory.js             # Rules and observations consolidation
│   │   ├── product.js            # Product sheet lookup and brand detection
│   │   ├── spend.js              # Aggregate spend log reader
│   │   ├── activity.js           # Append-only JSONL activity log
│   │   ├── speech.js             # Optional ElevenLabs / macOS say helper (legacy)
│   │   ├── voicecheck.js         # Spoken-form formatting helpers
│   │   └── driveArchive.js       # Optional rclone Drive archive hook (inactive by default)
│   ├── py/                       # Python CLI helpers invoked by Node
│   │   ├── transcribe.py         # faster-whisper word-timestamp transcription via FFmpeg
│   │   ├── pdfextract.py         # PDF text and embedded image extraction (pypdf)
│   │   └── sheet.py              # Composite product-sheet image builder (Pillow)
│   └── tools/
│       └── recaption.mjs         # Re-time captions from existing cut audio
└── tools/                        # Standalone CLI utilities and sample campaign plans
    ├── _app.mjs                  # Shared project loader for CLI scripts
    ├── dev.mjs                   # Dual launcher (API + Vite) independent of cwd
    ├── seed-aurivita.mjs         # Seeds product sheet, memory rules, and style library
    ├── plan-av-wk-49-50.mjs      # Hand-written reference campaign plan (v1)
    ├── plan-av-wk-49-50-v2.mjs   # Hand-written reference campaign plan (v2)
    ├── storyboard.mjs            # Generate timed shot lists via Claude Code
    ├── compile-clip.mjs          # Compile clip requests without sending
    ├── quote-clip.mjs            # Fetch live Revana quotes for compiled clips
    ├── send-clip.mjs             # Send or resend a clip (REST or MCP)
    ├── qc-clip.mjs               # Run QC on a take and record into project JSON
    ├── line-check.mjs            # Unprompted Whisper re-check on a time window
    ├── make-line-clip.mjs        # Generate an isolated single-line clip
    ├── lay-in-line.mjs           # Duck main audio (-9 dB) and lay in an isolated line
    ├── harvest-voices.mjs        # Extract voice samples ahead of a full run
    ├── flow-still.mjs            # Generate a single still via FlowPilot
    ├── still-edit.mjs            # Targeted image edit via FlowPilot
    ├── split-clip.mjs            # Split a long clip at a shot boundary
    ├── recut.mjs                 # Re-assemble cuts after manual edit fixes
    ├── rebuild-spend.mjs         # Reconcile spend.log against Revana history
    ├── plan-doc.mjs              # Export readable plan document
    ├── plan-summaries.mjs        # Generate short storyboard shot summaries
    ├── apply-layout-plan.mjs     # Attach Blender layout plan to clips.json
    ├── build-capcut-raw.mjs      # Build CapCut project of raw clips in script order
    ├── grade-all-versions.mjs    # Batch-grade all takes of a campaign
    ├── build-capcut-all-versions.mjs # Build CapCut project of all graded takes
    ├── dev/watch-run.mjs         # Poll and print live run transitions
    └── blender/                  # Procedural 3D blocking videos for shot layout
        ├── bl.mjs                # TCP socket client for Blender MCP add-on (9876)
        ├── build_layout.py       # Builds scene from layout spec JSON
        ├── layout_lib.py         # Procedural set, pose, and camera helpers
        ├── probe_joints.py       # World-space joint coordinate inspector
        ├── make-layout.mjs       # Build, render, and encode clean/labeled layout MP4s
        ├── layout-stills.mjs     # Quick shot-frame contact sheet preview
        ├── compare-layout.mjs    # Side-by-side and overlay comparison vs result
        ├── shot-grid.mjs         # Per-shot layout vs generated result grid
        └── sets/*.json           # 9 reusable procedural 3D set definitions
```

## API Overview

All endpoints are served by `server/index.js` on `http://127.0.0.1:3991` (proxied from `/api` on `http://localhost:5191` during development).

| Group | Method & Path | Purpose |
|---|---|---|
| System & Settings | `GET /api/info`, `GET /api/settings`, `PUT /api/settings` | Brand/model metadata and masked runtime settings |
| Health Checks | `POST /api/claude/ping`, `GET /api/models`, `GET /api/revana`, `GET /api/flowpilot` | Verify Claude, Revana balance/catalog, and FlowPilot MCP |
| Projects | `GET /api/projects`, `POST /api/projects`, `GET/PATCH/DELETE /api/projects/:id` | List (gzipped if >50 KB), create from file/text, rename, archive |
| Project Inputs | `POST /api/projects/:id/brief`, `POST/DELETE /api/projects/:id/reference` | Swap script or attach/remove reference video |
| Planning | `GET /api/projects/:id/storyboard`, `POST .../factory/prepare`, `POST .../factory/replan`, `POST .../factory/requote` | Stages 1–3 planning, stage-3-only replan, and resolution requote |
| Execution | `GET /api/factory/stages`, `GET .../factory`, `POST .../factory/stills`, `POST .../factory/test`, `POST .../factory/approve` | Run stills-only, test clip (`6–30 s`), or full stages 4–13 |
| Run Control | `POST /api/projects/:id/pause`, `POST /api/projects/:id/resume` | Graceful pause and balance-checked resume |
| Review & Fixes | `GET .../factory/reviews`, `GET .../factory/clips`, `POST/PATCH/DELETE .../factory/notes`, `POST .../factory/fix/plan`, `POST .../factory/fix/run` | Inspect cuts/takes, add timestamped notes, price and run fixes |
| Approvals & Cuts | `POST .../factory/clips/remove`, `POST .../factory/rough-cut`, `POST .../factory/approve-ad`, `POST .../factory/unapprove-ad`, `POST .../factory/versions/approve` | Drop/restore clips, rebuild preview rough cut, approve cuts/ads |
| Product Sheet | `GET /api/product/sheet`, `POST .../images`, `POST .../video`, `PATCH/DELETE .../shot`, `POST .../read` | Manage standard product photos and AI-extracted look block |
| Style Library | `GET/POST/PATCH /api/library`, `DELETE /api/library/:id`, `POST .../analyze`, `POST /api/library/distill` | Upload reference ads, analyze, and distill house style |
| Memory & Spend | `GET /api/memory`, `POST .../consolidate`, `POST/PATCH/DELETE .../rules`, `GET /api/spend`, `GET /api/projects/:id/spend` | Manage learned rules and inspect spend breakdowns |
| Live Events | `GET /api/events` | Server-Sent Events stream with 20 s keep-alive |

## CLI Tools Highlights

| Command | Purpose | Paid? |
|---|---|---|
| `npm run dev` | Start Express API (`3991`) and Vite client (`5191`) together | No |
| `npm run build` | Build production React bundle into `dist/` | No |
| `npm run server` | Run Express API (and serve `dist/` if built) on `3991` | No |
| `npm run seed` | Seed product sheet, memory rules, library, and sample plan (`AURIVITA_SRC`) | No |
| `node tools/storyboard.mjs <id>` | Write timed shot lists for a plan via Claude Code | No |
| `node tools/compile-clip.mjs <id> <clip> [--print]` | Compile clip request JSON without submitting | No |
| `node tools/quote-clip.mjs <id> <clip>` | Get live Revana quote for compiled clip(s) | No |
| `node tools/send-clip.mjs <id> <clip> [--route rest\|mcp]` | Send or resend a clip from its compiled request | Yes |
| `node tools/line-check.mjs <video> <from> <to>` | Unprompted Whisper transcription of a specific window | No |
| `node tools/qc-clip.mjs <id> <clip> [--file <take>]` | Run QC on a take and record into project JSON | No |
| `node tools/make-line-clip.mjs <id> <clip> <line> "<shot>" [s] --yes` | Generate one dropped/sobbed line as a standalone clip | Yes |
| `node tools/lay-in-line.mjs <id> <clip> <main> <lineClip> <at>` | Mix isolated line over main clip (`-9 dB` duck) | No |
| `node tools/rebuild-spend.mjs <id> <sinceISO> [--write]` | Reconcile `spend.log` from Revana job history | No |
| `node tools/build-capcut-raw.mjs <id> "<name>"` | Export raw clips in script order to CapCut | No |
| `node tools/blender/make-layout.mjs <spec.json> [--bg] [--labels]` | Render Blender 3D blocking layout MP4 | No |

## Prerequisites & Setup

### 1. System Requirements

- **Node.js** 18+ (ESM, built-in `fetch`, `AbortSignal.timeout`, `fs.statfsSync`)
- **Python** 3.10+ with:
  ```bash
  pip install faster-whisper numpy pillow pypdf
  ```
- **Claude Code CLI** installed and authenticated (`claude` on `PATH`), **or** an Anthropic API key (with `claudeRunner: "api"`)
- **Revana API key** (for HappyWan video generation and fallback stills)
- **FlowPilot** (optional, default for reference stills) running its MCP server at `http://127.0.0.1:8001/mcp/` with an authenticated Chrome session on Google Flow
- **Optional:** `ffmpeg` / `ffprobe` on `PATH` for standalone CLI helpers (`ffmpeg-static` is bundled for the server), **Blender 5.1+** with the Blender MCP add-on for `tools/blender/`, and `capcut.py` (`CAPCUT_PY`) for CapCut exports

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment & Settings

Copy the templates and fill in your values:

```bash
cp .env.example .env
mkdir -p data
cp settings.example.json data/settings.json
```

Edit `data/settings.json` to add your Revana API key (`videoApiKey`), or leave it blank and enter it in the **Settings** tab of the web UI after launching (the server creates `data/` subdirectories automatically and masks secrets returned by `GET /api/settings`). Note that the server does not auto-load `.env` via `dotenv`; export any desired overrides from `.env.example` in your shell or pass `--env-file=.env` (Node 20.6+).

### 4. Run the Application

Development mode (API on `3991`, Vite client on `5191`):

```bash
npm run dev
```

Single-port production build:

```bash
npm run build
npm run server
```

Then open `http://localhost:5191` (dev) or `http://127.0.0.1:3991` (production build). In **Settings**, test the Revana, Claude Code, and FlowPilot connections before running a project.

## Configuration

- **Runtime settings (`data/settings.json`):** Stores keys (`videoApiKey`, `anthropicApiKey`, `elevenLabsKey`, `cloudflareApiToken`), active `claudeRunner` (`claude-code` or `api`), `stillProvider` (`flowpilot` or `revana`), `stillParallel` (default `10`), `flowpilotUrl` (default `http://127.0.0.1:8001/mcp/`), `factoryResolution` (default `720p`), and `whisperModel` (default `small.en`).
- **Environment overrides (`.env.example`):** `API_HOST`, `API_PORT`, `PORT`, `CLAUDE_CODE_BIN`, `CLAUDE_CODE_PARALLEL` (default `6`), `ANTHROPIC_API_KEY`, `FLOWPILOT_MCP`, `FLOWPILOT_DATA_DIR`, `PYTHON`, `FFMPEG`, `WHISPER_MODEL`, `AURIVITA_SRC`, `CAPCUT_PY`, `BLENDER_EXE`, `BLENDER_HOST`, `BLENDER_PORT`.
- **Brand & model switches (`server/brand.js`):** Centralizes product facts, phonetic pronunciations, `MODELS.video` (`happywan`), `MODELS.videoRoute` (`rest` or `mcp`), `MODELS.useRefVideo` (`false`), `MODELS.textCards` (`false`), `MODELS.maxImages` (`16`), `MODELS.maxVoices` (`3`), `MODELS.maxPrompt` (`20000`), and fallback per-second pricing (`480p: $0.037`, `720p: $0.073`, `1080p: $0.146`).

## Notes on Excluded Data & Assets

The following local runtime folders and binary media are intentionally excluded from version control (see `.gitignore`) and are created or populated locally:

- **`data/`** — Contains live API keys (`settings.json`), uploaded scripts, product sheet photos, reference library videos, generated 4K stills, raw/normalized video clips, QC transcripts, exports, and spend logs (can grow to tens of GB during production).
- **`docs/screens/`** — Development experiment screenshots, contact sheets of generated stills, and side-by-side comparison videos were excluded from the public repository.
- **`brand-assets/`** — Local brand media folder referenced by `AURIVITA_SRC` when running `npm run seed`.
- **`node_modules/`, `dist/`, `__pycache__/`, `.claude/`** — Dependencies, build artifacts, Python bytecode, and local IDE/assistant configuration.

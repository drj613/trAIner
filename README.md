# trAIner

trAIner is a local-first workout PWA for one person on one device. It turns routines from human trainers or external LLMs into structured, editable, loggable workouts that work offline after install.

## License

The **source code** is licensed under the [GNU General Public License v3.0 or later](LICENSE).

The **exercise data and animations** are **not** covered by the GPL. They are
proprietary third-party content used under a separate commercial license that
permits use inside this app but prohibits redistributing the raw dataset or
animations as a standalone library or product, or reselling them. The data is
included here only so the app can function — it is not offered as a reusable
standalone dataset. See [NOTICE](NOTICE) for details.

## User flows

[Browse the user flow maps](docs/user-flows/README.md) for navigation, onboarding, import, workouts, editing, progress, and workspace recovery. The diagrams use editable D2 source with generated SVG previews that embed actual app screenshots. The [UI hillclimb record](docs/ui-hillclimb/README.md) keeps the fixed captures, independent reviews, scores and verification commands.

## Using the App

### Getting started

Already have a routine? Choose **Import** to paste or upload its JSON, or **Routines → New routine** to build it manually.

1. Fill in **Profile** with your goals, available equipment and schedule. You can also start without a profile.
2. Open **Prompt Studio**. Describe the routine you want, choose one or more coaches and select which profile details to share. **Preview** shows the exact text that **Copy prompt** puts on your clipboard.
3. Paste the prompt into your AI chat. Discuss the plan, then send `GENERATE IT` in all caps when you want the routine JSON.
4. Go to **Import**, paste the JSON and review the exercise matches. Save the routine to find it in **Routines**.

The studio keeps your draft in memory as you move between screens. Reloading the app or choosing **Reset prompt** clears the draft. Save a preset to reuse coach selections, edited instructions, field choices and optional coaching. Your routine brief and temporary injuries belong only to the current draft.

### Logging a workout

- Go to **Today** to see the next incomplete workout in your active routine.
- Tap any set to log reps and weight. The app tracks your history across sessions.
- **History** shows a full log of past workouts. **Profile** shows the training heatmap and bodyweight history.

### Routine analysis

Each routine has an analysis card that scores volume, balance, coverage, and session structure.

- Working-volume analysis excludes exercises identified as ordinary warmup, activation, mobility, cooldown, rehabilitation, or prehabilitation work — they aren't counted as working sets when scoring muscle-group volume.
- Those exercises still count toward total programmed activity, exercise count, and estimated session duration.
- Analysis is recomputed every time you open a routine, so existing stored routines automatically show updated results — no action needed, and no data migration is required.

### Your data stays on your device

trAIner stores everything — programs, logs, and settings — in your browser's IndexedDB. **Nothing is sent to any server.** There are no accounts, no cloud sync, and no telemetry.

### How not to lose your progress

Because everything is local, a few things can erase your data:

| Action | Risk |
|---|---|
| Clearing browser site data / cookies | **Wipes all data** |
| Using a different browser or profile | Data is not shared across browsers |
| Private/incognito mode | Data is lost when the window closes |
| Reinstalling or resetting the browser | **Wipes all data** |

**Back up regularly.** Go to **Workspace** → *Export full workspace* to download a `.json` file. Keep it somewhere safe (cloud storage, email to yourself, etc.). To move to a new device or browser, use *Import workspace* on the new side.

You can also take in-app **snapshots** (Workspace → *Snapshot current state*) as quick checkpoints stored alongside your data — but these are in IndexedDB too, so they are not a substitute for exporting a file.

## Local Workflow

```bash
mise install
bun install
bun run dev
```

Open <http://localhost:5173/today>.

## Quality Gates

```bash
bun run lint
bun x tsc --noEmit
bun x tsc --noEmit -p tsconfig.test.json
bun run test -- --runInBand
bun run build
```

## Product Rules

- No in-app AI calls
- No auth, billing, accounts, hosted runtime, or cloud sync
- Runtime app data lives in IndexedDB
- External LLMs are used through copy/paste prompts only
- Backup and restore use local JSON files

## Exercise Catalog

The bundled catalog merges four sources:

- [`yuhonas/free-exercise-db`](https://github.com/yuhonas/free-exercise-db) — fetched at build time
- [wger](https://github.com/wger-project/wger) fixture snapshot (`scripts/sources/wger-snapshot.json`)
- [ExerciseDB](https://rapidapi.com/justin-WFnsXH_t6/api/exercisedb) snapshot via RapidAPI (`scripts/sources/exercisedb-snapshot.json`)
- **ExerciseDB Pro** — richer muscle/equipment metadata applied as an enrichment pass over the merged catalog (`scripts/sources/exercisedbpro-snapshot.json`)

Local aliases and additions live in `scripts/catalog-local-overrides.json`. The generated output is `src/lib/catalog/exercises.generated.json`; `src/lib/catalog/exercises.ts` is a small typed wrapper used by the app.

### Rebuild the catalog

```bash
bun run catalog:build
```

### Refresh a snapshot (one-time, requires network)

```bash
# wger — no credentials needed
bun run catalog:ingest:wger

# ExerciseDB — requires a RapidAPI key
RAPIDAPI_KEY=<your-key> bun run catalog:ingest:exercisedb
```

Commit the updated snapshot file(s) and re-run `catalog:build`.

### Re-ingest ExerciseDB Pro (one-time, requires local data)

ExerciseDB Pro was ingested from a locally downloaded dataset. If the source file is available:

```bash
# Requires exerciseDBpro720px/exerciseData_complete.json at the repo root
# Also requires exercises.generated.json to exist — run catalog:build first
bun scripts/ingest/ingest-exercisedbpro.mjs
```

This writes `scripts/sources/exercisedbpro-snapshot.json` and a review file (`exercisedbpro-review.txt`) listing uncertain matches. Commit the snapshot and re-run `catalog:build`.

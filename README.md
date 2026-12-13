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

Already have a routine? Choose **Import** to paste or upload [routine Markdown](./docs/routine-markdown.md) or JSON, or **Routines → New routine** to build it manually.

1. Fill in **Profile** with your goals, available equipment and schedule. You can also start without a profile.
2. Open **Prompt Studio**. Describe the routine you want, choose one or more coaches and select which profile details to share. **Preview** shows the exact text that **Copy prompt** puts on your clipboard.
3. Paste the prompt into your AI chat. Discuss the plan, then send `GENERATE IT` in all caps when you want the routine. Prompt Studio asks for Markdown by default. Choose **JSON** under **Routine format** to use the previous format. In Iris, tap the format above **Copy prompt** to open these settings.
4. Go to **Import**, paste the whole routine and review the exercise matches, weights and weekly changes. Save the routine to find it in **Routines**.

To build on your recent training, tap **Plan my next block** under the brief. Choose two or four weeks, a routine and the lifts to include. **Review recap** lets you edit the dates and sets before adding them to the prompt. The recap uses completed workouts and leaves out skipped sessions, notes and free-text cells. Profile and injury settings apply separately. Check **Preview** to see exactly what you’ll share.

The studio keeps your draft in memory as you move between screens. Reloading the app or choosing **Reset prompt** clears the draft. Save a preset to reuse coach selections, edited instructions, field choices, routine format and optional coaching. Your routine brief, training recap and temporary injuries belong only to the current draft.

### Logging a workout

- Go to **Today** to see the next incomplete workout in your active routine.
- Tap an exercise name to see **Last time**. On your phone, tap a previous set to load its weight and reps into the next empty set. Adjust the numbers and tap **Log set**. Tap **Repeat** for another identical set. **Undo** is available for eight seconds.
- The bottom bar follows the exercise you tap and switches to **Finish workout** after the final set. Tap the three dots beside it to finish early, add a day note, skip the day or turn on **Auto-start rest**. You can also type directly into any set cell.
- Automatic rest starts after a recorded set or a full superset or circuit round. The timer uses the exercise’s rest interval, with a 90-second fallback. An explicit zero means no rest. Tap the countdown to pause or resume, **+30s** to extend it or **Skip** to dismiss it.
- If equipment is busy, choose **More → Replace** before logging that exercise. Filter by available equipment and check the last weight for each alternative. Select **Keep the original load** only if you want to carry it over, then review the change.
- When you finish, tap a change under **Since last time** to compare the original sets. Comparisons use the same exercise variation and a shared load or rep count.
- In **History → Movements**, open a lift and choose a rep count to see your heaviest matching set and its date. **History → Sessions** lets you open a whole workout by week, including its notes. **Profile** shows your training heatmap and bodyweight history.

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

The Library and exercise pickers use [Open Exercise Codes (OEC)](docs/oec.md) to group synonyms. Search for `BB Curl`, `Curl – Barbell` or `SFA1.EQBB` to find Barbell Curl. Open **Other setups** to use a previous version with its own weight history. The catalog works offline after installation.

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

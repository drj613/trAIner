# Open Exercise Codes in trAIner

trAIner uses [Open Exercise Codes (OEC)](https://github.com/drj613/open-exercise-codes) directly as its single built-in exercise catalog and identity model. Every built-in exercise ID is an OEC expression (for example `SFA1.EQBB` for Barbell Curl, `SHA3.EQMC` for Machine Hip Thrust, or `SQA1.EQBB.RKHB` for High-Bar Back Squat).

Search in the Library or Import review by readable exercise name, common abbreviation (such as `RDL`, `OHP`, `BB Curl`), or OEC code. Each exercise shows its OEC code, movement pattern, equipment, modifiers, and muscle targets.

## Importing a routine

Readable names, common abbreviations, and OEC codes all resolve locally using the bundled OEC compositional resolver.

- **Exact & semantic matching:** Names like `Machine Hip Thrust`, `Barbell Romanian Deadlift`, `Backward Sled Drag`, or `Standing Cable Hip Abduction` resolve directly to their OEC expression — including dynamically composed valid OEC codes (for example `SGA1.EQCB.BPST`) when the base movement and modifiers are valid in the OEC registry.
- **Ambiguous names:** Broad names that omit a key setup detail (such as `Back Squat` or `Bench Press`) prompt you to choose the specific OEC variation in Import Review.
- **Explicit OEC codes:** A code can go directly in the exercise name field (e.g. `SHA1.EQBB.EXCN` for Clean Deadlift) or in a verified `oec` reference on JSON drafts. Invalid codes and mismatched references stay flagged for correction.
- **Custom exercises:** Unmatched exercises can still be mapped manually, remembered as a personal alias, or kept as custom exercises.

Drafts can carry a verified reference alongside a readable name to preserve exact identity across an edit or re-import:

```json
{
  "name": "Barbell Curl",
  "sets": 3,
  "reps": "8",
  "oec": {
    "system": "urn:uuid:8ddaa3cf-18c0-4b4c-bb0e-b914e5a4cc5c",
    "registryRelease": "trainer-draft-2",
    "mappingRelease": "trainer-private-2",
    "code": "SFA1.EQBB",
    "versionId": "SFA1.EQBB"
  }
}
```

## What stays local & backwards compatibility

All OEC matching runs 100% locally in the browser with no external network requests. The app ships three compact checked-in OEC bundles under `src/lib/oec/`:

- `registry.generated.json` — the OEC registry (registered expressions, movement base concepts, and modifier axes).
- `mapping.generated.json` — OEC lexical rules and synonyms used by the compositional resolver.
- `metadata.generated.json` — release manifest, per-base muscle profiles, and legacy ID redirects.

Existing workout logs, programs, saved aliases, normalization overrides, and backups created with pre-OEC trAIner IDs (such as `barbell-curl` or `hip-thrust-machine`) are transparently redirected to their corresponding OEC codes via `legacyRedirects`. IndexedDB remains at v10 and backup export remains at v2 with no destructive migration required.

## Verification and syncing from OEC

Normal builds use the checked-in bundles in `src/lib/oec/`. Run the verification checks from the app root:

```sh
bun run catalog:check
bun run typecheck
bun run lint
bun run test
bun run test:e2e
```

To sync the checked-in OEC bundles from a local checkout of `open-exercise-codes` (built into `dist/trainer/`):

```sh
bun run oec:sync /path/to/open-exercise-codes
bun run catalog:check
```

`oec:sync` validates the source OEC bundle, strips unused build-only tables (`ledger`, `semanticDiff`, `lexicalRules.catalogue`), computes base-concept muscle profiles and legacy ID redirects, and writes the three generated JSON files in `src/lib/oec/`. `catalog:check` verifies every registered OEC expression, metadata entry, and mapping rule.

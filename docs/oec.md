# Open Exercise Codes in trAIner

The Library shows one preferred name for each approved synonym group. Search by a familiar label, an approved abbreviation or an OEC code. Expand a result to see its code, how specific it is and any other setups. Select the setup you used to see its previous weights. The same exercise on different machines can have different load scales.

For example, **Barbell Curl**, **Biceps Curls With Barbell** and **Curl – Barbell** share `SFA1.EQBB`. Each has a separate history. A program that says **BB Curl** displays **Barbell Curl**. One that says **Curl – Barbell** also displays **Barbell Curl**, with the original setup shown in the import preview. The previous sets come from `curl-barbell` in the second case.

## Importing a routine

Readable names still work. The importer checks whole names and approved aliases, honors personal mappings and keeps the original JSON. Some older search terms need confirmation because they omit a detail. For example, a 90/90 stretch could mean a different task from a hip switch. Unspecified movements and alternatives keep their existing choice or custom flow.

A code can go in the name field. `SHA1.EQBB.EXCN` identifies Clean Deadlift. `CCA1` needs a selection because Burpee and 4-count burpees share it. An incomplete match can require a choice even when there is only one suggestion. Invalid codes and mismatched references stay available to correct. A sequence or choice remains one catalog entry and never creates extra logged sets.

Drafts can carry a verified reference alongside a readable name. This example keeps a particular setup across an edit or re-import.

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
    "versionId": "curl-barbell"
  }
}
```

The reference must agree with the name and any supplied version. Draft serialization emits it only for a fully specified single exercise. A variant that changes the exercise includes its own name. A dose-only variant inherits the base setup. AI edits keep an existing unique setup when repeating its name. If two different setups have the same name, carry their references through the edit.

## What stays local

The app ships a compact offline index of the pinned catalog. It covers 3,510 built-in IDs, 2,970 preferred names and 532 approved alias spellings. The index supports exact lookups within this draft. Free-form descriptions outside the index still use trAIner’s review flow. No external lookup service receives routine text or history.

The workout slot identifies a prescription. The concrete exercise ID identifies a setup. OEC describes movement and supplies the preferred display grouping. Some codes describe several preferred groups. Changing groups must never create a history redirect. Existing metadata, corrections, filters, units, workout snapshots and volume analysis stay attached to the original records. A known custom ID wins over a same-named built-in when reading history. The name-only fallback remains unchanged.

There is no installation-time database write or schema upgrade for OEC. IndexedDB stays at v10 and backup export stays at v2. Reverting the integration leaves existing records readable by the previous build. Keep the original backup when testing a release change.

## Verification and regeneration

Normal builds use the checked-in table. Run the checks from the app root.

```sh
bun run catalog:check
bun run typecheck
bun run lint
bun run test --runInBand
bun run test:e2e:production
```

The production build includes the index in the initial app bundle. The service worker caches that bundle and its styles at installation. The mobile regression test checks the cache before the first offline reopen, swaps setups, reuses a set, reloads and completes the workout.

To reproduce the table with a local copy of the pinned OEC profile in `dist/trainer`, run the following commands.

```sh
bun run oec:generate /path/to/open-exercise-codes
bun run catalog:check
```

The generator verifies the exact source catalog, manifest, registry, mapping, canonical groups and crosswalk. It writes only ID relationships, codes, match precision, approved alias indexes and release metadata. Keep the source bundles outside this repository. The checked-in verifier rejects changes to either the source bytes or the output. To adopt a new release, reconcile entries by ID, check changed groups and alias ownership, then update the pinned digests and tests together. The preferred ID must match the approved display name within its group. Array order has no identity meaning.

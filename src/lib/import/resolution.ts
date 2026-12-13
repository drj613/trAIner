import type {
  ImportWarning,
  ExerciseSuggestion,
  ProgramDocument,
  ProgramDay,
  ProgramExercise,
  ProgramOverride,
} from "@/lib/programs/types";
import { baseExercisePath, overrideExercisePath } from "@/lib/import/paths";
import { getOverrideReplacementDays } from "@/lib/programs/overrides";
import { prepareImportName } from "@/lib/catalog/identity";
import { oecCodeInput, resolvedCodeLabel } from "@/lib/catalog/oec";
import { normalizeExerciseName } from "@/lib/catalog/normalize";
import { disambiguationsByNormalizedName } from "@/lib/catalog/registries";
import { lookupCatalogExercise, resolveCatalogMuscles } from "@/lib/analysis/muscles";

export const CUSTOM_ID = "__custom__";

/**
 * The token a remembered alias for this raw name will be STORED under, which is
 * the token `resolveName` looks one up by (`identity.ts:280-286`).
 *
 * The same rule as `aliasRepo.rememberedAliasToken`, expressed here from the
 * catalogue primitives rather than imported from it: this module is pure rules
 * and must not drag IndexedDB into its import graph. The shared rule is
 * `prepareImportName` itself — there is no second rule to drift from.
 */
function storedAliasToken(rawName: string): string {
  return prepareImportName(rawName, disambiguationsByNormalizedName).normalizedName;
}

/**
 * Why a remembered alias for this raw name could never take effect, or
 * `undefined` when there is no objection.
 *
 * Two names in the catalogue's rule set produce a row nothing can ever read:
 *
 *  - a `reject-alternative` name ("X or Y"). `resolveName` returns a standalone
 *    result for it BEFORE it consults the alias table (`identity.ts:281`), so no
 *    stored alias can govern it, whatever token it is filed under.
 *  - a name that is nothing but annotations ("Competition", "pain free"), which
 *    prepares to the empty string. Both stores refuse an empty token before
 *    opening a transaction, so the tick can only ever produce a thrown error.
 *
 * Either way the tick would report success and change nothing, which is the
 * failure mode this whole effort exists to remove. The refusal is a sentence
 * rather than a boolean because the user has to be told, and told what to do.
 */
export function unrememberableReason(rawName: string): string | undefined {
  const prepared = prepareImportName(rawName, disambiguationsByNormalizedName);
  if (prepared.hasAlternative) {
    return `“${rawName}” names more than one exercise, so nothing could look a mapping for it up again. Used for this import only — change the name in the JSON to the one exercise you did.`;
  }
  if (!prepared.normalizedName) {
    return `“${rawName}” leaves no exercise name once its annotations are set aside, so there is nothing to remember. Used for this import only — change the name in the JSON to the exercise you did.`;
  }
  return undefined;
}

const AUTO_CUSTOM_SECTION_TYPES = new Set(["warmup", "cooldown"]);

export type ResolutionItem = {
  path: string;
  rawName: string;
  sectionType: string;
  suggestions: ExerciseSuggestion[];
  requiresChoice?: boolean;
  issue?: string;
};

export type Resolution = {
  path: string;
  canonicalId: string;
};

// One import occurrence needing a decision. `path` is the AUTHORITATIVE
// address — grouping is a presentation convenience, and patching always goes
// back through these paths (see applyResolutions). Two occurrences that share
// a name are never collapsed into one identity.
export type ResolutionOccurrence = {
  path: string;
  rawName: string;
  kind: "underspecified" | "unmatched";
  candidates: ExerciseSuggestion[];
};

// A derived (never persisted) view: every occurrence sharing a resolution kind
// and a normalized raw name, so the user makes ONE decision that fans out to
// all of them. `remember` starts false — an ordinary grouped choice is local
// to this import, and only an explicit Remember tick (the spec's
// `Remember this interpretation` action) marks the group for alias
// persistence.
export type ResolutionGroup = {
  groupKey: string;
  normalizedRawName: string;
  kind: "underspecified" | "unmatched";
  occurrences: ResolutionOccurrence[];
  occurrenceCount: number;
  remember: boolean;
};

// Shared by extractUnresolvedExercises and groupResolutionOccurrences so the
// two surfaces can never disagree about which warnings are exercise
// resolutions. Structural warnings (duplicate day number, unsupported nested
// override variant, unknown section type) carry no `rawName` and never match
// the legacy message shape, so they stay out of both — and, because neither
// function mutates `warnings`, they survive untouched in the program.
function exerciseWarningName(warning: ImportWarning): string | undefined {
  if (warning.rawName !== undefined) return warning.rawName;
  // Warnings persisted before `rawName` existed: recover the name from the
  // one message shape the old parser produced.
  if (/^.+ was imported without a catalog match\.$/.test(warning.message)) {
    return warning.message.split(" was imported")[0];
  }
  return undefined;
}

export function extractUnresolvedExercises(
  warnings: ImportWarning[],
): ResolutionItem[] {
  const items: ResolutionItem[] = [];
  for (const w of warnings) {
    const rawName = exerciseWarningName(w);
    if (rawName === undefined) continue;
    items.push({
      path: w.path,
      rawName,
      sectionType: w.sectionType ?? "strength",
      suggestions: w.suggestions ?? [],
      ...(w.code === "oec-unresolved" || oecCodeInput(rawName) !== undefined ? { requiresChoice: true } : {}),
      ...(w.code === "oec-unresolved" ? { issue: w.message } : {}),
    });
  }
  return items;
}

/**
 * Groups the occurrences that still need a decision by
 * `${kind}:${normalizeExerciseName(rawName)}`.
 *
 * Kind is part of the key on purpose: an underspecified `back squat` (a
 * movement whose concrete version is missing) and an unmatched `back squat`
 * (no identity at all) offer different choices, so they must not share one
 * selector even though their normalized text is identical.
 *
 * Group order is first-appearance order and occurrence order is warning order,
 * both of which follow the parse walk (base days, then their variants, then
 * override replacement days). No path is ever dropped or merged: a repeated
 * name FANS OUT to every path, and structural safeguards stay authoritative —
 * `applyResolutions` still refuses to patch a day whose path is ambiguous, so
 * a grouped choice cannot bypass them.
 *
 * A warning with no `resolutionKind` predates the tri-state matcher and counts
 * as `unmatched`; that is the only kind the old two-state matcher produced.
 */
export function groupResolutionOccurrences(warnings: ImportWarning[]): ResolutionGroup[] {
  const groups = new Map<string, ResolutionGroup>();
  for (const warning of warnings) {
    const rawName = exerciseWarningName(warning);
    if (rawName === undefined) continue;
    const kind = warning.resolutionKind ?? "unmatched";
    const normalizedRawName = normalizeExerciseName(rawName);
    const groupKey = `${kind}:${normalizedRawName}`;
    const occurrence: ResolutionOccurrence = {
      path: warning.path,
      rawName,
      kind,
      candidates: warning.suggestions ?? [],
    };
    const existing = groups.get(groupKey);
    if (existing) {
      existing.occurrences.push(occurrence);
      existing.occurrenceCount = existing.occurrences.length;
      continue;
    }
    groups.set(groupKey, {
      groupKey,
      normalizedRawName,
      kind,
      occurrences: [occurrence],
      occurrenceCount: 1,
      remember: false,
    });
  }
  return [...groups.values()];
}

/**
 * Pre-fills only the decisions that are NOT a catalogue-identity choice:
 * warmup/cooldown items and items with no suggestion at all become custom
 * exercises, exactly as before.
 *
 * It deliberately does NOT pick a concrete exercise. Fuzzy similarity is
 * suggestion-only, so an underspecified set is never auto-selected and a fuzzy
 * suggestion is never finalized just because it scores highly (the old `0.65`
 * threshold did both, which silently answered the very question the
 * disambiguation flow exists to ask — and then persisted that guess as a
 * global alias).
 */
export function buildInitialResolutions(
  items: ResolutionItem[],
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const item of items) {
    if (!item.requiresChoice && (AUTO_CUSTOM_SECTION_TYPES.has(item.sectionType) || item.suggestions.length === 0)) {
      result[item.path] = CUSTOM_ID;
    }
  }
  return result;
}

export type AliasSaveInput = {
  alias: string;
  canonicalExerciseId: string;
  provenance: "remembered";
};

/**
 * Collapses resolved items down to one alias-save per normalizedAlias. A
 * week-4 deload/override day can reuse the same exercise name as a base
 * day, producing multiple resolved items with the same rawName; saving
 * each once avoids redundant writes and a same-key race when saves run
 * concurrently (aliases' `by-normalized-alias` index in appDb.ts is
 * unique).
 *
 * CONFLICT HANDLING: the global alias table is a permanent "this raw name →
 * this canonical exercise" memory used to auto-resolve FUTURE imports. If the
 * same normalized name resolved to DIFFERENT canonical ids across occurrences
 * (e.g. an ambiguous "Press" mapped to bench in one slot and overhead in
 * another), we must NOT silently persist an arbitrary winner — that would
 * poison every later import of that name. Conflicting names are dropped from
 * the global save entirely. The imported program is unaffected: each
 * occurrence's own choice is applied to the program by applyResolutions; only
 * the global alias write is skipped for the conflicting name.
 */
export function dedupeAliasResolutions(
  resolvedItems: { path: string; rawName: string }[],
  resolutions: Record<string, string>,
): AliasSaveInput[] {
  const byNormalizedAlias = new Map<string, { input: AliasSaveInput; conflict: boolean }>();
  for (const item of resolvedItems) {
    const canonicalExerciseId = resolutions[item.path];
    // An undecided occurrence and a "keep as custom" one are not catalogue
    // identities, so neither can be remembered. Callers used to pre-filter
    // these; the skip lives here so the contract this function advertises
    // ("resolved items") is enforced where it is relied on.
    if (!canonicalExerciseId || canonicalExerciseId === CUSTOM_ID) continue;
    // A name no stored alias could ever govern. The UI refuses the tick in
    // words, and this is the second half of the same refusal: nothing reaches
    // the store that the store could only ignore or reject.
    if (unrememberableReason(item.rawName) !== undefined) continue;
    // Keyed on the token the alias will be STORED under, which is the token the
    // resolver reads (`storedAliasToken`). Two duration variants of one name
    // share it, so they are one mapping: keying them apart would hand
    // `saveMany` two answers for one index key, and it rejects the whole batch
    // rather than one name.
    const normalized = storedAliasToken(item.rawName);
    const existing = byNormalizedAlias.get(normalized);
    if (!existing) {
      byNormalizedAlias.set(normalized, {
        input: { alias: item.rawName, canonicalExerciseId, provenance: "remembered" },
        conflict: false,
      });
    } else if (existing.input.canonicalExerciseId !== canonicalExerciseId) {
      existing.conflict = true;
    }
  }
  return [...byNormalizedAlias.values()].filter((e) => !e.conflict).map((e) => e.input);
}

/**
 * The one concrete exercise this group could be remembered as, or `undefined`
 * if it cannot be remembered at all.
 *
 * Spec: a remembered alias cannot be ambiguous. `undefined` therefore covers
 * three cases the UI treats identically (Remember is disabled):
 *  - the occurrences were resolved separately to DIFFERENT ids,
 *  - at least one occurrence is still undecided,
 *  - the agreed answer is "keep as custom", which is not a catalogue identity.
 *
 * It deliberately does NOT consider the group's stored count. A group whose
 * decision reaches zero stored exercises (a structurally ambiguous day) can
 * still be remembered, and that is correct: an alias is a statement about what
 * the NAME means, not about what this one routine does with it. The row already
 * says the decision won't apply here; refusing to remember it as well would
 * throw away a true statement because of an unrelated structural problem in the
 * paste. Raised as a possible oversight in review and kept on purpose.
 */
export function rememberableTarget(
  group: ResolutionGroup,
  resolutions: Record<string, string>,
): string | undefined {
  const chosen = new Set(group.occurrences.map((occurrence) => resolutions[occurrence.path]));
  if (chosen.size !== 1) return undefined;
  const [only] = [...chosen];
  if (!only || only === CUSTOM_ID) return undefined;
  return only;
}

/**
 * The aliases an import should persist: ONLY groups the user explicitly marked
 * with the Remember tick. An ordinary grouped or occurrence-level
 * choice is local to this import and produces nothing here — which is why an
 * import that remembers nothing performs no alias write and dispatches no
 * identity event at all.
 *
 * Marked groups still run through `dedupeAliasResolutions`, so the existing
 * conflict-dropping behaviour is preserved when two marked groups (e.g. an
 * underspecified and an unmatched `press`) share one normalized token but
 * disagree about the target.
 */
export function rememberedAliasInputs(
  groups: ResolutionGroup[],
  resolutions: Record<string, string>,
): AliasSaveInput[] {
  const occurrences = groups
    .filter((group) => group.remember && rememberableTarget(group, resolutions) !== undefined)
    .flatMap((group) => group.occurrences);
  return dedupeAliasResolutions(occurrences, resolutions);
}

// A placeholder target for the counting pass: `applyResolutions` only patches
// (and therefore only counts) an id that is non-empty and not CUSTOM_ID. The
// patched program is discarded — only the counts leave this function — so the
// value never reaches storage or the UI.
const STORED_COUNT_PROBE = "__stored-count-probe__";

/**
 * How many STORED exercises each group's one decision will actually change —
 * the number the user is shown ("used 8 times").
 *
 * This is not `occurrenceCount`. `occurrenceCount` counts warning paths, and a
 * base-day path expands into one stored exercise per week-clone, so a 4-week
 * routine with a single `Back Squat` has ONE path and FOUR stored exercises.
 *
 * The count comes from `applyResolutionsWithStats` — the real patch reporting
 * what it did — rather than from re-deriving the addressing rules or walking
 * the patched tree a second time. That is the point: the count is a promise
 * about the routine, so it has to be whatever the patch actually does,
 * including the name guards, the refusal to touch a structurally ambiguous day
 * (which yields 0), single-addressing of override replacement paths, and the
 * exclusion of variants nested inside an override replacement.
 */
export function storedOccurrenceCounts(
  program: ProgramDocument,
  groups: ResolutionGroup[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const group of groups) {
    counts[group.groupKey] = storedExerciseCount(
      program,
      group.occurrences.map(({ path }) => path),
    );
  }
  return counts;
}

/**
 * How many stored exercises this set of resolution paths addresses. Also what
 * the confirm step counts, so "N exercises mapped to catalog" and "used N
 * times" can never disagree about the same routine.
 */
export function storedExerciseCount(program: ProgramDocument, paths: string[]): number {
  const { patchedByPath } = applyResolutionsWithStats(
    program,
    paths.map((path) => ({ path, canonicalId: STORED_COUNT_PROBE })),
  );
  let total = 0;
  for (const count of patchedByPath.values()) total += count;
  return total;
}

export type RememberedAliasConflict = {
  input: AliasSaveInput;
  existingCanonicalExerciseId: string;
};

/**
 * Which remembered aliases would try to repoint a token that already means
 * something else. `aliasRepo.saveMany` rejects the whole batch in that case
 * (spec: it never silently changes an existing token to a different target),
 * so import save checks first and leaves the offending ones out — the routine
 * is saved either way and the user is told which name is already taken.
 *
 * `by-normalized-alias` is the index the store enforces, so comparison is on
 * the normalized token, never the display text.
 *
 * The two sides are compared by different rules on purpose, because they hold
 * different things:
 *
 * - a STORED row already holds a token, so it is re-normalized, which is the
 *   rule the runtime resolver applies (`identity.ts:285`). That is not
 *   `saveMany`'s rule — it keys the unique index on the stored token verbatim —
 *   but it is a superset of it, because `normalizeExerciseName` is idempotent
 *   (measured: identical output on a second pass for 200,003 inputs, being 200k
 *   fuzzed strings plus every catalogue name, alias and rule token). An earlier
 *   revision compared both tokens explicitly; the verbatim half could not be
 *   falsified by any input, because idempotence means it can never differ.
 * - an INPUT holds the raw name, so it goes through `storedAliasToken` —
 *   the token `aliasRepo` will actually store it under. On plain normalized text
 *   this check missed a collision with an annotated name, and the miss is not
 *   harmless: `saveMany` then rejects the whole batch instead of one name.
 */
export function rememberedAliasConflicts(
  inputs: AliasSaveInput[],
  existing: { normalizedAlias: string; canonicalExerciseId: string }[],
): RememberedAliasConflict[] {
  const byToken = new Map<string, string>();
  for (const row of existing) {
    const token = normalizeExerciseName(row.normalizedAlias);
    if (token && !byToken.has(token)) byToken.set(token, row.canonicalExerciseId);
  }
  const conflicts: RememberedAliasConflict[] = [];
  for (const input of inputs) {
    const occupiedBy = byToken.get(storedAliasToken(input.alias));
    if (occupiedBy !== undefined && occupiedBy !== input.canonicalExerciseId) {
      conflicts.push({ input, existingCanonicalExerciseId: occupiedBy });
    }
  }
  return conflicts;
}

// A day number is ambiguous within its week when two or more base days
// declared the same number (e.g. `[{day:3},{day:3}]`). Legitimate weekly
// expansion also produces multiple ProgramDay entries sharing a dayNumber,
// but those are distinguished by weekNumber, so they are never ambiguous.
function dayGroupKey(day: ProgramDay): string {
  return `${day.weekNumber ?? "base"}:${day.dayNumber}`;
}

function findAmbiguousDayGroups(days: ProgramDay[]): Set<string> {
  const counts = new Map<string, number>();
  for (const day of days) {
    const key = dayGroupKey(day);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const ambiguous = new Set<string>();
  for (const [key, count] of counts) {
    if (count > 1) ambiguous.add(key);
  }
  return ambiguous;
}

export function applyResolutions(
  program: ProgramDocument,
  resolutions: Resolution[],
): ProgramDocument {
  return applyResolutionsWithStats(program, resolutions).program;
}

/**
 * `applyResolutions` plus a count, per resolution path, of how many STORED
 * exercises it actually patched.
 *
 * One base-day path addresses one exercise per week-clone, an override path
 * addresses exactly one, and a path inside a structurally ambiguous day
 * addresses none — so this count is the only honest answer to "how many
 * exercises does this decision change", and it comes from the patch itself
 * rather than from a second traversal that could disagree with it.
 */
export function applyResolutionsWithStats(
  program: ProgramDocument,
  resolutions: Resolution[],
): { program: ProgramDocument; patchedByPath: Map<string, number> } {
  const resMap = new Map(resolutions.map((r) => [r.path, r.canonicalId]));
  // Populated ONLY when an exercise is successfully patched (a resolution
  // existed for its path and it didn't already have a canonicalExerciseId).
  // Used below to drop exactly those warnings — a failed/absent resolution
  // must leave its warning in place.
  const resolvedPaths = new Set<string>();
  // Same population rule, but counting: one entry per patched stored exercise.
  const patchedByPath = new Map<string, number>();
  const recordPatch = (path: string) => {
    resolvedPaths.add(path);
    patchedByPath.set(path, (patchedByPath.get(path) ?? 0) + 1);
  };

  // path -> exercise warning, built from the pre-filter warning set (warnings are only
  // filtered at the very end, so this map is complete during patching). This
  // is what lets patching NAME-GUARD each slot: a resolution only lands on the
  // clone whose `name` matches the warning's rawName, preventing base<->variant
  // cross-patching when a variant swap occupies the same slot as its base.
  const exerciseWarnings = new Map<string, ImportWarning>();
  for (const w of program.import?.warnings ?? []) {
    if (w.rawName !== undefined) exerciseWarnings.set(w.path, w);
  }
  const allKnownPaths = new Set<string>([...resMap.keys(), ...exerciseWarnings.keys()]);

  function patchExercise(ex: ProgramExercise, basePath: string, week: number | "template"): ProgramExercise {
    if (ex.canonicalExerciseId) return ex;
    // Template rows receive only confirmed base choices. A positional binding
    // to a first-week substitution says nothing about the repeating exercise.
    if (week === "template" && !resolvedPaths.has(basePath)) return ex;
    // Candidate paths for this slot: the base path plus any `.variants.{v}`
    // path known to resolutions or warnings for this slot.
    const candidatePaths = [basePath];
    for (const key of allKnownPaths) {
      if (week !== "template" && key.startsWith(`${basePath}.variants.`)) candidatePaths.push(key);
    }
    // Name guard: only the candidate whose warning rawName equals ex.name may
    // patch this exercise — blocks base<->variant cross-patching in BOTH
    // directions.
    for (const p of candidatePaths) {
      const warning = exerciseWarnings.get(p);
      if (warning?.rawName === ex.name) {
        const id = resMap.get(p);
        if (id && id !== CUSTOM_ID) {
          if (week !== "template") recordPatch(p);
          const resolved = { ...ex, name: resolvedCodeLabel(ex.name, id), canonicalExerciseId: id };
          const defaults = warning.catalogMuscles;
          const catalogItem = defaults ? lookupCatalogExercise(resolved) : undefined;
          const muscles = catalogItem ? resolveCatalogMuscles(catalogItem) : undefined;
          if (defaults && muscles) {
            resolved.tags = { ...ex.tags };
            if (week === "template" || !defaults.primaryExcept.includes(week)) resolved.tags.primary = muscles.primary;
            if (week === "template" || !defaults.secondaryExcept.includes(week)) resolved.tags.secondary = muscles.secondary;
          }
          return resolved;
        }
        return ex; // matched the guard but no usable resolution; stop
      }
    }
    // Fallback: the base path carries no warning entry (e.g. a hand-built
    // program with no import warnings, or a name matched at import). Retain
    // the pre-variant behavior — patch by base path alone. In the real import
    // flow every unmatched exercise HAS a warning, so this only preserves
    // legacy/no-warning callers.
    if (!exerciseWarnings.has(basePath)) {
      const id = resMap.get(basePath);
      if (id && id !== CUSTOM_ID) {
        if (week !== "template") recordPatch(basePath);
        return { ...ex, canonicalExerciseId: id };
      }
    }
    return ex;
  }

  // buildPath maps (sectionIndex, groupIndex, exerciseIndex) -> warning/
  // resolution path. Callers bind this to either baseExercisePath or
  // overrideExercisePath so base and override traversal share the exact
  // same patch logic below.
  function patchDay(
    day: ProgramDay,
    buildPath: (sectionIndex: number, groupIndex: number, exerciseIndex: number) => string,
    week: number | "template" = day.weekNumber ?? 1,
  ): ProgramDay {
    return {
      ...day,
      sections: day.sections.map((section, si) => ({
        ...section,
        groups: section.groups.map((group, gi) => ({
          ...group,
          exercises: group.exercises.map((ex, ei) => patchExercise(ex, buildPath(si, gi, ei), week)),
        })),
      })),
    };
  }

  const ambiguousDayGroups = findAmbiguousDayGroups(program.days);
  function patchBaseDay(day: ProgramDay, week: number | "template"): ProgramDay {
    if (ambiguousDayGroups.has(dayGroupKey(day))) return day;
    return patchDay(day, (si, gi, ei) => baseExercisePath(day.dayNumber, day.templateWeek, si, gi, ei), week);
  }
  const days = program.days.map(day => patchBaseDay(day, day.weekNumber ?? 1));
  const editing = program.editing && resolvedPaths.size ? {
    ...program.editing,
    templateDays: program.editing.templateDays.map(day => patchBaseDay(day, "template")),
  } : program.editing;

  function patchOverride(override: ProgramOverride, overrideIndex: number): ProgramOverride {
    const replacementDays = getOverrideReplacementDays(override);
    // Ambiguity is scoped to this override's own replacement days — the
    // overrideIndex prefix already keeps different overrides' paths apart.
    const ambiguousInOverride = findAmbiguousDayGroups(replacementDays);
    const patchedDays = replacementDays.map((d) => {
      if (ambiguousInOverride.has(dayGroupKey(d))) return d;
      return patchDay(d, (sectionIndex, groupIndex, exerciseIndex) =>
        overrideExercisePath(overrideIndex, d.dayNumber, d.templateWeek, sectionIndex, groupIndex, exerciseIndex),
      );
    });
    // Preserve the stored shape: single replacement stays single, array
    // replacement stays an array. Never rewrite it to the other shape.
    const replacement = Array.isArray(override.replacement) ? patchedDays : patchedDays[0];
    return { ...override, replacement };
  }

  const overrides = program.overrides.map((o, i) => patchOverride(o, i));

  const importSection = program.import
    ? { import: { ...program.import, warnings: program.import.warnings.filter((w) => !resolvedPaths.has(w.path)) } }
    : {};

  return {
    program: { ...program, days, overrides, ...(editing && { editing }), ...importSection },
    patchedByPath,
  };
}

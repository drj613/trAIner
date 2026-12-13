import { matchExercise, type MatchExerciseContext, type MatchResult } from "@/lib/catalog/match";
import { normalizeExerciseName, toTitleCase } from "@/lib/catalog/normalize";
import { resolveCatalogMuscles } from "@/lib/analysis/muscles";
import { oecCodeInput, oecForItem, oecForName, oecRelease, readOecReference, resolvedCodeLabel } from "@/lib/catalog/oec";
import { prepareImportName, type IdentityAlias } from "@/lib/catalog/identity";
import { disambiguationsByNormalizedName } from "@/lib/catalog/registries";
import { normalizeSectionType } from "@/lib/programs/domain";
import type { AliasDocument, ID, ImportWarning, ProfileDocument, ProgramDay, ProgramDocument, ProgramExercise, ProgramGroup, ProgramOverride, ProgramSection, ProgressionRule, UserExerciseDocument } from "@/lib/programs/types";
import { emptyTags } from "@/lib/programs/types";
import { normalizePrescription, validateProgram } from "@/lib/programs/validation";
import { deriveEditingMetadata } from "@/lib/programs/editMetadata";
import { sanitizePrescriptionLoad } from "@/lib/workout/exerciseSwap";
import { looksLikeMarkdown, parseMarkdownRoutine } from "./markdown";
import { parseLooseJson, type RecoveryReason } from "@/lib/import/sanitizeJson";
import { baseExercisePath, overrideExercisePath } from "@/lib/import/paths";
import { diagnoseImportOverrides } from "@/lib/programs/overrideDiagnostics";

// Builds the ImportWarning path for an exercise at a given position. Base
// days use `baseExercisePath`; override replacement days use
// `overrideExercisePath` bound to their override index. Threaded through
// normalizeDay -> normalizeSection -> normalizeGroup so every exercise
// warning path (base or override) is built through the shared path
// builders in @/lib/import/paths — never hand-assembled.
type ExercisePathBuilder = (
  dayNumber: number,
  templateWeek: number | undefined,
  sectionIndex: number,
  groupIndex: number,
  exerciseIndex: number,
) => string;

export class ImportError extends Error {
  reason: RecoveryReason;
  constructor(reason: RecoveryReason, message: string) {
    super(message);
    this.name = "ImportError";
    this.reason = reason;
  }
}

type ImportPayload = Record<string, unknown>;

// Everything the exercise matcher needs, bundled so it can be threaded through
// normalizeDay -> normalizeSection -> normalizeGroup -> normalizeExercise
// without four more positional parameters at every level. `matchContext` is
// optional at the public entry points. The UI passes the live corrections,
// while offline tools can use the bundled registries alone.
type MatchInputs = {
  aliases: readonly IdentityAlias[];
  userExercises: readonly UserExerciseDocument[];
  matchContext?: MatchExerciseContext;
  editingDay?: ProgramDay;
  markdownSource?: string;
};

function runMatch(name: string, inputs: MatchInputs, source: ImportPayload): MatchResult {
  const reference = source.oec;
  const explicitId = source.canonicalExerciseId;
  if (explicitId != null) {
    // Re-imported app records can carry a concrete ID even without OEC.
    // A different name must never silently substitute its preferred ID.
    const conflict: MatchResult = { kind: "unmatched", suggestions: [], nonIdentityAnnotations: [],
      issue: "Check the exercise name and the supplied setup ID." };
    if (typeof explicitId !== "string" || !explicitId.trim()) return conflict;
    const ref = readOecReference(reference);
    if (reference !== undefined && (!ref || (ref.versionId && ref.versionId !== explicitId))) return conflict;
    const code = oecCodeInput(name);
    if (ref || code !== undefined) {
      return matchExercise(name, inputs.aliases, inputs.userExercises, inputs.matchContext,
        { ...oecRelease, code, ...ref, versionId: explicitId });
    }
    const exact = matchExercise(explicitId, inputs.aliases, inputs.userExercises, inputs.matchContext);
    if (exact.kind !== "matched" || exact.item.id !== explicitId) return conflict;
    const entry = oecForItem(exact.item);
    if (entry && oecForName(name).some(owner => owner.preferredId === entry.preferredId)) return { ...exact, oec: entry };
    if (normalizeExerciseName(name) === normalizeExerciseName(exact.item.name)) return exact;
    return conflict;
  }
  if (inputs.editingDay && reference === undefined) {
    // The AI may echo just the visible label. Retain a known setup when
    // editing its dose. Two distinct setups require an explicit choice.
    const prior = inputs.editingDay.sections.flatMap(s => s.groups.flatMap(g => g.exercises))
      .filter(e => e.name.trim().toLowerCase() === name.trim().toLowerCase());
    const versions = new Set(prior.map(e => e.canonicalExerciseId));
    if (versions.size > 1) {
      return { kind: "unmatched", suggestions: [], nonIdentityAnnotations: [],
        issue: "More than one setup has this name. Include its original OEC reference or use the specific setup name." };
    }
    const id = prior[0]?.canonicalExerciseId;
    if (id) {
      const existing = matchExercise(id, inputs.aliases, inputs.userExercises, inputs.matchContext);
      if (existing.kind === "matched" && existing.item.id === id) return existing;
    }
  }
  const match = matchExercise(name, inputs.aliases, inputs.userExercises, inputs.matchContext, reference);
  // Old search terms can omit equipment or even name another task. Keep
  // those reachable as suggestions without assigning a new history to one.
  if (match.kind === "matched" && match.via === "alias" && !match.oec && oecForItem(match.item)
    && !oecForName(name).length && match.item.aliases.some(alias => normalizeExerciseName(alias) === normalizeExerciseName(name))) {
    return {
      kind: "underspecified", matchedModifierIds: [], nonIdentityAnnotations: [],
      candidates: [{ exerciseId: match.item.id, name: match.item.name, score: 1 }],
    };
  }
  return match;
}

function displayName(name: string, match: MatchResult): string {
  if (match.kind === "matched" && match.via === "user-alias") return resolvedCodeLabel(name, match.item.id);
  // Only substitute an approved, fully specified name. A broader code
  // can omit a setup detail that the lifter needs to see in the prescription.
  if (match.kind !== "matched" || match.oec?.precision !== "specified" || match.oec.kind !== "exercise") return name;
  // A concrete "Barbell Squat" would become a request for a new choice
  // if re-imported under the preferred but ambiguous "Barbell Back Squat".
  const rule = disambiguationsByNormalizedName.get(normalizeExerciseName(match.oec.canonicalName));
  if (rule?.kind === "underspecified-name") return match.item.name;
  if (oecCodeInput(name) === undefined && prepareImportName(match.oec.canonicalName, disambiguationsByNormalizedName).hasAlternative) {
    return name;
  }
  const canonical = match.oec.canonicalName;
  return /^[a-z]/.test(canonical) ? toTitleCase(canonical) : canonical;
}

// The typed resolution metadata a non-matched occurrence contributes to its
// ImportWarning. `underspecified` means the name resolved to a movement but
// omits a concrete choice, so parsing leaves `canonicalExerciseId` unset and
// the choice stays reachable; `unmatched` means no concrete identity at all.
// Both are grouped by (kind, normalized raw name) in resolution.ts.
function resolutionWarningFields(
  name: string,
  match: Exclude<MatchResult, { kind: "matched" }>,
): Omit<ImportWarning, "path" | "sectionType"> {
  if (match.kind === "underspecified") {
    return {
      message: `${name} needs a specific version chosen.`,
      rawName: name,
      suggestions: match.candidates,
      resolutionKind: "underspecified",
      candidateExerciseIds: match.candidates.map((candidate) => candidate.exerciseId),
      matchedModifierIds: match.matchedModifierIds,
      nonIdentityAnnotations: match.nonIdentityAnnotations,
    };
  }
  return {
    message: match.issue ? `${name} — ${match.issue}` : `${name} was imported without a catalog match.`,
    ...(match.issue && { code: "oec-unresolved" }),
    rawName: name,
    suggestions: match.suggestions,
    resolutionKind: "unmatched",
    nonIdentityAnnotations: match.nonIdentityAnnotations,
  };
}

// Parser-local carrier for exercise variants. `__variants` is attached to the
// normalized base exercise pre-expansion and is ALWAYS stripped before any
// exercise is stored — it must never appear on the exported ProgramExercise
// type or in program.days. See expandDays / the strip* helpers.
type NormalizedVariant = {
  weeks: number[];
  fields: Partial<
    Pick<
      ProgramExercise,
      "name" | "sets" | "reps" | "load" | "rest" | "tempo" | "notes" | "countsTowardVolume" | "tags"
      | "unit"
    >
  >;
  // Resolved match for the variant name, when the variant supplied a name.
  canonicalExerciseId?: ID;
  hasName: boolean;
};
type WithVariants = ProgramExercise & { __variants?: NormalizedVariant[] };

export type ImportReview = {
  program: ProgramDocument;
  warnings: ImportWarning[];
};

export function parseRoutine(
  input: string, profileSnapshot?: ProfileDocument, aliases: AliasDocument[] = [],
  userExercises: UserExerciseDocument[] = [], matchContext?: MatchExerciseContext,
): ImportReview {
  if (!looksLikeMarkdown(input)) return parseProgramJson(input, profileSnapshot, aliases, userExercises, matchContext);
  return buildProgram(parseMarkdownRoutine(input), profileSnapshot, {
    aliases, userExercises, matchContext, markdownSource: input,
  });
}

export function parseProgramJson(input: string, profileSnapshot?: ProfileDocument, aliases: AliasDocument[] = [], userExercises: UserExerciseDocument[] = [], matchContext?: MatchExerciseContext): ImportReview {
  const result = parseLooseJson(input);
  if (!result.ok) {
    const message =
      result.reason === "empty"
        ? "Paste the AI's JSON response first."
        : result.reason === "truncated"
          ? result.detail ?? "The pasted JSON looks cut off — paste the full response."
          : "The pasted content is not valid JSON.";
    throw new ImportError(result.reason, message);
  }
  if (!isRecord(result.value)) {
    throw new ImportError("not-object", "The pasted JSON must be an object.");
  }
  return normalizePayload(result.value, profileSnapshot, aliases, userExercises, matchContext);
}

export function normalizePayload(payload: ImportPayload, profileSnapshot?: ProfileDocument, aliases: readonly IdentityAlias[] = [], userExercises: readonly UserExerciseDocument[] = [], matchContext?: MatchExerciseContext, editingDay?: ProgramDay): ImportReview {
  return buildProgram(payload, profileSnapshot, { aliases, userExercises, matchContext, editingDay });
}

function buildProgram(payload: ImportPayload, profileSnapshot: ProfileDocument | undefined, matchInputs: MatchInputs): ImportReview {
  const { markdownSource } = matchInputs;
  const warnings: ImportWarning[] = [];
  diagnoseDiscardedContent(payload, warnings);
  const now = new Date().toISOString();
  const programId = newId("program");

  const baseDays = parseBaseDays(payload, warnings, matchInputs);

  if (baseDays.length === 0) {
    throw new ImportError(
      "no-days",
      'No workout days found. Make sure you\'re pasting the complete AI response — it should contain a "days" array.'
    );
  }

  // Duplicate-day diagnostics run on the normalized BASE-TEMPLATE days,
  // before expansion — expanded weekly copies legitimately share the same
  // declared day number, so checking post-expansion would misfire.
  diagnoseDuplicateBaseDayNumbers(baseDays, warnings);

  const lengthWeeks = coercePositiveInt(payload.weeks);
  // Variant diagnostics run on the BASE-TEMPLATE days (reading __variants)
  // before expansion strips the carrier. They only ADD warnings; expansion
  // itself already drops over-length weeks and applies "later wins".
  diagnoseVariants(baseDays, lengthWeeks, warnings);
  // Effective weeks are computed from the EXPANDED day set, not the raw
  // base template or the scalar `weeks` field — expansion is what actually
  // determines which weeks exist to be overridden. See diagnoseImportOverrides.
  const days = expandDays(baseDays, lengthWeeks);
  const overrides = parseOverrides(payload, programId, warnings, matchInputs);
  diagnoseImportOverrides(overrides, days, warnings);
  const progression = normalizeProgression(payload.progression);

  const program: ProgramDocument = {
    id: programId,
    title: stringFrom(payload.program_name ?? payload.programName ?? payload.title, "Imported Program"),
    description: optionalString(payload.description),
    source: "import",
    active: true,
    ...(lengthWeeks !== undefined ? { lengthWeeks } : {}),
    ...(profileSnapshot?.primaryGoal ? { goal: profileSnapshot.primaryGoal } : {}),
    ...(progression ? { progression } : {}),
    days,
    overrides,
    import: {
      rawJson: payload,
      ...(markdownSource !== undefined ? { rawMarkdown: markdownSource } : {}),
      warnings
    },
    profileSnapshot,
    createdAt: now,
    updatedAt: now
  };

  if (!stringFrom(payload.program_name ?? payload.programName ?? payload.title, "")) warnings.push({
    code: "program-title-defaulted", path: "program_name", originalValue: payload.program_name ?? payload.programName ?? payload.title,
    replacementValue: program.title, message: `Program title is missing; using "${program.title}".`,
  });

  program.editing = deriveEditingMetadata(program, baseDays);
  warnings.push(...validateProgram(program));

  return { program, warnings };
}

function parseBaseDays(
  payload: ImportPayload,
  warnings: ImportWarning[],
  matchInputs: MatchInputs
): ProgramDay[] {
  return detectDays(payload).map((day, index) => normalizeDay(day, index + 1, warnings, matchInputs));
}

// Report source objects dropped by arrayOfRecords. These diagnostics remain
// structural (no rawName), so they never enter the exercise-resolution queue.
function diagnoseDiscardedContent(payload: ImportPayload, warnings: ImportWarning[]): void {
  const warnArray = (value: unknown, path: string, label: string) => {
    if (value === undefined) return;
    if (!Array.isArray(value)) {
      warnings.push({ code: "content-skipped", path, originalValue: value, message: `${label} was not an array and was ignored.` });
      return;
    }
    value.forEach((entry, index) => {
      if (!isRecord(entry)) warnings.push({ code: "content-skipped", path: `${path}.${index}`, originalValue: entry, message: `Non-object ${label.toLowerCase()} content was ignored.` });
    });
  };
  const days = Array.isArray(payload.days) ? payload.days : Array.isArray(payload.weeks)
    ? payload.weeks.flatMap((week) => isRecord(week) && Array.isArray(week.days) ? week.days : [])
    : Array.isArray(payload.sections) ? [payload] : [];
  const sourceDays = Array.isArray(payload.days) ? payload.days : Array.isArray(payload.weeks)
    ? payload.weeks.flatMap((week, wi) => isRecord(week) && Array.isArray(week.days) ? week.days.map((day, di) => ({ day, path: `weeks.${wi}.days.${di}` })) : [])
    : Array.isArray(payload.sections) ? [{ day: payload, path: "days.0" }] : [];
  warnArray(payload.days, "days", "Days");
  if (Array.isArray(payload.weeks)) payload.weeks.forEach((week, wi) => {
    if (!isRecord(week)) warnings.push({ code: "content-skipped", path: `weeks.${wi}`, originalValue: week, message: "Non-object week content was ignored." });
    else warnArray(week.days, `weeks.${wi}.days`, "Week days");
  });
  void days;
  for (const { day, path } of sourceDays) {
    if (!isRecord(day)) continue;
    warnArray(day.sections, `${path}.sections`, "Sections");
    if (!Array.isArray(day.sections)) continue;
    day.sections.forEach((section, si) => {
      if (!isRecord(section)) return;
      const groups = section.exercise_groups ?? section.groups;
      const groupPath = section.exercise_groups !== undefined ? `${path}.sections.${si}.exercise_groups` : `${path}.sections.${si}.groups`;
      warnArray(groups, groupPath, "Groups");
      if (!Array.isArray(groups)) return;
      groups.forEach((group, gi) => {
        if (!isRecord(group)) return;
        warnArray(group.exercises, `${groupPath}.${gi}.exercises`, "Exercises");
      });
    });
  }
}

// Structural warning only (no rawName), so extractUnresolvedExercises never
// treats this as an exercise-resolution item. Must run on BASE days
// (pre-expandDays) — see call site in normalizePayload.
function diagnoseDuplicateBaseDayNumbers(baseDays: ProgramDay[], warnings: ImportWarning[]): void {
  const counts = new Map<number, number>();
  for (const day of baseDays) {
    counts.set(day.dayNumber, (counts.get(day.dayNumber) ?? 0) + 1);
  }
  for (const [dayNumber, count] of counts) {
    if (count > 1) {
      warnings.push({
        path: `days.${dayNumber}`,
        message: `Day ${dayNumber} is declared ${count} times. Duplicate base day numbers make exercise resolutions for this day ambiguous.`,
      });
    }
  }
}

// Variant diagnostics — all WARNINGS, never errors. Walks base days reading
// __variants and emits three warning classes: variants on a single-week
// program (ignored), variant weeks beyond program length (dropped), and
// duplicate weeks across variants (later wins). Structural warnings (no
// rawName) so extractUnresolvedExercises never treats them as resolution
// items. Expansion enforces the actual behavior; this only surfaces it.
function diagnoseVariants(baseDays: ProgramDay[], lengthWeeks: number | undefined, warnings: ImportWarning[]): void {
  const singleWeek = !lengthWeeks || lengthWeeks <= 1;
  for (const day of baseDays) {
    day.sections.forEach((section, si) => {
      section.groups.forEach((group, gi) => {
        group.exercises.forEach((exercise, ei) => {
          const variants = (exercise as WithVariants).__variants;
          if (!variants || variants.length === 0) return;
          const path = baseExercisePath(day.dayNumber, day.templateWeek, si, gi, ei);
          if (singleWeek) {
            warnings.push({
              path,
              message: `Variants on "${exercise.name}" were ignored because the program is a single week.`,
            });
            return;
          }
          // Over-length weeks
          const over = new Set<number>();
          for (const v of variants) for (const w of v.weeks) if (w > lengthWeeks!) over.add(w);
          for (const w of [...over].sort((a, b) => a - b)) {
            warnings.push({
              path,
              message: `Variant week ${w} for "${exercise.name}" exceeds the program length (${lengthWeeks} weeks) and was ignored.`,
            });
          }
          // Duplicate week across variants (later wins)
          const claimant = new Map<number, string>();
          for (const v of variants) {
            const vName = v.fields.name ?? exercise.name;
            for (const w of v.weeks) {
              if (w > lengthWeeks!) continue; // already warned + dropped
              if (claimant.has(w)) {
                warnings.push({
                  path,
                  message: `Multiple variants of "${exercise.name}" claim week ${w}; the last one ("${vName}") was used.`,
                });
              }
              claimant.set(w, vName);
            }
          }
        });
      });
    });
  }
}

function expandDays(baseDays: ProgramDay[], lengthWeeks: number | undefined): ProgramDay[] {
  // Single-week (or no weeks): return base days but STRIP any __variants
  // carrier so it never leaks into program.days. Diagnostics for
  // variants-on-single-week are emitted in diagnoseVariants (call site in
  // normalizePayload), not here.
  if (!lengthWeeks || lengthWeeks <= 1) {
    return baseDays.map(stripDayVariants);
  }
  const expanded: ProgramDay[] = [];
  for (let week = 1; week <= lengthWeeks; week++) {
    for (const base of baseDays) {
      // `...base` propagates `templateWeek` unchanged onto every clone —
      // only `weekNumber` (the week this clone was expanded INTO) is
      // reassigned. That keeps every clone's resolution-path identity tied
      // to the TEMPLATE it came from, not the week it landed in, which is
      // what lets one resolution patch every week-clone. See paths.ts.
      expanded.push(expandOneDay(base, week));
    }
  }
  return expanded;
}

// Produces the week-clone of `base`. If no variant is active this week, it is
// today's shallow clone with __variants stripped (structural sharing with
// other empty-swap weeks preserved). If variants ARE active, only the
// section/group/exercise objects on each swap path are freshly cloned; every
// other object keeps its reference.
function expandOneDay(base: ProgramDay, week: number): ProgramDay {
  const activeSwaps = collectActiveSwaps(base, week);
  const day: ProgramDay = { ...base, id: newId("day"), weekNumber: week };
  if (activeSwaps.size === 0) {
    day.sections = base.sections.map(stripSectionVariants);
    return day;
  }
  day.sections = base.sections.map((section, si) => {
    const anyInSection = [...activeSwaps.keys()].some((k) => k.startsWith(`${si}:`));
    if (!anyInSection) return stripSectionVariants(section);
    return {
      ...section,
      groups: section.groups.map((group, gi) => {
        const anyInGroup = [...activeSwaps.keys()].some((k) => k.startsWith(`${si}:${gi}:`));
        if (!anyInGroup) return stripGroupVariants(group);
        return {
          ...group,
          exercises: group.exercises.map((exercise, ei) => {
            const swap = activeSwaps.get(`${si}:${gi}:${ei}`);
            return swap ? mergeVariant(exercise as WithVariants, swap) : stripExerciseVariants(exercise);
          }),
        };
      }),
    };
  });
  return day;
}

// active swaps for THIS week, keyed "s:g:e". Built in variant-array order so a
// later variant claiming the same week overwrites an earlier one ("later
// wins", Diagnostics rule 3). Weeks outside 1..lengthWeeks never occur here
// (the caller loop bounds `week`), so over-length weeks are naturally dropped.
function collectActiveSwaps(base: ProgramDay, week: number): Map<string, NormalizedVariant> {
  const active = new Map<string, NormalizedVariant>();
  base.sections.forEach((section, si) => {
    section.groups.forEach((group, gi) => {
      group.exercises.forEach((exercise, ei) => {
        const variants = (exercise as WithVariants).__variants;
        if (!variants) return;
        for (const v of variants) {
          if (v.weeks.includes(week)) active.set(`${si}:${gi}:${ei}`, v);
        }
      });
    });
  });
  return active;
}

// Base exercise merged with the variant's sparse fields, carrying a FRESH
// exercise id (log-history isolation — variant logs must not pollute the base
// exercise's history). Nameless variants inherit the base canonicalExerciseId;
// named variants carry their own match. Tags override only when the variant
// supplied them (no auto-retag).
function mergeVariant(base: WithVariants, variant: NormalizedVariant): ProgramExercise {
  const { __variants, ...baseFields } = base;
  void __variants;
  return {
    ...baseFields,
    ...variant.fields,
    id: newId("exercise"),
    canonicalExerciseId: variant.hasName ? variant.canonicalExerciseId : baseFields.canonicalExerciseId,
  };
}

// Strip helpers: drop the __variants carrier without regenerating ids and
// WITHOUT allocating new objects when no carrier is present, so structural
// sharing is preserved everywhere off the swap path.
function stripExerciseVariants(exercise: ProgramExercise): ProgramExercise {
  if (!(exercise as WithVariants).__variants) return exercise;
  const { __variants, ...rest } = exercise as WithVariants;
  void __variants;
  return rest;
}
function stripGroupVariants(group: ProgramGroup): ProgramGroup {
  if (!group.exercises.some((e) => (e as WithVariants).__variants)) return group;
  return { ...group, exercises: group.exercises.map(stripExerciseVariants) };
}
function stripSectionVariants(section: ProgramSection): ProgramSection {
  if (!section.groups.some((g) => g.exercises.some((e) => (e as WithVariants).__variants))) return section;
  return { ...section, groups: section.groups.map(stripGroupVariants) };
}
function stripDayVariants(day: ProgramDay): ProgramDay {
  if (!day.sections.some((s) => s.groups.some((g) => g.exercises.some((e) => (e as WithVariants).__variants)))) {
    return day;
  }
  return { ...day, sections: day.sections.map(stripSectionVariants) };
}

function parseOverrides(
  payload: ImportPayload,
  programId: ID,
  warnings: ImportWarning[],
  matchInputs: MatchInputs
): ProgramOverride[] {
  if (!Array.isArray(payload.overrides)) return [];
  const now = new Date().toISOString();
  return payload.overrides.filter(isRecord).map((raw, overrideIndex) => {
    // Override warnings MERGE into the shared collection (never a local,
    // discarded array) so they surface through program.import.warnings.
    const pathBuilder: ExercisePathBuilder = (dayNumber, templateWeek, sectionIndex, groupIndex, exerciseIndex) =>
      overrideExercisePath(overrideIndex, dayNumber, templateWeek, sectionIndex, groupIndex, exerciseIndex);
    const days = arrayOfRecords(raw.days).map((day, index) =>
      // allowVariants:false — override days never pass through expandDays, so
      // variants there would leak the __variants carrier and orphan a warning.
      normalizeDay(day, index + 1, warnings, matchInputs, pathBuilder, false)
    );
    const scope: "week" | "day" = stringFrom(raw.scope, "week") === "day" ? "day" : "week";
    return {
      id: newId("override"),
      scope,
      programId,
      weekNumber: optionalNumber(raw.weekNumber),
      replacement: days,
      reason: optionalString(raw.reason),
      createdAt: now,
    };
  });
}

// Program-level scoped progression list: one entry per movement class, each
// requiring both a non-empty `applies` and `rule`. Malformed entries are
// dropped rather than the whole field rejected; an empty result (or a
// non-array/absent field) normalizes to `undefined` so imports without a
// progression list behave exactly as before this field existed.
function normalizeProgression(value: unknown): ProgressionRule[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rules = value
    .filter(isRecord)
    .map((entry) => ({ applies: optionalString(entry.applies), rule: optionalString(entry.rule) }))
    .filter((entry): entry is ProgressionRule => Boolean(entry.applies && entry.rule));
  return rules.length > 0 ? rules : undefined;
}

function detectDays(payload: ImportPayload): ImportPayload[] {
  if (Array.isArray(payload.days)) return payload.days.filter(isRecord);
  if (Array.isArray(payload.weeks)) {
    return payload.weeks.flatMap((week) => (isRecord(week) && Array.isArray(week.days) ? week.days.filter(isRecord) : []));
  }
  if (Array.isArray(payload.sections)) return [payload];
  return [];
}

function normalizeDay(
  day: ImportPayload,
  fallbackDayNumber: number,
  warnings: ImportWarning[],
  matchInputs: MatchInputs,
  pathBuilder: ExercisePathBuilder = baseExercisePath,
  // Variants are import-schema sugar desugared by expandDays, which ONLY runs
  // on base days. Override replacement days never pass through expandDays, so
  // parsing variants there would persist the internal __variants carrier into
  // the stored document (leak) and orphan an unresolvable warning. Variants
  // inside an override are out of scope (see spec) — disable parsing for them.
  allowVariants: boolean = true
): ProgramDay {
  const dayNumber = numberFrom(day.day ?? day.dayNumber, fallbackDayNumber);
  // The EXPLICIT week this day declared, if any — captured once here (pre-
  // expansion) so it can be propagated unchanged through expandDays and
  // used as the day's template identity for path building. See ProgramDay
  // and paths.ts.
  const templateWeek = optionalNumber(day.week ?? day.weekNumber);
  const sections = arrayOfRecords(day.sections).map((section, index) =>
    normalizeSection(section, dayNumber, templateWeek, index, warnings, matchInputs, pathBuilder, allowVariants)
  );
  const title = stringFrom(day.title ?? day.name, `Day ${fallbackDayNumber}`);
  if (!stringFrom(day.title ?? day.name, "")) warnings.push({
    code: "day-title-defaulted", path: `days.${dayNumber}.title`, originalValue: day.title ?? day.name,
    replacementValue: title, message: `Day title is missing; using "${title}".`,
  });

  return {
    id: newId("day"),
    dayNumber,
    weekNumber: templateWeek,
    templateWeek,
    title,
    sections
  };
}

function normalizeSection(
  section: ImportPayload,
  dayNumber: number,
  templateWeek: number | undefined,
  sectionIndex: number,
  warnings: ImportWarning[],
  matchInputs: MatchInputs,
  pathBuilder: ExercisePathBuilder,
  allowVariants: boolean
): ProgramSection {
  const sectionId = newId("section");
  const rawType = section.type;
  const fallbackType = normalizeSectionType(stringFrom(rawType, "training"));
  if (typeof rawType !== "string" || !rawType.trim() || fallbackType !== rawType.toLowerCase().trim()) {
    warnings.push({
      code: "section-type-defaulted",
      path: `days.${dayNumber}.sections.${sectionIndex}`,
      targetId: sectionId,
      originalValue: rawType,
      replacementValue: fallbackType,
      message: `Section type ${rawType === undefined ? "is missing" : `\"${String(rawType)}\" is unsupported`}; using \"${fallbackType}\".`,
    });
  }
  const sectionType = fallbackType;
  const groups = arrayOfRecords(section.exercise_groups ?? section.groups).map((group, index) =>
    normalizeGroup(group, dayNumber, templateWeek, sectionIndex, index, warnings, matchInputs, sectionType, pathBuilder, allowVariants)
  );

  const sectionName = stringFrom(section.name ?? section.type, "Training");
  if (!stringFrom(section.name ?? section.type, "")) warnings.push({
    code: "section-name-defaulted", path: `days.${dayNumber}.sections.${sectionIndex}.name`,
    originalValue: section.name ?? section.type, replacementValue: sectionName,
    message: `Section name is missing; using "${sectionName}".`,
  });
  return {
    id: sectionId,
    type: sectionType,
    name: sectionName,
    groups
  };
}

function normalizeGroup(
  group: ImportPayload,
  dayNumber: number,
  templateWeek: number | undefined,
  sectionIndex: number,
  groupIndex: number,
  warnings: ImportWarning[],
  matchInputs: MatchInputs,
  sectionType: string,
  pathBuilder: ExercisePathBuilder,
  allowVariants: boolean
): ProgramGroup {
  const groupId = newId("group");
  const exercises = arrayOfRecords(group.exercises).map((exercise, index) =>
    normalizeExercise(exercise, pathBuilder(dayNumber, templateWeek, sectionIndex, groupIndex, index), warnings, matchInputs, sectionType, allowVariants)
  );

  const rawType = group.type;
  const groupType = normalizeGroupType(optionalString(rawType));
  if (rawType !== undefined && (typeof rawType !== "string" || !["single", "superset", "circuit", "giant-set"].includes(rawType.trim().toLowerCase()))) {
    warnings.push({
      code: "group-type-defaulted",
      path: `days.${dayNumber}.sections.${sectionIndex}.groups.${groupIndex}`,
      targetId: groupId,
      originalValue: rawType,
      replacementValue: groupType,
      message: `Group type ${String(rawType)} is unsupported; using \"${groupType}\".`,
    });
  }
  return {
    id: groupId,
    type: groupType,
    notes: optionalString(group.notes),
    exercises
  };
}

type Tags = ProgramExercise["tags"];

// A weekly change inherits omitted fields, including deliberately emptied tiers.
// JSON and new exercises with explicit muscle targets supply a complete tag set.
function readTags(raw: unknown, defaults: Tags = emptyTags()): Tags {
  if (!isRecord(raw)) return defaults;
  return {
    primary: Object.hasOwn(raw, "primary") ? stringArray(raw.primary) : defaults.primary,
    secondary: Object.hasOwn(raw, "secondary") ? stringArray(raw.secondary) : defaults.secondary,
    incidental: Object.hasOwn(raw, "incidental") ? stringArray(raw.incidental) : defaults.incidental,
    modifiers: Object.hasOwn(raw, "modifiers") ? stringArray(raw.modifiers) : defaults.modifiers,
  };
}

function usesCatalogMuscles(source: ImportPayload, inputs: MatchInputs): boolean {
  const { tags } = source;
  return !!inputs.markdownSource && (!isRecord(tags) ||
    !["primary", "secondary", "incidental"].some(key => Object.hasOwn(tags, key)));
}

// Until the athlete selects a version we have no catalogue muscles to inherit.
// Keep the weeks that explicitly override each tier, including a "-" clear.
function pendingMuscles(source: ImportPayload, inputs: MatchInputs): Pick<ImportWarning, "catalogMuscles"> {
  if (!usesCatalogMuscles(source, inputs)) return {};
  const changes = arrayOfRecords(source.variants).filter(v => !v.name);
  const exceptions = (tier: string) => changes.flatMap(v =>
    isRecord(v.tags) && Object.hasOwn(v.tags, tier) ? normalizeVariantWeeks(v.weeks) : []);
  return { catalogMuscles: { primaryExcept: exceptions("primary"), secondaryExcept: exceptions("secondary") } };
}

function exerciseTags(source: ImportPayload, inputs: MatchInputs, match: MatchResult): Tags {
  const defaults = emptyTags();
  if (match.kind === "matched" && usesCatalogMuscles(source, inputs)) {
    const muscles = resolveCatalogMuscles(match.item, inputs.matchContext?.catalogById);
    Object.assign(defaults, muscles);
  }
  return readTags(source.tags, defaults);
}

function normalizeExercise(exercise: ImportPayload, path: string, warnings: ImportWarning[], matchInputs: MatchInputs, sectionType: string, allowVariants: boolean = true): ProgramExercise {
  const exerciseId = newId("exercise");
  const rawName = exercise.name;
  const name = stringFrom(rawName, "Unnamed Exercise").replace(/^[a-z]\.\s+/i, "");
  if (typeof rawName !== "string" || !rawName.trim()) {
    warnings.push({
      code: "exercise-name-defaulted",
      path,
      targetId: exerciseId,
      originalValue: rawName,
      replacementValue: name,
      message: `Exercise name is missing; using \"${name}\".`,
    });
  }
  const match = runMatch(name, matchInputs, exercise);
  const tags = exerciseTags(exercise, matchInputs, match);

  if (match.kind !== "matched") {
    warnings.push({
      path,
      targetId: exerciseId,
      ...resolutionWarningFields(name, match),
      ...pendingMuscles(exercise, matchInputs),
      sectionType,
    });
  }

  const countsTowardVolume = optionalBoolean(exercise.countsTowardVolume) ?? optionalBoolean(exercise.counts_toward_volume);
  const prescription = normalizePrescription(exercise, path, exerciseId);
  warnings.push(...prescription.diagnostics);
  const unit = normalizeUnit(exercise.unit, path, exerciseId, warnings);

  const result: WithVariants = {
    id: exerciseId,
    name: displayName(name, match),
    canonicalExerciseId: match.kind === "matched" ? match.item.id : undefined,
    sets: prescription.sets,
    reps: prescription.reps,
    load: sanitizePrescriptionLoad(optionalString(exercise.load ?? exercise.weight)),
    unit,
    rest: optionalString(exercise.rest),
    tempo: normalizeTempo(exercise),
    notes: optionalString(exercise.notes),
    countsTowardVolume,
    tags
  };

  if (allowVariants) {
    const variants = parseVariants(exercise.variants, path, warnings, matchInputs, sectionType, result);
    if (variants.length > 0) result.__variants = variants;
  } else if (Array.isArray(exercise.variants) && exercise.variants.length > 0) {
    // Variants inside an override replacement day are out of scope: they are
    // ignored (never parsed/persisted). Structural warning (no rawName) so
    // extractUnresolvedExercises never treats it as a resolution item.
    warnings.push({
      path,
      message: `Variants on "${name}" inside an override day are not supported and were ignored.`,
    });
  }
  return result;
}

// Parses the raw `variants` array on an exercise into internal
// NormalizedVariant carriers. Only keys actually present on a raw variant are
// populated in `fields` (sparse inheritance — an absent key means "inherit
// from base," never "set to undefined"). A variant `name` runs through the
// same matchExercise path as base names, emitting an ImportWarning on the
// `.variants.{v}` path when unmatched. `variantIndex` is the index into the
// RAW array so the warning path matches a resolution UI addressing the raw
// JSON. Never persisted — stripped at expansion.
function parseVariants(
  raw: unknown,
  basePath: string,
  warnings: ImportWarning[],
  matchInputs: MatchInputs,
  sectionType: string,
  base: ProgramExercise,
): NormalizedVariant[] {
  const targetId = base.id;
  if (!Array.isArray(raw)) return [];
  const out: NormalizedVariant[] = [];
  raw.forEach((entry, variantIndex) => {
    if (!isRecord(entry)) return;
    const weeks = normalizeVariantWeeks(entry.weeks);
    const fields: NormalizedVariant["fields"] = {};
    const name = optionalString(entry.name);
    if (name !== undefined) fields.name = name.replace(/^[a-z]\.\s+/i, "");
    const prescription = normalizePrescription(entry, `${basePath}.variants.${variantIndex}`);
    if (Object.hasOwn(entry, "sets")) {
      fields.sets = prescription.sets;
      warnings.push(...prescription.diagnostics.filter((diagnostic) => diagnostic.code.startsWith("sets-")));
    }
    if (Object.hasOwn(entry, "reps")) {
      fields.reps = prescription.reps;
      warnings.push(...prescription.diagnostics.filter((diagnostic) => diagnostic.code === "reps-coerced"));
    }
    const load = sanitizePrescriptionLoad(optionalString(entry.load ?? entry.weight));
    if (load !== undefined) fields.load = load;
    const rest = optionalString(entry.rest);
    if (rest !== undefined) fields.rest = rest;
    const tempo = normalizeTempo(entry);
    if (tempo !== undefined) fields.tempo = tempo;
    const notes = optionalString(entry.notes);
    if (notes !== undefined) fields.notes = notes;
    if (Object.hasOwn(entry, "unit")) fields.unit = normalizeUnit(entry.unit, `${basePath}.variants.${variantIndex}`, targetId, warnings);
    const ctv = optionalBoolean(entry.countsTowardVolume) ?? optionalBoolean(entry.counts_toward_volume);
    if (ctv !== undefined) fields.countsTowardVolume = ctv;
    let canonicalExerciseId: ID | undefined;
    if (fields.name === undefined && (entry.oec !== undefined || entry.canonicalExerciseId != null)) {
      // Never attach a different setup to an inherited name by accident.
      fields.name = "Unnamed Exercise";
    }
    const hasName = fields.name !== undefined;
    if (isRecord(entry.tags) && (!hasName || !matchInputs.markdownSource)) {
      fields.tags = readTags(entry.tags, matchInputs.markdownSource ? base.tags : undefined);
    }
    if (fields.name !== undefined) {
      const match = runMatch(fields.name, matchInputs, entry);
      if (matchInputs.markdownSource) {
        // A swap cannot silently inherit the prior setup's load or muscles.
        fields.tags = exerciseTags(entry, matchInputs, match);
        fields.load = load;
        if (!Object.hasOwn(entry, "unit")) fields.unit = undefined;
      }
      if (match.kind === "matched") {
        canonicalExerciseId = match.item.id;
        fields.name = displayName(fields.name, match);
      } else {
        warnings.push({
          path: `${basePath}.variants.${variantIndex}`,
          targetId,
          ...resolutionWarningFields(fields.name, match),
          ...pendingMuscles(entry, matchInputs),
          sectionType,
        });
      }
    }
    out.push({ weeks, fields, canonicalExerciseId, hasName });
  });
  return out;
}

function normalizeUnit(value: unknown, path: string, targetId: string, warnings: ImportWarning[]): ProgramExercise["unit"] {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "lb" || normalized === "lbs" || normalized === "pound" || normalized === "pounds") return "lb";
    if (normalized === "kg" || normalized === "kgs" || normalized === "kilogram" || normalized === "kilograms") return "kg";
  }
  warnings.push({ code: "unit-defaulted", path, targetId, originalValue: value, replacementValue: "lb", message: `Weight unit ${String(value)} is unsupported; using lb.` });
  return undefined;
}

// De-duplicated positive integers, preserving first-seen order.
function normalizeVariantWeeks(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<number>();
  const weeks: number[] = [];
  for (const v of value) {
    if (typeof v === "number" && Number.isInteger(v) && v > 0 && !seen.has(v)) {
      seen.add(v);
      weeks.push(v);
    }
  }
  return weeks;
}

function normalizeTempo(exercise: ImportPayload) {
  if (typeof exercise.tempo === "string") return exercise.tempo;
  const parts = [
    exercise.tempo_eccentric,
    exercise.tempo_pause_bottom,
    exercise.tempo_concentric,
    exercise.tempo_pause_top
  ].filter((value) => value !== null && value !== undefined);
  return parts.length > 0 ? parts.join("-") : undefined;
}

function normalizeGroupType(value?: string): ProgramGroup["type"] {
  if (value === "superset" || value === "circuit" || value === "giant-set") return value;
  return "single";
}

function arrayOfRecords(value: unknown): ImportPayload[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function stringFrom(value: unknown, fallback: string) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : fallback;
  }
  return fallback;
}

function optionalString(value: unknown) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function numberFrom(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function optionalNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

// Targeted coercion for fields where a model may emit a stringified integer
// (e.g. `"weeks": "4"`) instead of a JSON number. Only used for `weeks` —
// other optionalNumber callers (weekNumber, sets) keep the strict
// number-only check so this does not change their behavior.
function coercePositiveInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0 && Number.isInteger(value)) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^-?\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return undefined;
}

function optionalBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function isRecord(value: unknown): value is ImportPayload {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function newId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}

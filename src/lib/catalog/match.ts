import { exerciseCatalog, type ExerciseCatalogItem } from "./exercises";
import {
  oecCatalogItem,
  oecCodeInput,
  oecForCode,
  oecForId,
  oecForItem,
  oecForName,
  readOecReference,
  resolveOecText,
  type OecEntry,
} from "./oec";
import { normalizeExerciseName, similarity } from "./normalize";
import {
  prepareImportName,
  resolveExerciseIdentity,
  type ExerciseIdentityContext,
  type IdentityAlias,
  type NormalizationOverrideDocument,
} from "./identity";
import {
  disambiguationsByNormalizedName,
  legacyExerciseIdRedirects,
  modifiersById,
  movementsById,
} from "./registries";
import type { AliasDocument, ExerciseSuggestion, UserExerciseDocument } from "@/lib/programs/types";

export type MatchVia = "canonical" | "alias" | "normalized" | "user-alias" | "user-exercise" | "oec";

export type MatchResult =
  | { kind: "matched"; item: ExerciseCatalogItem; via: MatchVia; oec?: OecEntry }
  | {
      kind: "underspecified";
      movementId?: string;
      candidates: ExerciseSuggestion[];
      matchedModifierIds: string[];
      nonIdentityAnnotations: string[];
    }
  | { kind: "unmatched"; suggestions: ExerciseSuggestion[]; nonIdentityAnnotations: string[]; issue?: string };

export type MatchExerciseContext = Pick<
  ExerciseIdentityContext,
  "catalogById" | "movementsById" | "modifiersById" | "redirects" | "disambiguations"
> & {
  normalizationOverrides?: readonly NormalizationOverrideDocument[];
};

const defaultMatchContext: MatchExerciseContext = {
  catalogById: new Map(exerciseCatalog.map((item) => [item.id, item])),
  movementsById,
  modifiersById,
  redirects: legacyExerciseIdRedirects,
  disambiguations: disambiguationsByNormalizedName,
};

function userExToItem(ex: UserExerciseDocument): ExerciseCatalogItem {
  return {
    id: ex.id,
    name: ex.name,
    aliases: [],
    equipment: [],
    movementPatterns: [],
    muscles: { primary: [], secondary: [] },
    tags: [],
    movementModifierIds: [],
  };
}

function cannotBind(issue: string): MatchResult {
  return { kind: "unmatched", suggestions: [], nonIdentityAnnotations: [], issue };
}

function codeMatch(
  code: string,
  context: ExerciseIdentityContext,
  named?: string,
  versionId?: string,
): MatchResult {
  const targetCode = (versionId && context.redirects.get(versionId)) ?? versionId ?? code;
  const item = oecCatalogItem(targetCode);
  if (!item) return cannotBind("Unknown or unsupported OEC code. Choose a concrete exercise.");
  if (versionId && item.id !== (oecCatalogItem(code)?.id ?? code.toUpperCase())) {
    return cannotBind("OEC reference and exercise ID disagree. Choose the intended version.");
  }
  if (named) {
    const owners = oecForName(named);
    const matchesOwner = owners.some((owner) => owner.id === item.id || owner.preferredId === item.id);
    if (!matchesOwner) {
      const resolved = resolveOecText(named);
      const resolvedCode =
        resolved.status === "matched" && resolved.target?.kind === "exercise"
          ? resolved.target.exercise.code
          : undefined;
      if (resolvedCode !== item.id) {
        return cannotBind("OEC reference and exercise name or setup disagree. Choose the intended version.");
      }
    }
  }
  const entry = oecForId(item.id);
  const overridden = context.normalizationOverrides.some(
    (o) => o.targetKind === "exercise-id" && o.targetValue === item.id,
  );
  return {
    kind: "matched",
    item,
    via: "oec",
    ...(entry && !overridden ? { oec: entry } : {}),
  };
}

/**
 * Fallback phrase rewrites only when OEC's compositional resolver returns
 * unmatched (e.g. a non-identity setup cue like "Lean-Away ..." or word order
 * like "Overhead Rope Cable Triceps Extension"). Never overrides a direct OEC match.
 */
function oecFallbackPhrases(text: string): Array<{ query: string; allowRename: boolean }> {
  const candidates: Array<{ query: string; allowRename: boolean }> = [];
  if (/\bbb\b/i.test(text)) {
    candidates.push({ query: text.replace(/\bbb\b/gi, "barbell"), allowRename: true });
  }
  const withoutCue = text.replace(/\b(?:lean[\s-]+away|leaning|serratus)\b/gi, " ").replace(/\s+/g, " ").trim();
  if (withoutCue && withoutCue !== text) candidates.push({ query: withoutCue, allowRename: false });
  if (/\boverhead\b/i.test(text) && /\brope\b/i.test(text) && /\bcable\b/i.test(text)) {
    const reordered = text.replace(/\boverhead\s+rope\s+cable\b/i, "cable rope overhead");
    if (reordered !== text) candidates.push({ query: reordered, allowRename: false });
  }
  return candidates;
}

function resolveViaOec(
  rawName: string,
  preparedName: string,
  context: ExerciseIdentityContext,
): MatchResult | undefined {
  // Only run built-in OEC resolution when matching against the shipped OEC catalog.
  if (!context.catalogById.has("SQA1")) return undefined;

  const tryResolve = (query: string, allowOecDisplayRename: boolean): MatchResult | undefined => {
    const reading = resolveOecText(query);
    if (reading.status === "matched" && reading.target?.kind === "exercise") {
      const code = reading.target.exercise.code;
      const item = oecCatalogItem(code);
      if (!item) return undefined;
      const entry = oecForId(item.id);
      const overridden = context.normalizationOverrides.some(
        (o) => o.targetKind === "exercise-id" && o.targetValue === item.id,
      );
      // Keep the athlete's wording when the match is broader/partial or came from
      // a cue-stripped fallback so qualifiers like "Weighted" or "Lean-Away" aren't lost.
      const attachOec =
        allowOecDisplayRename &&
        !overridden &&
        entry &&
        reading.fidelity === "equivalent" &&
        reading.completeness === "specified";
      return {
        kind: "matched",
        item,
        via: "oec",
        ...(attachOec ? { oec: entry } : {}),
      };
    }
    if (reading.status === "ambiguous" && reading.candidates?.length) {
      const candidates = reading.candidates
        .map((c) => (c.target.kind === "exercise" ? oecCatalogItem(c.target.exercise.code) : undefined))
        .filter((item): item is ExerciseCatalogItem => item !== undefined)
        .map((item) => ({ exerciseId: item.id, name: item.name, score: similarity(rawName, item.name) }));
      if (candidates.length) {
        return {
          kind: "underspecified",
          candidates,
          matchedModifierIds: [],
          nonIdentityAnnotations: [],
        };
      }
    }
    return undefined;
  };

  // Try prepared name (with competition / pain-free / N-second paused stripped) first,
  // then raw name, then cue-stripped fallbacks.
  const primary =
    tryResolve(rawName, true) ??
    (preparedName !== normalizeExerciseName(rawName) ? tryResolve(preparedName, false) : undefined);
  if (primary) return primary;

  for (const fallback of oecFallbackPhrases(rawName)) {
    const hit = tryResolve(fallback.query, fallback.allowRename);
    if (hit) return hit;
  }
  return undefined;
}

export function matchExercise(
  name: string,
  userAliases: readonly (AliasDocument | IdentityAlias)[] = [],
  userExercises: readonly UserExerciseDocument[] = [],
  matchContext: MatchExerciseContext = defaultMatchContext,
  reference?: unknown,
): MatchResult {
  const context: ExerciseIdentityContext = {
    ...matchContext,
    aliases: userAliases,
    userExercises,
    normalizationOverrides: matchContext.normalizationOverrides ?? [],
  };
  const prepared = prepareImportName(name, context.disambiguations);
  const ref = readOecReference(reference);
  const underspecifiedInput =
    !ref && context.disambiguations.get(prepared.normalizedName)?.kind === "underspecified-name";
  const directIdentity = underspecifiedInput
    ? resolveExerciseIdentity({ kind: "catalog-reference", canonicalExerciseId: "" }, context)
    : resolveExerciseIdentity({ kind: "catalog-reference", canonicalExerciseId: name }, context);

  const code = oecCodeInput(name);
  if (code !== undefined && !oecForCode(code).length) {
    return cannotBind("Unknown or unsupported OEC code. Choose a concrete exercise.");
  }
  if (reference !== undefined && !ref) {
    return cannotBind("Unknown OEC release or invalid reference. Check the exercise.");
  }
  if (ref && code !== undefined && code.toUpperCase() !== ref.code) {
    return cannotBind("OEC code and reference disagree. Choose the intended version.");
  }
  if (ref && directIdentity.concreteExerciseId) {
    if (ref.versionId && ref.versionId !== directIdentity.concreteExerciseId) {
      const redirected = context.redirects.get(ref.versionId);
      if (redirected !== directIdentity.concreteExerciseId) {
        return cannotBind("OEC reference and exercise ID disagree. Choose the intended version.");
      }
    }
    return codeMatch(ref.code, context, undefined, directIdentity.concreteExerciseId);
  }
  if (ref?.versionId) {
    return codeMatch(ref.code, context, code === undefined ? name : undefined, ref.versionId);
  }

  const userDecision =
    context.aliases.some((a) => normalizeExerciseName(a.normalizedAlias || a.alias) === prepared.normalizedName) ||
    context.normalizationOverrides.some(
      (o) => o.targetKind === "normalized-name" && normalizeExerciseName(o.targetValue) === prepared.normalizedName,
    );

  const explicitCustom = context.userExercises.find((e) => e.id === name);
  if (explicitCustom && !directIdentity.concreteExerciseId) {
    return { kind: "matched", item: userExToItem(explicitCustom), via: "user-exercise" };
  }

  if (!directIdentity.concreteExerciseId && !userDecision && !prepared.hasAlternative) {
    const custom = context.userExercises.filter((e) => normalizeExerciseName(e.name) === prepared.normalizedName);
    if (custom.length === 1) {
      return { kind: "matched", item: userExToItem(custom[0]), via: "user-exercise" };
    }
    if (code !== undefined) return codeMatch(code, context);
    if (ref && !context.disambiguations.has(prepared.normalizedName)) return codeMatch(ref.code, context, name);
  }

  const identity = directIdentity.concreteExerciseId
    ? directIdentity
    : resolveExerciseIdentity({ kind: "import-name", name }, context);

  if (identity.specificity === "underspecified" && identity.movementId) {
    const rule = context.disambiguations.get(prepared.normalizedName);
    const candidates =
      rule?.kind === "underspecified-name"
        ? rule.candidateExerciseIds
            .map((exerciseId) => matchContext.catalogById.get(exerciseId) ?? oecCatalogItem(exerciseId))
            .filter((item): item is ExerciseCatalogItem => item !== undefined)
            .map((item) => ({ exerciseId: item.id, name: item.name, score: similarity(name, item.name) }))
        : [];
    return {
      kind: "underspecified",
      movementId: identity.movementId,
      candidates,
      matchedModifierIds: identity.movementModifierIds,
      nonIdentityAnnotations: prepared.nonIdentityAnnotations,
    };
  }

  if (identity.concreteExerciseId) {
    const catalogItem =
      matchContext.catalogById.get(identity.concreteExerciseId) ??
      (matchContext.catalogById.has("SQA1") ? oecCatalogItem(identity.concreteExerciseId) : undefined);
    const customExercise = userExercises.find((exercise) => exercise.id === identity.concreteExerciseId);
    const item = catalogItem ?? (customExercise ? userExToItem(customExercise) : undefined);
    if (item) {
      const via: MatchVia =
        identity.source === "saved-alias"
          ? "user-alias"
          : identity.source === "catalog-id" || identity.source === "legacy-redirect"
            ? "canonical"
            : customExercise
              ? "user-exercise"
              : prepareImportName(item.name, context.disambiguations).normalizedName === prepared.normalizedName
                ? "normalized"
                : "alias";
      const oec = catalogItem ? oecForItem(catalogItem) : undefined;
      const overridden = context.normalizationOverrides.some(
        (override) => override.targetKind === "exercise-id" && override.targetValue === item.id,
      );
      return {
        kind: "matched",
        item,
        via,
        ...(oec && !overridden && via !== "user-alias" && via !== "user-exercise" ? { oec } : {}),
      };
    }
  }

  if (!prepared.hasAlternative && identity.specificity === "unmatched") {
    const resolved = resolveViaOec(name, prepared.normalizedName, context);
    if (resolved) {
      if (resolved.kind === "underspecified") {
        return { ...resolved, nonIdentityAnnotations: prepared.nonIdentityAnnotations };
      }
      return resolved;
    }
  }

  const seen = new Set<string>();
  const suggestions = [...matchContext.catalogById.values()]
    .map((item) => ({ item, score: similarity(name, item.name) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)
    .filter(({ item }) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    })
    .slice(0, 3)
    .map(({ item, score }) => ({ exerciseId: item.id, name: item.name, score }));

  return {
    kind: "unmatched",
    suggestions,
    nonIdentityAnnotations: prepared.nonIdentityAnnotations,
  };
}

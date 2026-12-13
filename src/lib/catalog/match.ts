import { exerciseCatalog, type ExerciseCatalogItem } from "./exercises";
import { oecCodeInput, oecForCode, oecForItem, oecForName, readOecReference, type OecEntry } from "./oec";
import { normalizeExerciseName, similarity } from "./normalize";
import { semanticMatchExercise, semanticSimilarity } from "./semanticMatch";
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

/** A code is scoped to the app's release. It can suggest several concrete
 * setups but a shared code alone never chooses a weight history. */
function codeMatch(
  code: string, context: ExerciseIdentityContext, named?: string, versionId?: string,
): MatchResult {
  const candidates = oecForCode(code).flatMap(entry => {
    const item = context.catalogById.get(entry.id);
    return item && oecForItem(item) === entry ? [{ entry, item }] : [];
  });
  if (!candidates.length) return cannotBind("Unknown or unsupported OEC code. Choose a concrete exercise.");
  const owners = named ? oecForName(named) : undefined;
  const compatible = candidates.filter(({ entry }) =>
    (!versionId || entry.id === versionId) &&
    (!owners || owners.some(owner => owner.id === entry.id ||
      (versionId && owner.id === owner.preferredId && owner.id === entry.preferredId))),
  );
  if (!compatible.length) return cannotBind("OEC reference and exercise name or setup disagree. Choose the intended version.");
  const [{ entry, item }] = compatible;
  if (compatible.length === 1 && entry.precision === "specified" &&
    !context.normalizationOverrides.some(o => o.targetKind === "exercise-id" && o.targetValue === item.id)) {
    return { kind: "matched", item, via: "oec", oec: entry };
  }
  return {
    kind: "underspecified", matchedModifierIds: [], nonIdentityAnnotations: [],
    candidates: compatible.map(({ item }) => ({ exerciseId: item.id, name: item.name, score: 1 })),
  };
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
  const underspecifiedInput = !ref && context.disambiguations.get(prepared.normalizedName)?.kind === "underspecified-name";
  const directIdentity = underspecifiedInput
    ? resolveExerciseIdentity({ kind: "catalog-reference", canonicalExerciseId: "" }, context)
    : resolveExerciseIdentity({ kind: "catalog-reference", canonicalExerciseId: name }, context);
  // Only new input enters this path. Stored name-only history and v10 restore
  // continue to use the original identity resolver and its original aliases.
  const code = oecCodeInput(name);
  if (code !== undefined && !oecForCode(code).length) return cannotBind("Unknown or unsupported OEC code. Choose a concrete exercise.");
  if (reference !== undefined && !ref) return cannotBind("Unknown OEC release or invalid reference. Check the exercise.");
  if (ref && code !== undefined && code.toUpperCase() !== ref.code) {
    return cannotBind("OEC code and reference disagree. Choose the intended version.");
  }
  if (ref && directIdentity.concreteExerciseId) {
    if (ref.versionId && ref.versionId !== directIdentity.concreteExerciseId) {
      return cannotBind("OEC reference and exercise ID disagree. Choose the intended version.");
    }
    return codeMatch(ref.code, context, undefined, directIdentity.concreteExerciseId);
  }
  // A validated draft can carry the literal title of a concrete record
  // containing "or". Free text without a version still needs a choice.
  if (ref?.versionId) {
    return codeMatch(ref.code, context, code === undefined ? name : undefined, ref.versionId);
  }
  const userDecision = context.aliases.some(a => normalizeExerciseName(a.normalizedAlias || a.alias) === prepared.normalizedName)
    || context.normalizationOverrides.some(o => o.targetKind === "normalized-name" &&
      normalizeExerciseName(o.targetValue) === prepared.normalizedName);
  const explicitCustom = context.userExercises.find(e => e.id === name);
  if (explicitCustom && !directIdentity.concreteExerciseId) {
    return { kind: "matched", item: userExToItem(explicitCustom), via: "user-exercise" };
  }
  if (!directIdentity.concreteExerciseId && !userDecision && !prepared.hasAlternative) {
    const custom = context.userExercises.filter(e => normalizeExerciseName(e.name) === prepared.normalizedName);
    if (custom.length === 1 && (code !== undefined || ref || oecForName(name).length)) {
      return { kind: "matched", item: userExToItem(custom[0]), via: "user-exercise" };
    }
    if (code !== undefined) return codeMatch(code, context);
    if (ref && !context.disambiguations.has(prepared.normalizedName)) return codeMatch(ref.code, context, name);
    const [owner, ...others] = oecForName(name);
    const item = owner && context.catalogById.get(owner.id);
    if (item && !others.length && oecForItem(item) === owner &&
      !context.disambiguations.has(prepared.normalizedName) &&
      !context.normalizationOverrides.some(o => o.targetKind === "exercise-id" && o.targetValue === item.id)) {
      const via = normalizeExerciseName(item.name) === prepared.normalizedName ? "normalized" : "alias";
      return { kind: "matched", item, via, oec: owner };
    }
  }
  const identity = directIdentity.concreteExerciseId
    ? directIdentity
    : resolveExerciseIdentity({ kind: "import-name", name }, context);

  if (identity.specificity === "underspecified" && identity.movementId) {
    const rule = context.disambiguations.get(prepared.normalizedName);
    const candidates = rule?.kind === "underspecified-name"
      ? rule.candidateExerciseIds
        .map((exerciseId) => matchContext.catalogById.get(exerciseId))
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
    const catalogItem = matchContext.catalogById.get(identity.concreteExerciseId);
    const customExercise = userExercises.find((exercise) => exercise.id === identity.concreteExerciseId);
    const item = catalogItem ?? (customExercise ? userExToItem(customExercise) : undefined);
    if (item) {
      const via: MatchVia = identity.source === "saved-alias"
        ? "user-alias"
        : identity.source === "catalog-id" || identity.source === "legacy-redirect"
          ? "canonical"
          : customExercise
            ? "user-exercise"
            : prepareImportName(item.name, context.disambiguations).normalizedName === prepared.normalizedName
              ? "normalized"
              : "alias";
      // Prefer an unambiguous OEC-aware semantic match over an unapproved
      // legacy catalog alias (which can be less specific or mismatched, e.g.
      // "Machine Preacher Curl" aliased onto barbell "Preacher Curl").
      // Keep `oec` unset on semantic fallbacks so displayName preserves the
      // athlete's readable wording (e.g. "Barbell Romanian Deadlift", "Stiff-Leg Deadlift").
      if (via === "alias" && catalogItem && !prepared.hasAlternative) {
        const semantic = semanticMatchExercise(prepared.normalizedName, matchContext.catalogById, context.disambiguations);
        if (semantic) {
          return { kind: "matched", item: semantic.item, via: "normalized" };
        }
      }
      return { kind: "matched", item, via };
    }
  }

  if (!prepared.hasAlternative && identity.specificity === "unmatched") {
    const semantic = semanticMatchExercise(prepared.normalizedName, matchContext.catalogById, context.disambiguations);
    if (semantic) {
      return { kind: "matched", item: semantic.item, via: "normalized" };
    }
  }

  const seenGroups = new Set<string>();
  const suggestions = [...matchContext.catalogById.values()]
    .map((item) => ({
      item,
      score: Math.max(similarity(name, item.name), semanticSimilarity(name, item.name)),
    }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)
    .filter(({ item }) => {
      const groupKey = oecForItem(item)?.preferredId ?? item.id;
      if (seenGroups.has(groupKey)) return false;
      seenGroups.add(groupKey);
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

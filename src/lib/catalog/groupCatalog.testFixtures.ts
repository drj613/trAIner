import type { ExerciseCatalogItem } from "./exercises";
import {
  resolveExerciseIdentity,
  type ExerciseIdentityContext,
  type ExerciseIdentityResolver,
} from "./identity";
import {
  disambiguationsByNormalizedName,
  legacyExerciseIdRedirects,
  modifiersById,
  movementsById,
} from "./registries";
import type { SelectableExercise } from "./groupCatalog";
import type { UserExerciseDocument } from "@/lib/programs/types";

/**
 * A hand-built catalogue rather than the shipped one. Ordering claims have to
 * be provable, and the shipped catalogue's 4,000+ entries make "did the sort
 * run at all?" indistinguishable from "did it run correctly?". Every movement
 * and modifier id below uses real OEC registry codes, so the fixture stays
 * honest about real sort orders while staying small enough to reason about.
 */
function catalogItem(
  id: string,
  name: string,
  movementId: string | undefined,
  movementModifierIds: string[],
  primaryMuscle: string,
  equipment: string[] = [],
  aliases: string[] = [],
): ExerciseCatalogItem {
  return {
    id,
    name,
    aliases,
    equipment,
    movementPatterns: [],
    muscles: { primary: [primaryMuscle], secondary: [] },
    tags: [],
    movementId,
    movementModifierIds,
  };
}

export const squatCatalogItems: ExerciseCatalogItem[] = [
  catalogItem("SQA1.EQBB.RKBR", "Barbell Squat", "SQA1", ["EQBB", "RKBR"], "quads", ["barbell"]),
  catalogItem(
    "SQA1.EQBB.RKHB",
    "High Bar Back Squat",
    "SQA1",
    ["EQBB", "RKHB"],
    "quads",
    ["barbell"],
    ["high bar squat"],
  ),
  catalogItem(
    "SQA1.EQBB.RKLB",
    "Low Bar Back Squat",
    "SQA1",
    ["EQBB", "RKLB"],
    "glutes",
    ["barbell"],
  ),
  catalogItem("SQA1.EQKB", "Kettlebell Squat", "SQA1", ["EQKB"], "glutes", ["kettlebell"]),
  catalogItem("SPA1.EQBB", "Barbell Bench Press", "SPA1", ["EQBB"], "chest", ["barbell"]),
  // Its family is "Pull-up" (SUA1) but its own name, aliases and muscle
  // contain no "pull-up", so a query for the family name can only reach it
  // through the family row.
  catalogItem("SUA1.EQCB", "Cable Lat Pull", "SUA1", ["EQCB"], "lats", ["cable"]),
  // An unassigned entry (`movementId: undefined`, no modifiers) named almost
  // identically to the generic squat. It must stand alone, not pretend to be a
  // child of the Squat family.
  catalogItem("barbell-back-squat", "Barbell Back Squat", undefined, [], "quads", ["barbell"]),
  catalogItem("ab-wheel-rollout", "Ab Wheel Rollout", undefined, [], "abdominals", ["wheel"]),
];

export const squatUserExercise: UserExerciseDocument = {
  id: "user-zercher",
  name: "Zercher hold squat",
  createdAt: "2026-08-01T00:00:00.000Z",
};

export function makeIdentityContext(
  overrides: Partial<ExerciseIdentityContext> = {},
): ExerciseIdentityContext {
  return {
    catalogById: new Map(squatCatalogItems.map((item) => [item.id, item])),
    movementsById,
    modifiersById,
    redirects: legacyExerciseIdRedirects,
    disambiguations: disambiguationsByNormalizedName,
    aliases: [],
    userExercises: [squatUserExercise],
    normalizationOverrides: [],
    ...overrides,
  };
}

export type SquatCatalogFixture = {
  squatItems: SelectableExercise[];
  resolve: ExerciseIdentityResolver;
  context: ExerciseIdentityContext;
};

/**
 * Items are handed over in an order that is neither the expected output order
 * nor alphabetical, so a grouping that forwarded its input untouched — or that
 * sorted by name instead of by canonical modifier order — could not pass.
 */
export function makeSquatCatalogFixture(
  contextOverrides: Partial<ExerciseIdentityContext> = {},
): SquatCatalogFixture {
  const context = makeIdentityContext(contextOverrides);
  const resolve: ExerciseIdentityResolver = (input) => resolveExerciseIdentity(input, context);

  const byId = new Map(squatCatalogItems.map((item) => [item.id, item]));
  const bundled = (id: string): SelectableExercise => {
    const catalogItemForId = byId.get(id);
    if (!catalogItemForId) throw new Error(`fixture has no catalogue item ${id}`);
    return { id, name: catalogItemForId.name, source: "bundled", catalogItem: catalogItemForId };
  };

  const squatItems: SelectableExercise[] = [
    bundled("SQA1.EQKB"),
    bundled("ab-wheel-rollout"),
    bundled("SQA1.EQBB.RKLB"),
    bundled("SPA1.EQBB"),
    bundled("SUA1.EQCB"),
    { id: squatUserExercise.id, name: squatUserExercise.name, source: "user", userExercise: squatUserExercise },
    bundled("SQA1.EQBB.RKHB"),
    bundled("barbell-back-squat"),
    bundled("SQA1.EQBB.RKBR"),
  ];

  return { squatItems, resolve, context };
}

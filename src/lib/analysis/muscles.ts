import { exerciseCatalog, oecCatalogItem, type ExerciseCatalogItem } from "@/lib/catalog/exercises";
import { oecForItem, oecLegacyRedirects } from "@/lib/catalog/oec";
import type { ProgramExercise } from "@/lib/programs/types";
import type { MuscleGroup } from "./types";
import { DEFAULT_SETS } from "./thresholds";

const CATALOG_TO_CANONICAL: Record<string, MuscleGroup> = {
  "chest":                "chest",
  "upper chest":          "chest",
  "pectorals":            "chest",
  "lats":                 "lats",
  "back":                 "upper_back",
  "middle back":          "upper_back",
  "mid back":             "upper_back",
  "upper back":           "upper_back",
  "traps":                "upper_back",
  "rhomboids":            "upper_back",
  "spinal erectors":      "lower_back",
  "erectors":             "lower_back",
  "back extensors":       "lower_back",
  "hip abductors":        "abductors",
  "hip adductors":        "adductors",
  "lower back":           "lower_back",
  "front delts":          "front_delts",
  "shoulders":            "side_delts",
  "side delts":           "side_delts",
  "rear delts":           "rear_delts",
  "biceps":               "biceps",
  "brachialis":           "biceps",
  "triceps":              "triceps",
  "forearms":             "forearms",
  "wrists":               "forearms",
  "wrist flexors":        "forearms",
  "wrist extensors":      "forearms",
  "grip muscles":         "forearms",
  "hands":                "forearms",
  "quadriceps":           "quads",
  "quads":                "quads",
  "hamstrings":           "hamstrings",
  "glutes":               "glutes",
  "glute medius":         "glutes",
  "hips":                 "glutes",
  "hip rotators":         "glutes",
  "calves":               "calves",
  "soleus":               "calves",
  "shins":                "calves",
  "abdominals":           "core",
  "rectus abdominis":     "core",
  "lower abs":            "core",
  "abs":                  "core",
  "core":                 "core",
  "obliques":             "core",
  "hip flexors":          "core",
  "adductors":            "adductors",
  "groin":                "adductors",
  "inner thighs":         "adductors",
  "abductors":            "abductors",
  "rotator cuff":         "rotator_cuff",
  "scapular stabilizers": "rotator_cuff",
  "shoulder stabilizers": "rotator_cuff",
  "serratus anterior":    "upper_back",
  "neck":                 "neck",
  "sternocleidomastoid":  "neck",
  "neck stabilizers":     "neck",
  "neck flexors":         "neck",
};

const catalogIndex = new Map<string, ExerciseCatalogItem>(
  exerciseCatalog.map((item) => [item.id, item]),
);

function normalizeMuscle(label: string) {
  return label.trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

export function muscleLabels(tags: string[]): string[] {
  return tags.flatMap(tag => tag.split("/").map(normalizeMuscle)).filter(Boolean);
}

export function mapMuscle(label: string): MuscleGroup | undefined {
  const key = normalizeMuscle(label);
  return Object.hasOwn(CATALOG_TO_CANONICAL, key) ? CATALOG_TO_CANONICAL[key] : undefined;
}

const FULL_BODY_MUSCLES: MuscleGroup[] = ["quads", "glutes", "hamstrings", "lats", "upper_back", "core"];

export function mapMuscleExpanded(label: string): MuscleGroup[] {
  const lower = normalizeMuscle(label);
  if (lower === "full body") return FULL_BODY_MUSCLES;
  const single = mapMuscle(lower);
  return single ? [single] : [];
}

/**
 * Analysis reads muscles, equipment and movement patterns off ONE concrete
 * catalogue record, and deliberately resolves no movement family. A correction
 * changes how an exercise is grouped, never what it trains, so routing this
 * through the resolver would add a dependency that cannot change the answer.
 *
 * Two consequences, stated rather than hidden. An id with no current catalogue
 * record — a user-exercise id (selectable in pickers since Task 11) or a legacy
 * id — returns `undefined`, and `balance.ts` then falls back to the exercise's
 * own analysis tags. And the legacy redirect table is not consulted; it ships
 * empty (`legacyRedirects.generated.json` has zero records, because no concrete
 * ids were merged), so there is nothing for it to find today.
 */
export function lookupCatalogExercise(exercise: ProgramExercise): ExerciseCatalogItem | undefined {
  const rawId = exercise.canonicalExerciseId;
  if (!rawId) return undefined;
  const exact = catalogIndex.get(rawId); // Exact concrete metadata lookup; grouping is intentionally not performed here.
  if (exact) return exact;
  const redirected = oecLegacyRedirects.get(rawId);
  if (redirected) {
    const resolved = catalogIndex.get(redirected); // Exact concrete metadata lookup; grouping is intentionally not performed here.
    return resolved ?? oecCatalogItem(redirected);
  }
  return oecCatalogItem(rawId);
}

/**
 * Returns the catalog record's muscles, falling back to a sibling version in
 * the same OEC group when the matched record lacks recognized primary muscles.
 */
export function resolveCatalogMuscles(
  item: ExerciseCatalogItem,
  catalogById: ReadonlyMap<string, ExerciseCatalogItem> = catalogIndex,
): ExerciseCatalogItem["muscles"] {
  const hasMappedPrimary = (candidate: ExerciseCatalogItem) =>
    candidate.muscles.primary.some((label) => mapMuscleExpanded(label).length > 0);
  if (hasMappedPrimary(item)) return item.muscles;
  const oec = oecForItem(item);
  if (!oec) return item.muscles;
  for (const siblingId of oec.versionIds) {
    if (siblingId === item.id) continue;
    const sibling = catalogById.get(siblingId);
    if (sibling && hasMappedPrimary(sibling)) return sibling.muscles;
  }
  return item.muscles;
}

export function getEffectiveSets(exercise: ProgramExercise): number {
  return exercise.sets ?? DEFAULT_SETS;
}

export function parseRepRange(reps: string | undefined): { low: number; high: number } | null {
  if (!reps) return null;
  const cleaned = reps.trim().toLowerCase();
  const rangeMatch = cleaned.match(/^(\d+)\s*[-–to]+\s*(\d+)$/);
  if (rangeMatch) return { low: parseInt(rangeMatch[1], 10), high: parseInt(rangeMatch[2], 10) };
  const singleMatch = cleaned.match(/^(\d+)$/);
  if (singleMatch) { const n = parseInt(singleMatch[1], 10); return { low: n, high: n }; }
  return null;
}

export function repMidpoint(reps: string | undefined): number | null {
  const range = parseRepRange(reps);
  return range ? (range.low + range.high) / 2 : null;
}

export type MovementCategory = "push" | "pull" | "legs" | "other";

const PUSH_PATTERNS = new Set(["horizontal press", "push", "shoulder flexion", "overhead"]);
const PULL_PATTERNS = new Set(["horizontal pull", "vertical pull", "pull"]);
const HINGE_PATTERNS = new Set(["hinge", "hip hinge", "hip extension"]);
const LOWER_MUSCLES = new Set(["quads", "hamstrings", "glutes", "calves", "adductors", "abductors"]);

// The shipped movement ID can be more specific than a source's generic
// "push" or "pull". Use only the matched record, independent of history grouping.
const MOVEMENT_PATTERNS = new Map<string, CoreMovementPattern>([
  ["squat", "squat"],
  ["deadlift-hinge", "hip_hinge"],
  ["row", "horizontal_pull"],
  ["pull-up-pulldown", "vertical_pull"],
  ["bench-press", "horizontal_push"],
  ["push-up", "horizontal_push"],
  ["overhead-landmine-press", "vertical_push"],
]);

const OEC_PATTERN_PREFIX: Record<string, CoreMovementPattern> = {
  SQ: "squat",
  SH: "hip_hinge",
  SP: "horizontal_push",
  SV: "vertical_push",
  SR: "horizontal_pull",
  SU: "vertical_pull",
};

function corePatternForMovement(movementId: string | undefined): CoreMovementPattern | undefined {
  if (!movementId) return undefined;
  return MOVEMENT_PATTERNS.get(movementId) ?? OEC_PATTERN_PREFIX[movementId.slice(0, 2)];
}

export function classifyMovement(catalogItem: ExerciseCatalogItem | undefined): MovementCategory {
  if (!catalogItem) return "other";
  const { movementId, movementPatterns: patterns } = catalogItem;
  const pattern = corePatternForMovement(movementId);
  if (pattern === "squat" || pattern === "hip_hinge" || movementId === "lunge-split-squat" || movementId?.startsWith("SL")) return "legs";
  if (pattern === "horizontal_push" || pattern === "vertical_push") return "push";
  if (pattern === "horizontal_pull" || pattern === "vertical_pull") return "pull";
  if (patterns.includes("squat") || patterns.some(p => HINGE_PATTERNS.has(p))) return "legs";
  const primary = catalogItem.muscles?.primary ?? [];
  if (primary.length && primary.every(m => LOWER_MUSCLES.has(mapMuscle(m) ?? ""))) return "legs";
  if (patterns.some((p) => PUSH_PATTERNS.has(p))) return "push";
  if (patterns.some((p) => PULL_PATTERNS.has(p))) return "pull";
  return "other";
}

export type CoreMovementPattern =
  | "horizontal_push" | "horizontal_pull"
  | "vertical_push" | "vertical_pull"
  | "hip_hinge" | "squat";

export function detectMovementPatterns(
  catalogItem: ExerciseCatalogItem | undefined,
  exercise: ProgramExercise,
): CoreMovementPattern[] {
  const found: CoreMovementPattern[] = [];

  // H2: Fallback when no catalog item — use exact-set matching on primary muscle labels
  if (!catalogItem) {
    const primary = muscleLabels(exercise.tags.primary);
    const HORIZONTAL_PUSH_MUSCLES = new Set(["chest", "pectorals", "upper chest", "triceps"]);
    const HORIZONTAL_PULL_MUSCLES = new Set(["lats", "upper back", "middle back", "mid back", "biceps", "rhomboids", "rear delts"]);
    const VERTICAL_PUSH_MUSCLES = new Set(["front delts", "shoulders", "side delts"]);
    const VERTICAL_PULL_MUSCLES = new Set(["lats", "upper back"]);
    const HIP_HINGE_MUSCLES = new Set(["hamstrings", "glutes", "lower back"]);
    const SQUAT_MUSCLES = new Set(["quadriceps", "quads"]);

    if (primary.some((m) => HORIZONTAL_PUSH_MUSCLES.has(m))) found.push("horizontal_push");
    if (primary.some((m) => HORIZONTAL_PULL_MUSCLES.has(m))) found.push("horizontal_pull");
    if (primary.some((m) => VERTICAL_PUSH_MUSCLES.has(m))) found.push("vertical_push");
    if (primary.some((m) => VERTICAL_PULL_MUSCLES.has(m))) found.push("vertical_pull");
    if (primary.some((m) => HIP_HINGE_MUSCLES.has(m))) found.push("hip_hinge");
    if (primary.some((m) => SQUAT_MUSCLES.has(m))) found.push("squat");
    return [...new Set(found)];
  }

  const movement = corePatternForMovement(catalogItem.movementId);
  if (movement) return [movement];
  if (catalogItem.movementId === "lunge-split-squat" || catalogItem.movementId?.startsWith("SL")) return [];

  const patterns = catalogItem.movementPatterns;
  const tags = catalogItem.tags;
  const primaryMuscles = muscleLabels(exercise.tags.primary);

  if (patterns.includes("horizontal press")) found.push("horizontal_push");
  if (patterns.includes("horizontal pull")) found.push("horizontal_pull");
  if (patterns.includes("vertical pull")) found.push("vertical_pull");
  if (patterns.includes("squat")) found.push("squat");
  if (patterns.some(p => HINGE_PATTERNS.has(p))) found.push("hip_hinge");

  if (
    (patterns.includes("push") && primaryMuscles.some((m) => m.includes("delt") || m.includes("shoulder"))) ||
    (tags.includes("push") && primaryMuscles.some((m) => m.includes("delt") || m.includes("shoulder")))
  ) {
    found.push("vertical_push");
  }

  if (
    primaryMuscles.some((m) => m.includes("hamstring") || m.includes("glute")) &&
    tags.some((t) => t === "compound" || t === "strength") &&
    !patterns.includes("squat")
  ) {
    found.push("hip_hinge");
  }

  return [...new Set(found)];
}

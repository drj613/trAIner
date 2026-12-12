import { exerciseCatalog } from "@/lib/catalog/exercises";
import { groupCatalogItems } from "@/lib/catalog/groupCatalog";
import { resolveExerciseIdentity } from "@/lib/catalog/identity";
import { createMigrationContext } from "@/lib/storage/migrations/v10Identity";
import { substituteGroups } from "./substitutes";

const setups = ["barbell-bench-press", "bench-press-barbell", "bench-press-powerlifting"];

function alternativesFor(current: string, corrected?: string) {
  const context = createMigrationContext([], [], corrected ? [{
    id: "override", targetKind: "exercise-id", targetValue: corrected, movementId: null,
    movementModifierIds: [], updatedAt: "2026-11-01",
  }] : []);
  const target = resolveExerciseIdentity({ kind: "catalog-reference", canonicalExerciseId: current }, context);
  const rows = exerciseCatalog.filter(item => setups.includes(item.id)).map(item => ({
    id: item.id, name: item.name, source: "bundled" as const, catalogItem: item,
  }));
  const groups = groupCatalogItems(rows, input => resolveExerciseIdentity(input, context));
  return substituteGroups(groups, target, ["chest"], "", new Map()).flatMap(group =>
    group.versions.flatMap(version => [version.id, ...(version.otherSetups?.map(setup => setup.id) ?? [])]),
  );
}

it.each(["barbell-bench-press", "bench-press-barbell"])(
  "excludes every equivalent setup for %s while preserving separate exercises with the same code", current => {
    expect(alternativesFor(current)).toEqual(["bench-press-powerlifting"]);
  },
);

it("respects a standalone correction on either the target or the candidate", () => {
  expect(alternativesFor("bench-press-barbell", "bench-press-barbell"))
    .toEqual(["barbell-bench-press", "bench-press-powerlifting"]);
  expect(alternativesFor("barbell-bench-press", "bench-press-barbell"))
    .toEqual(["bench-press-barbell", "bench-press-powerlifting"]);
});

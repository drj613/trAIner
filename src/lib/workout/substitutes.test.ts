import { exerciseCatalog } from "@/lib/catalog/exercises";
import { groupCatalogItems } from "@/lib/catalog/groupCatalog";
import { resolveExerciseIdentity } from "@/lib/catalog/identity";
import { createMigrationContext } from "@/lib/storage/migrations/v10Identity";
import { substituteGroups } from "./substitutes";

const setups = ["SPA1.EQBB", "SPA1.EQDB", "SPA1.EQBB.GWCL", "SPA2.EQBW"];

function alternativesFor(
  current: string,
  options: {
    corrected?: string;
    equipment?: string;
    lastSets?: ReadonlyMap<string, string>;
  } = {},
) {
  const { corrected, equipment = "", lastSets = new Map() } = options;
  const context = createMigrationContext([], [], corrected ? [{
    id: "override", targetKind: "exercise-id", targetValue: corrected, movementId: null,
    movementModifierIds: [], updatedAt: "2026-11-01",
  }] : []);
  const target = resolveExerciseIdentity({ kind: "catalog-reference", canonicalExerciseId: current }, context);
  const rows = exerciseCatalog.filter(item => setups.includes(item.id)).map(item => ({
    id: item.id, name: item.name, source: "bundled" as const, catalogItem: item,
  }));
  const groups = groupCatalogItems(rows, input => resolveExerciseIdentity(input, context));
  return substituteGroups(groups, target, ["chest"], equipment, lastSets).flatMap(group =>
    group.versions.flatMap(version => [version.id, ...(version.otherSetups?.map(setup => setup.id) ?? [])]),
  );
}

it.each(["SPA1.EQBB", "barbell-bench-press", "bench-press-barbell"])(
  "excludes the current exercise for %s (including legacy redirects) and ranks same-movement variations ahead of other chest exercises",
  current => {
    expect(alternativesFor(current)).toEqual(["SPA1.EQBB.GWCL", "SPA1.EQDB", "SPA2.EQBW"]);
  },
);

it("prioritizes candidates with logged history within a group and filters by equipment", () => {
  expect(alternativesFor("SPA1.EQBB", { lastSets: new Map([["SPA1.EQDB", "40 kg × 8"]]) }))
    .toEqual(["SPA1.EQDB", "SPA1.EQBB.GWCL", "SPA2.EQBW"]);
  expect(alternativesFor("SPA1.EQBB", { equipment: "barbell" }))
    .toEqual(["SPA1.EQBB.GWCL"]);
});

it("respects a standalone correction on either the target or a candidate", () => {
  // Moving SPA1.EQBB.GWCL out of the SPA1 family drops it behind same-movement SPA1.EQDB
  // and behind the non-standalone SPA2 family (tied on chest muscle rank, movement families sort before standalone).
  expect(alternativesFor("SPA1.EQBB", { corrected: "SPA1.EQBB.GWCL" }))
    .toEqual(["SPA1.EQDB", "SPA2.EQBW", "SPA1.EQBB.GWCL"]);

  // A standalone override on the target removes the same-movement boost for SPA1,
  // allowing another chest exercise with logged history to rank first.
  expect(
    alternativesFor("SPA1.EQBB", {
      corrected: "SPA1.EQBB",
      lastSets: new Map([["SPA2.EQBW", "BW × 20"]]),
    }),
  ).toEqual(["SPA2.EQBW", "SPA1.EQBB.GWCL", "SPA1.EQDB"]);
});

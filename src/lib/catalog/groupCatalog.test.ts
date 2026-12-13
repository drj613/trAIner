import { exerciseCatalog } from "./exercises";
import { resolveExerciseIdentity } from "./identity";
import { createMigrationContext } from "@/lib/storage/migrations/v10Identity";
import {
  filterGroupVersions,
  groupCatalogItems,
  searchCatalogGroups,
  type CatalogGroup,
} from "./groupCatalog";
import { makeSquatCatalogFixture, squatUserExercise } from "./groupCatalog.testFixtures";
import type { UserExerciseDocument } from "@/lib/programs/types";

function idsOf(groups: readonly CatalogGroup[]): string[] {
  return groups.map((group) => group.id);
}

function versionIdsOf(groups: readonly CatalogGroup[], groupId: string): string[] {
  const group = groups.find((candidate) => candidate.id === groupId);
  if (!group) throw new Error(`no group ${groupId} in [${idsOf(groups).join(", ")}]`);
  return group.versions.map((version) => version.id);
}

describe("groupCatalogItems", () => {
  it("nests concrete squat versions under one movement family", () => {
    const { squatItems, resolve } = makeSquatCatalogFixture();

    expect(groupCatalogItems(squatItems, resolve)[0]).toMatchObject({
      id: "movement:SQA1",
      movementId: "SQA1",
      name: "Squat",
      standalone: false,
      versions: [
        { id: "SQA1.EQBB.RKBR", name: "Barbell Squat" },
        { id: "SQA1.EQBB.RKHB", name: "High Bar Back Squat" },
        { id: "SQA1.EQBB.RKLB", name: "Low Bar Back Squat" },
        { id: "SQA1.EQKB", name: "Kettlebell Squat" },
      ],
    });
  });

  it("orders versions by canonical modifier order, not by name", () => {
    const { squatItems, resolve } = makeSquatCatalogFixture();

    const versionIds = versionIdsOf(groupCatalogItems(squatItems, resolve), "movement:SQA1");

    // Canonical order puts the barbell versions first (EQBB before EQKB) and the
    // kettlebell one last. Alphabetical order would put "Kettlebell Squat"
    // before "Low Bar Back Squat", and the fixture's input order puts the
    // kettlebell version first, so neither could produce this list.
    expect(versionIds).toEqual([
      "SQA1.EQBB.RKBR",
      "SQA1.EQBB.RKHB",
      "SQA1.EQBB.RKLB",
      "SQA1.EQKB",
    ]);
  });

  it("orders families by movement sort order and puts standalone entries after them, by name", () => {
    const { squatItems, resolve } = makeSquatCatalogFixture();

    // Squat sorts before Bench Press by movement sort order (1 before 6) but
    // after it alphabetically, so a name sort on families would fail here.
    expect(idsOf(groupCatalogItems(squatItems, resolve))).toEqual([
      "movement:SQA1",
      "movement:SPA1",
      "movement:SUA1",
      "exercise:ab-wheel-rollout",
      "exercise:barbell-back-squat",
      "exercise:user-zercher",
    ]);
  });

  it("keeps the unassigned barbell-back-squat entry out of the squat family", () => {
    const { squatItems, resolve } = makeSquatCatalogFixture();
    const groups = groupCatalogItems(squatItems, resolve);

    expect(versionIdsOf(groups, "movement:SQA1")).not.toContain("barbell-back-squat");
    expect(groups.find((group) => group.id === "exercise:barbell-back-squat")).toMatchObject({
      standalone: true,
      name: "Barbell Back Squat",
      versions: [{ id: "barbell-back-squat", source: "bundled" }],
    });
  });

  it("carries user exercises through as their own standalone entry", () => {
    const { squatItems, resolve } = makeSquatCatalogFixture();
    const groups = groupCatalogItems(squatItems, resolve);

    expect(groups.find((group) => group.id === "exercise:user-zercher")).toMatchObject({
      standalone: true,
      versions: [{ id: "user-zercher", source: "user", userExercise: squatUserExercise }],
    });
  });

  it("keeps a user exercise standalone even when a bundled version shares its name", () => {
    // Resolving a user exercise by NAME would find the bundled `High Bar Back
    // Squat` and file the user's own entry under the Squat family — a
    // different exercise, silently merged. It resolves by id instead.
    const userExercise: UserExerciseDocument = {
      id: "user-hbbs",
      name: "High Bar Back Squat",
      createdAt: "2026-08-02T00:00:00.000Z",
    };
    const { resolve } = makeSquatCatalogFixture({ userExercises: [userExercise] });

    const groups = groupCatalogItems(
      [{ id: userExercise.id, name: userExercise.name, source: "user", userExercise }],
      resolve,
    );

    expect(groups).toMatchObject([{ id: "exercise:user-hbbs", standalone: true }]);
  });

  it("groups a name-only entry that matches nothing in the catalogue", () => {
    const { resolve } = makeSquatCatalogFixture();

    const groups = groupCatalogItems(
      [{ id: "name:wobble board thing", name: "Wobble Board Thing", source: "unresolved" }],
      resolve,
    );

    expect(groups).toMatchObject([
      { id: "name:wobble board thing", standalone: true, versions: [{ source: "unresolved" }] },
    ]);
  });

  it("follows a user override that moves an entry into a family", () => {
    const { squatItems, resolve } = makeSquatCatalogFixture({
      normalizationOverrides: [
        {
          id: "override-1",
          targetKind: "exercise-id",
          targetValue: "barbell-back-squat",
          movementId: "SQA1",
          movementModifierIds: ["EQBB", "RKBR"],
          updatedAt: "2026-08-18T00:00:00.000Z",
        },
      ],
    });

    const groups = groupCatalogItems(squatItems, resolve);

    expect(versionIdsOf(groups, "movement:SQA1")).toContain("barbell-back-squat");
    expect(idsOf(groups)).not.toContain("exercise:barbell-back-squat");
  });

  it("highlights nothing until a query asks for something", () => {
    const { squatItems, resolve } = makeSquatCatalogFixture();

    for (const group of groupCatalogItems(squatItems, resolve)) {
      expect(group.matchedVersionIds).toEqual([]);
    }
  });
});

describe("searchCatalogGroups", () => {
  function groups() {
    const { squatItems, resolve } = makeSquatCatalogFixture();
    return groupCatalogItems(squatItems, resolve);
  }

  it("returns the family for a family query and keeps every version beneath it", () => {
    const result = searchCatalogGroups(groups(), "squat");

    expect(result[0].id).toBe("movement:SQA1");
    expect(versionIdsOf(result, "movement:SQA1")).toEqual([
      "SQA1.EQBB.RKBR",
      "SQA1.EQBB.RKHB",
      "SQA1.EQBB.RKLB",
      "SQA1.EQKB",
    ]);
  });

  it("reveals and highlights the matching version for a modifier query", () => {
    const result = searchCatalogGroups(groups(), "high bar");

    expect(result[0].id).toBe("movement:SQA1");
    expect(result[0].versions.some((version) => version.id === "SQA1.EQBB.RKHB")).toBe(true);
    // Highlighted, not filtered down to: the sibling versions stay visible so
    // the user can compare them, and only the match is called out.
    expect(result[0].matchedVersionIds).toEqual(["SQA1.EQBB.RKHB"]);
    expect(result[0].versions).toHaveLength(4);
  });

  it("finds a family by its own name when no version carries that word", () => {
    // "Cable Lat Pull" is the only version of the Pull-up family here, and
    // neither its name, its alias nor its muscle contains "pull-up".
    // Only the family row can answer this query.
    const result = searchCatalogGroups(groups(), "pull-up");

    expect(idsOf(result)).toEqual(["movement:SUA1"]);
    expect(result[0].versions.map((version) => version.id)).toEqual(["SUA1.EQCB"]);
    expect(result[0].matchedVersionIds).toEqual([]);
  });

  it("drops a family whose name and versions both miss the query", () => {
    const result = searchCatalogGroups(groups(), "high bar");

    expect(idsOf(result)).not.toContain("movement:SPA1");
  });

  it("keeps standalone and user entries searchable", () => {
    expect(idsOf(searchCatalogGroups(groups(), "zercher"))).toEqual(["exercise:user-zercher"]);
    expect(idsOf(searchCatalogGroups(groups(), "wheel"))).toEqual(["exercise:ab-wheel-rollout"]);
  });

  it("matches a version alias and a primary muscle, not only the display name", () => {
    // "high bar squat" is an alias of the high-bar version; no display name in
    // the fixture contains that phrase.
    expect(searchCatalogGroups(groups(), "high bar squat")[0].matchedVersionIds).toEqual([
      "SQA1.EQBB.RKHB",
    ]);
    expect(idsOf(searchCatalogGroups(groups(), "abdominals"))).toEqual(["exercise:ab-wheel-rollout"]);
  });

  it("returns every group unchanged for a blank query", () => {
    const all = groups();

    expect(searchCatalogGroups(all, "   ")).toEqual(all);
  });

  it("preserves group and version order in its results", () => {
    const result = searchCatalogGroups(groups(), "squat");

    expect(idsOf(result)).toEqual([
      "movement:SQA1",
      "exercise:barbell-back-squat",
      "exercise:user-zercher",
    ]);
  });
});

describe("filterGroupVersions", () => {
  function groups() {
    const { squatItems, resolve } = makeSquatCatalogFixture();
    return searchCatalogGroups(groupCatalogItems(squatItems, resolve), "high bar");
  }

  it("narrows a family to the versions that survive and drops the ones left empty", () => {
    const result = filterGroupVersions(
      groups(),
      (version) => version.catalogItem?.muscles.primary.includes("quads") ?? false,
    );

    expect(idsOf(result)).toEqual(["movement:SQA1"]);
    // `SQA1.EQBB.RKLB` is a glutes entry in the same family.
    expect(versionIdsOf(result, "movement:SQA1")).toEqual([
      "SQA1.EQBB.RKBR",
      "SQA1.EQBB.RKHB",
    ]);
  });

  it("removes a group the filter emptied instead of leaving a headless row", () => {
    const { squatItems, resolve } = makeSquatCatalogFixture();
    const all = groupCatalogItems(squatItems, resolve);

    const barbellOnly = filterGroupVersions(
      all,
      (version) => version.catalogItem?.equipment.includes("barbell") ?? false,
    );

    // The Squat family keeps its barbell versions; the ab wheel entry and the
    // user exercise have nothing left and are gone, not left showing zero.
    expect(idsOf(barbellOnly)).toEqual([
      "movement:SQA1",
      "movement:SPA1",
      "exercise:barbell-back-squat",
    ]);
  });

  it("forgets a highlight whose version the filter removed", () => {
    const kept = filterGroupVersions(groups(), (version) => version.id === "SQA1.EQBB.RKBR");

    // The high-bar version was the match, and it is gone; claiming it is still
    // highlighted would open the family on a row that is not there.
    expect(kept[0].matchedVersionIds).toEqual([]);
    expect(versionIdsOf(kept, "movement:SQA1")).toEqual(["SQA1.EQBB.RKBR"]);
  });
});

describe("OEC display groups", () => {
  const context = createMigrationContext([], [], []);
  const selectable = exerciseCatalog.map(item => ({
    id: item.id, name: item.name, source: "bundled" as const, catalogItem: item,
  }));
  const groups = groupCatalogItems(selectable, input => resolveExerciseIdentity(input, context));
  const versions = groups.flatMap(group => group.versions);

  it("lists each canonical OEC exercise once and retains every shipped ID with its original metadata", () => {
    const setups = versions.flatMap(version => [version, ...(version.otherSetups ?? [])]);
    expect(versions).toHaveLength(exerciseCatalog.length);
    expect(versions.every(version => version.oec?.preferredId === version.id)).toBe(true);
    expect(setups.map(setup => setup.id).sort()).toEqual(exerciseCatalog.map(item => item.id).sort());
    expect(setups.every(setup => setup.catalogItem === context.catalogById.get(setup.id))).toBe(true);
    expect(groups.filter(group => !group.standalone).length).toBeGreaterThan(700);
    expect(groups.filter(group => group.standalone)).toHaveLength(0);
  });

  it.each(["Barbell Curl", "barbell curl", "SFA1.EQBB", "sfa1.eqbb"])(
    "finds the canonical OEC curl version for %s", query => {
      const curls = searchCatalogGroups(groups, query).find(group => group.movementId === "SFA1")!;
      expect(curls.matchedVersionIds).toContain("SFA1.EQBB");
      const row = curls.versions.find(version => version.id === "SFA1.EQBB")!;
      expect(row.name).toBe("Barbell Curl");
    },
  );

  it("keeps an exact name visible ahead of the picker result limit", () => {
    const matches = searchCatalogGroups(groups, "Row");
    expect(matches.length).toBeGreaterThan(20);
    expect(matches[0].id).toBe("movement:SRA1");
    expect(matches[0].matchedVersionIds).toContain("SRA1");
  });

  it("retains only matching versions across successive filters, including grouped setups", () => {
    const curls = searchCatalogGroups(groups, "Barbell Curl");
    const filtered = filterGroupVersions(curls, version => version.id === "SFA1.EQBB");
    expect(filtered).toMatchObject([{
      id: "movement:SFA1",
      matchedVersionIds: ["SFA1.EQBB"],
      versions: [{ id: "SFA1.EQBB", name: "Barbell Curl" }],
    }]);
    expect(filterGroupVersions(filtered, version => version.id === "SFA1.EQDB")).toEqual([]);

    // Also verify `otherSetups` fallback when the primary setup is filtered out.
    const alt = versions.find(version => version.id === "SFA1.EQBB.BPST")!;
    const primary = { ...versions.find(version => version.id === "SFA1.EQBB")!, otherSetups: [alt] };
    const synthetic: CatalogGroup[] = [{
      id: "movement:SFA1", movementId: "SFA1", name: "Curl", standalone: false,
      versions: [primary], matchedVersionIds: ["SFA1.EQBB"],
    }];
    const onlyAlt = filterGroupVersions(synthetic, version => version.id === "SFA1.EQBB.BPST");
    expect(onlyAlt).toMatchObject([{
      matchedVersionIds: ["SFA1.EQBB.BPST"],
      versions: [{ id: "SFA1.EQBB.BPST", name: alt.name, otherSetups: [] }],
    }]);
    expect(filterGroupVersions(onlyAlt, version => version.id === "SFA1.EQBB")).toEqual([]);
  });

  it("keeps distinct OEC codes under the same movement family as independent versions", () => {
    const benchVersions = versions.filter(version => version.oec?.codes[0].startsWith("SPA1.EQBB"));
    expect(benchVersions.map(version => version.id)).toEqual(
      expect.arrayContaining(["SPA1.EQBB", "SPA1.EQBB.GWCL", "SPA1.EQBB.HLPS"]),
    );
  });

  it("keeps custom names and standalone corrections independent of the shipped group", () => {
    const user = { id: "user-curl", name: "Barbell curl", createdAt: "2026-11-01" };
    const corrected = createMigrationContext([], [user], [{
      id: "override-curl", targetKind: "exercise-id", targetValue: "SFA1.EQBB.BPST",
      movementId: null, movementModifierIds: [], updatedAt: "2026-11-01",
    }]);
    const result = groupCatalogItems([
      ...selectable.filter(item => item.id === "SFA1.EQBB" || item.id === "SFA1.EQBB.BPST"),
      { id: user.id, name: user.name, source: "user", userExercise: user },
    ], input => resolveExerciseIdentity(input, corrected));
    expect(idsOf(result)).toEqual(["movement:SFA1", "exercise:user-curl", "exercise:SFA1.EQBB.BPST"]);
    expect(result.flatMap(group => group.versions).filter(version => version.oec).map(version => version.id))
      .toEqual(["SFA1.EQBB"]);
  });
});

import { exerciseCatalog } from "./exercises";
import { matchExercise } from "./match";
import { makeIdentityContext } from "./identity.testFixtures";
import { resolveExerciseIdentity } from "./identity";
import { oecForCode, oecForId, oecForItem, oecForName, oecRelease, referenceForExercise } from "./oec";
import { versionKeyForIdentity } from "../workout/historyProjection";

const curlRef = { ...oecRelease, code: "SFA1.EQBB" };

it("keeps every original ID as an independent version even for shared names and shared codes", () => {
  const context = makeIdentityContext({ catalogById: new Map(exerciseCatalog.map(e => [e.id, e])) });
  const keys = new Set<string>();
  const preferred = new Set<string>();
  const aliases = new Set<string>();
  for (const item of exerciseCatalog) {
    const entry = oecForItem(item)!;
    const identity = resolveExerciseIdentity({
      kind: "stored-exercise", slotId: "slot", canonicalExerciseId: item.id, performedName: entry.canonicalName,
    }, context);
    keys.add(versionKeyForIdentity(identity));
    preferred.add(entry.preferredId);
    if (oecForName(item.name)[0]?.id !== item.id || !entry.versionIds.includes(item.id) ||
        context.catalogById.get(entry.preferredId)?.name !== entry.canonicalName) {
      throw new Error(`Wrong OEC owner for ${item.id}`);
    }
    for (const alias of entry.aliases) {
      aliases.add(alias);
      const [owner, ...others] = oecForName(alias);
      if (others.length || owner.preferredId !== entry.preferredId) throw new Error(`Conflicting alias ${alias}`);
    }
  }
  expect(keys.size).toBe(3510);
  expect(preferred.size).toBe(2970);
  expect(aliases.size).toBe(532);
  expect(oecForItem({ ...exerciseCatalog[0] })).toBeUndefined();
  expect(oecForId("__proto__")).toBeUndefined();
});

it("keeps every shared or incomplete code out of automatic selection", () => {
  const codes = new Set(exerciseCatalog.map(item => oecForItem(item)!.codes[0]));
  for (const code of codes) {
    const candidates = oecForCode(code);
    const result = matchExercise(code);
    if (candidates.length === 1 && candidates[0].precision === "specified") {
      if (result.kind !== "matched" || result.item.id !== candidates[0].id) throw new Error(`Lost ${code}`);
    } else if (candidates.length) {
      if (result.kind !== "underspecified" || result.candidates.length !== candidates.length) {
        throw new Error(`Ambiguity lost for ${code}`);
      }
    } else if (result.kind !== "unmatched") throw new Error(`Unsupported code matched: ${code}`);
  }
});

it.each(["Barbell Back Squat", "Squats", "Row", "Lateral Raises", "Split Squats"])(
  "keeps the existing chooser for %s", name => {
    expect(matchExercise(name)).toMatchObject({ kind: "underspecified" });
  },
);

it("uses exact approved aliases before legacy names, leaving lossy aliases out of OEC", () => {
  expect(matchExercise("BB Curl")).toMatchObject({ kind: "matched", item: { id: "barbell-curl" }, oec: { canonicalName: "Barbell Curl" } });
  expect(matchExercise("curl-barbell")).toMatchObject({ kind: "matched", via: "canonical", item: { id: "curl-barbell" } });
  expect(oecForName("90 90 stretch")).toEqual([]);
  expect(oecForName("BB Curl or Pull Up")).toEqual([]);
  expect(referenceForExercise({ name: "Barbell Curl", canonicalExerciseId: "clean-deadlift" })).toBeUndefined();
});

it("respects personal choices, including a known custom ID with a built-in homonym", () => {
  const custom = { id: "my-curl", name: "Barbell Curl", createdAt: "2026-01-01" };
  const alias = { id: "alias", alias: "BB Curl", normalizedAlias: "bb curl", canonicalExerciseId: custom.id, createdAt: custom.createdAt };
  expect(matchExercise("BB Curl", [alias], [custom])).toMatchObject({ via: "user-alias", item: { id: custom.id } });
  expect(matchExercise(custom.id, [], [custom])).toMatchObject({ via: "user-exercise", item: { id: custom.id } });
  expect(matchExercise(custom.name, [], [custom])).toMatchObject({ via: "user-exercise", item: { id: custom.id } });
  const context = makeIdentityContext({
    catalogById: new Map(exerciseCatalog.map(e => [e.id, e])),
    userExercises: [custom],
    normalizationOverrides: [{
      id: "fix", targetKind: "exercise-id", targetValue: "barbell-curl",
      movementId: null, movementModifierIds: [], updatedAt: custom.createdAt,
    }],
  });
  expect(matchExercise("BB Curl", [], [], context)).not.toHaveProperty("oec");
  expect(resolveExerciseIdentity({ kind: "stored-exercise", slotId: "slot", canonicalExerciseId: custom.id, performedName: custom.name }, context))
    .toMatchObject({ concreteExerciseId: custom.id });
  expect(resolveExerciseIdentity({ kind: "stored-exercise", slotId: "slot", performedName: custom.name }, context))
    .toMatchObject({ concreteExerciseId: "barbell-curl" });
  expect(matchExercise("Barbell Curl", [], [custom], undefined, { ...curlRef, versionId: "curl-barbell" }))
    .toMatchObject({ item: { id: "curl-barbell" } });
});

it.each(["OEC:", "OEC: BB Curl", "SFA1..EQBB", "SFA1.EQBB.EXTRA", "SFA1 EQBB", "SFA1-EQBB", "SFA1.EQBB+CCA1", "ZZZ9"])(
  "never makes a fuzzy suggestion for %s", name => {
    expect(matchExercise(name)).toMatchObject({ kind: "unmatched", suggestions: [] });
  },
);

it.each([
  null, {}, { ...curlRef, system: "another" }, { ...curlRef, registryRelease: "future" },
  { ...curlRef, mappingRelease: "stale" }, { ...curlRef, code: "SHA1.EQBB.EXCN" },
  { ...curlRef, versionId: "clean-deadlift" }, { ...curlRef, versionId: 7 },
])("rejects invalid, stale and contradictory references (%j)", ref => {
  expect(matchExercise("Barbell Curl", [], [], undefined, ref)).toMatchObject({ kind: "unmatched", suggestions: [] });
});

import { exerciseCatalog } from "../catalog/exercises";
import { prepareImportName } from "../catalog/identity";
import { oecForItem, oecRelease } from "../catalog/oec";
import { disambiguationsByNormalizedName } from "../catalog/registries";
import { getRenderableDays } from "../programs/overrides";
import type { ProgramDay } from "../programs/types";
import { normalizePayload, parseProgramJson } from "./parser";
import { serializeDraft } from "./serializeDraft";
import { applyResolutions, buildInitialResolutions, extractUnresolvedExercises } from "./resolution";
import { remapExerciseIds } from "../workout/programDiff";

const day = (...exercises: Record<string, unknown>[]) => ({
  day: 1, title: "Day one", sections: [{ name: "Strength", type: "strength", groups:
    exercises.map(e => ({ type: "single", exercises: [{ sets: 3, reps: "8", ...e }] })),
  }],
});
const first = (d: ProgramDay) => d.sections[0].groups[0].exercises[0];
const ref = { ...oecRelease, code: "SFA1.EQBB", versionId: "SFA1.EQBB" };
const benchRef = { ...oecRelease, code: "SPA1", versionId: "SPA1" };
const ohpRef = { ...oecRelease, code: "SVA1", versionId: "SVA1" };

it("round-trips every automatically matched primary name and approved alias through a draft", () => {
  const labels = exerciseCatalog.flatMap(item => {
    const entry = oecForItem(item)!;
    return entry.id === entry.preferredId ? [item.name, ...entry.aliases] : [item.name];
  });
  expect(labels).toHaveLength(4898);
  const pending: string[] = [];
  const changed: string[] = [];
  for (let offset = 0; offset < labels.length; offset += 50) {
    const batch = labels.slice(offset, offset + 50);
    const { program } = normalizePayload({ title: "Catalog", days: [day(...batch.map(name => ({ name })))] });
    const restored = parseProgramJson(serializeDraft(program)).program;
    const ids = (d: ProgramDay) => d.sections[0].groups.map(g => g.exercises[0].canonicalExerciseId);
    const before = ids(program.days[0]);
    const after = ids(restored.days[0]);
    batch.forEach((name, i) => {
      if (!before[i]) pending.push(name);
      if (before[i] !== after[i]) changed.push(name);
    });
  }
  expect(changed).toEqual([]);
  const nonAlternativePending = pending.filter(
    name => !prepareImportName(name, disambiguationsByNormalizedName).hasAlternative,
  );
  expect(nonAlternativePending.sort()).toEqual([
    "Back Squat", "Barbell Back Squat", "Lateral Raise", "Row", "Split Squat", "Squat",
    "back squat", "press", "press", "shoulder press",
  ].sort());
});

it("does not add an 'or pins' alternative to a specific box squat prescription", () => {
  const { program } = normalizePayload({ days: [day({ name: "Box Squat" })] });
  expect(first(program.days[0])).toMatchObject({ name: "Box Squat", canonicalExerciseId: "SQA1.RMBX" });
});

it("honors explicit OEC and legacy redirected setup IDs and refuses stale or contradictory ID fields", () => {
  const source = { title: "Legacy", days: [day(
    { name: "Barbell Curl", canonicalExerciseId: "SFA1.EQBB" },
    { name: "Barbell Curl", canonicalExerciseId: "retired" },
    { name: "Barbell Curl", canonicalExerciseId: "SPA1.EQBB", oec: ref },
    { name: "Clean Deadlift", canonicalExerciseId: "SFA1.EQBB" },
    { name: "SFA1.EQBB", canonicalExerciseId: "biceps-curls-with-barbell" },
  )] };
  const { program, warnings } = parseProgramJson(JSON.stringify(source));
  expect(program.days[0].sections[0].groups.map(g => g.exercises[0].canonicalExerciseId))
    .toEqual(["SFA1.EQBB", undefined, undefined, undefined, "SFA1.EQBB"]);
  expect(warnings.filter(w => w.code === "oec-unresolved")).toHaveLength(3);
});

it("keeps an ambiguous term available for review without silently borrowing a setup", () => {
  const source = { title: "Presses", days: [day({ name: "Press" })] };
  const { program, warnings } = parseProgramJson(JSON.stringify(source));
  expect(first(program.days[0]).canonicalExerciseId).toBeUndefined();
  expect(warnings).toContainEqual(expect.objectContaining({ rawName: "Press", candidateExerciseIds: ["SPA1", "SVA1"] }));
});

it("requires a deliberate resolution for malformed codes and incompatible references, even in a warmup", () => {
  const warmup = day({ name: "OEC: SFA1..EQBB" }, { name: "Clean Deadlift", oec: ref }, { name: "ZZZ9" });
  warmup.sections[0].type = "warmup";
  const { warnings } = parseProgramJson(JSON.stringify({ title: "Check these", days: [warmup] }));
  const items = extractUnresolvedExercises(warnings);
  expect(items).toHaveLength(3);
  expect(buildInitialResolutions(items)).toEqual({});
  expect(items[0].issue).toContain("Unknown or unsupported OEC code");
  expect(items[1].issue).toContain("disagree");
  expect(items[2].issue).toContain("Unknown or unsupported OEC code");
});

it("keeps an existing alternate setup when an AI dose edit echoes only its visible name", () => {
  const current = normalizePayload({ days: [day({ name: "Press", oec: ohpRef })] }).program.days[0];
  const changed = normalizePayload({ days: [day({ name: "Press", sets: 5 })] }, undefined, [], [], undefined, current);
  expect(first(remapExerciseIds(current, changed.program.days[0]))).toMatchObject({
    id: first(current).id, name: "Press", canonicalExerciseId: "SVA1", sets: 5,
  });
  const other = normalizePayload({ days: [day({ name: "Press", oec: benchRef })] },
    undefined, [], [], undefined, current);
  expect(first(remapExerciseIds(current, other.program.days[0])).id).not.toBe(first(current).id);
});

it("pairs reordered same-name AI edits only by an unambiguous concrete version", () => {
  const current = normalizePayload({ days: [day({ name: "Press", oec: benchRef }, { name: "Press", oec: ohpRef })] }).program.days[0];
  const both = { name: "Press" };
  const ambiguous = normalizePayload({ days: [day(both)] }, undefined, [], [], undefined, current);
  expect(ambiguous.warnings.some(w => w.code === "oec-unresolved")).toBe(true);
  const reversed = normalizePayload({ days: [day({ ...both, oec: ohpRef }, { ...both, oec: benchRef })] },
    undefined, [], [], undefined, current);
  const slots = (d: ProgramDay) => d.sections[0].groups.map(g => g.exercises[0].id);
  expect(slots(remapExerciseIds(current, reversed.program.days[0]))).toEqual(slots(current).reverse());
});

it("does not turn a known setup into an ambiguous name on a plain-text round trip", () => {
  const source = { title: "Squats", days: [day({ name: "Barbell Squat" }, { name: "Barbell Back Squat" })] };
  const { program, warnings } = parseProgramJson(JSON.stringify(source));
  expect(first(program.days[0])).toMatchObject({ name: "Barbell Squat", canonicalExerciseId: "SQA1.EQBB" });
  expect(warnings.filter(w => w.resolutionKind === "underspecified").map(w => w.rawName)).toEqual(["Barbell Back Squat"]);
});

it("keeps the concrete setup through variants, a replacement day and draft re-import", () => {
  const standingRef = { ...oecRelease, code: "SFA1.EQBB.BPST", versionId: "SFA1.EQBB.BPST" };
  const source = {
    title: "Versions", weeks: 4,
    days: [day({ name: "Barbell Curl", notes: "Per hand", variants: [
      { weeks: [2], name: "Standing Barbell Curl" }, { weeks: [3], sets: 2 },
    ] })],
    overrides: [{ scope: "week", weekNumber: 4, reason: "Different setup", days: [day({ name: "Incline Dumbbell Curl" })] }],
  };
  const { program } = parseProgramJson(JSON.stringify(source));
  expect(program.import?.rawJson).toEqual(source);
  const draft = serializeDraft(program);
  expect(JSON.parse(draft).days[0].sections[0].groups[0].exercises[0]).toMatchObject({
    name: "Barbell Curl", oec: ref,
    variants: expect.arrayContaining([{ name: "Curl · Barbell · Standing", weeks: [2], oec: standingRef }]),
  });
  for (const p of [program, parseProgramJson(draft).program]) {
    const slots = getRenderableDays(p).map(first);
    expect(slots.map(s => s.canonicalExerciseId)).toEqual(["SFA1.EQBB", "SFA1.EQBB.BPST", "SFA1.EQBB", "SFA1.EQDB.BPNC"]);
    expect(slots.map(s => s.sets)).toEqual([3, 3, 2, 3]);
    expect(slots[0].notes).toBe("Per hand");
    expect(slots[0]).not.toHaveProperty("oec");
  }
});

it("resolves bare or prefixed OEC codes directly and requires a choice for underspecified names", () => {
  const source = { title: "Codes", days: [day(...["OEC: sha1.eqbb.excn", "CCA1", "SFA1.EQBB", "Back Squat", "Row"].map(name => ({ name })))] };
  const { program, warnings } = parseProgramJson(JSON.stringify(source));
  const initial = program.days[0].sections[0].groups.flatMap(g => g.exercises);
  expect(initial.slice(0, 3)).toMatchObject([
    { name: "Deadlift · Barbell · Clean Setup", canonicalExerciseId: "SHA1.EQBB.EXCN" },
    { name: "Burpee", canonicalExerciseId: "CCA1" },
    { name: "Barbell Curl", canonicalExerciseId: "SFA1.EQBB" },
  ]);
  const choices = warnings.filter(w => w.resolutionKind === "underspecified");
  expect(choices.map(w => w.candidateExerciseIds)).toEqual([
    ["SQA1.EQBB.RKBR", "SQA1.EQBB.RKHB", "SQA1.EQBB.RKLB"],
    ["SRA1.EQBB.BPBT", "SRA1.EQCB", "SRA1.EQDB", "SRA1.EQMC"],
  ]);
  const resolved = applyResolutions(program, choices.map((w, n) => ({ path: w.path, canonicalId: ["SQA1.EQBB.RKHB", "SRA1.EQCB"][n] })));
  const exercises = resolved.days[0].sections[0].groups.flatMap(g => g.exercises);
  expect(exercises.map(e => e.canonicalExerciseId)).toEqual([
    "SHA1.EQBB.EXCN", "CCA1", "SFA1.EQBB", "SQA1.EQBB.RKHB", "SRA1.EQCB",
  ]);
  expect(resolved.import?.rawJson).toEqual(source);
});

it("leaves conflicting or nameless references unresolved without borrowing a base ID", () => {
  const source = { title: "Invalid reference", weeks: 3, days: [day({
    name: "Barbell Curl", variants: [
      { weeks: [2], name: "Clean Deadlift", oec: ref }, { weeks: [3], canonicalExerciseId: "SFA1.EQBB" },
    ],
  })] };
  const { program, warnings } = parseProgramJson(JSON.stringify(source));
  expect(program.days.map(d => first(d).canonicalExerciseId)).toEqual(["SFA1.EQBB", undefined, undefined]);
  expect(warnings.filter(w => w.code === "oec-unresolved").map(w => w.rawName)).toEqual(["Clean Deadlift", "Unnamed Exercise"]);
  expect(program.import?.rawJson).toEqual(source);
});

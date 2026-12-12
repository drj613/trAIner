import { exerciseCatalog } from "../catalog/exercises";
import { oecForItem, oecRelease } from "../catalog/oec";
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
const ref = { ...oecRelease, code: "SFA1.EQBB", versionId: "curl-barbell" };

it("round-trips every automatically matched primary name and approved alias through a draft", () => {
  const labels = exerciseCatalog.flatMap(item => {
    const entry = oecForItem(item)!;
    return entry.id === entry.preferredId ? [item.name, ...entry.aliases] : [item.name];
  });
  expect(labels).toHaveLength(4042);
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
  expect(pending.sort()).toEqual([
    "Barbell Back Squat", "Lateral Raises", "Row", "Split Squats", "Squats",
    "Front Cone Hops (or hurdle hops)", "March or jog in place",
    "Neutral-grip pull-ups or TRX rows", "Zone 2 Bike, Row, or Incline Walk",
  ].sort());
});

it("does not add a hurdle alternative to a specific hop prescription", () => {
  const { program } = normalizePayload({ days: [day({ name: "Front Cone Hops" })] });
  expect(first(program.days[0])).toMatchObject({ name: "Front Cone Hops", canonicalExerciseId: "front-cone-hops-or-hurdle-hops" });
});

it("honors an old explicit setup ID and refuses stale or contradictory ID fields", () => {
  const source = { title: "Legacy", days: [day(
    { name: "Barbell Curl", canonicalExerciseId: "curl-barbell" },
    { name: "Barbell Curl", canonicalExerciseId: "retired" },
    { name: "Barbell Curl", canonicalExerciseId: "barbell-curl", oec: ref },
    { name: "Clean Deadlift", canonicalExerciseId: "barbell-curl" },
    { name: "SFA1.EQBB", canonicalExerciseId: "biceps-curls-with-barbell" },
  )] };
  const { program, warnings } = parseProgramJson(JSON.stringify(source));
  expect(program.days[0].sections[0].groups.map(g => g.exercises[0].canonicalExerciseId))
    .toEqual(["curl-barbell", undefined, undefined, undefined, "biceps-curls-with-barbell"]);
  expect(warnings.filter(w => w.code === "oec-unresolved")).toHaveLength(3);
});

it("keeps an unsafe legacy search term available for review without borrowing a setup", () => {
  const source = { title: "Mobility", days: [day({ name: "90 90 stretch" })] };
  const { program, warnings } = parseProgramJson(JSON.stringify(source));
  expect(first(program.days[0]).canonicalExerciseId).toBeUndefined();
  expect(warnings).toContainEqual(expect.objectContaining({ rawName: "90 90 stretch", candidateExerciseIds: ["90-90-hip-switch"] }));
});

it("requires a deliberate resolution for malformed codes and incompatible references, even in a warmup", () => {
  const warmup = day({ name: "SFA1..EQBB" }, { name: "Clean Deadlift", oec: ref }, { name: "CCA1" });
  warmup.sections[0].type = "warmup";
  const { warnings } = parseProgramJson(JSON.stringify({ title: "Check these", days: [warmup] }));
  const items = extractUnresolvedExercises(warnings);
  expect(items).toHaveLength(3);
  expect(buildInitialResolutions(items)).toEqual({});
  expect(items[0].issue).toContain("Unknown or unsupported OEC code");
  expect(items[1].issue).toContain("disagree");
});

it("keeps an existing alternate setup when an AI dose edit echoes only its preferred name", () => {
  const current = normalizePayload({ days: [day({ name: "Curl – Barbell" })] }).program.days[0];
  const changed = normalizePayload({ days: [day({ name: "Barbell Curl", sets: 5 })] }, undefined, [], [], undefined, current);
  expect(first(remapExerciseIds(current, changed.program.days[0]))).toMatchObject({
    id: first(current).id, name: "Barbell Curl", canonicalExerciseId: "curl-barbell", sets: 5,
  });
  const other = normalizePayload({ days: [day({ name: "Barbell Curl", oec: { ...ref, versionId: "barbell-curl" } })] },
    undefined, [], [], undefined, current);
  expect(first(remapExerciseIds(current, other.program.days[0])).id).not.toBe(first(current).id);
});

it("pairs reordered same-name AI edits only by an unambiguous concrete version", () => {
  const current = normalizePayload({ days: [day({ name: "BB Curl" }, { name: "Curl – Barbell" })] }).program.days[0];
  const both = { name: "Barbell Curl" };
  const ambiguous = normalizePayload({ days: [day(both)] }, undefined, [], [], undefined, current);
  expect(ambiguous.warnings.some(w => w.code === "oec-unresolved")).toBe(true);
  const reversed = normalizePayload({ days: [day({ ...both, oec: ref }, { ...both, oec: { ...ref, versionId: "barbell-curl" } })] },
    undefined, [], [], undefined, current);
  const slots = (d: ProgramDay) => d.sections[0].groups.map(g => g.exercises[0].id);
  expect(slots(remapExerciseIds(current, reversed.program.days[0]))).toEqual(slots(current).reverse());
});

it("does not turn a known setup into an ambiguous name on a plain-text round trip", () => {
  const source = { title: "Squats", days: [day({ name: "Barbell Squat" }, { name: "Barbell Back Squat" })] };
  const { program, warnings } = parseProgramJson(JSON.stringify(source));
  expect(first(program.days[0])).toMatchObject({ name: "Barbell Squat", canonicalExerciseId: "barbell-squat" });
  expect(warnings.filter(w => w.resolutionKind === "underspecified").map(w => w.rawName)).toEqual(["Barbell Back Squat"]);
});

it("keeps the concrete setup through variants, a replacement day and draft re-import", () => {
  const source = {
    title: "Versions", weeks: 4,
    days: [day({ name: "BB Curl", notes: "Per hand", variants: [
      { weeks: [2], name: "Curl – Barbell" }, { weeks: [3], sets: 2 },
    ] })],
    overrides: [{ scope: "week", weekNumber: 4, reason: "Different setup", days: [day({ name: "Biceps Curls With Barbell" })] }],
  };
  const { program } = parseProgramJson(JSON.stringify(source));
  expect(program.import?.rawJson).toEqual(source);
  const draft = serializeDraft(program);
  expect(JSON.parse(draft).days[0].sections[0].groups[0].exercises[0]).toMatchObject({
    name: "Barbell Curl", oec: { ...ref, versionId: "barbell-curl" },
    variants: expect.arrayContaining([{ name: "Barbell Curl", weeks: [2], oec: ref }]),
  });
  for (const p of [program, parseProgramJson(draft).program]) {
    const slots = getRenderableDays(p).map(first);
    expect(slots.map(s => s.name)).toEqual(Array(4).fill("Barbell Curl"));
    expect(slots.map(s => s.canonicalExerciseId)).toEqual(["barbell-curl", "curl-barbell", "barbell-curl", "biceps-curls-with-barbell"]);
    expect(slots.map(s => s.sets)).toEqual([3, 3, 2, 3]);
    expect(slots[0].notes).toBe("Per hand");
    expect(slots[0]).not.toHaveProperty("oec");
  }
});

it("resolves bare or prefixed unique codes and requires a choice for shared and partial codes", () => {
  const source = { title: "Codes", days: [day(...["OEC: sha1.eqbb.excn", "CCA1", "STA5.RMTH", "SFA1.EQBB"].map(name => ({ name })))] };
  const { program, warnings } = parseProgramJson(JSON.stringify(source));
  expect(first(program.days[0])).toMatchObject({ name: "Clean Deadlift", canonicalExerciseId: "clean-deadlift" });
  const choices = warnings.filter(w => w.resolutionKind === "underspecified");
  expect(choices.map(w => w.candidateExerciseIds)).toEqual([
    ["4-count-burpees", "burpee", "burpees"], ["3-4-sit-up"], ["barbell-curl", "biceps-curls-with-barbell", "curl-barbell"],
  ]);
  const resolved = applyResolutions(program, choices.map((w, n) => ({ path: w.path, canonicalId: ["burpee", "3-4-sit-up", "curl-barbell"][n] })));
  const exercises = resolved.days[0].sections[0].groups.flatMap(g => g.exercises);
  expect(exercises.map(e => e.name)).toEqual(["Clean Deadlift", "Burpee", "3/4 Sit-Up", "Barbell Curl"]);
  expect(exercises[3].canonicalExerciseId).toBe("curl-barbell");
  expect(resolved.import?.rawJson).toEqual(source);
});

it("leaves conflicting or nameless references unresolved without borrowing a base ID", () => {
  const source = { title: "Invalid reference", weeks: 3, days: [day({
    name: "BB Curl", variants: [
      { weeks: [2], name: "Clean Deadlift", oec: ref }, { weeks: [3], oec: ref },
    ],
  })] };
  const { program, warnings } = parseProgramJson(JSON.stringify(source));
  expect(program.days.map(d => first(d).canonicalExerciseId)).toEqual(["barbell-curl", undefined, undefined]);
  expect(warnings.filter(w => w.code === "oec-unresolved").map(w => w.rawName)).toEqual(["Clean Deadlift", "Unnamed Exercise"]);
  expect(program.import?.rawJson).toEqual(source);
});

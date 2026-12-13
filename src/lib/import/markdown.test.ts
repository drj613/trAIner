import { suggestedSet } from "@/lib/workout/mobileSets";
import { countWeeklyVolume } from "@/lib/analysis/volume";
import { resolveCountsTowardVolume } from "@/lib/analysis/volumeRole";
import { getRenderableDays } from "@/lib/programs/overrides";
import { buildMarkdownInstructions, MARKDOWN_EXAMPLE } from "@/lib/prompts/builder";
import { MarkdownError, parseMarkdownRoutine } from "./markdown";
import { applyResolutions } from "./resolution";
import { parseRoutine } from "./parser";

const header = "# Block — 4 weeks\n## Day 1 — Push\n";
const bench = "- Barbell Bench Press | 3×8 | RPE 8 | 2 min | primary: chest";
const template = header + bench;

describe("the Markdown routine in Prompt Studio", () => {
  it("can be copied directly from the prompt, with or without the fence", () => {
    const fenced = buildMarkdownInstructions().match(/```markdown[\s\S]+?```/)![0];
    expect(fenced).toContain(MARKDOWN_EXAMPLE);
    const source = "\n" + fenced.replace(/\n/g, "\r\n");
    const { program, warnings } = parseRoutine(source);
    expect(warnings).toEqual([]);
    expect(program.import?.rawMarkdown).toEqual(source);
    expect(program.import?.rawJson).toEqual(parseMarkdownRoutine(MARKDOWN_EXAMPLE));
    expect(program.days).toHaveLength(4);
    const [warmup, strength] = program.days[0].sections;
    expect(resolveCountsTowardVolume(warmup.groups[0].exercises[0], warmup.type)).toBe(false);
    expect(strength.groups[1]).toMatchObject({
      type: "superset", exercises: [{ reps: "8-12" }, { rest: "60s" }],
    });
    expect(strength.groups[0].exercises[0]).toMatchObject({ sets: 4, reps: "6", load: "RPE 8" });
    expect(strength.groups[0].exercises[0].unit).toBeUndefined();
    expect(program.days[3].sections[1].groups[0].exercises[0]).toMatchObject({
      canonicalExerciseId: "barbell-bench-press", sets: 2, reps: "6", load: "RPE 6", rest: "3 min",
    });
    expect(countWeeklyVolume(program.days, 1).get("chest")).toBe(4);
    expect(countWeeklyVolume(program.days, 4).get("triceps")).toBe(1);
    expect(program.progression?.[0]).toMatchObject({ applies: "Main lifts" });
  });

  const deload = template + "\n## Day 2 — Pull\n- BB Curl | 3x10\n## Week 4 — Deload";
  it.each(["### Day 2", "### Replace day 2 — Easy pull"])(
    "rejects an empty replacement before %s on the empty day's own line",
    nextDay => {
      const source = deload + "\n### Replace day 1 — Empty\n" + nextDay + "\n- BB Curl | 1x10";
      expect(() => parseRoutine(source)).toThrow(/Line 7 .*Add exercises/);
    },
  );

  it("allows sections within a replacement followed by edits on another day", () => {
    const source = deload + "\n### Replace day 1 — Easy\n### Strength\n- Face Pull | 2x10\n### Day 2\n- BB Curl | 1x8";
    const days = getRenderableDays(parseRoutine(source).program).slice(-2);
    expect(days.map(d => d.title)).toEqual(["Easy", "Pull"]);
    expect(days.map(d => d.sections[0].groups[0].exercises[0].sets)).toEqual([2, 1]);
  });

  it("explains how to scope a weekly edit when a day title was repeated", () => {
    expect(() => parseRoutine(deload + "\n### Day 2 — Pull\n- BB Curl | 1x8")).toThrow(/Line 7 .*### Day 2/);
  });

  it("keeps omitted muscle tiers on a weekly edit and permits an explicit clear", () => {
    const source = template + " | secondary: triceps | incidental: abs | modifiers: slow" +
      "\n- Week 2 | modifiers: pause\n- Week 3 | secondary: -\n- Week 4 | 2x6 | incidental: biceps";
    const { days } = parseRoutine(source).program;
    const tags = days.map(day => day.sections[0].groups[0].exercises[0].tags);
    expect(tags[1]).toEqual({ ...tags[0], modifiers: ["pause"] });
    expect(tags[2]).toEqual({ ...tags[0], secondary: [] });
    expect(tags[3]).toEqual({ ...tags[0], incidental: ["biceps"] });
    expect(countWeeklyVolume(days, 4).get("chest")).toBe(2);
  });

  it("uses catalogue muscles alongside modifiers for repeated and substituted lifts", () => {
    const { days } = parseRoutine(header + "- BB Curl | 3x8 | modifiers: slow\n- Week 4 | swap: Barbell Bench Press | modifiers: pause").program;
    expect(days[0].sections[0].groups[0].exercises[0].tags).toMatchObject({ primary: ["biceps"], modifiers: ["slow"] });
    expect(days[3].sections[0].groups[0].exercises[0].tags).toMatchObject({ primary: ["chest"], modifiers: ["pause"] });
  });

  it("applies the selected catalogue setup before merging sparse weekly muscle changes", () => {
    const source = header + "- SFA1.EQBB | 3x8 | modifiers: slow\n- Week 2 | secondary: forearms\n- Week 3 | primary: -";
    const { program, warnings } = parseRoutine(source);
    const { days } = applyResolutions(program, [{ path: warnings[0].path, canonicalId: "barbell-curl" }]);
    const tags = days.map(day => day.sections[0].groups[0].exercises[0].tags);
    expect(tags[0]).toMatchObject({ primary: ["biceps"], modifiers: ["slow"] });
    expect(tags[1]).toMatchObject({ primary: ["biceps"], secondary: ["forearms"], modifiers: ["slow"] });
    expect(tags[2]).toMatchObject({ primary: [], modifiers: ["slow"] });
  });

  it("retains JSON tag replacement semantics", () => {
    const json = JSON.stringify(parseMarkdownRoutine(template + "\n- Week 2 | secondary: triceps"));
    const { days } = parseRoutine(json).program;
    expect(days[1].sections[0].groups[0].exercises[0].tags).toEqual({
      primary: [], secondary: ["triceps"], incidental: [], modifiers: [],
    });
  });

  it.each(["## Here is your plan\n\n", "# Block\n```\n// Routine follows\n"])(
    "keeps the loose JSON importer for heading-prefixed plans %#",
    prefix => {
      const json = JSON.stringify(parseMarkdownRoutine(template));
      const { program } = parseRoutine(prefix + json + (prefix.includes("```") ? "\n```" : ""));
      expect(program.import?.rawMarkdown).toBeUndefined();
      expect(program.days).toHaveLength(4);
    },
  );

  it("keeps Markdown in an unlabeled fence even with braces in notes", () => {
    const source = "```\n" + template + ' | notes: use {control}\n```';
    expect(parseRoutine(source).program.import?.rawMarkdown).toBe(source);
  });

  it.each(["load: 62,5 | unit: kg", "unit: kg | load: 62,5", "62,5 kg", "185 lb", "weight: 40 kg"])(
    "silently strips prescribed weights (%s) and does not prefill mobile weight", load => {
      const { program } = parseRoutine(header + "- Barbell Bench Press | 3x8 | " + load);
      const exercise = program.days[0].sections[0].groups[0].exercises[0];
      expect(exercise.load).toBeUndefined();
      expect(exercise.unit).toBeUndefined();
      expect(suggestedSet(exercise, "")).toEqual({ weight: "", unit: "lb", reps: "8" });
    },
  );

  it("strips inline weights attached to sets x reps and weight-only week variants", () => {
    const { program } = parseRoutine(header + "- BB Curl | 3x8 25kg | RPE 8\n  - Week 4 | 15 kg");
    expect(program.days[0].sections[0].groups[0].exercises[0]).toMatchObject({ sets: 3, reps: "8", load: "RPE 8" });
    expect(program.days[3].sections[0].groups[0].exercises[0]).toMatchObject({ sets: 3, reps: "8", load: "RPE 8" });
  });

  it("applies weekly edits by exact name and day, leaving other days intact", () => {
    const source = template + "\n## Day 2 — Repeat\n" + bench +
      "\n## Week 4 — Deload\n### Day 1\n- Barbell Bench Press | RPE 6\n### Day 2\n- Barbell Bench Press | sets: 1";
    const { program } = parseRoutine(source);
    expect(program.days.slice(-2).map(d => d.sections[0].groups[0].exercises[0])).toMatchObject([
      { sets: 3, load: "RPE 6", canonicalExerciseId: "barbell-bench-press" },
      { sets: 1, load: "RPE 8", canonicalExerciseId: "barbell-bench-press" },
    ]);
    expect(() => parseRoutine(source.replace("### Day 1\n", ""))).toThrow(/Line 7 .*single exercise/);
  });

  it("keeps a changed setup separate from the original effort cue and target muscles", () => {
    const source = template + "\n  - Weeks 2, 3 | swap: BB Curl | 2x10\n  - Week 4 | 2x6 | 2 RIR";
    const { program } = parseRoutine(source);
    for (const day of program.days.slice(1, 3)) {
      const lift = day.sections[0].groups[0].exercises[0];
      expect(lift.canonicalExerciseId).toBe("barbell-curl");
      expect(lift.tags.primary).toEqual(["biceps"]);
      expect(lift.load).toBeUndefined();
      expect(lift.unit).toBeUndefined();
    }
    expect(program.days[3].sections[0].groups[0].exercises[0]).toMatchObject({
      load: "2 RIR", canonicalExerciseId: "barbell-bench-press", tags: { primary: ["chest"] },
    });
  });

  it("treats a repeated name on a deload as the original exercise", () => {
    const { program } = parseRoutine(template + "\n- Week 4 | swap: Barbell Bench Press | 2x6");
    expect(program.days[3].sections[0].groups[0].exercises[0]).toMatchObject({
      canonicalExerciseId: "barbell-bench-press", sets: 2, reps: "6", load: "RPE 8",
    });
  });

  it("passes a whole replacement through the normal override and working-volume logic", () => {
    const source = template + `
## Week 4 — Deload
### Replace day 1 — Light work
### Warm-up
- Plank | 2x30s | work | primary: abs
### Accessory | Technique
#### Circuit
- BB Curl | 2x6 | 10 kg | practice | tempo: 3110 | notes: left \\| right
- Face Pull | 3x10 | primary: rear delts | secondary: traps | incidental: biceps
## Progression
- Add a rep`;
    const { program } = parseRoutine(source);
    const days = getRenderableDays(program);
    expect(days.map(d => d.title)).toEqual(["Push", "Push", "Push", "Light work"]);
    const [warmup, work] = days[3].sections;
    expect(warmup.groups[0].exercises[0]).toMatchObject({ reps: "30s", countsTowardVolume: true });
    expect(work.name).toBe("Technique");
    expect(work.groups[0].type).toBe("circuit");
    expect(work.groups[0].exercises[0]).toMatchObject({ countsTowardVolume: false, notes: "left | right" });
    expect(countWeeklyVolume(days, 4).get("biceps")).toBe(0.75);
    expect(program.progression).toEqual([{ applies: "All lifts", rule: "Add a rep" }]);
  });

  it("asks for concrete versions of shared OEC codes and honors explicit and chosen setups", () => {
    const { program, warnings } = parseRoutine(header + "- SFA1.EQBB | 3x10\n- SFA1.EQBB | 2x6 | setup: barbell-curl | primary: forearms");
    expect(warnings).toHaveLength(1);
    expect(program.days[0].sections[0].groups[0].exercises[0].canonicalExerciseId).toBeUndefined();
    const resolved = applyResolutions(program, [{ path: warnings[0].path, canonicalId: "barbell-curl" }]);
    for (const day of resolved.days) {
      const [first, second] = day.sections[0].groups;
      expect(first.exercises[0]).toMatchObject({ canonicalExerciseId: "barbell-curl", tags: { primary: ["biceps"] } });
      expect(second.exercises[0]).toMatchObject({ canonicalExerciseId: "barbell-curl", tags: { primary: ["forearms"] } });
    }
    const bad = parseRoutine(header + "- BB Curl | 3x8 | setup: barbell-bench-press");
    expect(bad.warnings[0].code).toBe("oec-unresolved");
    expect(bad.program.days[0].sections[0].groups[0].exercises[0].canonicalExerciseId).toBeUndefined();
  });

  it("does not change JSON imports or infer new muscle tags for them", () => {
    const json = JSON.stringify(parseMarkdownRoutine(header + "- BB Curl | 3x8"));
    const { program } = parseRoutine("## Here is your plan\n```json\n" + json + "\n```");
    expect(program.import?.rawMarkdown).toBeUndefined();
    expect(program.days[0].sections[0].groups[0].exercises[0].tags.primary).toEqual([]);
  });

  it("accepts a bare duration as a single timed set while keeping explicit rest strict", () => {
    const source = header +
      "### Warm-up\n" +
      "- Stationary Bike | 3 min | notes: Easy pace\n" +
      "- Rowing Erg | 2 min | 60s\n" +
      "- Jump Rope | 90s | rest: 30s";
    const exercises = parseRoutine(source).program.days[0].sections[0].groups.map(g => g.exercises[0]);
    expect(exercises).toMatchObject([
      { name: "Stationary Bike", sets: 1, reps: "3 min", notes: "Easy pace" },
      { name: "Rowing Erg", sets: 1, reps: "2 min", rest: "60s" },
      { sets: 1, reps: "90s", rest: "30s" },
    ]);
    expect(exercises[0].rest).toBeUndefined();
    expect(() => parseRoutine(header + "- Stationary Bike | rest: 3 min")).toThrow(/Line 3 .*sets and reps/);
    expect(() => parseRoutine(header + "- BB Curl | 3x8 | 90s | 60s")).toThrow(/Line 3 .*only one rest/);
  });

  it("accepts subheadings under Progression and still rejects empty progression groups", () => {
    const source = template + `
## Progression
### Main lifts
- Heavy | Add weight at the top of the rep range.
### Accessories
- Add reps before load.`;
    const { program } = parseRoutine(source);
    expect(program.progression).toEqual([
      { applies: "Main lifts — Heavy", rule: "Add weight at the top of the rep range." },
      { applies: "Accessories", rule: "Add reps before load." },
    ]);
    expect(() => parseRoutine(template + "\n## Progression\n### Empty\n### Next\n- Add reps")).toThrow(/Line 5 .*Add a progression rule/);
  });

  it.each([
    [header + "- BB Curl | 8", 3],
    [header + "- BB Curl | 0x8", 3],
    [header + "- BB Curl | 3x8 | 15", 3],
    [header + "### Superset\n" + bench, 3],
    [template + " | coach: slow", 3],
    [template + "\n- Week 5 | 2x8", 4],
    [template + "\n- Week 2 | 2x8\n- Weeks 2, 3 | 2x6", 5],
    [template + "\n## Day 1 — Duplicate", 4],
    [template + "\n## Day 2 — Empty", 4],
    [template + "\n### Strength\n### Warm-up\n" + bench, 4],
    [template + "\n## Week 3\n- BB Curl | 2x8", 5],
    [template + "\n- Week 4 | 1x8\n## Week 4\n### Replace day 1 — Easy\n" + bench, 6],
    ["# Single week\n## Day 1 — Pull\n- BB Curl | 3x8\n- Week 1 | 1x8", 4],
    ["```markdown\n" + template, 4],
    [template + "\nThat's it!", 4],
  ])("rejects ambiguous, incomplete or conflicting input %# with a line number", (source, line) => {
    expect(() => parseRoutine(source)).toThrow(MarkdownError);
    expect(() => parseRoutine(source)).toThrow(`Line ${line} ·`);
  });
});

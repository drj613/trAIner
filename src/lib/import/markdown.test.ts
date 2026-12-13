import { countWeeklyVolume } from "@/lib/analysis/volume";
import { resolveCountsTowardVolume } from "@/lib/analysis/volumeRole";
import { getRenderableDays } from "@/lib/programs/overrides";
import { buildMarkdownInstructions, MARKDOWN_EXAMPLE } from "@/lib/prompts/builder";
import { MarkdownError, parseMarkdownRoutine } from "./markdown";
import { applyResolutions } from "./resolution";
import { parseRoutine } from "./parser";

const header = "# Block — 4 weeks\n## Day 1 — Push\n";
const bench = "- Barbell Bench Press | 3×8 | 82.5 kg | 2 min | primary: chest";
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
    expect(strength.groups[0].exercises[0]).toMatchObject({ sets: 4, reps: "6", load: "185", unit: "lb" });
    expect(program.days[3].sections[1].groups[0].exercises[0]).toMatchObject({
      canonicalExerciseId: "barbell-bench-press", sets: 2, reps: "6", load: "145", unit: "lb", rest: "3 min",
    });
    expect(countWeeklyVolume(program.days, 1).get("chest")).toBe(4);
    expect(countWeeklyVolume(program.days, 4).get("triceps")).toBe(1);
    expect(program.progression?.[0]).toMatchObject({ applies: "Main lifts" });
  });

  it("applies weekly edits by exact name and day, leaving other days intact", () => {
    const source = template + "\n## Day 2 — Repeat\n" + bench +
      "\n## Week 4 — Deload\n### Day 1\n- Barbell Bench Press | 62,5 kg\n### Day 2\n- Barbell Bench Press | sets: 1";
    const { program } = parseRoutine(source);
    expect(program.days.slice(-2).map(d => d.sections[0].groups[0].exercises[0])).toMatchObject([
      { sets: 3, load: "62.5", unit: "kg", canonicalExerciseId: "barbell-bench-press" },
      { sets: 1, load: "82.5", unit: "kg", canonicalExerciseId: "barbell-bench-press" },
    ]);
    expect(() => parseRoutine(source.replace("### Day 1\n", ""))).toThrow(/Line 7 .*single exercise/);
  });

  it("keeps a changed setup separate from the original weight and target muscles", () => {
    const source = template + "\n  - Weeks 2, 3 | swap: BB Curl | 2x10\n  - Week 4 | 2x6 | 120 lbs";
    const { program } = parseRoutine(source);
    for (const day of program.days.slice(1, 3)) {
      const lift = day.sections[0].groups[0].exercises[0];
      expect(lift.canonicalExerciseId).toBe("barbell-curl");
      expect(lift.tags.primary).toEqual(["biceps"]);
      expect(lift.load).toBeUndefined();
      expect(lift.unit).toBeUndefined();
    }
    expect(program.days[3].sections[0].groups[0].exercises[0]).toMatchObject({
      load: "120", unit: "lb", canonicalExerciseId: "barbell-bench-press", tags: { primary: ["chest"] },
    });
  });

  it("treats a repeated name on a deload as the original exercise", () => {
    const { program } = parseRoutine(template + "\n- Week 4 | swap: Barbell Bench Press | 2x6");
    expect(program.days[3].sections[0].groups[0].exercises[0]).toMatchObject({
      canonicalExerciseId: "barbell-bench-press", sets: 2, reps: "6", load: "82.5", unit: "kg",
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

  it.each([
    [header + "- BB Curl | 8", 3],
    [header + "- BB Curl | 3x8 25kg", 3],
    [header + "- BB Curl | 0x8", 3],
    [header + "- BB Curl | 3x8 | 15", 3],
    [template + " | unit: lb", 3],
    [header + "- BB Curl | 3x8 | load: 15", 3],
    [template + "\n- Week 4 | unit: lb", 4],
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

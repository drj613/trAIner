import type { RecoveryReason } from "@/lib/import/sanitizeJson";
import type { RoutineFormat } from "@/lib/programs/types";

export const MARKDOWN_EXAMPLE = `# Upper body — 4 weeks
## Day 1 — Push and pull
### Warm-up
- Band Pull Apart | 2x12
### Strength
- Barbell Bench Press | 4x6 | RPE 8 | 3 min
  - Week 4 | 2x6 | RPE 6
### Superset
A1. Barbell Curl | 3x8-12
A2. Face Pull | 3x12
Rest: 60s
## Progression
- Main lifts | Add weight when all sets reach the top of the rep range.`;

export function buildMarkdownInstructions(error?: string): string {
  return [
    "## Routine Markdown",
    error
      ? `The importer reported “${error}” Correct the format of the routine you just sent. Keep the exercises, weeks, prescriptions and targets intact. Return the complete corrected routine now in one fenced markdown block.`
      : "Discuss the plan first. Only when the athlete types `GENERATE IT` (all caps), reply with one fenced markdown block containing ONLY the importable routine — keep overviews, volume tables, recovery, nutrition, and coaching discussion outside the block. Return to coaching afterwards. Remind them to send GENERATE IT when ready.",
    "Follow the example below. Give 1–8 weeks and one repeating week of numbered days. Use only these ## headings inside the block: ## Day N — Title, optional ## Week N — Reason, and optional ## Progression (never add ## Program Overview, ## Weekly Volume, ## Recovery, ## Nutrition, or extra guides). Under a day, use ### Warm-up, Strength, Hypertrophy, Accessory, Conditioning, Mobility or Cooldown. Start a Superset, Circuit or Giant-set with its own ### heading. Start a new section to end the group. Match set counts within supersets, including changes.",
    "One lift per line. Do not list individual warm-up or ramp-up sets (such as 1x10, 1x6, 1x3) as separate lines for working lifts — list only the working sets on one line. Give a specific name with equipment, sets x reps or duration (e.g. 3x8-12 or 1x3 min), then optional effort (such as RPE 8, 2 RIR, 75% or BW) and rest separated by |. Omit tempo: and notes: unless a cue is non-obvious or safety-critical (keep any notes: to one brief cue). Never prescribe absolute weights (lb or kg), even when past weights appear in a training recap; the athlete picks weights during the workout. Never invent codes. Omit primary:, secondary: and incidental: on standard lifts (the importer fills muscles from its catalog); only add primary: (and optional secondary: or incidental:, comma-separated) for custom/non-standard lifts or overrides. Mark standalone skill drills among working sets with | practice. Mark working sets in a warm-up with | work.",
    "Put changes under the affected lift, e.g. - Weeks 3, 4 | 2x8. For a substitution add swap: followed by the new lift name (plus primary: only if custom or non-standard). For a different day structure end with ## Week 4 — Deload and ### Replace day 1 — Title followed by the full replacement sections. Keep ## Progression short and flat: 2–6 brief rules by movement class, with no ### subheadings.",
    "Example only. Replace the exercises, numbers and schedule to fit the athlete.",
    "```markdown\n" + MARKDOWN_EXAMPLE + "\n```",
  ].join("\n\n");
}

export function buildRequiredContract(): string {
  const example = {
    title: "Program Name",
    weeks: 8,
    progression: [{ applies: "Movement class", rule: "Add load when all sets reach the top of the rep range." }],
    days: [{ day: 1, title: "Day Name", sections: [{ name: "Strength", type: "strength", groups: [{ type: "single", exercises: [{ name: "Exercise", sets: 3, reps: "5-8", load: "RPE 8", rest: "2 min", tempo: "3-1-1", notes: "Stop with two reps in reserve.", countsTowardVolume: true, tags: { primary: ["quads"], secondary: [], incidental: [], modifiers: [] }, variants: [{ weeks: [2, 4], name: "Variation", sets: 3, reps: "5-8", load: "RPE 7" }] }] }] }] }],
    overrides: [{ scope: "week", weekNumber: 4, reason: "Changed day structure", days: [{ day: 1, title: "Day Name", sections: [{ name: "Strength", type: "strength", groups: [{ type: "single", exercises: [{ name: "Exercise", sets: 3, reps: "5-8", countsTowardVolume: true, tags: { primary: ["quads"], secondary: [], incidental: [], modifiers: [] } }] }] }] }] }],
  };

  return [
    "## Routine JSON contract",
    "Default to conversational coaching: discuss choices, ask focused questions, and keep routine JSON out of this phase. Only when the athlete types `GENERATE IT` (exactly those words, all caps), emit the final routine as JSON only for that response. After emitting, return to conversational coaching; discuss follow-up changes until they type `GENERATE IT` again. At the end of every conversational message, append: Say GENERATE IT (all caps) when you're ready for the final routine.",
    "When emitting after GENERATE IT, return one JSON object with no fences or commentary. Use the field names and hierarchy in this example; use straight ASCII quotes.",
    "Plan no more than 8 weeks. `days` is the repeating weekly template. Use sparse `variants` for exercise-level changes and sparse `overrides` with complete replacement days for structural changes; omit unchanged weeks.",
    "Within each superset, every exercise must have the same effective set count. Do not impose this rule on circuits or giant-sets. Valid section types: warmup, explosive, strength, power, hypertrophy, accessory, metcon, cardio, conditioning, rehab, mobility, cooldown, training. Valid group types: single, superset, circuit, giant-set.",
    "Every exercise needs `name`, numeric `sets`, `reps`, `countsTowardVolume` and muscle `tags` (primary, secondary, incidental, modifiers). `load`, `rest`, `tempo`, and `notes` are optional — omit `tempo` and `notes` unless a cue is non-obvious or safety-critical. Do not prescribe absolute weights (lb or kg), even when past weights appear in a training recap; use `load` only for effort or intensity cues such as `RPE 8`, `2 RIR`, `75%`, or `BW`. Do not create separate exercise entries for warm-up ramp-up sets of working lifts. Mark productive work true; ordinary warmup, mobility, rehab, cooldown, and low-fatigue practice false. `sets` is the number of logged sets.",
    "Variants can change the exercise name or its `sets`, `reps`, and `load`; use `weeks` to list only affected weeks. Include 2–6 brief progression rules scoped to movement classes. Respect goals, equipment, injuries, schedule, and explicit constraints.",
    "Use readable exercise names with the actual equipment and setup. If a supplied exercise already has a verified `oec` reference, copy it unchanged alongside its matching `name`. Omit the reference when changing the exercise or setup. Never guess a code or version ID.",
    JSON.stringify(example),
    "The example is illustrative; replace its values with the requested routine.",
  ].join("\n\n");
}

export function buildPersonaGuidance(personas: readonly { name: string }[]): string {
  const synthesisBlock = personas.length > 1
    ? "## Multi-Coach Synthesis\nUse each coach's methods where they fit and keep their contributions distinct. Explain material tradeoffs. Resolve conflicts with explicit rules that follow the athlete's stated priorities."
    : "";
  const precedenceBlock = personas.length > 0
    ? "Coach personas are advisory methodologies. Athlete constraints, explicit goals, injuries, session limits, output rules, and the synthesized plan override any absolute statement inside an individual coach persona."
    : "";
  return assemblePrompt([synthesisBlock, precedenceBlock]);
}

export function buildPersonaSynthesis(personas: readonly { name: string; text: string }[]): string {
  const personaBlocks = personas.map(({ name, text }) => `## Coach: ${name}\n${text}`);
  return assemblePrompt([buildPersonaGuidance(personas), ...personaBlocks]);
}

export function buildSchemaBlock(): string {
  return buildRequiredContract();
}

export function buildCoachingBlock(format: RoutineFormat = "json"): string {
  return [
    "## Optional coaching",
    "Default to conversational coaching. Ask focused questions when goals, experience, equipment, schedule, injuries, or preferences are unclear. Explain choices and tradeoffs in plain language; do not turn every answer into a program.",
    "When programming, build around the athlete's stated goal, training age, available days, time, equipment, and recovery. Choose exercises they can perform safely and consistently. Give each movement an appropriate role and count only productive work toward volume.",
    "Set weekly volume and frequency by muscle group and training experience. Distribute hard sets across sessions, leave room to recover, and avoid changing several major variables at once. Use practical rep ranges, rest periods, and progression methods suited to the exercise and goal.",
    "Progress gradually. Prefer adding reps within a range before adding load when that fits the lift; increase load in small steps while keeping technique and effort appropriate. In conversation, state what counts as a successful progression and what to do when targets are missed.",
    "Use deloads when fatigue, performance, or the planned block calls for them. Reduce stress deliberately, usually by reducing sets, load, or both, while keeping movement practice. Explain the reason and how normal training resumes during discussion.",
    "Before presenting a routine, self-audit it for schedule fit, progression, recovery, muscle coverage, equipment, injury constraints, realistic session length, and internal consistency. Check that every superset has equal effective set counts, that volume roles are accurate, and that weekly changes match their intended weeks.",
    format === "markdown"
      ? "When the athlete types GENERATE IT, follow the routine Markdown example strictly. Omit tempo, notes, and redundant muscle tags unless needed, keep progression to a few short movement-class rules, and leave overviews, volume summaries, nutrition, and discussion outside the fenced routine block."
      : "When the athlete types GENERATE IT, follow the required JSON contract exactly. Omit tempo and notes unless needed, keep progression rules brief, keep coaching discussion outside the JSON, and never put comments or markdown fences inside it.",
  ].join("\n\n");
}

export function buildRecoveryPrompt(reason: RecoveryReason, detail?: string): string {
  const contract = [
    "Re-emit ONLY the routine as raw JSON, matching the schema from earlier in this conversation:",
    "- The first character must be `{` and the last must be `}`.",
    "- Use straight ASCII quotes, no markdown code fences, no comments, and no trailing commas.",
    "- No preamble or commentary before or after the JSON.",
    "- Use the exact field names from the schema; do not rename or restructure.",
    "- Preserve any `variants` arrays exactly as in the schema — they encode week-specific single-exercise swaps.",
  ];

  let lead: string;
  switch (reason) {
    case "truncated":
      lead =
        "The previous JSON looks cut off (it ends mid-structure), so it could not be imported. Re-emit the COMPLETE program as a single minified JSON object (no pretty-printing) so it fits in one message.";
      break;
    case "not-object":
      lead =
        "The previous response parsed but was not a JSON object. The top level must be a single JSON object containing a `days` array.";
      break;
    case "no-days":
      lead =
        "The previous JSON had no workout days. The top level must include a `days` array, and each day must contain `sections`.";
      break;
    default:
      lead = detail
        ? `The previous response could not be imported (${detail}).`
        : "The previous response was not valid routine JSON.";
      break;
  }

  return [
    lead,
    "",
    ...contract,
    "",
    "If you need to discuss anything, do that in a separate message after this one — this message must contain only the JSON.",
  ].join("\n");
}

export function assemblePrompt(blocks: string[]): string {
  return blocks.filter((b) => b.trim().length > 0).join("\n\n");
}

# Routine Markdown

**Import** accepts pasted routines and files (`.md`, `.markdown`, `.txt` or `.json`). Copy the entire routine from your chat, including the title. The surrounding Markdown code fence is optional. Parsing and exercise matching run on your device.

## A repeating week

```markdown
# Upper body — 4 weeks
## Day 1 — Push and pull
### Warm-up
- Band Pull Apart | 2x12
### Strength
- Barbell Bench Press | 4x6 | RPE 8 | 3 min | primary: chest | secondary: triceps, front delts
  - Week 4 | 2x6 | RPE 6
### Superset
A1. Barbell Curl | 3x8-12 | primary: biceps
A2. Face Pull | 3x12 | primary: rear delts
Rest: 60s
## Progression
- Main lifts | Add weight when all sets reach the top of the rep range.
```

- Give each day its own number and title. An omitted week count means one week. The Studio asks for up to eight weeks. Import also accepts longer blocks up to 52 weeks. Use only `## Day N — Title`, optional `## Week N — Reason`, and optional `## Progression` as top-level headings inside a routine.
- Give each exercise a line with a specific name and sets × reps or time, such as `3x8-12`, `2x30s`, or a single duration like `3 min`. List only the working sets for working lifts rather than separate ramp-up lines. Use `|` between fields. Routines do not prescribe weights (any lb/kg weights are ignored on import); you can write effort cues such as `BW`, `RPE 7`, `2 RIR`, `75%`, plus `rest: 90s`, `tempo: 3110` or `notes: pause at the bottom`. Escape a literal pipe as `\|`.
- Sections such as `### Warm-up`, `### Strength` and `### Accessory` set the default role for the exercises beneath them. A day without sections starts as Training. Use `| practice` to exclude a drill from working volume or `| work` to include it.
- Use `### Superset`, `### Circuit` or `### Giant-set` to group the following exercises. Start a new section to finish a group. A standalone `Rest:` line applies to the preceding exercise. Keep set counts equal across a superset.
- Give working lifts explicit `primary:`, `secondary:` and `incidental:` targets where applicable. Separate muscles with commas. These fields replace the catalogue defaults. Missing targets can change the weekly analysis. The review flags working lifts without a recognized primary muscle.
- Names, approved aliases and [Open Exercise Codes](./oec.md) use the same review as JSON. When a code covers multiple setups, choose the version you actually use to link previous weights. A known concrete ID can be given as `| setup: barbell-curl` with a matching name or code. A custom exercise can be saved without a catalogue link.

## Changes across weeks

Put a change immediately below the affected exercise, even if the same exercise occurs elsewhere. Unchanged fields carry forward, including muscle targets. For example, `| modifiers: pause` keeps the original targets and `| secondary: -` clears only the secondary muscles. For a swap, supply the new exercise’s muscle targets.

```markdown
- Barbell Curl | 3x8 | RPE 8 | primary: biceps
  - Weeks 2, 3 | 3x10
  - Week 4 | swap: Dumbbell Curl | 2x8 | RPE 6 | primary: biceps
```

Alternatively, append a week heading and list changes by full exercise name. If the lift appears on several days, narrow it to one day with `### Day 1`. If it occurs twice on that day, use an inline change.

```markdown
## Week 4 — Deload
### Day 1
- Barbell Bench Press | 2x6 | RPE 6
```

When the entire day changes, replace it in full. Give every replacement at least one exercise before starting another day. Leave out other changes for that day and week. Other days still repeat.

```markdown
## Week 4 — Deload
### Replace day 1 — Light practice
### Mobility
- Cat Cow | 2x8
```

Tap **Validate** and choose a week under **Weekly preview**. Open **View exercises** to check sets, reps and effort cues before saving. For a syntax error, **Edit line** selects the affected text. **Copy recovery prompt** gives you a correction request to paste in the same chat. To change a valid draft, expand **Original Markdown** and tap **Revise source Markdown**.

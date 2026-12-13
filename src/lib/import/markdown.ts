import { SECTION_TYPES, type ProgramGroup, type SectionType } from "@/lib/programs/types";
import { sanitizePrescriptionLoad } from "@/lib/workout/exerciseSwap";

export class MarkdownError extends Error {
  constructor(readonly line: number, message: string) {
    super(`Line ${line} · ${message}`);
  }
}

// This parser only describes the routine. The same importer that handles
// JSON resolves identities, expands weeks and validates the resulting plan.
type Tags = Partial<Record<"primary" | "secondary" | "incidental" | "modifiers", string[]>>;
type Fields = {
  name?: string; sets?: number; reps?: string; load?: string; unit?: "kg" | "lb";
  rest?: string; tempo?: string; notes?: string; countsTowardVolume?: boolean;
  tags?: Tags; canonicalExerciseId?: string;
};
type Exercise = Fields & { name: string; variants?: (Fields & { weeks: number[] })[] };
type Group = { type: ProgramGroup["type"]; exercises: Exercise[] };
type Section = { name: string; type: SectionType; groups: Group[] };
type Day = { day: number; title: string; sections: Section[] };
type Override = { scope: "week"; weekNumber: number; reason?: string; days: Day[] };

const label = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const fieldsOf = (s: string) => s.split(/(?<!\\)\|/).map(v => v.trim().replace(/\\\|/g, "|"));
const heading = /^(#{1,4})\s+(.+)$/;
const dayTitle = /^day\s+(\d+)\s*[-–—:]\s*(.+)$/i;
const weekTitle = /^week\s+(\d+)(?:\s*[-–—:]\s*(.+))?$/i;
const groupTypes = new Map<string, Group["type"]>([
  ["superset", "superset"], ["circuit", "circuit"], ["giant set", "giant-set"], ["single", "single"],
]);

export function looksLikeMarkdown(input: string) {
  const start = input.trimStart();
  if (/^[\[{]/.test(start)) return false;
  if (/^```(?:md|markdown)\s*$/im.test(start)) return true;
  // A chat may introduce a JSON payload with a Markdown heading or a
  // comment. Keep those responses on the existing loose JSON path.
  if (/^(?:```(?:json\b|\s*[\[{])|[ \t]*[\[{])/im.test(start)) return false;
  return /^#{1,4}\s/m.test(start);
}

function positive(value: string, line: number, field: string, limit = Number.MAX_SAFE_INTEGER) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || n < 1 || n > limit) throw new MarkdownError(line, `Check the ${field} number.`);
  return n;
}

const unlabeledWeight =
  /^(?:@\s*)?[+-]?\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*(?:kg|lb)s?(?:\s*(?:each|\/\s*(?:hand|side|db)|per\s+(?:hand|side|db|dumbbell)))?$/i;
const trailingInlineWeight =
  /\s+(?:@\s*)?[+-]?\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*(?:kg|lb)s?(?:\s*(?:each|\/\s*(?:hand|side|db)|per\s+(?:hand|side|db|dumbbell)))?$/i;
const effortCue =
  /^(?:bw|bodyweight|rpe\s*\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?|rir\s*\d+(?:\s*[-–]\s*\d+)?|\d+(?:\s*[-–]\s*\d+)?\s*rir|\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?\s*%(?:\s*1rm)?|\d+(?:\s*[-–]\s*\d+)?\s*rm)$/i;
const unlabeledDuration =
  /^(?:\d+(?:\.\d+)?(?:\s*[-–]\s*\d+)?\s*(?:s|sec(?:ond)?s?|m|min(?:ute)?s?)|\d+:\d{2})$/i;

function prescription(parts: string[], line: number, variant = false): Fields {
  const result: Fields = {};
  const seen = new Set<string>();
  const unlabeledDurations: string[] = [];
  function once(field: string) {
    if (seen.has(field)) throw new MarkdownError(line, `Give only one ${field} per exercise.`);
    seen.add(field);
  }
  for (const part of parts) {
    const dose = /^(\d+)\s*[x×]\s*(.+)$/i.exec(part);
    if (dose) {
      once("sets"); once("reps");
      result.sets = positive(dose[1], line, "set", 500);
      const reps = dose[2].replace(trailingInlineWeight, "").trim();
      if (!reps) throw new MarkdownError(line, "Give sets and reps, for example 3x8 or 2x30s.");
      result.reps = reps;
      continue;
    }
    const field = /^([a-z]+)\s*:\s*(.+)$/i.exec(part);
    let key = field?.[1].toLowerCase();
    const value = field?.[2] ?? part;
    if (!key) {
      if (/^(?:work|practice)$/i.test(part)) key = part.toLowerCase();
      else if (unlabeledWeight.test(part)) continue;
      else if (effortCue.test(part)) key = "load";
      else if (unlabeledDuration.test(part)) {
        if (variant) key = "rest";
        else { unlabeledDurations.push(part); continue; }
      }
    }
    if (!key) throw new MarkdownError(line, "Use sets × reps, then label extra fields like rest: 90s or notes: slow descent.");
    if (key === "unit" || key === "weight") continue;
    if (key === "load" && !sanitizePrescriptionLoad(value)) continue;
    once(key === "work" || key === "practice" ? "volume role" : key);
    switch (key) {
      case "sets": result.sets = positive(value, line, "set", 500); break;
      case "reps": case "notes": case "tempo": case "rest": result[key] = value; break;
      case "load": result.load = sanitizePrescriptionLoad(value); break;
      case "work": case "practice":
        if (field) throw new MarkdownError(line, "Write work or practice on its own.");
        result.countsTowardVolume = key === "work";
        break;
      case "primary": case "secondary": case "incidental": case "modifiers":
        result.tags ??= {};
        result.tags[key] = value === "-" ? [] : value.split(",").map(t => t.trim()).filter(Boolean);
        break;
      case "swap":
        if (!variant) throw new MarkdownError(line, "Use swap only on a weekly change.");
        result.name = value;
        break;
      case "setup": result.canonicalExerciseId = value; break;
      default: throw new MarkdownError(line, `Unknown field “${key}”. Put coaching cues under notes.`);
    }
  }
  if (unlabeledDurations.length) {
    if (!variant && !result.sets && !result.reps) {
      result.sets = 1;
      result.reps = unlabeledDurations.shift()!;
    }
    if (unlabeledDurations.length) {
      once("rest");
      if (unlabeledDurations.length > 1) throw new MarkdownError(line, "Give only one rest per exercise.");
      result.rest = unlabeledDurations[0];
    }
  }
  if (!variant && (!result.sets || !result.reps)) throw new MarkdownError(line, "Give sets and reps, for example 3x8 or 2x30s.");
  if (variant && !parts.length) throw new MarkdownError(line, "Add a prescription or swap for this week.");
  if (variant && result.canonicalExerciseId && !result.name) throw new MarkdownError(line, "Give the swap name with its setup.");
  return result;
}

export function parseMarkdownRoutine(source: string) {
  const days: Day[] = [];
  const progression: { applies: string; rule: string }[] = [];
  const overrides: Override[] = [];
  const replacementLines = new Map<Day, number>();
  let title = "";
  let weeks = 1;
  let day: Day | undefined;
  let section: Section | undefined;
  let group: Group | undefined;
  let last: Exercise | undefined;
  let week: number | undefined;
  let reason: string | undefined;
  let scope: number | undefined;
  let progressing = false;
  let progressGroup = "";
  let pending = "";
  let pendingLine = 0;
  let line = 0;
  let fenced = false;
  let closed = false;
  const lines = source.split(/\r\n?|\n/);
  function requireContent(child = false) {
    if (pending && !child) throw new MarkdownError(pendingLine, pending);
    if (group?.type === "superset" && group.exercises.length < 2) {
      throw new MarkdownError(pendingLine, "A superset needs at least two exercises.");
    }
  }
  function expectContent(message: string) {
    pending = message;
    pendingLine = line;
  }
  function variant(ex: Exercise, numbers: number[], parts: string[]) {
    if (weeks === 1) throw new MarkdownError(line, "Put this change on the exercise itself or give the routine more than one week.");
    if (numbers.some(n => n > weeks)) throw new MarkdownError(line, "This change falls outside the routine’s weeks.");
    if (new Set(numbers).size !== numbers.length || ex.variants?.some(v => v.weeks.some(n => numbers.includes(n)))) {
      throw new MarkdownError(line, "This exercise already has a change for that week.");
    }
    const fields = prescription(parts, line, true);
    if (!Object.keys(fields).length) return;
    if (fields.name && label(fields.name) === label(ex.name) && !fields.canonicalExerciseId) {
      delete fields.name;
      if (!Object.keys(fields).length) throw new MarkdownError(line, "Specify what changes for this exercise.");
    }
    ex.variants ??= [];
    ex.variants.push({ weeks: numbers, ...fields });
  }
  for (const raw of lines) {
    line++;
    const text = raw.trim();
    if (!text) continue;
    if (closed) throw new MarkdownError(line, "Remove text after the routine.");
    if (!title && !fenced && /^```(?:md|markdown)?$/i.test(text)) { fenced = true; continue; }
    if (fenced && text === "```") { closed = true; continue; }
    const head = heading.exec(text);
    if (!title) {
      if (head?.[1] !== "#") throw new MarkdownError(line, "Start with # Routine name — 4 weeks.");
      const match = /^(.+?)\s*[-–—:]\s*(\d+)\s+weeks?$/i.exec(head[2]);
      if (!match && /(?:\d\s*weeks?$|[-–—:]\s*\S+\s+weeks?$)/i.test(head[2])) throw new MarkdownError(line, "Use # Routine name — 4 weeks.");
      title = (match?.[1] ?? head[2]).trim();
      if (match) weeks = positive(match[2], line, "week", 52);
      continue;
    }
    if (head) {
      const level = head[1].length;
      const name = head[2].trim();
      const kind = groupTypes.get(label(name).replace("-", " "));
      const newDay = dayTitle.exec(name);
      const newWeek = weekTitle.exec(name);
      const weekDay = level === 3 && week !== undefined && /^(?:replace\s+)?day\s+/i.test(name);
      // A second day is a sibling, never content for a pending replacement.
      const nestedGroup = !weekDay && level >= 3 && !group && !!day && (!section || !!kind);
      const nestedProgress = progressing && level >= 3 && !progressGroup;
      requireContent(nestedGroup || nestedProgress || (weekDay && !scope));
      last = undefined;
      group = undefined;
      if (level === 2) {
        day = undefined;
        section = undefined;
        week = undefined;
        scope = undefined;
        progressGroup = "";
        progressing = /^progression$/i.test(name);
        if (progressing) { expectContent("Add a progression rule."); continue; }
        if (newWeek) {
          week = positive(newWeek[1], line, "week", weeks);
          reason = newWeek[2];
          expectContent("Add a weekly change or a replacement day.");
          continue;
        }
        if (!newDay) throw new MarkdownError(line, "Use ## Day 1 — Title, ## Progression or ## Week 4 — Deload.");
        const number = positive(newDay[1], line, "day");
        if (days.some(d => d.day === number)) throw new MarkdownError(line, "Day numbers must be unique.");
        day = { day: number, title: newDay[2], sections: [] };
        days.push(day);
        expectContent("Add an exercise to this day.");
        continue;
      }
      if (week && weekDay) {
        const replace = /^replace\s+day\s+(\d+)\s*[-–—:]\s*(.+)$/i.exec(name);
        const scoped = /^day\s+(\d+)$/i.exec(name);
        if (!replace && !scoped) {
          const number = newDay?.[1] ?? "1";
          throw new MarkdownError(line, `Use ### Day ${number} for edits or ### Replace day ${number} — Title for a full replacement.`);
        }
        const number = Number((replace ?? scoped)![1]);
        if (!days.some(d => d.day === number)) throw new MarkdownError(line, "This day isn’t in the repeating week.");
        day = undefined;
        section = undefined;
        scope = number;
        if (replace) {
          let change = overrides.find(o => o.weekNumber === week);
          if (!change) {
            change = { scope: "week", weekNumber: week, reason, days: [] };
            overrides.push(change);
          }
          if (change.days.some(d => d.day === number)) throw new MarkdownError(line, "This day already has a replacement.");
          day = { day: number, title: replace[2], sections: [] };
          change.days.push(day);
          replacementLines.set(day, line);
        }
        expectContent("Add exercises for this day.");
        continue;
      }
      if (progressing && level >= 3) {
        progressGroup = name;
        expectContent("Add a progression rule.");
        continue;
      }
      if (!day || level < 3) throw new MarkdownError(line, "Put the section under a workout day.");
      if (kind) {
        if (!section) {
          section = { type: "training", name: "Training", groups: [] };
          day.sections.push(section);
        }
        group = { type: kind, exercises: [] };
        section.groups.push(group);
      } else {
        const [type, custom, extra] = fieldsOf(name);
        const slug = label(type).replace(/[- ]/g, "");
        const sectionType = SECTION_TYPES.find(t => t === slug);
        if (!sectionType || extra !== undefined) throw new MarkdownError(line, "Use a section type like ### Strength or ### Training | Custom name.");
        section = { type: sectionType, name: custom || type, groups: [] };
        day.sections.push(section);
      }
      expectContent("Add exercises to this group or section.");
      continue;
    }

    const rest = /^rest:\s*(.+)$/i.exec(text);
    if (rest && last) {
      if (last.rest) throw new MarkdownError(line, "Rest is already set on this exercise.");
      last.rest = rest[1];
      continue;
    }
    const row = /^(?:[-*+]\s+|[A-Z]\d+[.)]\s+)(.+)$/i.exec(text);
    if (!row) throw new MarkdownError(line, "Start an exercise with a dash and separate the fields with |.");
    const [first, ...parts] = fieldsOf(row[1]);
    if (!first) throw new MarkdownError(line, "Give this exercise a name.");
    pending = "";
    if (progressing) {
      if (parts.length > 1 || parts[0] === "") throw new MarkdownError(line, "Use one progression rule per line.");
      const applies = parts.length
        ? (progressGroup ? `${progressGroup} — ${first}` : first)
        : (progressGroup || "All lifts");
      progression.push({ applies, rule: parts[0] ?? first });
      continue;
    }
    const inline = /^weeks?\s+([\d, ]+)$/i.exec(first);
    if (!inline && /^weeks?\s+\d/i.test(first)) {
      throw new MarkdownError(line, "List changed weeks with commas, for example Weeks 2, 3 | 2x8.");
    }
    if (inline) {
      if (!last || week) throw new MarkdownError(line, "Place a week change directly below a repeating exercise.");
      variant(last, inline[1].split(",").map(n => positive(n.trim(), line, "week", weeks)), parts);
      continue;
    }
    if (week && !day) {
      const matches = days.filter(d => !scope || d.day === scope)
        .flatMap(d => d.sections.flatMap(s => s.groups.flatMap(g => g.exercises)))
        .filter(e => label(e.name) === label(first));
      if (matches.length !== 1) throw new MarkdownError(line, "Match a single exercise by its full name or put a Week line directly below it.");
      variant(matches[0], [week], parts);
      continue;
    }
    if (!day) throw new MarkdownError(line, "Start a workout with ## Day 1 — Title.");
    if (!section) {
      section = { type: "training", name: "Training", groups: [] };
      day.sections.push(section);
    }
    const exercise: Exercise = { name: first, ...prescription(parts, line) };
    if (group) group.exercises.push(exercise);
    else section.groups.push({ type: "single", exercises: [exercise] });
    last = exercise;
  }
  if (fenced && !closed) throw new MarkdownError(line, "The Markdown block looks cut off. Paste the complete routine.");
  requireContent();
  if (!days.length) throw new MarkdownError(line, "Include at least one ## Day 1 — Title.");
  for (const change of overrides) {
    for (const replacement of change.days) {
      const base = days.find(d => d.day === replacement.day)!;
      if (base.sections.some(s => s.groups.some(g => g.exercises.some(e =>
        e.variants?.some(v => v.weeks.includes(change.weekNumber)))))) {
        throw new MarkdownError(replacementLines.get(replacement)!, `Week ${change.weekNumber} has both changes and a full replacement for day ${base.day}. Keep only the replacement.`);
      }
    }
  }
  return { title, weeks, days, progression, overrides };
}

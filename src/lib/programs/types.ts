// Type-only, so no runtime cycle: identity.ts imports the document types from
// here, and the override document is defined there beside the resolver that
// consumes it.
import type { NormalizationOverrideDocument } from "@/lib/catalog/identity";
import type { ProgramEditingMetadata } from "./editTypes";

export type ISODate = string;
export type ID = string;

export type ProgramScope = "base" | "week" | "day";

export const TRAINING_GOALS = ["general", "hypertrophy", "strength", "endurance", "other"] as const;
export type TrainingGoal = (typeof TRAINING_GOALS)[number];

export const SECTION_TYPES = [
  "warmup", "explosive", "strength", "power", "hypertrophy",
  "accessory", "metcon", "cardio", "conditioning", "rehab",
  "mobility", "cooldown", "training",
] as const;

export type SectionType = (typeof SECTION_TYPES)[number];

export type ProfileDocument = {
  id: "local-profile";
  name: string;
  goals: string[];
  primaryGoal?: TrainingGoal;
  equipment: string[];
  constraints: string[];
  trainingAge: string;
  defaultDaysPerWeek: number;
  updatedAt: ISODate;
  // Extended profile fields (optional so stored profiles without them still load)
  body?: {
    age?: string;
    height?: string;
    weight?: string;
    bodyfat?: string;
  };
  history?: string[];
  injuries?: string[];
  schedule?: string[];
  preferences?: string[];
};

export type ProgressionRule = {
  applies: string;
  rule: string;
};

export type ProgramDocument = {
  id: ID;
  title: string;
  description?: string;
  progression?: ProgressionRule[];
  source: "import" | "manual" | "backup";
  active: boolean;
  status?: "active" | "draft" | "archived" | "completed";
  goal?: TrainingGoal;
  daysPerWeek?: number;
  lengthWeeks?: number;
  lastRunAt?: ISODate | null;
  streakWeeks?: number;
  completion?: number;
  origin?: string;
  days: ProgramDay[];
  overrides: ProgramOverride[];
  editing?: ProgramEditingMetadata;
  import?: {
    rawJson: unknown;
    rawMarkdown?: string;
    warnings: ImportWarning[];
  };
  profileSnapshot?: ProfileDocument;
  createdAt: ISODate;
  updatedAt: ISODate;
};

export type ProgramDay = {
  id: ID;
  dayNumber: number;
  weekNumber?: number;
  // The EXPLICIT week this day declared at import time (`day.week`/
  // `day.weekNumber` in the raw payload), distinct from `weekNumber` above.
  // `weekNumber` gets overwritten by expandDays with the week a day was
  // expanded INTO; `templateWeek` is never touched by expansion and stays
  // undefined for a template-less base day even after cloning. It is the
  // stable identity import warning/resolution paths are keyed on — see
  // src/lib/import/paths.ts.
  templateWeek?: number;
  title: string;
  sections: ProgramSection[];
};

export type ProgramSection = {
  id: ID;
  type: SectionType;
  name: string;
  groups: ProgramGroup[];
};

export type ProgramGroup = {
  id: ID;
  type: "single" | "superset" | "circuit" | "giant-set";
  notes?: string;
  exercises: ProgramExercise[];
};

// Weight unit for logged loads. Absent anywhere a unit is optional means lb.
export type WeightUnit = "lb" | "kg";

export type ProgramExercise = {
  id: ID;
  name: string;
  canonicalExerciseId?: ID;
  sets?: number;
  reps?: string;
  load?: string;
  // Unit the user logs this exercise in (machines in kg, free weights in lb).
  // Absent = lb.
  unit?: WeightUnit;
  rest?: string;
  tempo?: string;
  notes?: string;
  countsTowardVolume?: boolean;
  tags: {
    primary: string[];
    secondary: string[];
    incidental: string[];
    modifiers: string[];
  };
};

export type ProgramOverride = {
  id: ID;
  scope: Exclude<ProgramScope, "base">;
  programId: ID;
  weekNumber?: number;
  dayId?: ID;
  replacement: ProgramDay | ProgramDay[];
  reason?: string;
  createdAt: ISODate;
};

export type WorkoutLogDocument = {
  id: ID;
  programId: ID;
  dayId: ID;
  /** Frozen prescription used for this completed session's historical display. */
  prescriptionSnapshot?: ProgramDay;
  performedAt: ISODate;
  // Local calendar date (YYYY-MM-DD) the session belongs to, captured in the
  // user's timezone at save time. performedAt is UTC, so its date component
  // can disagree with the local date near midnight; this field is the source
  // of truth for "which day's session is this". Optional because legacy logs
  // predate it (v7 migration backfills, reads fall back via logLocalDate).
  performedDate?: string;
  // Set only when the user taps "Finish workout". Autosave preserves this
  // field without writing it. The day resolver uses it to advance past
  // completed days; absence means the workout is still in progress.
  completedAt?: ISODate;
  skippedAt?: ISODate;
  skipReason?: string;
  dayNote?: string;
  entries: WorkoutLogEntry[];
  // Whatever `entries` held when it was not an array, kept verbatim so a
  // rewrite cannot destroy it. Nothing reads it: it exists so the value is
  // still in the user's export when someone comes looking for it.
  //
  // `entries` is typed `WorkoutLogEntry[]` but nothing enforces that on the way
  // in — `src/lib/storage/appDb.ts:186-195` preserves a log whose fields it
  // cannot read on purpose, because the unreadable value "may be standing in
  // for real sets we have no way to recover". The day screen rebuilds `entries`
  // wholesale on every autosave, and the element-level preserve-by-index has no
  // index to merge into when the whole value is a string or an object, so the
  // next save used to overwrite the user's only copy. Parking it here is what
  // lets the grid keep taking input without destroying anything.
  unreadableEntries?: unknown;
  notes?: string;
};

export type WorkoutLogEntry = {
  exerciseId: ID;
  exerciseName?: string;
  canonicalExerciseId?: ID;
  sets: WorkoutSetLog[];
  notes?: string;
};

export type WorkoutSetLog = {
  setNumber: number;
  weight?: number;
  // Unit `weight` was logged in, stamped at save time so later edits to the
  // exercise's unit never rewrite history. Absent = lb.
  unit?: WeightUnit;
  reps?: number;
  rpe?: number;
  notes?: string;
  rawCell?: string;
};

export type AliasDocument = {
  id: ID;
  alias: string;
  normalizedAlias: string;
  canonicalExerciseId: ID;
  provenance: "legacy-auto" | "remembered";
  createdAt: ISODate;
};

export type UserExerciseDocument = {
  id: ID;
  name: string;
  createdAt: ISODate;
};

// Persisted with the program, so every added field is OPTIONAL: warnings
// written by older builds stay valid and must keep resolving. `resolutionKind`
// is the tri-state matcher's discriminator for THIS occurrence — absent means
// the warning predates it, and consumers treat it as "unmatched" (the only
// kind the old two-state matcher could produce). A structural warning
// (duplicate day number, unsupported nested override variant, unknown section
// type) carries no `rawName` and no `resolutionKind`; that is what keeps it out
// of the resolution/grouping surfaces while the warning itself survives.
export type ImportWarning = {
  path: string;
  rawName?: string;
  message: string;
  code?: string;
  originalValue?: unknown;
  replacementValue?: unknown;
  targetId?: ID;
  affectedWeeks?: number[];
  // An unresolved Markdown lift can inherit the chosen setup's targets.
  catalogMuscles?: { primaryExcept: number[]; secondaryExcept: number[] };
  suggestions?: ExerciseSuggestion[];
  sectionType?: string;
  resolutionKind?: "underspecified" | "unmatched";
  candidateExerciseIds?: string[];
  matchedModifierIds?: string[];
  nonIdentityAnnotations?: string[];
};

export type ExerciseSuggestion = {
  exerciseId: ID;
  name: string;
  score: number;
};

export type BodyweightEntry = {
  id: ISODate;
  value: number;
  unit: "kg" | "lb";
  recordedAt: ISODate;
};

/**
 * Version-1 backups predate alias provenance, so their alias rows are exactly
 * an AliasDocument minus that field.
 */
export type LegacyAliasDocument = Omit<AliasDocument, "provenance">;

export type BackupDocumentV1 = {
  version: 1;
  exportedAt: ISODate;
  profile?: ProfileDocument;
  programs: ProgramDocument[];
  logs: WorkoutLogDocument[];
  aliases: LegacyAliasDocument[];
  userExercises?: UserExerciseDocument[];
  bodyweight?: BodyweightEntry[];
  promptPresets?: PromptPresetDocument[];
};

export type BackupDocumentV2 = Omit<BackupDocumentV1, "version" | "aliases"> & {
  version: 2;
  aliases: AliasDocument[];
  normalizationOverrides: NormalizationOverrideDocument[];
};

/**
 * Only the versions this build can read. A file from a *newer* build is
 * rejected rather than parsed as one of these — dropping a field we do not
 * recognize would silently discard user data.
 */
export type BackupDocument = BackupDocumentV1 | BackupDocumentV2;

export type RoutineFormat = "markdown" | "json";

export type PromptPresetDocument = {
  id: ID;
  name: string;
  personaIds: string[];
  editedBlocks: Record<string, string>;
  fieldOn: Record<string, boolean>;
  schemaOn: boolean;
  routineFormat?: RoutineFormat;
  coachingOn?: boolean;
  createdAt: ISODate;
  updatedAt: ISODate;
};

export const emptyTags = (): ProgramExercise["tags"] => ({
  primary: [],
  secondary: [],
  incidental: [],
  modifiers: []
});

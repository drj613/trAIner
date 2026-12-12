import type {
  AnalysisResult, DisplayAnalysis, DimensionDisplay,
  MuscleDisplay, RatioDisplay, SessionDisplay, FindingDisplay,
} from "./types";
import { BALANCE_TARGETS } from "./thresholds";

const STATUS_COLOR: Record<string, "good" | "warn" | "bad"> = {
  green: "good", yellow: "warn", red: "bad",
};

const DIM_STATUS = (score: number): "good" | "warn" | "bad" =>
  score >= 80 ? "good" : score >= 60 ? "warn" : "bad";

export const MUSCLE_LABEL: Record<string, string> = {
  chest: "Chest", lats: "Lats", upper_back: "Back (upper)", lower_back: "Lower back",
  front_delts: "Front delts", side_delts: "Side delts", rear_delts: "Rear delts",
  biceps: "Biceps", triceps: "Triceps", forearms: "Forearms",
  quads: "Quads", hamstrings: "Hamstrings", glutes: "Glutes", calves: "Calves",
  core: "Core", adductors: "Adductors", abductors: "Abductors",
  rotator_cuff: "Rotator cuff", neck: "Neck",
};

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatRatio(n: number | null): string {
  if (n === null) return "—";
  if (isNaN(n)) return "—";
  if (!isFinite(n)) return "∞ : 1";
  return `${n.toFixed(2)} : 1`;
}

function ratioVerdict(
  n: number | null,
  targets: { idealMin: number; idealMax: number; warnMax: number },
): "good" | "warn" | "bad" {
  if (n === null) return "good";
  if (n >= targets.idealMin && n <= targets.idealMax) return "good";
  if (n <= targets.warnMax) return "warn";
  return "bad";
}

export function toDisplayAnalysis(result: AnalysisResult, durationMs: number): DisplayAnalysis {
  const dims = result.dimensions;
  const b = result.balance;

  // Only trained muscles are scored (see scoreVolumeDimension), so the note's
  // numerator AND denominator must exclude untrained (0-set) muscles to stay coherent.
  const trainedVolumes = result.muscleVolumes.filter((m) => m.effectiveSets > 0);

  const dimNotes: Record<string, string> = {
    volume: `${trainedVolumes.filter((m) => m.severity === "green").length} of ${trainedVolumes.length} muscles in the scoring range`,
    session: result.sessions.length > 0
      ? `Sessions ${Math.min(...result.sessions.map((s) => s.estimatedMinutes))}–${Math.max(...result.sessions.map((s) => s.estimatedMinutes))} min`
      : "No sessions",
    balance: `Push vs pull · ${formatRatio(b.pushPullRatio)}`,
    periodization: result.periodization.weeksDetected < 2
      ? "Single week"
      : result.periodization.peakDetected
        ? "Peak week detected"
        : result.periodization.deloadDetected
          ? "Deload week detected"
          : "No final deload detected",
  };

  const gradedSet = new Set(result.goalScope.gradedDimensions);

  const dimensions: DimensionDisplay[] = [
    { id: "volume",        label: "Volume",        score: dims.volume.score,        grade: dims.volume.grade,        status: DIM_STATUS(dims.volume.score),        note: dimNotes.volume,        graded: gradedSet.has("volume") },
    { id: "balance",       label: "Balance",       score: dims.balance.score,       grade: dims.balance.grade,       status: DIM_STATUS(dims.balance.score),       note: dimNotes.balance,       graded: gradedSet.has("balance") },
    { id: "structure",     label: "Structure",     score: dims.session.score,       grade: dims.session.grade,       status: DIM_STATUS(dims.session.score),      note: dimNotes.session,       graded: gradedSet.has("session") },
    { id: "periodization", label: "Periodization", score: dims.periodization.score, grade: dims.periodization.grade, status: DIM_STATUS(dims.periodization.score), note: dimNotes.periodization, graded: gradedSet.has("periodization") },
  ];

  const muscles: MuscleDisplay[] = result.muscleVolumes.map((mv): MuscleDisplay => ({
    muscle: mv.muscle,
    group: MUSCLE_LABEL[mv.muscle] ?? capitalize(mv.muscle.replace(/_/g, " ")),
    sets: mv.effectiveSets,
    mev: mv.landmarks.mev,
    mavLo: mv.landmarks.mavLow,
    mavHi: mv.landmarks.mavHigh,
    mrv: mv.landmarks.mrv,
    status: mv.effectiveSets === 0 ? "untrained" : mv.severity,
    flag: mv.effectiveSets === 0 ? undefined
        : mv.effectiveSets > mv.landmarks.mrv ? "above_mrv"
        : mv.effectiveSets < mv.landmarks.mev ? "below_mev"
        : undefined,
  }));

  function ratio(
    id: string, first: string, second: string, value: number | null,
    target: typeof BALANCE_TARGETS[keyof typeof BALANCE_TARGETS],
  ): RatioDisplay {
    return {
      id, label: `${first} : ${second}`,
      value: formatRatio(value),
      verdict: ratioVerdict(value, target),
      target: `${target.idealMin}–${target.idealMax}`,
      emphasis: value === null ? undefined
        : value < target.idealMin ? second
        : value > target.idealMax ? first : undefined,
    };
  }

  const ratios = [
    ratio("push_pull", "Push", "Pull", b.pushPullRatio, BALANCE_TARGETS.pushPull),
    ratio("upper_lower", "Upper", "Lower", b.upperLowerRatio, BALANCE_TARGETS.upperLower),
    ratio("quad_ham", "Quads", "Hamstrings", b.quadHamRatio, BALANCE_TARGETS.quadHam),
    ratio("chest_back", "Chest", "Back", b.chestBackRatio, BALANCE_TARGETS.chestBack),
  ];

  const sessions: SessionDisplay[] = result.sessions.map((s): SessionDisplay => ({
    day: s.dayTitle,
    dayId: s.dayId,
    weekNumber: s.weekNumber,
    unmappedExercises: s.unmappedExercises,
    directSets: Object.entries(s.muscleSetCounts).map(([key, sets]) => ({
      group: MUSCLE_LABEL[key] ?? key, sets,
    })),
    exercises: s.exerciseCount,
    sets: s.totalSets,
    workingSets: s.workingSets,
    durationMin: s.estimatedMinutes,
    status: s.warnings.some((w) => w.severity === "red") ? "bad"
          : s.warnings.length > 0 ? "warn"
          : "good",
    flag: (s.warnings.find((w) => w.severity === "red") ?? s.warnings[0])?.message,
  }));

  const warnings: FindingDisplay[] = [
    ...result.notes.map((n): FindingDisplay => ({ severity: "info", area: n.area, msg: n.msg })),
    ...result.warnings.map((w): FindingDisplay => ({
      severity: STATUS_COLOR[w.severity] ?? "good",
      area: w.dimension,
      msg: w.message,
    })),
  ];

  // sessions has one entry per day across ALL weeks; divide by detected weeks
  // to report training days per week. weeksDetected is always >= 1.
  const daysPerWeek = Math.max(
    1,
    Math.round(result.sessions.length / Math.max(1, result.periodization.weeksDetected)),
  );

  return {
    durationMs,
    overall: { score: result.overall.score, grade: result.overall.grade },
    goalScope: result.goalScope,
    fingerprint: {
      primary: `${daysPerWeek}d/wk`,
      secondary: null,
      label: `${daysPerWeek}-day program`,
    },
    dimensions,
    muscles,
    ratios,
    patterns: {
      covered: b.movementPatternsCovered,
      missing: b.movementPatternsMissing,
    },
    sessions,
    warnings,
    strengths: [],
  };
}

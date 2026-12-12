"use client";
import { ProgressScreenStyles } from "../analysis/ProgressScreenStyles";
import { PageHeader } from "@/components/app/PageHeader";

import { useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Dumbbell, Search, X } from "lucide-react";
import { useExerciseNormalization } from "@/components/app/ExerciseNormalizationProvider";
import { useLocalData } from "@/components/app/LocalDataProvider";
import { ExerciseCorrectionSheet, type CorrectionTarget } from "@/components/catalog/ExerciseCorrectionSheet";
import { logRepo } from "@/lib/storage/logRepo";
import { toTitleCase } from "@/lib/catalog/normalize";
import {
  previousSetLabel,
  projectExerciseHistory,
  type FamilyHistorySummary,
  type VersionHistorySummary,
} from "@/lib/workout/historyProjection";
import { textOf } from "@/lib/workout/historyUtils";
import { repRecords } from "@/lib/workout/performance";
import type { WorkoutLogDocument } from "@/lib/programs/types";
import { HistoryExportPanel } from "./HistoryExportPanel";
import { HistoryWorkoutList, countEntries, formatShortDate, groupByWorkout } from "./HistoryRows";
import { fullSessionDate } from "./sessionDate";
import { SessionDiary } from "./SessionDiary";
import "./workout-progress.css";

/**
 * All-time history, read entirely through the shared projection.
 *
 * The page used to aggregate logs itself (`aggregateLogs`), which meant a second
 * grouping rule, a second best-set rule and a second trend derivation living
 * beside the ones the Today drawer used. They are gone: `projectExerciseHistory`
 * decides identity, grouping and metrics once, and this file only decides what
 * to draw.
 *
 * Two spec rules shape the layout:
 *
 * 1. **A family index row shows only family-level facts** — distinct workouts
 *    and the most recent performed date. No PR, no best set, no volume trend,
 *    because those are not comparable across mechanically different versions of
 *    one movement.
 * 2. **Performance summaries stay per concrete version**, so the detail view is
 *    a stack of version panels above one combined chronological table.
 */

/** Families last performed within this many days count as `recent`. */
const RECENT_WINDOW_DAYS = 45;

// ─── Sparkline ───────────────────────────────────────────────────────────────

function MiniSpark({ nums }: { nums: readonly number[] }) {
  if (nums.length < 2) return null;
  const w = 56;
  const h = 14;
  const max = Math.max(...nums, 1);
  const min = Math.min(...nums, 0);
  const range = max - min || 1;
  const pts = nums
    .map((v, i) => {
      const x = (i / Math.max(nums.length - 1, 1)) * (w - 2) + 1;
      const y = h - 1 - ((v - min) / range) * (h - 3);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: "block", flexShrink: 0 }}>
      <polyline
        points={pts}
        fill="none"
        stroke="var(--fg-3)"
        strokeWidth="1.1"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function TrendArrow({ dir }: { dir: "up" | "flat" | "down" }) {
  const map = {
    up: { color: "var(--good)", char: "↑" },
    down: { color: "var(--bad)", char: "↓" },
    flat: { color: "var(--fg-3)", char: "→" },
  };
  const m = map[dir];
  return (
    <span
      data-testid="trend"
      style={{ color: m.color, fontSize: 12 }}
    >
      {m.char}
    </span>
  );
}

// ─── Version panel ───────────────────────────────────────────────────────────

type Records = ReturnType<typeof repRecords>;
const REP_OPTIONS = [5, 8, 10];

function RepRecords({ records }: { records: Records }) {
  const { byReps, bodyweight } = records;
  const [selection, setSelection] = useState<{ custom: boolean; value: string }>();
  const initial = byReps.has(8) ? 8 : byReps.keys().next().value;
  const custom = selection?.custom ?? !REP_OPTIONS.includes(initial ?? 0);
  const value = selection?.value ?? String(initial ?? "");
  const count = Number(value);
  const valid = /^\d+$/.test(value) && Number.isSafeInteger(count) && count > 0;
  const best = valid ? byReps.get(count) : undefined;
  if (!byReps.size && !bodyweight) return null;
  return (
    <div className="rep-records">
      {byReps.size > 0 && (
        <>
          <h3>Heaviest set by rep count</h3>
          <div className="rep-options">
            {REP_OPTIONS.map(reps => (
              <button key={reps} type="button" aria-pressed={!custom && count === reps}
                onClick={() => setSelection({ custom: false, value: String(reps) })}>{reps} reps</button>
            ))}
            <input inputMode="numeric" aria-label="Exact rep count" placeholder="Other" value={custom ? value : ""}
              onFocus={event => event.target.select()}
              onChange={event => setSelection({ custom: true, value: event.target.value })} />
          </div>
          <div className="rep-result" aria-live="polite">
            {best ? (
              <><strong>{previousSetLabel(best.set)}</strong><span>{fullSessionDate(best.date)}</span></>
            ) : valid ? <span>No weighted set at exactly {count} {count === 1 ? "rep" : "reps"}.</span>
              : <span>Enter a positive whole rep count.</span>}
          </div>
        </>
      )}
      {bodyweight && (
        <>
          <h3>Most bodyweight reps</h3>
          <div className="rep-result">
            <strong>{previousSetLabel(bodyweight.set)}</strong><span>{fullSessionDate(bodyweight.date)}</span>
          </div>
        </>
      )}
    </div>
  );
}

// A repeated slot counts as a second entry in the same session.
function VersionPanel({ summary, records }: { summary: VersionHistorySummary; records: Records }) {
  const hasVolume = summary.sessionVolumesLb.some(volume => volume > 0);
  return (
    <div role="group" aria-label={summary.label} className="version-panel" data-testid="version-summary">
      <div className="version-title">
        <strong>{summary.label}</strong>
        {hasVolume && <TrendArrow dir={summary.trend} />}
      </div>
      <div className="version-line">
        <span>
          {summary.sessionCount} session{summary.sessionCount === 1 ? "" : "s"}
          {" · "}
          {summary.entryCount} {summary.entryCount === 1 ? "entry" : "entries"}
        </span>
        <span>Last {formatShortDate(summary.lastDate)}</span>
      </div>
      <RepRecords records={records} />
      {hasVolume && summary.bestSetLabel && (
        <div className="version-line">Best by volume <span>{summary.bestSetLabel}</span></div>
      )}
      {hasVolume && summary.sessionVolumesLb.length > 1 && (
        <div className="version-line">
          <span>Volume · lb × reps / session</span>
          <MiniSpark nums={summary.sessionVolumesLb} />
        </div>
      )}
    </div>
  );
}

// ─── Family detail ───────────────────────────────────────────────────────────

function FamilyDetail({
  family,
  versions,
  groups,
  onBack,
  onCorrect,
}: {
  family: FamilyHistorySummary;
  versions: { summary: VersionHistorySummary; records: Records }[];
  groups: ReturnType<typeof groupByWorkout>;
  onBack: () => void;
  onCorrect: (target: CorrectionTarget) => void;
}) {
  const entryCount = countEntries(groups);
  return (
    <div data-testid="family-detail">
      <button className="btn ghost" onClick={onBack} style={{ marginBottom: 10, padding: "4px 8px", minHeight: 44 }}>
        <ChevronLeft size={12} /> History index
      </button>

      <div style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: 19, fontWeight: 600, letterSpacing: "-0.01em", color: "var(--fg)" }}>
          {toTitleCase(family.label)}
        </h2>
        <div style={{
           fontSize: 13, color: "var(--fg-3)",
          marginTop: 2, display: "flex", gap: 6,
        }}>
          <span>{family.workoutCount} workout{family.workoutCount === 1 ? "" : "s"}</span>
          <span style={{ color: "var(--line-2)" }}>·</span>
          <span>{entryCount} {entryCount === 1 ? "entry" : "entries"}</span>
          <span style={{ color: "var(--line-2)" }}>·</span>
          <span>last {formatShortDate(family.latestDate)}</span>
        </div>
      </div>

      {/* Metrics, per concrete version. Deliberately no family row here: a PR
          across mechanically different versions of one movement is a number
          nobody performed. */}
      <div className="version-panels">
        {versions.map(({ summary, records }) => (
          <VersionPanel key={summary.versionKey} summary={summary} records={records} />
        ))}
      </div>

      <span className="tx-up" style={{ display: "block", marginBottom: 4 }}>
        every session
      </span>
      <div style={{
        border: "1px solid var(--line)", borderRadius: 8,
        background: "var(--bg-2)", overflow: "hidden",
      }}>
        <HistoryWorkoutList groups={groups} onCorrect={onCorrect} />
      </div>
    </div>
  );
}

// ─── Filter chips ──────────────────────────────────────────────────────────

const FILTERS = ["all", "recent", "stale"] as const;
type Filter = (typeof FILTERS)[number];

const SORTS = [
  { id: "workouts", label: "Most sessions" },
  { id: "name", label: "Name" },
  { id: "recent", label: "Most recent" },
] as const;
type Sort = (typeof SORTS)[number]["id"];

// ─── Main ─────────────────────────────────────────────────────────────────────

export function HistoryClient() {
  const { context } = useExerciseNormalization();
  const { programs, loading: programsLoading, error: programsError } = useLocalData();
  const [logs, setLogs] = useState<WorkoutLogDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("workouts");
  const [openFamilyKey, setOpenFamilyKey] = useState<string | null>(null);
  const [correctionTarget, setCorrectionTarget] = useState<CorrectionTarget | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [sessions, setSessions] = useState(false);

  useEffect(() => {
    logRepo
      .list()
      .then(setLogs)
      .catch(() => {
        setLogs([]);
        setLoadError(true);
      })
      .finally(() => setLoading(false));
  }, []);

  // `context` is a dependency, so a correction saved from a history row
  // regroups the page from the logs already in memory — no second read, and
  // nothing about what was logged changes.
  const projection = useMemo(() => projectExerciseHistory(logs, context, programs), [logs, context, programs]);

  const families = useMemo(() => [...projection.familySummaries.values()], [projection]);

  const loggedWorkoutCount = useMemo(
    () => new Set(projection.rows.map((row) => String(row.logId))).size,
    [projection],
  );

  const staleBefore = useMemo(
    () => new Date(Date.now() - RECENT_WINDOW_DAYS * 86_400_000).toISOString(),
    [],
  );

  const filtered = useMemo(() => {
    let rows = families;
    // `recent` and `stale` are about WHEN, which is what the words say. They
    // used to split on a session count that itself counted entries — a
    // frequency test wearing the words of a time test, wrong twice over.
    // `latestPerformedAt` is compared as text against an ISO instant, so an
    // unreadable timestamp sorts as older and reads as stale rather than
    // claiming a workout happened recently.
    if (filter === "recent") rows = rows.filter((f) => textOf(f.latestPerformedAt) >= staleBefore);
    if (filter === "stale") rows = rows.filter((f) => textOf(f.latestPerformedAt) < staleBefore);
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      rows = rows.filter((f) => f.label.toLowerCase().includes(needle));
    }
    return [...rows].sort((a, b) => {
      if (sort === "name") return a.label.localeCompare(b.label);
      if (sort === "recent") return textOf(b.latestPerformedAt).localeCompare(textOf(a.latestPerformedAt));
      return b.workoutCount - a.workoutCount;
    });
  }, [families, filter, sort, q, staleBefore]);

  const openFamily = openFamilyKey ? projection.familySummaries.get(openFamilyKey) : undefined;

  const detail = useMemo(() => {
    if (!openFamily) return null;
    const byId = new Map(logs.map(log => [log.id, log]));
    return {
      family: openFamily,
      versions: openFamily.versionKeys
        .map((key) => projection.versionSummaries.get(key))
        .filter((summary): summary is VersionHistorySummary => summary !== undefined)
        .map(summary => ({
          summary,
          records: repRecords(projection.rowsByVersionKey.get(summary.versionKey) ?? [], byId),
        })),
      groups: groupByWorkout(projection.rowsByFamilyKey.get(openFamily.familyKey) ?? []),
    };
  }, [openFamily, projection, logs]);

  const sheet = correctionTarget && (
    <ExerciseCorrectionSheet target={correctionTarget} onClose={() => setCorrectionTarget(null)} />
  );

  if (detail) {
    return (
      <>
        <FamilyDetail
          family={detail.family}
          versions={detail.versions}
          groups={detail.groups}
          onBack={() => setOpenFamilyKey(null)}
          onCorrect={setCorrectionTarget}
        />
        {sheet}
      </>
    );
  }

  const exportUnavailable = loading || programsLoading || loadError || !!programsError;

  return (
    <div className="progress-screen">
      <ProgressScreenStyles />
      {/* Header */}
      <PageHeader title="History" description={sessions
        ? `${logs.length} session${logs.length === 1 ? "" : "s"}`
        : `${families.length} movement${families.length === 1 ? "" : "s"} · ${loggedWorkoutCount} workout${loggedWorkoutCount === 1 ? "" : "s"}`} action={
        <button type="button" className="button secondary" disabled={exportUnavailable} onClick={() => setExportOpen(true)}>Export for AI</button>
      } />
      {loadError && <p role="alert" style={{ color: "var(--danger, #b42318)" }}>Could not load history. Export is unavailable until history can be read.</p>}
      {programsError && <p role="alert" style={{ color: "var(--danger, #b42318)" }}>Could not load routines. Export is unavailable until routines can be read.</p>}
      {loading && <p style={{ color: "var(--fg-3)", fontSize: 12 }}>Loading history…</p>}
      {programsLoading && <p style={{ color: "var(--fg-3)", fontSize: 12 }}>Loading routines…</p>}
      {exportOpen && !exportUnavailable && (
        <HistoryExportPanel logs={logs} programs={programs} context={context} onClose={() => setExportOpen(false)} />
      )}
      {!loading && !loadError && logs.length > 0 && (
        <div role="group" aria-label="Browse history" className="history-modes">
          <button type="button" aria-pressed={!sessions} onClick={() => setSessions(false)}>
            <Dumbbell size={17} aria-hidden /> Movements
          </button>
          <button type="button" aria-pressed={sessions} onClick={() => setSessions(true)}>
            <CalendarDays size={17} aria-hidden /> Sessions
          </button>
        </div>
      )}
      {sessions && <SessionDiary logs={logs} programs={programs} />}
      {!sessions && !loading && !loadError && families.length === 0 && (
        <div style={{ padding: 24, textAlign: "center", background: "var(--bg-2)", border: "1px solid var(--line)", borderRadius: 8, color: "var(--fg-3)" }}>
          <div style={{ fontSize: 14, color: "var(--fg-2)", marginBottom: 6 }}>No history yet</div>
          <div style={{ fontSize: 12 }}>Log a workout from the Today screen to start tracking.</div>
        </div>
      )}
      {!sessions && !loading && !loadError && families.length > 0 && <>

      {/* Search */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          background: "var(--bg-2)",
          border: "1px solid var(--line)",
          borderRadius: 8,
          padding: "6px 10px",
          marginBottom: 8,
        }}
      >
        <Search size={13} style={{ color: "var(--fg-3)", flexShrink: 0 }} />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="filter movements…"
          style={{
            flex: 1,
            background: "transparent",
            border: "none",
            outline: "none",
            color: "var(--fg)",
            fontSize: 14,
          }}
        />
        {q && (
          <button className="btn ghost" onClick={() => setQ("")} style={{ padding: "2px 4px" }}>
            <X size={11} />
          </button>
        )}
      </div>

      {/* Filter chips */}
      <div style={{ display: "flex", gap: 4, marginBottom: 8, overflowX: "auto" }}>
        {FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            aria-pressed={filter === f}
            style={{
              flexShrink: 0,
              padding: "4px 10px",
              borderRadius: 6,
              border: `1px solid ${filter === f ? "var(--fg)" : "var(--line)"}`,
              background: filter === f ? "var(--bg-3)" : "transparent",
              color: filter === f ? "var(--fg)" : "var(--fg-2)",

              fontSize: 13,
              cursor: "pointer",
            }}
          >
            {f === "recent" ? "Last 45 days" : f === "stale" ? "Over 45 days ago" : "All"}
          </button>
        ))}
      </div>

      {/* Sort */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          marginBottom: 8,

          fontSize: 13,
          color: "var(--fg-3)",

        }}
      >
        <span>Sort by</span>
        {SORTS.map(({ id, label }) => (
          <button
            key={id}
            onClick={() => setSort(id as Sort)}
            aria-pressed={sort === id}
            style={{
              background: sort === id ? "var(--bg-3)" : "transparent",
              border: `1px solid ${sort === id ? "var(--fg)" : "var(--line)"}`,
              borderRadius: 6,
              cursor: "pointer",
              padding: "4px 10px",
              fontFamily: "inherit",
              fontSize: 13,
              color: sort === id ? "var(--fg)" : "var(--fg-3)",

            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Index */}
      <div
        style={{
          border: "1px solid var(--line)",
          borderRadius: 8,
          background: "var(--bg-2)",
          overflow: "hidden",
        }}
      >
        {filtered.length === 0 ? (
          <div style={{ padding: 20, textAlign: "center", fontSize: 13, color: "var(--fg-3)" }}>
            no matches
          </div>
        ) : (
          filtered.map((family, i) => (
            <button
              key={family.familyKey}
              onClick={() => setOpenFamilyKey(family.familyKey)}
              style={{
                width: "100%",
                textAlign: "left",
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) auto",
                columnGap: 12,
                alignItems: "center",
                padding: "10px 12px",
                borderBottom: i < filtered.length - 1 ? "1px solid var(--line)" : "none",
                background: "transparent",
                color: "var(--fg)",
                cursor: "pointer",
                borderTop: "none",
                borderLeft: "none",
                borderRight: "none",
                transition: "background .1s",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
            >
              <div style={{
                fontSize: 14, fontWeight: 500, whiteSpace: "nowrap",
                overflow: "hidden", textOverflow: "ellipsis", marginBottom: 2,
              }}>
                {toTitleCase(family.label)}
              </div>
              <ChevronRight size={17} aria-hidden style={{ gridColumn: 2, gridRow: "1 / 3", color: "var(--fg-2)" }} />
              {/* Family-level facts only. Anything comparable — best, PR, trend
                  — belongs to a concrete version and lives one level in. */}
              <div style={{
                 fontSize: 13, color: "var(--fg-3)",
                display: "flex", flexWrap: "wrap", gap: "2px 8px", gridColumn: 1,
              }}>
                <span>{family.workoutCount} workout{family.workoutCount === 1 ? "" : "s"}</span>
                <span style={{ color: "var(--fg-3)" }}>
                  {family.versionKeys.length} version{family.versionKeys.length === 1 ? "" : "s"}
                </span>
                <span style={{ color: "var(--fg-3)" }}>last {formatShortDate(family.latestDate)}</span>
              </div>
            </button>
          ))
        )}
      </div>
      {sheet}
      </>}
    </div>
  );
}

"use client";
import { ProgressScreenStyles } from "../analysis/ProgressScreenStyles";

import { FileInput, ListPlus, WandSparkles } from "lucide-react";
import { TrainingLogArt } from "./TrainingLogArt";
import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import { PageHeader } from "@/components/app/PageHeader";
import { useLocalData } from "@/components/app/LocalDataProvider";
import { programStatus, programDaysPerWeek, programLengthWeeks } from "@/lib/programs/routineMeta";
import type { ProgramDocument } from "@/lib/programs/types";

type Filter = "all" | "draft" | "completed" | "archived";

const STATUS_COLOR: Record<string, string> = {
  active: "var(--good, #7fc77a)",
  draft: "var(--warn, #e6b664)",
  completed: "var(--accent)",
  archived: "var(--fg-3)",
};

function StatusBadge({ status }: { status: string }) {
  const label = status.charAt(0).toUpperCase() + status.slice(1);
  const color = STATUS_COLOR[status] ?? "var(--fg-3)";
  return (
    <span
      style={{

        fontSize: 13,
        fontWeight: 600,

        color,
        padding: "1px 6px",
        borderRadius: 6,
        border: `1px solid ${color}`,
        background: status === "active" ? "rgba(127,199,122,0.08)" : "transparent",
      }}
    >
      Plan: {label}
    </span>
  );
}

function StatTile({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div
      style={{
        background: "var(--bg-2)",
        border: "1px solid var(--line)",
        borderRadius: 6,
        padding: "4px 6px",
      }}
    >
      <div
        style={{

          fontSize: 13,

          color: "var(--fg-3)",
          marginBottom: 1,
        }}
      >
        {label}
      </div>
      <div
        style={{

          fontSize: 13,
          fontWeight: 500,
          color: accent ? "var(--accent)" : "var(--fg)",
        }}
      >
        {value}
      </div>
    </div>
  );
}

function WeekStrip({ days }: { days: ProgramDocument["days"] }) {
  const slots = days.slice(0, 7);
  if (slots.length === 0) return null;
  const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  return (
    <div style={{ display: "flex", gap: 3, marginBottom: 10 }}>
      {slots.map((d, i) => {
        const isRest = d.title?.toLowerCase().includes("rest");
        return (
          <div
            key={d.id}
            style={{
              flex: 1,
              height: 28,
              background: isRest ? "transparent" : "var(--bg-2)",
              border: `1px ${isRest ? "dashed" : "solid"} var(--line)`,
              borderRadius: 6,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <span
              style={{

                fontSize: 13,
                color: "var(--fg-3)",

              }}
            >
              {DAY_LABELS[i] ?? `D${i + 1}`}
            </span>
            {!isRest && (
              <span
                style={{
                  width: 5,
                  height: 5,
                  borderRadius: 2.5,
                  marginTop: 2,
                  background: "var(--fg-4)",
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function ActiveCard({
  program,
  onOpen,
  onRun,
}: {
  program: ProgramDocument;
  onOpen: () => void;
  onRun: () => void;
}) {
  const pct = Math.round((program.completion ?? 0) * 100);
  const dpw = programDaysPerWeek(program);
  const lw = programLengthWeeks(program);
  return (
    <div
      style={{
        background: "var(--bg-1)",
        border: "1px solid var(--line)",
        borderRadius: 8,
        overflow: "hidden",
        marginBottom: 10,
      }}
    >
      <div
        style={{
          padding: "10px 12px 8px",
          background: "var(--bg-2)",
          borderBottom: "1px solid var(--line)",
          display: "flex",
          alignItems: "center",
          gap: 8,
        }}
      >
        <StatusBadge status="active" />
        <span style={{ flex: 1 }} />
        {program.lastRunAt && (
          <span
            style={{ fontSize: 13, color: "var(--fg-2)" }}
          >
            last run · {program.lastRunAt.slice(0, 10)}
          </span>
        )}
      </div>
      <div style={{ padding: "10px 12px" }}>
        <div
          style={{
            fontSize: 15,
            fontWeight: 600,
            letterSpacing: "-0.01em",
            marginBottom: 2,
          }}
        >
          {program.title}
        </div>
        {program.description && (
          <div
            style={{
              fontSize: 13,
              color: "var(--fg-3)",
              marginBottom: 10,
              lineHeight: 1.4,
            }}
          >
            {program.description}
          </div>
        )}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 6,
            marginBottom: 10,
          }}
        >
          <StatTile label="Days / week" value={String(dpw)} />
          <StatTile label="Length" value={`${lw}w`} />
          <StatTile label="Streak" value={`${program.streakWeeks ?? 0}w`} />
          <StatTile label="Complete" value={`${pct}%`} accent={pct >= 50} />
        </div>
        <WeekStrip days={program.days} />
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className="button"
            onClick={onRun}
            style={{ flex: 1, justifyContent: "center" }}
          >
            Continue
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={onOpen}
            style={{ flex: 1, justifyContent: "center" }}
          >
            View routine
          </button>
        </div>
      </div>
    </div>
  );
}

function MenuButton({
  label,
  onClick,
  danger,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "8px 10px",
        background: "transparent",
        border: "none",
        borderBottom: "1px solid var(--line)",
        cursor: "pointer",
        fontFamily: "inherit",
        fontSize: 13,
        color: danger ? "var(--bad, #ef9a9a)" : "var(--fg)",
        textAlign: "left",
      }}
    >
      {label}
    </button>
  );
}

function RoutineRow({
  program,
  onOpen,
  onActivate,
  onMarkDone,
  onDuplicate,
  onDelete,
}: {
  program: ProgramDocument;
  onOpen: () => void;
  onActivate: () => void;
  onMarkDone: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<{ top: number; right: number; maxHeight: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const status = programStatus(program);
  const dpw = programDaysPerWeek(program);
  const lw = programLengthWeeks(program);

  useEffect(() => {
    if (!menuOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    }
    function onScroll(e: Event) {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return;
      setMenuOpen(false);
    }
    function onResize() {
      setMenuOpen(false);
    }
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [menuOpen]);

  useLayoutEffect(() => {
    if (!menuOpen) {
      setMenuStyle(null);
      return;
    }
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;

    const margin = 8;
    const gap = 4;
    const triggerRect = trigger.getBoundingClientRect();
    const menuHeight = menu.getBoundingClientRect().height || menu.scrollHeight;
    const bottomNav = document.querySelector(".iris-tabs");
    const bottomNavRect = bottomNav?.getBoundingClientRect();
    const bottomObstruction =
      bottomNavRect && bottomNavRect.height > 0 && bottomNavRect.top < window.innerHeight
        ? bottomNavRect.top
        : window.innerHeight;
    const bottomBoundary = Math.max(margin + 120, bottomObstruction - margin);
    const spaceBelow = bottomBoundary - (triggerRect.bottom + gap);
    const spaceAbove = triggerRect.top - gap - margin;

    const top =
      spaceBelow >= menuHeight || spaceBelow >= spaceAbove
        ? Math.min(triggerRect.bottom + gap, Math.max(margin, bottomBoundary - menuHeight))
        : Math.max(margin, triggerRect.top - gap - menuHeight);
    const right = Math.max(margin, window.innerWidth - triggerRect.right);

    setMenuStyle({ top, right, maxHeight: Math.max(120, bottomBoundary - margin) });
  }, [menuOpen]);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "9px 10px",
        borderBottom: "1px solid var(--line)",
        position: "relative",
        opacity: status === "archived" ? 0.7 : 1,
      }}
    >

      <div style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", maxWidth: 480, minWidth: 0, position: "relative" }}>
      <button
        type="button"
        onClick={onOpen}
        style={{
          flex: 1,
          minWidth: 0,
          textAlign: "left",
          background: "transparent",
          border: "none",
          padding: 0,
          cursor: "pointer",
          fontFamily: "inherit",
          color: "var(--fg)",
        }}
      >
        <div
          style={{
            fontSize: 14,
            fontWeight: 500,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {program.title}
        </div>
        <div
          style={{

            fontSize: 13,
            color: "var(--fg-3)",
            marginTop: 1,
          }}
        >
          {dpw}d/wk · {lw}w
          {` · Plan: ${status.charAt(0).toUpperCase() + status.slice(1)}`}
          {program.lastRunAt && ` · ${program.lastRunAt.slice(0, 10)}`}
        </div>
      </button>
      <button type="button" className="btn" onClick={onOpen}>Open</button>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Open menu"
        aria-haspopup="true"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((o) => !o)}
        style={{
          background: "transparent",
          border: "none",
          padding: 4,
          color: "var(--fg-3)",
          cursor: "pointer",
        }}
      >
        ···
      </button>
      {menuOpen &&
        createPortal(
          <>
            <div
              onClick={() => setMenuOpen(false)}
              style={{ position: "fixed", inset: 0, zIndex: "var(--z-overlay)" }}
            />
            <div
              ref={menuRef}
              aria-label={`Actions for ${program.title}`}
              style={{
                position: "fixed",
                top: menuStyle?.top ?? 0,
                right: menuStyle?.right ?? 8,
                maxHeight: menuStyle?.maxHeight,
                visibility: menuStyle ? "visible" : "hidden",
                background: "var(--bg-2)",
                border: "1px solid var(--line)",
                borderRadius: 8,
                overflowY: "auto",
                zIndex: "var(--z-overlay)",
                minWidth: 152,
                boxShadow: "0 6px 16px rgba(0,0,0,0.25)",
              }}
            >
              {status !== "active" && (
                <MenuButton
                  label="Activate"
                  onClick={() => {
                    setMenuOpen(false);
                    onActivate();
                  }}
                />
              )}
              {status !== "completed" && status !== "archived" && (
                <MenuButton
                  label="Mark done"
                  onClick={() => {
                    setMenuOpen(false);
                    onMarkDone();
                  }}
                />
              )}
              <MenuButton
                label="Duplicate"
                onClick={() => {
                  setMenuOpen(false);
                  onDuplicate();
                }}
              />
              <MenuButton
                label="Open editor"
                onClick={() => {
                  setMenuOpen(false);
                  onOpen();
                }}
              />
              <MenuButton
                label="Delete"
                danger
                onClick={() => {
                  setMenuOpen(false);
                  onDelete();
                }}
              />
            </div>
          </>,
          document.body,
        )}
      </div>
    </div>
  );
}

export function RoutinesIndexClient() {
  const { programs, loading, activateProgram, duplicateProgram, removeProgram, saveProgram } = useLocalData();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>("all");
  const [actionError, setActionError] = useState<string | null>(null);

  if (loading) return <p className="muted">Loading routines…</p>;

  if (!programs.length) {
    return (
      <>
        <PageHeader title="Routines" />
        <section className="setup-guide">
          <div className="setup-intro">
            <div>
              <h2>Your routine library is empty</h2>
              <p>Build a routine from scratch, import a plan or design one in your AI chat.</p>
            </div>
            <TrainingLogArt />
          </div>
          <div className="flex flex-wrap gap-3 p-5">
            <Link to="/programs/new" className="button"><ListPlus size={17} aria-hidden />New routine</Link>
            <Link to="/import" className="button secondary"><FileInput size={16} aria-hidden />Import routine</Link>
            <Link to="/prompts" className="button secondary"><WandSparkles size={16} aria-hidden />Open Prompt Studio</Link>
          </div>
        </section>
      </>
    );
  }

  const active = programs.find((p) => programStatus(p) === "active");
  const others = programs.filter((p) => programStatus(p) !== "active");
  const filtered =
    filter === "all" ? others : others.filter((p) => programStatus(p) === filter);

  async function handleActivate(id: string) {
    setActionError(null);
    try {
      await activateProgram(id);
    } catch (err) {
      console.error("Failed to activate routine", err);
      setActionError("Could not activate routine. Please try again.");
    }
  }

  async function handleMarkDone(program: ProgramDocument) {
    setActionError(null);
    try {
      await saveProgram({ ...program, active: false, status: "completed" });
    } catch (err) {
      console.error("Failed to mark routine done", err);
      setActionError("Could not mark routine done. Please try again.");
    }
  }

  async function handleDuplicate(id: string) {
    setActionError(null);
    try {
      const copy = await duplicateProgram(id);
      navigate(`/programs/${copy.id}`);
    } catch (err) {
      console.error("Failed to duplicate routine", err);
      setActionError("Could not duplicate routine. Please try again.");
    }
  }

  async function handleDelete(id: string) {
    setActionError(null);
    if (!confirm("Delete this routine?")) return;
    try {
      await removeProgram(id);
    } catch (err) {
      console.error("Failed to delete routine", err);
      setActionError("Could not delete routine. Please try again.");
    }
  }

  return (
    <div className="progress-screen">
      <ProgressScreenStyles />
      <PageHeader title="Routines" description={`${programs.length} total · ${programs.filter((p) => programStatus(p) === "active").length} active · ${programs.filter((p) => programStatus(p) === "draft").length} draft`} action={<Link to="/programs/new" className={active ? "button secondary" : "button"}>New routine</Link>} />
      {actionError && <p role="alert" style={{ color: "var(--bad)", fontSize: 14 }}>{actionError}</p>}
      {active && (
        <section aria-labelledby="active-routine-heading" style={{ padding: "10px 0 0" }}>
          <h2 id="active-routine-heading" style={{ fontSize: 14, margin: "0 0 8px" }}>Active routine</h2>
          <ActiveCard
            program={active}
            onOpen={() => navigate(`/programs/${active.id}`)}
            onRun={() => navigate("/today")}
          />
        </section>
      )}

      <h2 style={{ fontSize: 14, margin: "12px 0 8px" }}>{active ? "Other routines" : "Saved routines"}</h2>
      <div
        style={{
          padding: "4px 0 8px",
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 4,
          borderBottom: "1px solid var(--line)",
        }}
      >
        {(["all", "draft", "completed", "archived"] as Filter[]).map((k) => {
          const count =
            k === "all"
              ? others.length
              : others.filter((p) => programStatus(p) === k).length;
          const isActive = filter === k;
          return (
            <button
              key={k}
              aria-pressed={isActive}
              type="button"
              onClick={() => setFilter(k)}
              style={{
                padding: "2px 7px",
                borderRadius: 6,
                background: isActive ? "var(--bg-3)" : "transparent",
                border: `1px solid ${isActive ? "var(--fg)" : "var(--line)"}`,
                color: "var(--fg-2)",

                fontSize: 13,
                cursor: "pointer",
              }}
            >
              {k} <span style={{ color: "var(--fg-3)" }}>·{count}</span>
            </button>
          );
        })}
      </div>

      <div style={{ padding: "10px 0" }}>
        {filtered.length === 0 ? (
          <div
            style={{
              padding: 24,
              textAlign: "center",
              color: "var(--fg-3)",
              fontSize: 13,
              background: "var(--bg-1)",
              border: "1px dashed var(--line)",
              borderRadius: 8,
            }}
          >
            <div style={{ marginBottom: 4 }}>
              No {filter === "all" ? "other" : filter} routines
            </div>
            <Link
              to="/programs/new"
              style={{ color: "var(--accent)", fontFamily: "inherit", fontSize: 13 }}
            >
              Build a new one
            </Link>
          </div>
        ) : (
          filtered.map((p) => (
            <RoutineRow
              key={p.id}
              program={p}
              onOpen={() => navigate(`/programs/${p.id}`)}
              onActivate={() => { void handleActivate(p.id); }}
              onMarkDone={() => { void handleMarkDone(p); }}
              onDuplicate={() => { void handleDuplicate(p.id); }}
              onDelete={() => { void handleDelete(p.id); }}
            />
          ))
        )}
      </div>

    </div>
  );
}

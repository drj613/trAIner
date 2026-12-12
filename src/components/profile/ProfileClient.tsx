"use client";
import { ProgressScreenStyles } from "../analysis/ProgressScreenStyles";
import { PageHeader } from "@/components/app/PageHeader";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { LockKeyhole, Pencil, UserRound, Wand2 } from "lucide-react";
import { useLocalData } from "@/components/app/LocalDataProvider";
import { logRepo } from "@/lib/storage/logRepo";
import { bodyweightRepo } from "@/lib/storage/bodyweightRepo";
import { buildHeatmapCells } from "@/lib/analytics/trainingHeatmap";
import { TrainingHeatmap } from "./TrainingHeatmap";
import { BodyweightSparkline } from "./BodyweightSparkline";
import type { HeatmapCell } from "@/lib/analytics/trainingHeatmap";
import type { BodyweightEntry, ProfileDocument } from "@/lib/programs/types";
import { TRAINING_GOALS, type TrainingGoal } from "@/lib/programs/types";
import { GOAL_LABELS } from "@/lib/programs/routineMeta";
import { profileInjuries } from "@/lib/prompts/profileFields";
import { RankedGoalsEditor, RankedGoalsList } from "./RankedGoalsEditor";

const sectionLabelStyle = { fontSize: 13, fontWeight: 500, color: "var(--fg-2)" } as const;

type EditingSection =
  | "name" | "body" | "history" | "goals"
  | "injuries" | "equipment" | "schedule" | "preferences"
  | null;

const listFields = ["goals", "history", "equipment", "schedule", "preferences", "injuries"] as const;
type ListField = typeof listFields[number];

// Saving the form also commits the last typed list item, even without pressing Add.
function includePendingItems(draft: ProfileDocument, data: FormData): ProfileDocument {
  const result = { ...draft };
  for (const key of listFields) {
    const value = data.get(key);
    if (typeof value !== "string" || !value.trim()) continue;
    const items = draft[key] ?? (key === "injuries" ? draft.constraints : []);
    if (!items.includes(value.trim())) result[key] = [...items, value.trim()];
  }
  return result;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .slice(0, 2)
    .join("");
}

function PrimaryGoalSelect({ value, onChange }: {
  value: TrainingGoal | undefined;
  onChange: (goal: TrainingGoal | undefined) => void;
}) {
  return (
    <>
      <p className="text-xs muted mb-2">Choose a primary goal for routine analysis. Rank the goals for your prompt below.</p>
      <select
        aria-label="Primary training goal"
        className="input"
        style={{ marginBottom: 10 }}
        value={value ?? ""}
        onChange={(e) => onChange((e.target.value || undefined) as TrainingGoal | undefined)}
      >
        <option value="">No primary goal</option>
        {TRAINING_GOALS.map((g) => (
          <option key={g} value={g}>{GOAL_LABELS[g]}</option>
        ))}
      </select>
    </>
  );
}

function ChipList({ items }: { items: string[] }) {
  if (!items.length) return <p className="muted text-xs">None recorded</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((item, index) => (
        <span
          key={index}
          className="text-xs px-2 py-0.5 rounded min-w-0 [overflow-wrap:anywhere]"
          style={{
            background: "var(--bg-3)",
            border: "1px solid var(--line)",
            color: "var(--fg-2)",
          }}
        >
          {item}
        </span>
      ))}
    </div>
  );
}

function EditableChips({
  items,
  onChange,
  field,
  placeholder = "Add item…",
  inputAriaLabel,
  addButtonAriaLabel,
}: {
  items: string[];
  onChange: (items: string[]) => void;
  field: ListField;
  placeholder?: string;
  inputAriaLabel?: string;
  addButtonAriaLabel?: string;
}) {
  const [input, setInput] = useState("");

  function addItem() {
    const v = input.trim();
    if (!v || items.includes(v)) return;
    onChange([...items, v]);
    setInput("");
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5 empty:hidden">
        {items.map((item) => (
          <span
            key={item}
            className="flex items-center gap-1 text-xs pl-2 rounded min-w-0 [overflow-wrap:anywhere]"
            style={{
              background: "var(--bg-3)",
              border: "1px solid var(--line)",
              color: "var(--fg-2)",
            }}
          >
            {item}
            <button
              type="button"
              aria-label={`Remove ${item}`}
              onClick={() => onChange(items.filter((i) => i !== item))}
              style={{ color: "var(--fg-3)", lineHeight: 1, minWidth: 32, fontSize: 16 }}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-1">
        <input
          className="input flex-1 min-w-0"
          name={field}
          value={input}
          placeholder={placeholder}
          aria-label={inputAriaLabel}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            addItem();
          }}
        />
        <button
          type="button"
          className="button secondary"
          style={{ fontSize: 12, padding: "2px 8px" }}
          disabled={!input.trim() || items.includes(input.trim())}
          aria-label={addButtonAriaLabel}
          onClick={addItem}
        >
          Add
        </button>
      </div>
    </div>
  );
}

function EditableBody({
  body,
  onChange,
}: {
  body: NonNullable<ProfileDocument["body"]>;
  onChange: (body: NonNullable<ProfileDocument["body"]>) => void;
}) {
  const fields: {
    key: keyof NonNullable<ProfileDocument["body"]>;
    label: string;
  }[] = [
    { key: "age", label: "Age" },
    { key: "height", label: "Height" },
    { key: "weight", label: "Weight" },
    { key: "bodyfat", label: "Body fat" },
  ];

  return (
    <div className="grid grid-cols-2 gap-2">
      {fields.map(({ key, label }) => (
        <div key={key}>
          <label
            style={{

              fontSize: 12,
              color: "var(--fg-3)",

            }}
          >
            {label}
          </label>
          <input
            className="input w-full"
            style={{ fontSize: 12, padding: "3px 7px", marginTop: 2 }}
            value={body[key] ?? ""}
            placeholder={label}
            onChange={(e) =>
              onChange({ ...body, [key]: e.target.value || undefined })
            }
          />
        </div>
      ))}
    </div>
  );
}

function KVGrid({ data }: { data: Record<string, string | undefined> }) {
  const entries = Object.entries(data).filter(([, v]) => v && v !== "—");
  if (!entries.length) return <p className="muted text-xs">None recorded</p>;
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-1">
      {entries.map(([k, v]) => (
        <div
          key={k}
          className="flex justify-between py-0.5 border-b border-dashed"
          style={{
            borderColor: "var(--line)",

            fontSize: 12,
          }}
        >
          <span style={{ color: "var(--fg-2)" }}>{k}</span>
          <span style={{ color: "var(--fg)" }}>{v}</span>
        </div>
      ))}
    </div>
  );
}

function ProfileCard({
  label,
  editing,
  onEdit,
  onCancel,
  children,
}: {
  label: string;
  editing?: boolean;
  onEdit?: () => void;
  onCancel?: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="panel">
      <div className="flex items-center gap-2 mb-2">
        <span className="tx-up flex-1" style={sectionLabelStyle}>{label}</span>
        {editing ? (
          <div className="flex gap-1">
            <button
              type="submit"
              className="button"
              style={{ padding: "2px 8px", fontSize: 12 }}
            >
              Save
            </button>
            <button
              type="button"
              className="button secondary"
              style={{ padding: "2px 8px", fontSize: 12 }}
              onClick={onCancel}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn ghost"
            style={{ minHeight: 40, minWidth: 40, padding: "4px 10px", fontSize: 13, color: "var(--fg-2)" }}
            aria-label={`Edit ${label}`}
            onClick={onEdit}
          >
            <Pencil size={14} aria-hidden="true" />
            <span aria-hidden="true">Edit</span>
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

export function ProfileClient() {
  const { profile, loading, saveProfile } = useLocalData();
  const [heatmapCells, setHeatmapCells] = useState<HeatmapCell[][] | null>(null);
  const [bodyweight, setBodyweight] = useState<BodyweightEntry[]>([]);
  const [editingSection, setEditingSection] = useState<EditingSection>(null);
  const [draft, setDraft] = useState<ProfileDocument | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [justCreated, setJustCreated] = useState(false);
  const studioLink = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    logRepo.list().then((logs) => {
      const today = new Date().toISOString().slice(0, 10);
      setHeatmapCells(buildHeatmapCells(logs, today));
    });
  }, []);

  useEffect(() => {
    bodyweightRepo.list().then(setBodyweight);
  }, []);

  const isCreating = !loading && !profile;

  useEffect(() => {
    if (justCreated && !isCreating) studioLink.current?.focus();
  }, [justCreated, isCreating]);

  useEffect(() => {
    if (isCreating) {
      setDraft({
        id: "local-profile",
        name: "",
        goals: [],
        equipment: [],
        constraints: [],
        injuries: [],
        preferences: [],
        trainingAge: "",
        defaultDaysPerWeek: 4,
        updatedAt: "",
      });
    }
  }, [isCreating]);

  function startEdit(section: EditingSection) {
    if (!profile) return;
    setSaveError(null);
    setJustCreated(false);
    setDraft(section === "injuries"
      ? { ...profile, injuries: profileInjuries(profile) }
      : { ...profile });
    setEditingSection(section);
  }

  function cancelEdit() {
    setEditingSection(null);
    setDraft(null);
    setSaveError(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await saveProfile(includePendingItems(draft, new FormData(event.currentTarget)));
      if (isCreating) setJustCreated(true);
      else cancelEdit();
    } catch {
      setSaveError("Failed to save profile. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="muted">Loading profile…</p>;

  if (isCreating) {
    if (!draft) return null;

    return (
      <form className="stack progress-screen" onSubmit={save} style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
        <ProgressScreenStyles />
        <PageHeader title="Profile" description="Add the details that matter to your training. You can choose what to include in Prompt Studio." />
        <div className="panel grid gap-4 sm:grid-cols-3">
          <label className="grid gap-2 min-w-0">
            <span style={sectionLabelStyle}>Name</span>
            <input
              className="input"
              placeholder="Your name"
              value={draft.name}
              onChange={(e) => setDraft((d) => d && { ...d, name: e.target.value })}
            />
          </label>
          <label className="grid gap-2 min-w-0">
            <span style={sectionLabelStyle}>Training experience</span>
            <input
              className="input"
              placeholder="e.g. 3 years, intermediate"
              value={draft.trainingAge}
              onChange={(e) => setDraft((d) => d && { ...d, trainingAge: e.target.value })}
            />
          </label>
          <label className="grid gap-2 min-w-0">
            <span style={sectionLabelStyle}>Training days per week</span>
            <select
              className="input"
              value={draft.defaultDaysPerWeek}
              onChange={(e) => setDraft((d) => d && { ...d, defaultDaysPerWeek: Number(e.target.value) })}
            >
              {[1, 2, 3, 4, 5, 6, 7].map(days => <option key={days} value={days}>{days}</option>)}
            </select>
          </label>
        </div>

        <div className="panel">
          <p className="tx-up mb-2" style={sectionLabelStyle}>Goals</p>
          <PrimaryGoalSelect
            value={draft.primaryGoal}
            onChange={(primaryGoal) => setDraft((d) => d && { ...d, primaryGoal })}
          />
          <RankedGoalsEditor
            items={draft.goals}
            onChange={(goals) => setDraft((d) => d && { ...d, goals })}
          />
        </div>

        <div className="panel">
          <p className="tx-up mb-2" style={sectionLabelStyle}>Schedule</p>
          <EditableChips
            field="schedule"
            inputAriaLabel="Schedule"
            addButtonAriaLabel="Add schedule"
            items={draft.schedule ?? []}
            onChange={(schedule) => setDraft((d) => d && { ...d, schedule })}
            placeholder="e.g. Weekdays after work, 45 minutes"
          />
        </div>

        <div className="panel">
          <p className="tx-up mb-2" style={sectionLabelStyle}>Equipment access</p>
          <EditableChips
            field="equipment"
            items={draft.equipment}
            onChange={(equipment) => setDraft((d) => d && { ...d, equipment })}
            inputAriaLabel="Equipment"
            addButtonAriaLabel="Add equipment"
            placeholder="e.g. Dumbbells"
          />
        </div>

        <div className="panel">
          <p className="tx-up mb-2" style={sectionLabelStyle}>Exercises I like</p>
          <EditableChips
            field="preferences"
            items={draft.preferences ?? []}
            onChange={(preferences) => setDraft((d) => d && { ...d, preferences })}
            placeholder="Add an exercise…"
            inputAriaLabel="Liked exercise"
            addButtonAriaLabel="Add liked exercise"
          />
        </div>

        <div className="panel">
          <p className="tx-up mb-2" style={sectionLabelStyle}>Injuries / limitations</p>
          <EditableChips
            field="injuries"
            items={draft.injuries ?? []}
            onChange={(injuries) => setDraft((d) => d && { ...d, injuries })}
            inputAriaLabel="Injury or limitation"
            addButtonAriaLabel="Add injury or limitation"
            placeholder="Add a limitation…"
          />
        </div>

        <div
          className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 py-3"
          style={{ background: "var(--bg)", borderTop: "1px solid var(--line)", paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}
        >
          {saveError ? (
            <p className="text-sm" role="alert" style={{ color: "var(--bad)" }}>{saveError}</p>
          ) : (
            <p className="flex items-center gap-1.5 text-xs muted">
              <LockKeyhole size={14} aria-hidden /> Stored on this device
            </p>
          )}
          <button type="submit" className="button" disabled={saving}>
            {saving ? "Saving…" : "Save profile"}
          </button>
        </div>
      </form>
    );
  }

  if (!profile) return null;

  const body = profile.body ?? {};
  const bodyHasData = Object.values(body).some((v) => v && v !== "—");

  return (
    <form className="stack progress-screen" onSubmit={save} style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
      <ProgressScreenStyles />
      {saveError && <p role="alert" style={{ color: "var(--bad)" }}>{saveError}</p>}
      <PageHeader
        title="Profile"
        description={justCreated && <span role="status">Profile saved. Choose which details to include in your prompt.</span>}
        action={!editingSection && (
          <Link ref={studioLink} to="/prompts" className={justCreated ? "button" : "button secondary"}>
            <Wand2 size={16} aria-hidden /> Open Prompt Studio
          </Link>
        )}
      />
      {/* Avatar header */}
      <div className="flex items-center gap-3">
        <div
          className="flex items-center justify-center rounded-full font-semibold shrink-0"
          style={{
            width: 44,
            height: 44,
            background: "var(--accent-soft)",
            color: "var(--accent)",

            fontSize: 16,
          }}
        >
          {initials(editingSection === "name" && draft ? draft.name : profile.name) || <UserRound size={20} aria-hidden />}
        </div>
        <div className="flex-1 min-w-0">
          {editingSection === "name" && draft ? (
            <div className="flex flex-wrap items-center gap-2">
              <input
                className="input flex-1 min-w-28"
                aria-label="Name"
                style={{ fontSize: 14, fontWeight: 600, padding: "3px 7px" }}
                value={draft.name}
                autoFocus
                onChange={(e) =>
                  setDraft((d) => d && { ...d, name: e.target.value })
                }
              />
              <button
                type="submit"
                className="button"
                style={{ padding: "2px 8px", fontSize: 12 }}
              >
                Save
              </button>
              <button
                type="button"
                className="button secondary"
                style={{ padding: "2px 8px", fontSize: 12 }}
                onClick={cancelEdit}
              >
                Cancel
              </button>
            </div>
          ) : (
            <p className="font-semibold text-base" style={{ overflowWrap: "anywhere" }}>{profile.name || "Your profile"}</p>
          )}
        </div>
        {!editingSection && (
          <button
            type="button"
            className="btn ghost"
            aria-label="Edit name"
            onClick={() => startEdit("name")}
          >
            <Pencil size={14} aria-hidden /> Edit
          </button>
        )}
      </div>

      {heatmapCells && <TrainingHeatmap cells={heatmapCells} />}

      <BodyweightSparkline entries={bodyweight} />

      <ProfileCard
        label="Body"
        editing={editingSection === "body"}
        onEdit={() => startEdit("body")}
        onCancel={cancelEdit}
      >
        {editingSection === "body" && draft ? (
          <EditableBody
            body={draft.body ?? {}}
            onChange={(b) => setDraft((d) => d && { ...d, body: b })}
          />
        ) : bodyHasData ? (
          <KVGrid data={body} />
        ) : (
          <p className="muted text-xs">None recorded</p>
        )}
      </ProfileCard>

      <ProfileCard
        label="Training history"
        editing={editingSection === "history"}
        onEdit={() => startEdit("history")}
        onCancel={cancelEdit}
      >
        {editingSection === "history" && draft ? (
          <div className="flex flex-col gap-3">
            <EditableChips
              field="history"
              inputAriaLabel="Training history"
              addButtonAriaLabel="Add training history"
              items={draft.history ?? []}
              onChange={(history) => setDraft((d) => d && { ...d, history })}
            />
            <div>
              <label htmlFor="training-age" className="text-xs muted">
                Training age
              </label>
              <input
                className="input w-full"
                style={{ fontSize: 12, padding: "3px 7px", marginTop: 2 }}
                id="training-age"
                value={draft.trainingAge}
                placeholder="e.g. 3 years"
                onChange={(e) =>
                  setDraft((d) => d && { ...d, trainingAge: e.target.value })
                }
              />
            </div>
          </div>
        ) : (
          <ChipList items={[profile.trainingAge, ...(profile.history ?? [])].filter(Boolean)} />
        )}
      </ProfileCard>

      <ProfileCard
        label="Goals"
        editing={editingSection === "goals"}
        onEdit={() => startEdit("goals")}
        onCancel={cancelEdit}
      >
        {editingSection === "goals" && draft ? (
          <>
            <PrimaryGoalSelect
              value={draft.primaryGoal}
              onChange={(primaryGoal) => setDraft((d) => d && { ...d, primaryGoal })}
            />
            <RankedGoalsEditor
              items={draft.goals}
              onChange={(goals) => setDraft((d) => d && { ...d, goals })}
            />
          </>
        ) : (
          <>
            {profile.primaryGoal && (
              <p className="text-xs mb-1" style={{ color: "var(--fg-2)" }}>
                Primary goal: {GOAL_LABELS[profile.primaryGoal]}
              </p>
            )}
            <RankedGoalsList items={profile.goals} />
          </>
        )}
      </ProfileCard>

      <ProfileCard
        label="Injuries / limitations"
        editing={editingSection === "injuries"}
        onEdit={() => startEdit("injuries")}
        onCancel={cancelEdit}
      >
        {editingSection === "injuries" && draft ? (
          <EditableChips
            field="injuries"
            inputAriaLabel="Injury or limitation"
            addButtonAriaLabel="Add injury or limitation"
            items={draft.injuries ?? []}
            onChange={(injuries) => setDraft((d) => d && {
              ...d, injuries, constraints: injuries.length ? d.constraints : [],
            })}
          />
        ) : (
          <ChipList items={profileInjuries(profile)} />
        )}
      </ProfileCard>

      <ProfileCard
        label="Equipment access"
        editing={editingSection === "equipment"}
        onEdit={() => startEdit("equipment")}
        onCancel={cancelEdit}
      >
        {editingSection === "equipment" && draft ? (
          <EditableChips
            field="equipment"
            inputAriaLabel="Equipment"
            addButtonAriaLabel="Add equipment"
            items={draft.equipment}
            onChange={(equipment) => setDraft((d) => d && { ...d, equipment })}
          />
        ) : (
          <ChipList items={profile.equipment} />
        )}
      </ProfileCard>

      <ProfileCard
        label="Schedule"
        editing={editingSection === "schedule"}
        onEdit={() => startEdit("schedule")}
        onCancel={cancelEdit}
      >
        {editingSection === "schedule" && draft ? (
          <div className="flex flex-col gap-3">
            <EditableChips
              field="schedule"
              inputAriaLabel="Schedule"
              addButtonAriaLabel="Add schedule"
              items={draft.schedule ?? []}
              onChange={(schedule) => setDraft((d) => d && { ...d, schedule })}
            />
            <div>
              <label htmlFor="training-days" className="text-xs muted">
                Default days/week
              </label>
              <input
                id="training-days"
                type="number"
                min={1}
                max={7}
                className="input w-full"
                style={{ fontSize: 12, padding: "3px 7px", marginTop: 2 }}
                value={draft.defaultDaysPerWeek}
                onChange={(e) =>
                  setDraft((d) =>
                    d && { ...d, defaultDaysPerWeek: Number(e.target.value) }
                  )
                }
              />
            </div>
          </div>
        ) : (
          <ChipList
            items={[`${profile.defaultDaysPerWeek} days/week`, ...(profile.schedule ?? [])]}
          />
        )}
      </ProfileCard>

      <ProfileCard
        label="Exercises I like"
        editing={editingSection === "preferences"}
        onEdit={() => startEdit("preferences")}
        onCancel={cancelEdit}
      >
        {editingSection === "preferences" && draft ? (
          <EditableChips
            field="preferences"
            items={draft.preferences ?? []}
            onChange={(preferences) =>
              setDraft((d) => d && { ...d, preferences })
            }
            placeholder="Add an exercise…"
            inputAriaLabel="Liked exercise"
            addButtonAriaLabel="Add liked exercise"
          />
        ) : (
          <ChipList items={profile.preferences ?? []} />
        )}
      </ProfileCard>
    </form>
  );
}

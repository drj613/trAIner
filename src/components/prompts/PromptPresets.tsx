import { useEffect, useRef, useState } from "react";
import { Check, Trash2, Undo2 } from "lucide-react";
import type { PromptPresetDocument, RoutineFormat } from "@/lib/programs/types";
import { DEFAULT_PERSONAS } from "@/lib/prompts/personas";
import { promptPresetRepo } from "@/lib/storage/promptPresetRepo";

type PromptPresetsProps = {
  selectedIds: string[];
  editedBlocks: Record<string, string>;
  fieldOn: Record<string, boolean>;
  coachingOn: boolean;
  routineFormat: RoutineFormat;
  onLoad: (preset: PromptPresetDocument) => void;
};

type PresetNotice = { action: "Saved" | "Loaded" | "Restored"; preset: PromptPresetDocument };

export function PromptPresets({ selectedIds, editedBlocks, fieldOn, coachingOn, routineFormat, onLoad }: PromptPresetsProps) {
  const [presets, setPresets] = useState<PromptPresetDocument[]>([]);
  const [name, setName] = useState("");
  const [deleted, setDeleted] = useState<PromptPresetDocument>();
  const [pending, setPending] = useState<"save" | "delete" | "restore">();
  const [notice, setNotice] = useState<PresetNotice>();
  const [error, setError] = useState("");
  const [listFailed, setListFailed] = useState(false);
  const generation = useRef(0);

  async function refresh() {
    const request = ++generation.current;
    try {
      const rows = await promptPresetRepo.list();
      if (request !== generation.current) return;
      setPresets([...rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
      setListFailed(false);
    } catch {
      if (request === generation.current) setListFailed(true);
    }
  }

  useEffect(() => { void refresh(); }, []);

  function newPreset(): PromptPresetDocument {
    const edits = Object.entries(editedBlocks).filter(([id, text]) => {
      const coach = DEFAULT_PERSONAS.find((p) => p.id === id);
      return coach && text !== coach.block;
    });
    return {
      id: crypto.randomUUID(),
      name: name.trim(),
      personaIds: [...selectedIds],
      editedBlocks: Object.fromEntries(edits),
      fieldOn: { ...fieldOn },
      coachingOn,
      routineFormat,
      schemaOn: true,
      createdAt: "",
      updatedAt: "",
    };
  }

  async function change(action: "save" | "delete" | "restore", existing?: PromptPresetDocument) {
    if (pending || (!existing && !name.trim())) return;
    setPending(action);
    setError("");
    setNotice(undefined);
    try {
      const preset = existing ?? newPreset();
      if (action === "delete") {
        await promptPresetRepo.remove(preset.id);
        setPresets((rows) => rows.filter((row) => row.id !== preset.id));
        setDeleted(preset);
      } else {
        await promptPresetRepo.save(preset);
        setPresets((rows) => [preset, ...rows]);
        if (action === "restore") setDeleted(undefined);
        else setName("");
        setNotice({ action: action === "restore" ? "Restored" : "Saved", preset });
      }
      void refresh();
    } catch {
      setError(`Couldn’t ${action} this preset. Try again.`);
    } finally {
      setPending(undefined);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-3 text-sm [overflow-wrap:anywhere]">
      <p className="muted">
        Save coaches, edits and field choices on this device. Your brief and temporary injuries stay out of presets.
      </p>
      <form className="flex items-center gap-2" onSubmit={(event) => {
        event.preventDefault();
        void change("save");
      }}>
        <label className="min-w-0 flex-1">
          <span className="sr-only">Preset name</span>
          <input
            className="input"
            placeholder="Name this preset…"
            value={name}
            onChange={(event) => setName(event.target.value)}
            readOnly={pending === "save"}
          />
        </label>
        <button type="submit" className="button secondary" disabled={!name.trim() || !!pending}>
          {pending === "save" ? "Saving…" : "Save"}
        </button>
      </form>
      <div aria-live="polite" aria-atomic="true" className="empty:hidden">
        {notice && (
          <p className="flex items-start gap-2">
            <Check size={16} className="mt-0.5 shrink-0" aria-hidden />
            {notice.action} “{notice.preset.name}”.
          </p>
        )}
        {deleted && (
          <div className="flex items-center justify-between gap-2">
            <span>Deleted “{deleted.name}”.</span>
            <button type="button" className="btn shrink-0" disabled={!!pending} onClick={() => void change("restore", deleted)}>
              <Undo2 aria-hidden size={14} /> Undo
            </button>
          </div>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {listFailed && (
        <div role="alert" className="flex items-center justify-between gap-2">
          Couldn’t load presets.
          <button type="button" className="btn" onClick={() => void refresh()}>Retry</button>
        </div>
      )}
      {presets.length > 0 && (
        <ul className="max-h-64 overflow-y-auto p-1.5 -m-1.5" aria-label="Saved presets">
          {presets.map((preset) => (
            <li key={preset.id} className="flex items-center gap-2 border-t border-[var(--line)] py-1">
              <button
                type="button"
                aria-label={preset.name}
                className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-left font-medium hover:underline"
                onClick={() => {
                  onLoad(preset);
                  setNotice({ action: "Loaded", preset });
                  setError("");
                }}
              >
                <span>{preset.name}</span>
                <span className="muted shrink-0 text-xs">
                  {notice?.action === "Loaded" && notice.preset.id === preset.id ? "Last loaded" : "Load"}
                </span>
              </button>
              <button
                type="button"
                className="btn ghost shrink-0"
                aria-label={`Delete ${preset.name}`}
                disabled={!!pending}
                onClick={() => void change("delete", preset)}
              >
                <Trash2 size={15} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

import { createContext, useContext, useState, type ReactNode } from "react";
import type { PromptPresetDocument } from "@/lib/programs/types";
import { DEFAULT_PERSONAS } from "@/lib/prompts/personas";
import { PROFILE_FIELDS } from "@/lib/prompts/profileFields";
import type { TrainingRecap } from "@/lib/prompts/trainingRecap";

function choices(preset?: PromptPresetDocument) {
  const knownCoach = (id: string) => DEFAULT_PERSONAS.some((coach) => coach.id === id);
  return {
    selectedIds: preset ? preset.personaIds.filter(knownCoach) : ["rp"],
    editedBlocks: Object.fromEntries(
      Object.entries(preset?.editedBlocks ?? {}).filter(([id]) => knownCoach(id)),
    ) as Record<string, string>,
    fieldOn: Object.fromEntries(PROFILE_FIELDS.map(({ key }) => [key, preset?.fieldOn[key] ?? true])),
    coachingOn: preset?.coachingOn ?? false,
    routineFormat: preset?.routineFormat === "json" ? "json" as const : "markdown" as const,
  };
}

function newDraft() {
  return { ...choices(), brief: "", injuries: [] as string[], injuryInput: "", recap: undefined as TrainingRecap | undefined };
}

type Draft = ReturnType<typeof newDraft>;
const DraftContext = createContext<{
  draft: Draft;
  update: (patch: Partial<Draft>) => void;
  load: (preset: PromptPresetDocument) => void;
  reset: () => void;
} | null>(null);

// Keep one-off details in memory across visits to Profile, never in stored presets.
export function PromptDraftProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState(newDraft);
  function update(patch: Partial<Draft>) {
    setDraft((previous) => ({ ...previous, ...patch }));
  }
  return (
    <DraftContext.Provider value={{
      draft,
      update,
      load: (preset) => update(choices(preset)),
      reset: () => setDraft(newDraft()),
    }}>
      {children}
    </DraftContext.Provider>
  );
}

export function usePromptDraft() {
  const context = useContext(DraftContext);
  if (!context) throw new Error("Prompt Studio requires PromptDraftProvider");
  return context;
}

import { useState } from "react";
import { Check, ChevronDown, Search, UsersRound, X } from "lucide-react";
import { DEFAULT_PERSONAS, type CoachPersona } from "@/lib/prompts/personas";
import { buildPersonaGuidance } from "@/lib/prompts/builder";
import { usePromptDraft } from "./PromptDraft";
import { PersonaInstructions } from "./PersonaInstructions";
import { PromptDetails } from "./PromptDetails";

export function CoachPicker({ selected, compact = false }: { selected: CoachPersona[]; compact?: boolean }) {
  const { draft: { selectedIds, editedBlocks }, update } = usePromptDraft();
  const [reviewing, setReviewing] = useState(false);
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const coaches = DEFAULT_PERSONAS.filter(({ name, description, style, tags }) =>
    [name, description, style, ...tags].some((text) => text.toLowerCase().includes(query)),
  );

  function toggle(id: string) {
    if (selected.length === 1 && selected[0].id === id) setReviewing(false);
    update({
      selectedIds: selectedIds.includes(id)
        ? selectedIds.filter((selectedId) => selectedId !== id)
        : [...selectedIds, id],
    });
  }

  return (
    <section className="panel studio-panel" aria-labelledby="coaches-title">
      <div className="studio-heading">
        <h2 id="coaches-title"><UsersRound />Coaches</h2>
        <span>{selected.length} selected</span>
      </div>
      {compact && (
        <div className="studio-coach-modes" role="group" aria-label="Coach options">
          <button type="button" aria-pressed={!reviewing} onClick={() => setReviewing(false)}>Choose coaches</button>
          <button type="button" aria-pressed={reviewing} onClick={() => setReviewing(true)} disabled={!selected.length}>
            Instructions
          </button>
        </div>
      )}
      <details className="coach-picker" open={compact || undefined} hidden={compact && reviewing}>
        <summary className="studio-summary" hidden={compact}>
          <span>Choose coaches</span><ChevronDown />
        </summary>
        <div className="coach-search">
          <Search size={16} aria-hidden />
          <input
            type="search"
            className="input"
            aria-label="Search coaches"
            placeholder="Search coaches or goals"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search && <button className="btn ghost" type="button" aria-label="Clear search" onClick={() => setSearch("")}><X size={16} /></button>}
        </div>
        <p className="studio-caption" aria-live="polite">
          {coaches.length ? "Select one or combine several approaches." : "No coaches match your search."}
        </p>
        <div className="coach-options">
          {coaches.map((coach) => (
            <button
              type="button"
              className="coach-option"
              aria-pressed={selectedIds.includes(coach.id)}
              key={coach.id}
              onClick={() => toggle(coach.id)}
            >
              <span className="coach-check">{selectedIds.includes(coach.id) && <Check size={14} />}</span>
              <span>
                <strong>{coach.name}</strong>
                <span className="studio-caption">{coach.description}</span>
                <span className="coach-tags">{coach.tags.join(" · ")}</span>
              </span>
            </button>
          ))}
        </div>
      </details>

      {selected.length ? (
        <section aria-labelledby="selected-coaches" hidden={compact && !reviewing}>
          <h3 id="selected-coaches" className="sr-only">Selected coach instructions</h3>
          {selected.map((coach) => {
            const text = editedBlocks[coach.id] ?? coach.block;
            return (
              <div className="selected-coach" key={coach.id}>
                <details>
                  <summary className="studio-summary">
                    <ChevronDown />
                    <span>
                      <span id={`coach-${coach.id}`}>Coach: {coach.name}</span>
                      {text !== coach.block && <span className="studio-edited">Edited</span>}
                      <span className="studio-caption">{coach.style}</span>
                    </span>
                  </summary>
                  <PersonaInstructions
                    name={coach.name}
                    text={text}
                    defaultText={coach.block}
                    onChange={(value) => update({ editedBlocks: { ...editedBlocks, [coach.id]: value } })}
                  />
                </details>
                <button
                  type="button"
                  aria-label="Remove coach"
                  aria-describedby={`coach-${coach.id}`}
                  title={`Remove ${coach.name}`}
                  className="btn ghost"
                  onClick={() => toggle(coach.id)}
                >
                  <X size={16} />
                </button>
              </div>
            );
          })}
          <details className="studio-details">
            <summary>{selected.length > 1 ? "How the selected coaches work together" : "How your goals guide the coach"}</summary>
            <PromptDetails
              text={buildPersonaGuidance(selected)}
              paragraphLabels={selected.length > 1 ? ["Combining approaches", "Athlete priorities"] : ["Athlete priorities"]}
            />
          </details>
        </section>
      ) : (
        <p className="studio-caption">No coach selected. Your prompt will use your request and the routine format.</p>
      )}
    </section>
  );
}

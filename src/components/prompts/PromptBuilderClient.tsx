"use client";

import { useRef, useState } from "react";
import { Bookmark, Braces, NotebookPen, RotateCcw, SlidersHorizontal } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { useLocalData } from "@/components/app/LocalDataProvider";
import { buildProfileFieldsBlock, buildConstraintsFieldsBlock, PROFILE_FIELDS } from "@/lib/prompts/profileFields";
import { buildRequiredContract, buildCoachingBlock, buildPersonaSynthesis, assemblePrompt } from "@/lib/prompts/builder";
import { DEFAULT_PERSONAS } from "@/lib/prompts/personas";
import { usePromptDraft } from "./PromptDraft";
import { CoachPicker } from "./CoachPicker";
import { PromptOutput } from "./PromptOutput";
import { PromptProfile } from "./PromptProfile";
import { PromptPresets } from "./PromptPresets";
import { PromptDetails } from "./PromptDetails";
import "./studio.css";

const contract = buildRequiredContract();
const coaching = buildCoachingBlock();

export function PromptBuilderClient() {
  const { profile, loading } = useLocalData();
  const { draft, update, reset, load } = usePromptDraft();
  const { selectedIds, editedBlocks, fieldOn, coachingOn, brief, injuries } = draft;
  const presets = useRef<HTMLElement>(null);
  const [editorVersion, setEditorVersion] = useState(0);
  const selected = DEFAULT_PERSONAS.filter((persona) => selectedIds.includes(persona.id));
  const enabled = new Set(Object.keys(fieldOn).filter((key) => fieldOn[key]));
  const constraints = buildConstraintsFieldsBlock(profile, enabled, injuries);
  const fieldCount = profile ? PROFILE_FIELDS.filter((field) =>
    field.group === "profile" && enabled.has(field.key) && field.render(profile),
  ).length : 0;
  const prompt = assemblePrompt([
    brief.trim() ? `## Routine request\n${brief.trim()}` : "",
    buildPersonaSynthesis(selected.map(({ name, id, block }) => ({ name, text: editedBlocks[id] ?? block }))),
    profile ? buildProfileFieldsBlock(profile, enabled) : "",
    constraints,
    contract,
    coachingOn ? coaching : "",
  ]);

  function startOver() {
    if (!window.confirm("Reset your brief, coaches, settings and temporary injuries? Saved presets and your profile will stay intact.")) return;
    reset();
    setEditorVersion((version) => version + 1);
  }

  return (
    <div className="studio">
      <PageHeader
        title="Prompt Studio"
        description="Build a routine prompt for your AI chat."
        action={
          <div className="flex items-center gap-2">
            <button type="button" className="btn ghost studio-presets-link" onClick={() => presets.current?.focus()}>
              <Bookmark size={15} aria-hidden />Presets
            </button>
            <button type="button" className="btn ghost" onClick={startOver} aria-label="Reset prompt" title="Reset prompt">
              <RotateCcw size={15} aria-hidden /><span className="studio-reset-label">Reset prompt</span>
            </button>
          </div>
        }
      />
      <div className="studio-layout">
        <div className="studio-editor">
          <section className="panel studio-panel">
            <div className="studio-heading">
              <h2><NotebookPen /><label htmlFor="routine-brief">Routine brief</label></h2>
              <span>Optional</span>
            </div>
            <textarea
              id="routine-brief"
              className="input studio-brief"
              rows={3}
              placeholder="e.g. Four 45-minute sessions a week. Focus on squats and leave Fridays free."
              value={brief}
              onChange={(event) => update({ brief: event.target.value })}
            />
          </section>
          <CoachPicker key={editorVersion} selected={selected} />
          <PromptProfile profile={profile} loading={loading} enabled={enabled} constraints={constraints} />
          <section aria-label="Coaching instructions" className="panel studio-panel">
            <div className="studio-heading">
              <h2><SlidersHorizontal />Coaching preferences</h2>
            </div>
            <label className="studio-toggle">
              <input
                type="checkbox"
                checked={coachingOn}
                onChange={() => update({ coachingOn: !coachingOn })}
              />
              Optional coaching
            </label>
            <p className="studio-caption">Ask for guidance on exercise selection, volume, progression, recovery and routine review.</p>
            {coachingOn && (
              <details className="studio-details">
                <summary>Read the coaching instructions</summary>
                <PromptDetails text={coaching} paragraphLabels={["Coaching approach", "Exercise selection", "Volume and frequency", "Progression", "Deloads and recovery", "Routine review", "Final response"]} />
              </details>
            )}
          </section>
          <section aria-label="Output requirements" className="panel studio-panel">
            <div className="studio-heading">
              <h2><Braces />Routine JSON contract</h2>
              <span>Always included</span>
            </div>
            <p className="studio-caption">Defines the import format, repeating weeks, exercise groups and set counts. New routines can span up to eight weeks.</p>
            <details className="studio-details">
              <summary>Read the output requirements</summary>
              <PromptDetails text={contract} paragraphLabels={["Generation trigger", "Response format", "Weeks and weekly changes", "Groups and set counts", "Exercise fields and volume", "Variants and progression", "Using the example"]} />
            </details>
          </section>
        </div>
        <div className="studio-side">
          <PromptOutput
            prompt={prompt}
            loading={loading}
            coachCount={selected.length}
            fieldCount={fieldCount}
            hasBrief={!!brief.trim()}
            hasConstraints={!!constraints}
            coachingOn={coachingOn}
          />
          <section className="panel studio-panel" ref={presets} tabIndex={-1} aria-labelledby="studio-presets">
            <div className="studio-heading">
              <h2 id="studio-presets"><Bookmark />Presets</h2>
            </div>
            <PromptPresets
              selectedIds={selectedIds}
              editedBlocks={editedBlocks}
              fieldOn={fieldOn}
              coachingOn={coachingOn}
              onLoad={(preset) => {
                load(preset);
                setEditorVersion((version) => version + 1);
              }}
            />
          </section>
        </div>
      </div>
    </div>
  );
}

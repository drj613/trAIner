"use client";

import { useCallback, useRef, useState } from "react";
import { Bookmark, Braces, NotebookPen, RotateCcw, SlidersHorizontal } from "lucide-react";
import { useIsIrisMobile } from "@/components/app/ThemeProvider";
import { PageHeader } from "@/components/app/PageHeader";
import { useLocalData } from "@/components/app/LocalDataProvider";
import { buildProfileFieldsBlock, buildConstraintsFieldsBlock, PROFILE_FIELDS } from "@/lib/prompts/profileFields";
import { buildRequiredContract, buildMarkdownInstructions, buildCoachingBlock, buildPersonaSynthesis, assemblePrompt } from "@/lib/prompts/builder";
import { DEFAULT_PERSONAS } from "@/lib/prompts/personas";
import { usePromptDraft } from "./PromptDraft";
import { CoachPicker } from "./CoachPicker";
import { PromptOutput } from "./PromptOutput";
import { PromptProfile } from "./PromptProfile";
import { PromptPresets } from "./PromptPresets";
import { PromptDetails } from "./PromptDetails";
import { TrainingRecapPicker } from "./TrainingRecapPicker";
import { CoachCard, ProfileCard, StudioSheet } from "./StudioSheet";
import "./studio.css";

const formats = { markdown: buildMarkdownInstructions(), json: buildRequiredContract() };

export function PromptBuilderClient() {
  const { profile, loading } = useLocalData();
  const { draft, update, reset, load } = usePromptDraft();
  const { selectedIds, editedBlocks, fieldOn, coachingOn, brief, injuries, routineFormat } = draft;
  const contract = formats[routineFormat];
  const coaching = buildCoachingBlock(routineFormat);
  const presets = useRef<HTMLElement>(null);
  const mobile = useIsIrisMobile();
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null);
  const attach = useCallback((node: HTMLDivElement | null) => {
    if (node) setToolbar(node.ownerDocument.getElementById("iris-toolbar-actions"));
  }, []);
  const [editorVersion, setEditorVersion] = useState(0);
  const selected = DEFAULT_PERSONAS.filter((persona) => selectedIds.includes(persona.id));
  const enabled = new Set(Object.keys(fieldOn).filter((key) => fieldOn[key]));
  const constraints = buildConstraintsFieldsBlock(profile, enabled, injuries);
  const included = profile ? PROFILE_FIELDS.filter((field) =>
    field.group === "profile" && enabled.has(field.key) && field.render(profile),
  ) : [];
  const fields = included.map((field) => field.key === "basics" ? "Basics" : field.label);
  if (constraints) fields.push("Injuries");
  const profileSummary = loading ? "Loading profile…" : fields.join(" · ") || (
    profile ? "Choose fields and injuries" : "Set up profile or add an injury"
  );
  const prompt = assemblePrompt([
    brief.trim() ? `## Routine request\n${brief.trim()}` : "",
    draft.recap ? `## Recent training\n${draft.recap.text}` : "",
    buildPersonaSynthesis(selected.map(({ name, id, block }) => ({ name, text: editedBlocks[id] ?? block }))),
    profile ? buildProfileFieldsBlock(profile, enabled) : "",
    constraints,
    contract,
    coachingOn ? coaching : "",
  ]);

  function startOver() {
    if (!window.confirm("Reset your brief, training recap, coaches, settings and temporary injuries? Saved presets and your profile will stay intact.")) return;
    reset();
    setEditorVersion((version) => version + 1);
  }

  const presetsPanel = (
    <section className="panel studio-panel" ref={presets} tabIndex={-1} aria-labelledby="studio-presets">
      <div className="studio-heading">
        <h2 id="studio-presets"><Bookmark />Presets</h2>
      </div>
      <PromptPresets
        selectedIds={selectedIds}
        editedBlocks={editedBlocks}
        fieldOn={fieldOn}
        coachingOn={coachingOn}
        routineFormat={routineFormat}
        onLoad={(preset) => {
          load(preset);
          setEditorVersion((version) => version + 1);
        }}
      />
    </section>
  );
  const requirements = (
    <section aria-label="Output requirements" className="panel studio-panel">
      <div className="studio-heading">
        <h2><Braces />Routine format</h2>
      </div>
      <div className="studio-format" role="group" aria-label="Routine format">
        {(["markdown", "json"] as const).map(format => (
          <button key={format} type="button" aria-pressed={routineFormat === format}
            onClick={() => update({ routineFormat: format })}>
            {format === "markdown" ? "Markdown" : "JSON"}
          </button>
        ))}
      </div>
      <p className="studio-caption">{routineFormat === "markdown"
        ? "A readable plan with one exercise per line. Copy the complete block into Import."
        : "The original structured format with detailed exercise fields and setup references."}</p>
      <details className="studio-details">
        <summary>Read the output requirements</summary>
        {routineFormat === "markdown" ? <PromptDetails text={contract} paragraphLabels={["Generation trigger", "Schedule and groups", "Exercise fields", "Weekly changes", "Example"]} />
          : <PromptDetails text={contract} paragraphLabels={["Generation trigger", "Response format", "Weeks and weekly changes", "Groups and set counts", "Exercise fields and volume", "Variants and progression", "Exercise setup", "Using the example"]} />}
      </details>
    </section>
  );
  const coaches = <CoachPicker key={editorVersion} selected={selected} compact={mobile} />;
  const profilePanel = <PromptProfile profile={profile} loading={loading} enabled={enabled} constraints={constraints} />;
  const resetButton = (
    <button type="button" className="btn ghost" onClick={startOver} aria-label="Reset prompt" title="Reset prompt">
      <RotateCcw size={15} aria-hidden /><span className="studio-reset-label">Reset prompt</span>
    </button>
  );

  return (
    <div className="studio" ref={mobile ? attach : undefined}>
      <PageHeader
        title="Prompt Studio"
        description="Build a routine prompt for your AI chat."
        action={!mobile && (
          <div className="flex items-center gap-2">
            <button type="button" className="btn ghost studio-presets-link" onClick={() => presets.current?.focus()}>
              <Bookmark size={15} aria-hidden />Presets
            </button>
            {resetButton}
          </div>
        )}
      />
      {mobile && (
        <StudioSheet
          className="btn ghost studio-presets-link"
          label="Presets"
          toolbar={toolbar}
          trigger={<><Bookmark size={16} aria-hidden />Presets</>}
        >
          {presetsPanel}
          {resetButton}
        </StudioSheet>
      )}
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
            <TrainingRecapPicker />
          </section>
          {mobile ? <CoachCard selected={selected}>{coaches}</CoachCard> : coaches}
          {!mobile && profilePanel}
          <section aria-label="Coaching instructions" className="panel studio-panel studio-preferences">
            {mobile ? (
              <ProfileCard summary={profileSummary}>{profilePanel}</ProfileCard>
            ) : (
              <div className="studio-heading">
                <h2><SlidersHorizontal />Coaching preferences</h2>
              </div>
            )}
            <label className="studio-toggle">
              <input
                type="checkbox"
                checked={coachingOn}
                onChange={() => update({ coachingOn: !coachingOn })}
              />
              {mobile ? <><SlidersHorizontal size={18} aria-hidden />Extra coaching</> : "Optional coaching"}
            </label>
            {(!mobile || coachingOn) && (
              <p className="studio-caption">Ask for guidance on exercise selection, volume, progression, recovery and routine review.</p>
            )}
            {coachingOn && (
              <details className="studio-details">
                <summary>Read the coaching instructions</summary>
                <PromptDetails text={coaching} paragraphLabels={["Coaching approach", "Exercise selection", "Volume and frequency", "Progression", "Deloads and recovery", "Routine review", "Final response"]} />
              </details>
            )}
          </section>
          {!mobile && requirements}
        </div>
        <div className="studio-side">
          <PromptOutput
            prompt={prompt}
            format={routineFormat === "markdown" ? "Markdown" : "JSON"}
            loading={loading}
            coachCount={selected.length}
            fieldCount={included.length}
            mobileRequirements={mobile ? requirements : undefined}
            hasBrief={!!brief.trim()}
            hasRecap={!!draft.recap}
            hasConstraints={!!constraints}
            coachingOn={coachingOn}
          />
          {!mobile && presetsPanel}
        </div>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/app/PageHeader";
import { Link, useNavigate } from "react-router-dom";
import { Copy, FileUp, Save, Wand2 } from "lucide-react";
import { looksLikeMarkdown, MarkdownError } from "@/lib/import/markdown";
import { resolveCountsTowardVolume } from "@/lib/analysis/volumeRole";
import { muscleLabels, mapMuscleExpanded } from "@/lib/analysis/muscles";
import { parseRoutine, ImportError, type ImportReview } from "@/lib/import/parser";
import { resolvedCodeLabel } from "@/lib/catalog/oec";
import type { RecoveryReason } from "@/lib/import/sanitizeJson";
import { buildRecoveryPrompt, buildMarkdownInstructions, MARKDOWN_EXAMPLE } from "@/lib/prompts/builder";
import {
  extractUnresolvedExercises,
  applyResolutions,
  buildInitialResolutions,
  groupResolutionOccurrences,
  storedOccurrenceCounts,
  storedExerciseCount,
  rememberableTarget,
  rememberedAliasInputs,
  rememberedAliasConflicts,
  CUSTOM_ID,
  type AliasSaveInput,
  type ResolutionGroup,
  type ResolutionItem,
  type RememberedAliasConflict,
} from "@/lib/import/resolution";
import { exerciseCatalog } from "@/lib/catalog/exercises";
import { toTitleCase } from "@/lib/catalog/normalize";
import { aliasRepo } from "@/lib/storage/aliasRepo";
import { userExerciseRepo } from "@/lib/storage/userExerciseRepo";
import { normalizationOverrideRepo } from "@/lib/storage/normalizationOverrideRepo";
import { createMigrationContext } from "@/lib/storage/migrations/v10Identity";
import { useLocalData } from "@/components/app/LocalDataProvider";
import { ResolutionStep } from "./ResolutionStep";
import type { UserExerciseDocument } from "@/lib/programs/types";
import { createImportDraft, replaceDraftProgram, type ImportDraft } from "@/lib/import/draft";
import { ImportReviewEditor } from "./ImportReviewEditor";
import { baseExercisePath, overrideExercisePath } from "@/lib/import/paths";
import { getOverrideReplacementDays, getRenderableDays } from "@/lib/programs/overrides";
import { readImportFile } from "@/lib/import/fileSource";

// Selection alone can leave the bad line off-screen. Measure wrapped lines
// at the editor's actual width without changing the athlete's text or undo stack.
function editLine(input: HTMLTextAreaElement, line: number) {
  const lines = input.value.split("\n");
  const prefix = lines.slice(0, line - 1).join("\n");
  const start = line > 1 ? prefix.length + 1 : 0;
  const measure = input.cloneNode(false) as HTMLTextAreaElement;
  measure.removeAttribute("id");
  measure.setAttribute("aria-hidden", "true");
  Object.assign(measure.style, {
    position: "fixed", visibility: "hidden", width: `${input.offsetWidth}px`, height: "0", minHeight: "0",
  });
  measure.value = input.value.slice(0, start);
  input.after(measure);
  const offset = measure.scrollHeight - input.clientHeight / 2;
  measure.remove();
  input.focus({ preventScroll: true });
  input.setSelectionRange(start, start + lines[line - 1].length);
  input.scrollTop = offset;
  input.scrollIntoView?.({ block: "center" });
}

type Step = "paste" | "resolve" | "confirm";

type SourceError = { reason: RecoveryReason; message: string } | { reason: "markdown"; message: string; line: number };

function ImportErrorHelp({ error, onEdit }: { error: SourceError; onEdit: (line: number) => void }) {
  const { reason, message } = error;
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied" | "manual">("idle");
  const help = useRef<HTMLDivElement>(null);
  const prompt = reason === "markdown"
    ? buildMarkdownInstructions(message)
    : buildRecoveryPrompt(reason, message);

  useEffect(() => {
    help.current?.scrollIntoView?.({ block: "nearest" });
  }, [copyState]);

  async function copyPrompt() {
    setCopyState("copying");
    try {
      await navigator.clipboard.writeText(prompt);
      setCopyState("copied");
    } catch {
      setCopyState("manual");
    }
  }

  return (
    <div ref={help} className="panel stack mt-4" style={{ gap: 10, borderColor: "var(--bad)", scrollMarginBlock: 12 }}>
      <p id="routine-json-error" role="alert" className="text-sm font-semibold" style={{ color: "var(--bad)", overflowWrap: "anywhere" }}>
        {message}
      </p>
      {error.reason === "markdown" && (
        <button type="button" className="button justify-self-start" onClick={() => onEdit(error.line)}>
          Edit line {error.line}
        </button>
      )}
      <p className="text-sm muted">You can fix the {reason === "markdown" ? "Markdown" : "JSON"} above or ask the same AI chat to send a corrected version.</p>
      <button
        type="button"
        className="button secondary justify-self-start"
        disabled={copyState === "copying"}
        onClick={() => void copyPrompt()}
      >
        <Copy size={15} aria-hidden /> Copy recovery prompt
      </button>
      {copyState === "copied" && <p className="text-sm" role="status">Copied. Paste the prompt into your AI chat.</p>}
      {copyState === "manual" && (
        <>
          <p className="text-sm" role="status">Clipboard unavailable. Select and copy the prompt below.</p>
          <textarea
            className="input"
            aria-label="Recovery prompt"
            rows={5}
            autoFocus
            readOnly
            value={prompt}
            onFocus={(event) => event.currentTarget.select()}
          />
        </>
      )}
    </div>
  );
}

export function ImportClient() {
  const { saveProgram } = useLocalData();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("paste");
  const [source, setSource] = useState("");
  const [review, setReview] = useState<ImportReview | undefined>();
  const [draft, setDraft] = useState<ImportDraft | undefined>();
  const [parseError, setParseError] = useState<SourceError | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [rememberNotice, setRememberNotice] = useState<string | null>(null);
  // The document already written for the CURRENT paste, and the paste it was
  // written for. Kept across edits on purpose: re-validating the same text must
  // update that document, not create a second one for the same routine.
  const [savedProgramId, setSavedProgramId] = useState<string | null>(null);
  const [savedSource, setSavedSource] = useState<string | null>(null);
  // Whether the last save finished with nothing changed since — the only thing
  // that swaps Save for "Open program".
  const [settled, setSettled] = useState(false);
  const [resolutions, setResolutions] = useState<Record<string, string>>({});
  // groupKey -> the user explicitly asked to remember this interpretation.
  // Absent means local to this import, which is the default for every group.
  const [remembered, setRemembered] = useState<Record<string, boolean>>({});
  const [userExercises, setUserExercises] = useState<UserExerciseDocument[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isReadingFile, setIsReadingFile] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [fileError, setFileError] = useState<{ reason: "too-large" | "backup" | "read"; message: string } | null>(null);
  const [loadedFileName, setLoadedFileName] = useState<string | null>(null);
  const fileRequestId = useRef(0);

  useEffect(() => () => {
    fileRequestId.current += 1;
  }, []);

  function updateSource(text: string, fileName: string | null = null) {
    setSource(text);
    setParseError(null);
    setFileError(null);
    setLoadedFileName(fileName);
  }

  async function handleFileSelection(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    const requestId = ++fileRequestId.current;
    setIsReadingFile(true);
    setFileError(null);
    setLoadedFileName(null);
    const result = await readImportFile(file);
    if (requestId !== fileRequestId.current) return;

    setIsReadingFile(false);
    if (result.kind === "error") {
      setFileError(result);
      return;
    }

    updateSource(result.text, result.fileName);
  }

  const unresolvedItems = useMemo<ResolutionItem[]>(
    () => (review ? extractUnresolvedExercises(review.warnings) : []),
    [review],
  );

  const groups = useMemo<ResolutionGroup[]>(
    () => (review ? groupResolutionOccurrences(review.warnings) : []),
    [review],
  );

  // What the user is told: how many STORED exercises each decision changes.
  // A base-day path expands into one exercise per week-clone, so this is not
  // the occurrence-path count.
  const storedCounts = useMemo(
    () => (review ? storedOccurrenceCounts(review.program, groups) : {}),
    [review, groups],
  );

  // `remember` lives on the group shape, so the ticked state is folded back in
  // before anything decides what to persist.
  const groupsWithRemember = useMemo(
    () => groups.map((g) => ({ ...g, remember: remembered[g.groupKey] ?? false })),
    [groups, remembered],
  );

  // A tick only ever means "remember THIS answer". Once the group stops having
  // one answer, drop the tick rather than letting it re-arm itself against
  // whatever the occurrences settle on next.
  useEffect(() => {
    setRemembered((ticks) => {
      const next: Record<string, boolean> = {};
      let changed = false;
      for (const [groupKey, ticked] of Object.entries(ticks)) {
        const group = groups.find((g) => g.groupKey === groupKey);
        const stillAnswerable = group !== undefined
          && rememberableTarget(group, resolutions) !== undefined;
        if (ticked && !stillAnswerable) {
          changed = true;
          continue;
        }
        next[groupKey] = ticked;
      }
      return changed ? next : ticks;
    });
  }, [groups, resolutions]);

  const exerciseCount = useMemo(
    () =>
      review?.program.days.reduce(
        (total, day) =>
          total +
          day.sections.reduce(
            (st, sec) =>
              st + sec.groups.reduce((gt, grp) => gt + grp.exercises.length, 0),
            0,
          ),
        0,
      ) ?? 0,
    [review],
  );

  async function handleValidate() {
    setParseError(null);
    setIsValidating(true);
    try {
      const [aliases, userExs, overrides] = await Promise.all([
        aliasRepo.list(),
        userExerciseRepo.list(),
        normalizationOverrideRepo.list(),
      ]);
      setUserExercises(userExs);
      const context = createMigrationContext(aliases, userExs, overrides);
      const result = parseRoutine(source, undefined, aliases, userExs, context);
      const nextDraft = createImportDraft(result, source);
      setDraft(nextDraft);
      const reviewResult = { ...result, warnings: [...nextDraft.currentWarnings, ...nextDraft.correctionHistory] };
      setReview(reviewResult);
      const items = extractUnresolvedExercises(reviewResult.warnings);
      const initial = buildInitialResolutions(items);
      setResolutions(initial);
      setRemembered({});
      setRememberNotice(null);
      setSettled(false);
      if (source !== savedSource) {
        setSavedProgramId(null);
        setSavedSource(null);
      }
      if (items.length > 0) {
        setStep("resolve");
      } else {
        setStep("confirm");
      }
    } catch (err) {
      if (err instanceof MarkdownError) {
        setParseError({ reason: "markdown", line: err.line, message: err.message });
      } else if (err instanceof ImportError) {
        setParseError({ reason: err.reason, message: err.message.replace(/\bpasted\b/gi, "provided") });
      } else {
        setParseError({ reason: "syntax", message: err instanceof Error ? err.message : "Parse error" });
      }
    } finally {
      setIsValidating(false);
    }
  }

  // Any change after a save means there is something new to save: bring the
  // Save button back rather than stranding the user on a stale "Open program".
  // The saved document's id deliberately survives, so saving again updates it.
  function clearSavedState() {
    setSettled(false);
    setRememberNotice(null);
  }

  function handleResolutionChange(path: string, canonicalId: string) {
    clearSavedState();
    setResolutions((prev) => {
      if (!canonicalId) {
        const next = { ...prev };
        delete next[path];
        return next;
      }
      return { ...prev, [path]: canonicalId };
    });
  }

  function handleDraftChange(program: ImportReview["program"]) {
    if (!draft) return;
    clearSavedState();
    const changedIdentities = findEditedExerciseIdentities(draft.program, program, review?.warnings ?? []);
    const changedToCustom = changedIdentities.filter((item) => item.custom);
    const nextDraft = replaceDraftProgram(draft, program);
    setDraft(nextDraft);
    setReview((previous) => previous ? {
      ...previous,
      program,
      warnings: [...nextDraft.currentWarnings, ...nextDraft.correctionHistory, ...changedToCustom.map(({ warning, name }) => ({
        ...warning,
        rawName: name,
        resolutionKind: "unmatched" as const,
        message: `${name} was imported without a catalog match.`,
      }))],
    } : previous);
    if (changedToCustom.length) {
      const changedPaths = new Set(changedToCustom.map(({ warning }) => warning.path));
      setResolutions((previous) => Object.fromEntries(Object.entries(previous).filter(([path]) => !changedPaths.has(path))));
      setStep("resolve");
    }
    const stalePaths = new Set(changedIdentities.map(({ warning }) => warning.path));
    if (stalePaths.size) setResolutions((previous) => Object.fromEntries(Object.entries(previous).filter(([path]) => !stalePaths.has(path))));
  }

  function handleRememberChange(groupKey: string, remember: boolean) {
    clearSavedState();
    setRemembered((prev) => ({ ...prev, [groupKey]: remember }));
  }

  async function handleAddToUserCatalog(paths: string[], name: string) {
    const ex = await userExerciseRepo.save(name);
    setUserExercises((prev) => [...prev, ex]);
    setResolutions((prev) => {
      const next = { ...prev };
      for (const path of paths) next[path] = ex.id;
      return next;
    });
  }

  function exerciseName(canonicalExerciseId: string): string | undefined {
    const catalogItem = exerciseCatalog.find((e) => e.id === canonicalExerciseId); // Exact concrete metadata lookup; grouping is intentionally not performed here.
    if (catalogItem) return toTitleCase(catalogItem.name);
    const userItem = userExercises.find((e) => e.id === canonicalExerciseId);
    return userItem ? toTitleCase(userItem.name) : undefined;
  }

  function describeRememberConflicts(conflicts: RememberedAliasConflict[]): string {
    const clauses = conflicts.map(({ input, existingCanonicalExerciseId }) => {
      const current = exerciseName(existingCanonicalExerciseId);
      return current
        ? `"${input.alias}" is already remembered as ${current}`
        : `"${input.alias}" is already remembered as another exercise`;
    });
    return `${clauses.join("; ")}. This import used your choice for itself only — remove or replace that mapping from the exercise catalog to remember a new one.`;
  }

  async function handleSave() {
    if (!review || isSaving) return;
    setSaveError(null);
    setRememberNotice(null);
    setIsSaving(true);

    try {
      const catalogResolutions = unresolvedItems
        .filter((item) => resolutions[item.path] && resolutions[item.path] !== CUSTOM_ID)
        .map((item) => ({ path: resolutionPathForTarget(draft?.program ?? review.program, review.warnings.find((warning) => warning.path === item.path)?.targetId, item.path), canonicalId: resolutions[item.path] }));

      const applied =
        catalogResolutions.length > 0
          ? syncResolvedEditingMetadata(applyResolutions(draft?.program ?? review.program, catalogResolutions))
          : draft?.program ?? review.program;
      // Same paste, already saved once (the conflict path stays on this step,
      // so the user can walk back and validate again): update that document
      // instead of leaving two for one routine.
      const resolvedProgram =
        savedProgramId && savedSource === source
          ? { ...applied, id: savedProgramId }
          : applied;

      // The routine goes in FIRST. Aliases are only a shortcut for future
      // imports, and alias save legitimately rejects a token that already
      // means something else — so saving them first would let a shortcut
      // conflict cost the user the whole import.
      await saveProgram(resolvedProgram);
      setSavedProgramId(resolvedProgram.id);
      setSavedSource(source);

      // Only groups the user explicitly marked. Everything else stays local to
      // this import, which is why an ordinary import performs no alias write
      // and dispatches no identity event.
      const aliasesToSave = rememberedAliasInputs(groupsWithRemember, resolutions);
      const notice = aliasesToSave.length > 0 ? await rememberAliases(aliasesToSave) : null;
      if (notice) {
        setSettled(true);
        setRememberNotice(notice);
        return;
      }

      navigate(`/programs/${resolvedProgram.id}`);
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to save program.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  /**
   * One bulk alias write, not one per name: `saveMany` is a single transaction
   * that publishes a single identity event.
   *
   * `saveMany` rejects the WHOLE batch if any token already points somewhere
   * else, so the occupied tokens are found first and left out — the routine
   * keeps every choice either way, and the returned message names the taken
   * names. Returns `null` when there is nothing to report.
   */
  async function rememberAliases(
    aliasesToSave: AliasSaveInput[],
  ): Promise<string | null> {
    try {
      const conflicts = rememberedAliasConflicts(aliasesToSave, await aliasRepo.list());
      const savable = aliasesToSave.filter(
        (input) => !conflicts.some((conflict) => conflict.input === input),
      );
      if (savable.length > 0) await aliasRepo.saveMany(savable);
      return conflicts.length > 0 ? describeRememberConflicts(conflicts) : null;
    } catch {
      // A rejected write, or a token claimed by another tab between the check
      // and the write. The routine is already saved; only the shortcut is lost.
      return "The routine is saved, but your Remember choices could not be stored.";
    }
  }

  if (step === "paste") {
    return (
      <div>
        <PageHeader title="Import" description="Paste Markdown or JSON, or choose a routine file. Review it before saving." />
        <div className="panel stack" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="routine-json" className="text-sm font-semibold">Routine text</label>
            <label htmlFor="routine-file" className="button secondary relative focus-within:outline-2 focus-within:outline-offset-2">
              <FileUp size={16} aria-hidden /> Choose file
              <input
                id="routine-file"
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                type="file"
                accept=".md,.markdown,.txt,.json,text/markdown,text/plain,application/json"
                disabled={isValidating}
                onChange={(event) => void handleFileSelection(event)}
              />
            </label>
          </div>
          {isReadingFile && <p className="text-sm muted" role="status">Reading file…</p>}
          {loadedFileName && <p className="text-sm muted" role="status" style={{ overflowWrap: "anywhere" }}>Loaded {loadedFileName}</p>}
          {fileError && (
            <p className="text-sm" role="alert" style={{ color: "var(--bad, red)" }}>
              {fileError.message}{fileError.reason === "backup" && <> <Link to="/settings" className="underline">Settings</Link></>}
            </p>
          )}
          <textarea
            id="routine-json"
            ref={editor}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="input"
            rows={9}
            style={{ fontFamily: "var(--font-mono)", fontSize: 16, lineHeight: 1.55, minHeight: 220, resize: "vertical" }}
            aria-describedby={parseError ? "routine-json-count routine-json-error" : "routine-json-count"}
            aria-invalid={!!parseError}
            value={source}
            placeholder="Paste the complete routine from your chat…"
            onChange={(e) => updateSource(e.target.value)}
            disabled={isReadingFile || isValidating}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p id="routine-json-count" className="text-xs muted tabular-nums">
              {source.trim() && (looksLikeMarkdown(source) ? "Markdown · " : "JSON · ")}
              {source ? source.split("\n").length : 0} {source && !source.includes("\n") ? "line" : "lines"} · {source.length} {source.length === 1 ? "character" : "characters"}
            </p>
            <button
              type="button"
              className="button"
              disabled={!source.trim() || isReadingFile || isValidating}
              onClick={() => void handleValidate()}
            >
              {isValidating ? "Validating…" : "Validate →"}
            </button>
          </div>
        </div>
        {parseError && <ImportErrorHelp error={parseError} onEdit={line => { if (editor.current) editLine(editor.current, line); }} key={parseError.message} />}
        {!source.trim() && !isReadingFile && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer py-3 font-semibold">See a Markdown example</summary>
            <pre className="panel mb-3 whitespace-pre-wrap text-xs" style={{ overflowWrap: "anywhere" }}>{MARKDOWN_EXAMPLE}</pre>
            <button type="button" className="button secondary" onClick={() => updateSource(MARKDOWN_EXAMPLE)}>Try this example</button>
          </details>
        )}
        {!source.trim() && !isReadingFile && (
          <p className="mt-4 flex flex-wrap items-center gap-2 text-sm muted">
            Need a routine?
            <Link to="/prompts" className="inline-flex items-center gap-1.5 min-h-10 font-medium" style={{ color: "var(--accent)" }}>
              <Wand2 size={16} aria-hidden /> Open Prompt Studio
            </Link>
          </p>
        )}
      </div>
    );
  }

  if (step === "resolve" && review) {
    return (
      <div className="stack">
        <PageHeader title="Resolve exercises" description="Choose a version or keep each name as custom. Custom exercises have no linked history." />
        <ResolutionStep
          items={unresolvedItems}
          groups={groups}
          storedCounts={storedCounts}
          resolutions={resolutions}
          remembered={remembered}
          userExercises={userExercises}
          onChange={handleResolutionChange}
          onRememberChange={handleRememberChange}
          onAddToUserCatalog={handleAddToUserCatalog}
          onBack={() => setStep("paste")}
          onNext={() => setStep("confirm")}
        />
      </div>
    );
  }

  if (step === "confirm" && review) {
    const program = draft?.program ?? review.program;
    const selectedResolutions = unresolvedItems
      .filter((item) => resolutions[item.path] && resolutions[item.path] !== CUSTOM_ID)
      .map((item) => ({
        path: resolutionPathForTarget(program, review.warnings.find((warning) => warning.path === item.path)?.targetId, item.path),
        canonicalId: resolutions[item.path],
      }));
    const savedPreview = applyResolutions(program, selectedResolutions);
    const format = program.import?.rawMarkdown ? "Markdown" : "JSON";
    const days = getRenderableDays(savedPreview);
    const missingTargets = new Set<string>();
    if (format === "Markdown") {
      for (const day of days) for (const section of day.sections) for (const group of section.groups) {
        for (const exercise of group.exercises) {
          if (resolveCountsTowardVolume(exercise, section.type) &&
              !muscleLabels(exercise.tags.primary).some(muscle => mapMuscleExpanded(muscle).length)) {
            missingTargets.add(exercise.name);
          }
        }
      }
    }
    const savedExercises = days.flatMap((day) => day.sections.flatMap((section) => section.groups.flatMap((group) => group.exercises)));
    const catalogIds = new Set(exerciseCatalog.map((exercise) => exercise.id));
    const resolvedCount = savedExercises.filter((exercise) => exercise.canonicalExerciseId && catalogIds.has(exercise.canonicalExerciseId)).length; // Exact concrete metadata lookup; grouping is intentionally not performed here.
    const libraryCount = savedExercises.filter((exercise) => exercise.canonicalExerciseId && !catalogIds.has(exercise.canonicalExerciseId)).length; // Exact concrete metadata lookup; grouping is intentionally not performed here.
    const customCount = savedExercises.filter((exercise) => !exercise.canonicalExerciseId).length;
    const confirmWarnings = draft?.currentWarnings.map((warning) => {
      const choice = resolutions[warning.path];
      if (!choice || !warning.rawName) return warning;
      if (choice === CUSTOM_ID) return { ...warning, message: `${warning.rawName} will keep its name without a catalog link.` };
      const path = resolutionPathForTarget(program, warning.targetId, warning.path);
      const name = exerciseName(choice);
      return name && storedExerciseCount(program, [path]) > 0
        ? { ...warning, message: `${warning.rawName} will link to ${name}; its name is kept.` }
        : warning;
    }) ?? [];

    const weekCount = new Set(days.map((day) => day.weekNumber ?? 1)).size;
    const templateCount = review.program.editing?.templateDays.length ?? review.program.days.length;

    return (
      <div className="stack min-w-0" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
        <PageHeader title="Confirm import" description="Review the routine and any corrections before saving." />
        <section className="panel stack">
          <h2 className="font-bold">{review.program.title}</h2>
          <p className="muted text-sm">
            {weekCount > 1 ? `${weekCount} weeks · ${templateCount} template ${templateCount === 1 ? "workout" : "workouts"}` : `${review.program.days.length} ${review.program.days.length === 1 ? "day" : "days"} · ${exerciseCount} ${exerciseCount === 1 ? "exercise" : "exercises"}`}
          </p>
          {resolvedCount > 0 && (
            <p className="text-sm" style={{ color: "var(--good, green)" }}>
              {resolvedCount} {resolvedCount === 1 ? "exercise" : "exercises"} mapped to catalog
            </p>
          )}
          {libraryCount > 0 && (
            <p className="text-sm muted">{libraryCount} {libraryCount === 1 ? "exercise" : "exercises"} linked to your exercise library</p>
          )}
          {customCount > 0 && (
            <p className="text-sm muted">
              {customCount} {customCount === 1 ? "exercise" : "exercises"} imported as custom (names kept without catalog links)
            </p>
          )}
        </section>
        {missingTargets.size > 0 && (
          <details className="panel text-sm">
            <summary className="cursor-pointer font-semibold">{missingTargets.size} {missingTargets.size === 1 ? "lift needs" : "lifts need"} a primary muscle for analysis</summary>
            <p className="mt-2">{[...missingTargets].join(", ")}</p>
            <p className="mt-2 muted">You can still log these lifts. To include their main targets in weekly totals, revise the source and add a field like <code>| primary: chest</code>.</p>
          </details>
        )}
        <p className="text-sm muted">Further review is optional. Save program keeps the choices shown here. You can edit the routine later.</p>
        {draft && (
          <ImportReviewEditor
            program={draft.program}
            warnings={confirmWarnings}
            corrections={draft.correctionHistory}
            onChange={handleDraftChange}
          />
        )}
        <details className="panel">
          <summary className="font-semibold">Original {format}</summary>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-xs">{draft?.originalSource ?? source}</pre>
          <button type="button" className="button secondary mt-2" onClick={() => {
            setReview(undefined);
            setDraft(undefined);
            setResolutions({});
            setStep("paste");
          }}>Revise source {format}</button>
        </details>
        {saveError && (
          <p className="text-sm" style={{ color: "var(--bad, red)" }}>
            {saveError}
          </p>
        )}
        {rememberNotice && (
          <p className="text-xs" style={{ color: "var(--warn, #e6b664)" }}>
            {rememberNotice}
          </p>
        )}
        <div className="flex gap-2 sticky bottom-0 z-10 py-3" style={{ background: "var(--bg)", borderTop: "1px solid var(--line)" }}>
          <button
            type="button"
            className="button secondary"
            onClick={() =>
              unresolvedItems.length > 0 ? setStep("resolve") : setStep("paste")
            }
          >
            ← Back
          </button>
          {settled && savedProgramId ? (
            <button
              type="button"
              className="button flex-1"
              onClick={() => navigate(`/programs/${savedProgramId}`)}
            >
              Open program →
            </button>
          ) : (
            <button
              type="button"
              className="button flex-1"
              disabled={isSaving}
              onClick={() => void handleSave()}
            >
              <Save size={14} /> {isSaving ? "Saving…" : "Save program"}
            </button>
          )}
        </div>
      </div>
    );
  }

  return null;
}

function resolutionPathForTarget(program: ImportReview["program"], targetId: string | undefined, originalPath: string): string {
  if (!targetId) return originalPath;
  if (originalPath.startsWith("overrides.")) return originalPath;
  const variantSuffix = originalPath.match(/(\.variants\.\d+)$/)?.[1] ?? "";
  for (const [overrideIndex, override] of program.overrides.entries()) {
    for (const day of getOverrideReplacementDays(override)) {
      for (const [sectionIndex, section] of day.sections.entries()) {
        for (const [groupIndex, group] of section.groups.entries()) {
          const exerciseIndex = group.exercises.findIndex((exercise) => exercise.id === targetId);
          if (exerciseIndex >= 0) return overrideExercisePath(overrideIndex, day.dayNumber, day.templateWeek, sectionIndex, groupIndex, exerciseIndex);
        }
      }
    }
  }
  for (const day of getRenderableDays(program)) {
    for (const [sectionIndex, section] of day.sections.entries()) {
      for (const [groupIndex, group] of section.groups.entries()) {
        for (const [exerciseIndex, exercise] of group.exercises.entries()) {
          if (exercise.id === targetId) {
            return `${baseExercisePath(day.dayNumber, day.templateWeek, sectionIndex, groupIndex, exerciseIndex)}${variantSuffix}`;
          }
        }
      }
    }
  }
  return originalPath;
}

function syncResolvedEditingMetadata(program: ImportReview["program"]): ImportReview["program"] {
  if (!program.editing) return program;
  const resolved = structuredClone(program);
  const templateExercises = resolved.editing!.templateDays.flatMap((day) => day.sections.flatMap((section) => section.groups.flatMap((group) => group.exercises)));
  const effectiveDays = getRenderableDays(resolved);
  const exercisesByOccurrence = new Map(effectiveDays.map((day) => [day.id, day.sections.flatMap((section) => section.groups.flatMap((group) => group.exercises))]));
  for (const binding of resolved.editing!.elementBindings) {
    if (binding.kind !== "exercise") continue;
    const occurrenceDay = effectiveDays.find((day) => day.id === binding.occurrenceDayId);
    if (occurrenceDay?.weekNumber !== undefined && occurrenceDay.weekNumber !== 1) continue;
    const occurrenceExercise = exercisesByOccurrence.get(binding.occurrenceDayId)?.find((exercise) => exercise.id === binding.occurrenceElementId);
    const templateExercise = templateExercises.find((exercise) => exercise.id === binding.templateElementId);
    if (occurrenceExercise?.canonicalExerciseId && templateExercise) {
      templateExercise.canonicalExerciseId = occurrenceExercise.canonicalExerciseId;
      if (resolved.import?.rawMarkdown && Object.values(templateExercise.tags).every(values => !values.length)) {
        templateExercise.tags = structuredClone(occurrenceExercise.tags);
      }
      templateExercise.name = resolvedCodeLabel(templateExercise.name, occurrenceExercise.canonicalExerciseId);
    }
  }
  return resolved;
}

function findEditedExerciseIdentities(previous: ImportReview["program"], next: ImportReview["program"], warnings: ImportReview["warnings"]): { warning: ImportReview["warnings"][number]; name: string; custom: boolean }[] {
  const targets = new Map<string, { name: string; canonicalExerciseId?: string }>();
  const nextDays = getRenderableDays(next);
  for (const day of nextDays) for (const section of day.sections) for (const group of section.groups) for (const exercise of group.exercises) {
    targets.set(exercise.id, { name: exercise.name, canonicalExerciseId: exercise.canonicalExerciseId });
  }
  const prior = new Map<string, { name: string; canonicalExerciseId?: string }>();
  for (const day of getRenderableDays(previous)) for (const section of day.sections) for (const group of section.groups) for (const exercise of group.exercises) prior.set(exercise.id, { name: exercise.name, canonicalExerciseId: exercise.canonicalExerciseId });
  const changed = new Map<string, { name: string; custom: boolean }>();
  for (const [id, item] of targets) {
    const old = prior.get(id);
    if ((!old && !item.canonicalExerciseId) || (old && (old.name !== item.name || old.canonicalExerciseId !== item.canonicalExerciseId))) {
      changed.set(id, { name: item.name, custom: !item.canonicalExerciseId });
    }
  }
  const result: { warning: ImportReview["warnings"][number]; name: string; custom: boolean }[] = [];
  for (const [targetId, { name, custom }] of changed) {
    const old = warnings.find((warning) => warning.targetId === targetId);
    if (old) {
      result.push({ warning: { ...old, path: resolutionPathForTarget(next, targetId, old.path) }, name, custom });
      continue;
    }
    if (!custom) continue;
    for (const [dayIndex, day] of nextDays.entries()) {
      let found = false;
      for (const [sectionIndex, section] of day.sections.entries()) for (const [groupIndex, group] of section.groups.entries()) {
        const exerciseIndex = group.exercises.findIndex((exercise) => exercise.id === targetId);
        if (exerciseIndex < 0) continue;
        result.push({ warning: {
          path: resolutionPathForTarget(next, targetId, baseExercisePath(day.dayNumber, day.templateWeek, sectionIndex, groupIndex, exerciseIndex)),
          message: `${name} was imported without a catalog match.`, rawName: name,
          sectionType: section.type, targetId,
        }, name, custom });
        found = true;
      }
      if (found) break;
      void dayIndex;
    }
  }
  return result;
}

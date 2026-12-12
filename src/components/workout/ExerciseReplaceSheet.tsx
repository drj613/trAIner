"use client";

import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { useExerciseNormalization } from "@/components/app/ExerciseNormalizationProvider";
import {
  NestedExerciseList,
  catalogItemForVersion,
  usePickerGroups,
} from "@/components/catalog/NestedExerciseList";
import { exerciseCatalog, type ExerciseCatalogItem } from "@/lib/catalog/exercises";
import { searchCatalogGroups } from "@/lib/catalog/groupCatalog";
import { toTitleCase } from "@/lib/catalog/normalize";
import type { ProgramExercise, WorkoutLogDocument } from "@/lib/programs/types";
import { logRepo } from "@/lib/storage/logRepo";
import { useVisualViewport } from "@/lib/ui/useVisualViewport";
import { prescriptionLoad } from "@/lib/workout/exerciseSwap";
import { lastSetsForSubstitutes, substituteGroups } from "@/lib/workout/substitutes";
import { useFocusTrap } from "@/lib/workout/useFocusTrap";
import "./exercise-replace.css";

type Props = {
  exercise?: ProgramExercise;
  currentLogId?: string | null;
  hasLoggedWork?: boolean;
  onSelect: (item: ExerciseCatalogItem, keepLoad?: boolean) => void;
  onClose: () => void;
};

const muscles = [...new Set(exerciseCatalog.flatMap(e => e.muscles.primary))].sort(); // Exact concrete metadata lookup; grouping is intentionally not performed here.
const allEquipment = new Set(exerciseCatalog.flatMap(e => e.equipment)); // Exact concrete metadata lookup; grouping is intentionally not performed here.
const equipmentOptions = [...new Set([
  "dumbbell", "cable", "barbell", "machine", "bodyweight", "kettlebell", ...[...allEquipment].sort(),
])];

export function ExerciseReplaceSheet({ exercise, currentLogId = null, hasLoggedWork, onSelect, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [equipment, setEquipment] = useState("");
  const [muscle, setMuscle] = useState("");
  const [selected, setSelected] = useState<ExerciseCatalogItem | null>(null);
  const [keepLoad, setKeepLoad] = useState(false);
  const [logs, setLogs] = useState<WorkoutLogDocument[] | null>(null);
  const [failed, setFailed] = useState(false);
  const { height } = useVisualViewport();
  const trap = useFocusTrap(true);

  useEffect(() => {
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, []);

  useEffect(() => {
    let active = true;
    logRepo.list().then(result => {
      if (active) setLogs(result);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, []);

  const { context, resolve } = useExerciseNormalization();
  const target = useMemo(() => exercise && resolve({
    kind: "stored-exercise",
    slotId: exercise.id,
    canonicalExerciseId: exercise.canonicalExerciseId,
    performedName: exercise.name,
  }), [exercise, resolve]);
  const lastSets = useMemo(
    () => lastSetsForSubstitutes(logs ?? [], context, currentLogId),
    [logs, context, currentLogId],
  );
  const allGroups = usePickerGroups("", muscle || null);
  const alternatives = useMemo(() => {
    const item = target?.concreteExerciseId ? context.catalogById.get(target.concreteExerciseId) : undefined;
    const primary = item?.muscles.primary ?? exercise?.tags?.primary ?? [];
    return substituteGroups(allGroups, target, primary, equipment, lastSets);
  }, [target, context, exercise, allGroups, equipment, lastSets]);
  const results = useMemo(() => searchCatalogGroups(alternatives, query), [alternatives, query]);
  const selectedIds = useMemo(() => new Set(selected ? [selected.id] : []), [selected]);

  function choose(item: ExerciseCatalogItem | null) {
    setSelected(item);
    setKeepLoad(false);
  }

  const load = prescriptionLoad(exercise);
  function handleConfirm() {
    if (!selected || hasLoggedWork) return;
    if (load) onSelect(selected, keepLoad);
    else onSelect(selected);
  }

  return (
    <div className="swap-overlay">
      <div className="swap-backdrop" onClick={onClose} />
      <section
        ref={trap}
        role="dialog"
        aria-modal="true"
        aria-labelledby="swap-heading"
        className="swap-sheet"
        style={{ maxHeight: height && height * .92 }}
        onKeyDown={event => { if (event.key === "Escape") onClose(); }}
      >
        <header>
          <div>
            <h2 id="swap-heading">Find a substitute</h2>
            {exercise && <p>{toTitleCase(exercise.name)}</p>}
          </div>
          <button type="button" onClick={onClose} className="btn ghost app-icon-button" aria-label="Close substitutes">
            <X size={20} aria-hidden />
          </button>
        </header>
        <div className="swap-search">
          <Search size={18} aria-hidden />
          <input
            aria-label="Search exercises"
            placeholder="Search exercises…"
            value={query}
            onChange={e => { setQuery(e.target.value); choose(null); }}
          />
          {query && (
            <button type="button" className="btn ghost app-icon-button" aria-label="Clear search"
              onClick={() => { setQuery(""); choose(null); }}>
              <X size={16} aria-hidden />
            </button>
          )}
        </div>
        <div className="swap-filters">
          <select aria-label="Available equipment" value={equipment}
            onChange={e => { setEquipment(e.target.value); choose(null); }}>
            <option value="">Any equipment</option>
            {equipmentOptions.map(value => <option key={value} value={value}>{toTitleCase(value)}</option>)}
          </select>
          <select aria-label="Primary muscle" value={muscle}
            onChange={e => { setMuscle(e.target.value); choose(null); }}>
            <option value="">All muscles</option>
            {muscles.map(value => <option key={value} value={value}>{toTitleCase(value)}</option>)}
          </select>
        </div>
        <div className="swap-results" key={JSON.stringify([query, equipment, muscle])}>
          {failed && <p role="status">Couldn’t load past sets. You can still browse exercises.</p>}
          <NestedExerciseList
            groups={results}
            selectedIds={selectedIds}
            mark="radio"
            expandedMovementId={!query.trim() ? target?.movementId : undefined}
            lastSetsById={lastSets}
            onSelectVersion={version => choose(catalogItemForVersion(version))}
          />
        </div>
        <footer>
          {hasLoggedWork ? (
            <p role="status">This exercise already has sets or notes. To keep its history accurate, only exercises without entries can be replaced.</p>
          ) : (
            <>
              {selected && <strong>{toTitleCase(selected.name)}</strong>}
              {selected && load && (
                <label>
                  <input type="checkbox" checked={keepLoad} onChange={e => setKeepLoad(e.target.checked)} />
                  Keep the original load ({load})
                </label>
              )}
              <button type="button" className="button w-full justify-center" disabled={!selected} onClick={handleConfirm}>
                {selected ? "Replace exercise" : "Select an exercise"}
              </button>
            </>
          )}
        </footer>
      </section>
    </div>
  );
}

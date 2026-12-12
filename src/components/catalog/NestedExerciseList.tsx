"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Check } from "lucide-react";
import { useExerciseNormalization } from "@/components/app/ExerciseNormalizationProvider";
import { exerciseCatalog, type ExerciseCatalogItem } from "@/lib/catalog/exercises";
import {
  filterGroupVersions,
  groupCatalogItems,
  searchCatalogGroups,
  type CatalogGroup,
  type SelectableExercise,
} from "@/lib/catalog/groupCatalog";
import { toTitleCase } from "@/lib/catalog/normalize";

/**
 * The nested picker list, shared by the add and replace sheets so the rule
 * that matters is written once: **a family row is navigation, never a
 * choice.** It carries no selection control, no `aria-pressed`, and its click
 * handler only opens and closes. Everything selectable is a concrete version.
 */

/** How many groups a sheet renders before asking the user to narrow. */
const PICKER_GROUP_LIMIT = 60;

/**
 * Everything a picker can offer: the bundled catalogue plus the user's own
 * exercises. Name-only entries are deliberately absent — a picked row is
 * written into the program as a catalogue reference, and a name has no id to
 * write.
 */
function useSelectableCatalogGroups(): CatalogGroup[] {
  const { context, resolve } = useExerciseNormalization();

  const selectable = useMemo<SelectableExercise[]>(
    () => [
      ...exerciseCatalog.map((item) => ({
        id: item.id,
        name: item.name,
        source: "bundled" as const,
        catalogItem: item,
      })),
      ...context.userExercises.map((exercise) => ({
        id: exercise.id,
        name: exercise.name,
        source: "user" as const,
        userExercise: exercise,
      })),
    ],
    [context.userExercises],
  );

  return useMemo(() => groupCatalogItems(selectable, resolve), [selectable, resolve]);
}

export function usePickerGroups(query: string, muscleFilter: string | null): CatalogGroup[] {
  const allGroups = useSelectableCatalogGroups();
  return useMemo(() => {
    const searched = searchCatalogGroups(allGroups, query);
    return muscleFilter
      ? filterGroupVersions(
        searched,
        (version) => version.catalogItem?.muscles.primary.includes(muscleFilter) ?? false,
      )
      : searched;
  }, [allGroups, query, muscleFilter]);
}

/**
 * What a picked row hands back to the caller. A user exercise has no catalogue
 * entry, so it is described in the same shape — the caller stores its id and
 * name exactly as it does for a bundled one.
 */
export function catalogItemForVersion(version: SelectableExercise): ExerciseCatalogItem {
  return (
    version.catalogItem ?? {
      id: version.id,
      name: version.name,
      aliases: [],
      equipment: [],
      movementPatterns: [],
      muscles: { primary: [], secondary: [] },
      tags: [],
      movementModifierIds: [],
    }
  );
}

function VersionRow({
  version,
  lastSet,
  selected,
  matched,
  nested,
  mark,
  onSelect,
}: {
  version: SelectableExercise;
  lastSet?: string;
  selected: boolean;
  matched: boolean;
  nested: boolean;
  mark: "check" | "radio";
  onSelect: () => void;
}) {
  const item = version.catalogItem;
  const highlighted = selected ? mark === "radio" : matched;
  const equipment = mark === "radio" ? item?.equipment : item?.equipment.slice(0, 1);

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      data-matched={matched ? "true" : "false"}
      className="w-full flex items-center gap-3 py-2 border-b text-left"
      style={{
        borderColor: "var(--line)",
        paddingLeft: nested ? 20 : 0,
        background: highlighted ? "var(--accent-soft)" : "transparent",
      }}
    >
      {mark === "check" ? (
        <div
          className="flex items-center justify-center rounded shrink-0"
          style={{
            width: 22,
            height: 22,
            background: selected ? "var(--accent)" : "var(--bg-3)",
            border: `1px solid ${selected ? "var(--accent)" : "var(--line)"}`,
          }}
        >
          {selected && <Check size={12} style={{ color: "var(--bg-1)" }} />}
        </div>
      ) : (
        <div
          className="shrink-0 rounded-full"
          style={{
            width: 10,
            height: 10,
            background: selected ? "var(--accent)" : "var(--bg-3)",
            border: `2px solid ${selected ? "var(--accent)" : "var(--line)"}`,
          }}
        />
      )}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium" style={{ overflowWrap: "anywhere" }}>{toTitleCase(version.name)}</p>
        <p
          className="text-xs truncate"
          style={{ color: "var(--fg-3)", fontFamily: "var(--font-ui)" }}
        >
          {item
            ? [...item.muscles.primary.slice(0, 2), ...(equipment ?? [])].join(" · ")
            : "your exercise"}
        </p>
        {lastSet && (
          <p className="text-xs" style={{ color: "var(--accent)", fontWeight: 600 }}>Last set · {lastSet}</p>
        )}
      </div>
    </button>
  );
}

function VersionChoices({
  version, selectedIds, lastSetsById, mark, nested, matched, onSelectVersion,
}: {
  version: SelectableExercise;
  selectedIds: ReadonlySet<string>;
  lastSetsById?: ReadonlyMap<string, string>;
  mark: "check" | "radio";
  nested: boolean;
  matched: boolean;
  onSelectVersion: (version: SelectableExercise) => void;
}) {
  const [open, setOpen] = useState(false);
  const others = version.otherSetups ?? [];
  const row = (setup: SelectableExercise) => (
    <VersionRow
      key={setup.id}
      version={setup}
      lastSet={lastSetsById?.get(setup.id)}
      selected={selectedIds.has(setup.id)}
      matched={setup === version && matched}
      nested={nested || setup !== version}
      mark={mark}
      onSelect={() => onSelectVersion(setup)}
    />
  );
  if (!others.length) return row(version);

  const selected = others.filter(setup => selectedIds.has(setup.id)).length;
  const logged = others.filter(setup => lastSetsById?.has(setup.id)).length;
  return (
    <div>
      {row(version)}
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Other setups for ${toTitleCase(version.name)}`}
        onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-2 py-2 text-left text-xs border-b"
        style={{
          minHeight: 40, paddingLeft: nested ? 40 : 20, borderColor: "var(--line)",
          color: selected ? "var(--accent)" : "var(--fg-2)",
        }}
      >
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span>
          {others.length} other setup{others.length === 1 ? "" : "s"}
          {logged > 0 && ` · ${logged} logged`}
          {selected > 0 && ` · ${selected} selected`}
        </span>
      </button>
      {open && others.map(row)}
    </div>
  );
}

function FamilyRows({
  group,
  selectedIds,
  lastSetsById,
  expand,
  mark,
  onSelectVersion,
}: {
  group: CatalogGroup;
  selectedIds: ReadonlySet<string>;
  lastSetsById?: ReadonlyMap<string, string>;
  expand: boolean;
  mark: "check" | "radio";
  onSelectVersion: (version: SelectableExercise) => void;
}) {
  // Open when a search reached inside the family or when this movement is
  // the one being replaced. An ordinary family-name search stays collapsed.
  //
  // Derived from the current match, not seeded once: the row is mounted while
  // the user is still typing, so a `useState(...)` seed would freeze whatever
  // the half-typed query happened to match. The user's own click wins until the
  // query changes what the automatic answer would be.
  const autoOpen = expand || group.matchedVersionIds.length > 0;
  const [clicked, setClicked] = useState<boolean | null>(null);
  const [lastAutoOpen, setLastAutoOpen] = useState(autoOpen);
  if (lastAutoOpen !== autoOpen) {
    setLastAutoOpen(autoOpen);
    setClicked(null);
  }
  const open = clicked ?? autoOpen;
  const count = group.versions.length;

  return (
    <div>
      <button
        type="button"
        onClick={() => setClicked(!open)}
        aria-expanded={open}
        aria-label={`${group.name} movement, ${count} version${count === 1 ? "" : "s"}`}
        className="w-full flex items-center gap-3 py-2 border-b text-left"
        style={{ borderColor: "var(--line)" }}
      >
        <span
          className="shrink-0 text-center"
          style={{ width: 22, color: "var(--fg-3)", fontFamily: "var(--font-ui)", fontSize: 13 }}
        >
          ⌸
        </span>
        <span className="flex-1 min-w-0 text-sm font-medium truncate">{group.name}</span>
        <span
          className="shrink-0 text-xs"
          style={{ color: "var(--fg-4)", fontFamily: "var(--font-ui)" }}
        >
          {count}
        </span>
        <span className="shrink-0" style={{ color: "var(--fg-4)" }}>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </span>
      </button>
      {open && group.versions.map((version) => (
        <VersionChoices
          key={version.id}
          version={version}
          lastSetsById={lastSetsById}
          selectedIds={selectedIds}
          matched={group.matchedVersionIds.includes(version.id)}
          nested
          mark={mark}
          onSelectVersion={onSelectVersion}
        />
      ))}
    </div>
  );
}

export function NestedExerciseList({
  groups,
  selectedIds,
  lastSetsById,
  expandedMovementId,
  mark,
  onSelectVersion,
  limit = PICKER_GROUP_LIMIT,
}: {
  groups: readonly CatalogGroup[];
  selectedIds: ReadonlySet<string>;
  lastSetsById?: ReadonlyMap<string, string>;
  expandedMovementId?: string;
  mark: "check" | "radio";
  onSelectVersion: (version: SelectableExercise) => void;
  limit?: number;
}) {
  if (groups.length === 0) {
    return <p className="muted text-sm text-center py-8">No exercises match</p>;
  }

  const shown = groups.slice(0, limit);
  const hidden = groups.length - shown.length;

  return (
    <>
      {shown.map((group) =>
        group.standalone ? (
          group.versions.map((version) => (
            <VersionChoices
              key={version.id}
              version={version}
              lastSetsById={lastSetsById}
              selectedIds={selectedIds}
              matched={group.matchedVersionIds.includes(version.id)}
              nested={false}
              mark={mark}
              onSelectVersion={onSelectVersion}
            />
          ))
        ) : (
          <FamilyRows
            key={group.id}
            group={group}
            lastSetsById={lastSetsById}
            expand={!!expandedMovementId && group.movementId === expandedMovementId}
            selectedIds={selectedIds}
            mark={mark}
            onSelectVersion={onSelectVersion}
          />
        ),
      )}
      {hidden > 0 && (
        <p
          className="text-xs py-2"
          style={{ color: "var(--fg-4)", fontFamily: "var(--font-ui)" }}
        >
          {hidden} more matches — keep typing to narrow
        </p>
      )}
    </>
  );
}

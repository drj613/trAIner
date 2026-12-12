import { filterGroupVersions, type CatalogGroup, type SelectableExercise } from "@/lib/catalog/groupCatalog";
import type { ExerciseIdentityContext, ExerciseIdentityResult } from "@/lib/catalog/identity";
import type { WorkoutLogDocument } from "@/lib/programs/types";
import { previousSessionForVersion, previousSetLabel, projectExerciseHistory } from "./historyProjection";

/** Concrete ids only. A family or a similarly named lift must never lend a weight. */
export function lastSetsForSubstitutes(
  logs: readonly WorkoutLogDocument[],
  context: ExerciseIdentityContext,
  currentLogId: string | null,
): Map<string, string> {
  const labels = new Map<string, string>();
  const byId = new Map(logs.map(log => [log.id, log]));
  const history = projectExerciseHistory(logs, context);
  for (const rows of history.rowsByVersionKey.values()) {
    const id = rows[0]?.concreteExerciseId;
    if (!id) continue;
    // Avoid indexing the entire logbook again for every version.
    const relevantLogs = rows.map(row => byId.get(row.logId)!);
    const session = previousSessionForVersion(rows, relevantLogs, currentLogId);
    const last = session?.sets.at(-1);
    if (last) labels.set(id, previousSetLabel(last));
  }
  return labels;
}

export function substituteGroups(
  groups: readonly CatalogGroup[],
  target: ExerciseIdentityResult | undefined,
  primary: readonly string[],
  equipment: string,
  lastSets: ReadonlyMap<string, string>,
): CatalogGroup[] {
  const choices = filterGroupVersions(groups, version =>
    version.id !== target?.concreteExerciseId &&
    (!equipment || !!version.catalogItem?.equipment.includes(equipment)),
  );

  function score(version: SelectableExercise) {
    const sameMuscle = version.catalogItem?.muscles.primary.some(muscle => primary.includes(muscle));
    return Number(!!sameMuscle) * 2 + Number(lastSets.has(version.id));
  }

  // Preserve the catalogue's reviewed order for ties. Equipment and muscle
  // matches can affect ordering, never membership in a movement family.
  return choices.map(group => {
    const sameMovement = !!target?.movementId && group.movementId === target.movementId;
    const versions = group.versions;
    versions.sort((a, b) => sameMovement
      ? Number(lastSets.has(b.id)) - Number(lastSets.has(a.id))
      : score(b) - score(a));
    return { group, rank: sameMovement ? 4 : score(versions[0]) };
  }).sort((a, b) => b.rank - a.rank).map(item => item.group);
}

import type { ExerciseCatalogItem } from "./exercises";
import type { ExerciseIdentityInput, ExerciseIdentityResolver } from "./identity";
import { normalizeExerciseName } from "./normalize";
import { oecForItem, oecForName, type OecEntry } from "./oec";
import { modifiersById, movementsById } from "./registries";
import type { UserExerciseDocument } from "@/lib/programs/types";

/**
 * One thing the user can actually choose. A family is never one of these — see
 * `CatalogGroup.standalone` for why that distinction is the whole point of this
 * module.
 */
export type SelectableExercise = {
  id: string;
  name: string;
  source: "bundled" | "user" | "unresolved";
  catalogItem?: ExerciseCatalogItem;
  userExercise?: UserExerciseDocument;
  oec?: OecEntry;
  /** Alternative concrete IDs grouped for display only. Each keeps its own history. */
  otherSetups?: readonly SelectableExercise[];
};

/**
 * A row in a catalogue surface.
 *
 * `standalone: false` is a movement family: navigation only. Its own row can
 * never be chosen as an exercise — only the concrete versions nested beneath
 * it can. Standalone entries render without a family. A preferred name can
 * have several setups in either location.
 *
 * `matchedVersionIds` names the versions a query matched by themselves, so a
 * modifier query can reveal and highlight one version without hiding its
 * siblings. Grouping leaves it empty: with no query, nothing is highlighted.
 */
export type CatalogGroup = {
  id: string;
  movementId?: string;
  name: string;
  versions: SelectableExercise[];
  standalone: boolean;
  matchedVersionIds: string[];
};

function identityInputFor(item: SelectableExercise): ExerciseIdentityInput {
  switch (item.source) {
    case "bundled":
      return { kind: "catalog-reference", canonicalExerciseId: item.id };
    case "user":
      return { kind: "custom-exercise", exerciseId: item.id, name: item.name };
    case "unresolved":
      return { kind: "import-name", name: item.name };
  }
}

type Ranked = { item: SelectableExercise; modifierIds: readonly string[] };

function modifierRank(modifierId: string): number {
  return modifiersById.get(modifierId)?.sortOrder ?? Number.MAX_SAFE_INTEGER;
}

/**
 * Canonical modifier order, elementwise. A version with fewer modifiers sorts
 * before one that merely adds to it, so the generic version of a family leads
 * and each refinement follows the version it refines.
 */
function compareByModifiers(left: Ranked, right: Ranked): number {
  const shared = Math.min(left.modifierIds.length, right.modifierIds.length);
  for (let index = 0; index < shared; index += 1) {
    const difference = modifierRank(left.modifierIds[index]) - modifierRank(right.modifierIds[index]);
    if (difference !== 0) return difference;
    const byId = left.modifierIds[index].localeCompare(right.modifierIds[index]);
    if (byId !== 0) return byId;
  }
  return left.modifierIds.length - right.modifierIds.length;
}

function compareVersions(left: Ranked, right: Ranked): number {
  return (
    compareByModifiers(left, right)
    || left.item.name.localeCompare(right.item.name)
    || left.item.id.localeCompare(right.item.id)
  );
}

function movementRank(movementId: string | undefined): number {
  if (!movementId) return Number.MAX_SAFE_INTEGER;
  return movementsById.get(movementId)?.sortOrder ?? Number.MAX_SAFE_INTEGER;
}

/**
 * Families first, in the reviewed movement order, then everything with no
 * family, by name. Two orderings rather than one because they answer different
 * questions: a family list is a short, curated menu, and the standalone list is
 * three thousand rows a user can only find alphabetically.
 */
function compareGroups(left: CatalogGroup, right: CatalogGroup): number {
  if (left.standalone !== right.standalone) return left.standalone ? 1 : -1;
  if (!left.standalone) {
    const byOrder = movementRank(left.movementId) - movementRank(right.movementId);
    if (byOrder !== 0) return byOrder;
  }
  return left.name.localeCompare(right.name) || left.id.localeCompare(right.id);
}

type Resolved = { item: SelectableExercise; identity: ReturnType<ExerciseIdentityResolver> };

/** Collect only the explicit OEC synonyms. A shared code alone can describe
 * several distinct exercises. An overridden ID stays where the user put it. */
function displayRows(items: readonly SelectableExercise[], resolve: ExerciseIdentityResolver): Resolved[] {
  const rows: Resolved[] = [];
  const groups = new Map<string, Resolved[]>();
  for (const item of items) {
    const identity = resolve(identityInputFor(item));
    const oec = item.source === "bundled" && item.catalogItem && identity.source !== "user-override"
      && identity.concreteExerciseId === item.id ? oecForItem(item.catalogItem) : undefined;
    if (!oec) {
      rows.push({ item, identity });
      continue;
    }
    const member = { item: { ...item, oec }, identity };
    if (oec.versionIds.length === 1) rows.push(member);
    else {
      const group = groups.get(oec.preferredId) ?? [];
      group.push(member);
      groups.set(oec.preferredId, group);
    }
  }
  for (const [preferredId, members] of groups) {
    const preferred = members.find(m => m.item.id === preferredId);
    if (!preferred) {
      // The preferred item can have a saved correction or be absent from the caller's catalogue.
      rows.push(...members);
      continue;
    }
    // Some old versions have a movement and others are standalone. Use the
    // movement for navigation only, leaving every concrete identity intact.
    const navigation = members.find(m => m.identity.movementId) ?? preferred;
    const otherSetups = members.filter(m => m !== preferred).map(m => m.item);
    rows.push({ item: { ...preferred.item, otherSetups }, identity: navigation.identity });
  }
  return rows;
}

export function groupCatalogItems(
  items: readonly SelectableExercise[],
  resolve: ExerciseIdentityResolver,
): CatalogGroup[] {
  const groups = new Map<string, CatalogGroup>();
  const ranked = new Map<SelectableExercise, Ranked>();

  for (const { item, identity } of displayRows(items, resolve)) {
    const key = identity.groupKey;
    let group = groups.get(key);
    if (!group) {
      group = {
        id: key,
        ...(identity.movementId && { movementId: identity.movementId }),
        name: identity.movementId ? identity.movementName ?? identity.movementId : item.name,
        versions: [],
        standalone: !identity.movementId,
        matchedVersionIds: [],
      };
      groups.set(key, group);
    }
    group.versions.push(item);
    ranked.set(item, { item, modifierIds: identity.movementModifierIds });
  }

  const ordered = [...groups.values()];
  for (const group of ordered) {
    group.versions.sort((left, right) => compareVersions(ranked.get(left)!, ranked.get(right)!));
  }
  return ordered.sort(compareGroups);
}

/**
 * Applies a per-version filter (equipment, muscle) to already-grouped rows.
 * Written once because two things have to happen together and only one of them
 * is obvious: a group left with no versions disappears, and a highlight whose
 * version was removed is forgotten — otherwise a family would open itself on a
 * row that is no longer there.
 */
export function filterGroupVersions(
  groups: readonly CatalogGroup[],
  keep: (version: SelectableExercise) => boolean,
): CatalogGroup[] {
  const filtered: CatalogGroup[] = [];
  for (const group of groups) {
    const versions: SelectableExercise[] = [];
    const matchedVersionIds: string[] = [];
    for (const version of group.versions) {
      const [first, ...others] = [version, ...(version.otherSetups ?? [])].filter(keep);
      if (!first) continue;
      // Filters may exclude the preferred setup itself. Label the remaining
      // selection with its own name and never reintroduce an excluded ID.
      versions.push(version.otherSetups ? { ...first, otherSetups: others } : first);
      if (group.matchedVersionIds.includes(version.id)) matchedVersionIds.push(first.id);
    }
    if (versions.length === 0) continue;
    filtered.push({
      ...group,
      name: group.standalone ? versions[0].name : group.name,
      versions,
      matchedVersionIds,
    });
  }
  return filtered;
}

function versionMatches(version: SelectableExercise, query: string, normalized: string): boolean {
  if (version.name.toLowerCase().includes(query)) return true;
  if (version.oec) {
    const { codes, aliases } = version.oec;
    if (query.length >= 3 && codes.some(code => code.toLowerCase().startsWith(query))) return true;
    if (normalized && (normalizeExerciseName(version.name).includes(normalized)
      || aliases.some(name => normalizeExerciseName(name).includes(normalized)))) return true;
  }
  const catalogItem = version.catalogItem;
  if (!catalogItem) return false;
  return (
    catalogItem.aliases.some((alias) => alias.toLowerCase().includes(query))
    || catalogItem.muscles.primary.some((muscle) => muscle.toLowerCase().includes(query))
  );
}

/**
 * Searches both levels. A family query keeps the family and every version
 * beneath it; a version query keeps the family too, and names the matching
 * versions in `matchedVersionIds` so the surface can open the family and mark
 * the row rather than hiding the siblings the user is choosing between.
 */
export function searchCatalogGroups(groups: readonly CatalogGroup[], query: string): CatalogGroup[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...groups];

  // The picker caps visible groups. An exact name like "Row" would
  // otherwise sit behind more than a hundred substring and muscle matches.
  const exact: CatalogGroup[] = [];
  const results: CatalogGroup[] = [];
  const normalized = normalizeExerciseName(needle);
  const exactIds = new Set(oecForName(needle).map(entry => entry.id));
  const exactMatch = (version: SelectableExercise) =>
    version.name.toLowerCase() === needle
    || (version.oec && (exactIds.has(version.id) || version.oec.codes.some(code => code.toLowerCase() === needle)));
  for (const group of groups) {
    const matchedVersionIds: string[] = [];
    let direct = false;
    for (const version of group.versions) {
      if (exactMatch(version) || version.otherSetups?.some(exactMatch)) {
        direct = true;
      } else if (!versionMatches(version, needle, normalized)
        && !version.otherSetups?.some(setup => versionMatches(setup, needle, normalized))) continue;
      matchedVersionIds.push(version.id);
    }
    if (!matchedVersionIds.length && !group.name.toLowerCase().includes(needle)) continue;
    const matches = direct ? exact : results;
    matches.push({ ...group, matchedVersionIds });
  }
  return [...exact, ...results];
}

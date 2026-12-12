import { exerciseCatalog, type ExerciseCatalogItem } from "./exercises";
import release from "./oec.generated.json";

export const oecRelease = {
  system: release.system,
  registryRelease: release.registryRelease,
  mappingRelease: release.mappingRelease,
} as const;

export type OecEntry = {
  id: string;
  preferredId: string;
  canonicalName: string;
  versionIds: readonly string[];
  codes: readonly string[];
  kind: "exercise" | "sequence" | "choice";
  precision: "specified" | "partial" | "broader" | "uncertain" | "session" | "unspecified";
  aliases: readonly string[];
};

type Row = [string, string, OecEntry["precision"], number[]];
type Group = { versionIds: string[]; aliases: string[] };
const rows = release.rows as unknown as Record<string, Row>;
const shipped = new Map<string, ExerciseCatalogItem>();
exerciseCatalog.forEach(item => shipped.set(item.id, item));
const groups = new Map<string, Group>();
const byId = new Map<string, OecEntry>();
const byCode = new Map<string, OecEntry[]>();
const names = new Map<string, OecEntry>();
const spellings = new Map<string, OecEntry[]>();

// Prefer exact primary spelling. A punctuation-insensitive match is only
// usable when all owners agree. Never strip qualifiers or tokenize a code here.
const nameKey = (s: string) => s.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
const words = (s: string) => nameKey(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .replace(/['’`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function add(index: Map<string, OecEntry[]>, key: string, entry: OecEntry) {
  const entries = index.get(key) ?? [];
  if (!entries.includes(entry)) entries.push(entry);
  index.set(key, entries);
}

for (const [id, [preferred, expression, precision, indexes]] of Object.entries(rows)) {
  const item = shipped.get(id);
  const preferredId = preferred || id;
  const root = shipped.get(preferredId);
  if (!item || !root) continue;
  const group: Group = groups.get(preferredId) ?? { versionIds: [], aliases: [] };
  groups.set(preferredId, group);
  group.versionIds.push(id);
  const entry: OecEntry = {
    id, preferredId, canonicalName: root.name, precision, ...group,
    codes: expression.split(/[+|]/),
    kind: expression.includes("+") ? "sequence" : expression.includes("|") ? "choice" : "exercise",
  };
  byId.set(id, entry);
  names.set(nameKey(item.name), entry);
  add(spellings, words(item.name), entry);
  for (const index of indexes) {
    const alias = item.aliases[index];
    if (!alias) continue;
    group.aliases.push(alias);
    add(spellings, words(alias), entry);
  }
  if (entry.kind === "exercise" && precision !== "session" && precision !== "unspecified") {
    add(byCode, expression, entry);
  }
}

/** Only built-in records participate. An ID from a custom catalogue alone is insufficient. */
export function oecForItem(item: ExerciseCatalogItem): OecEntry | undefined {
  return shipped.get(item.id) === item ? byId.get(item.id) : undefined;
}

export function oecForId(id: string): OecEntry | undefined {
  return byId.get(id);
}

export function oecForName(name: string): readonly OecEntry[] {
  const exact = names.get(nameKey(name));
  return exact ? [exact] : spellings.get(words(name)) ?? [];
}

export function oecForCode(code: string): readonly OecEntry[] {
  return byCode.get(code.trim().toUpperCase()) ?? [];
}

/** Read codes before punctuation removal. Even an invalid code must stay
 * on this path, so it cannot become a fuzzy name or a different expression. */
export function oecCodeInput(name: string): string | undefined {
  const value = name.trim();
  if (/^oec\s*:/i.test(value)) return value.replace(/^oec\s*:\s*/i, "");
  if (/^[a-z]{3}\d/i.test(value)) return value;
  return undefined;
}

/** A chooser selection replaces a bare code in both the occurrence and
 * the editable template. User-written labels and other variants stay intact. */
export function resolvedCodeLabel(name: string, versionId: string): string {
  const code = oecCodeInput(name);
  if (code === undefined) return name;
  const selected = oecForCode(code).find(entry => entry.id === versionId);
  if (!selected) return name;
  return selected.precision === "specified" ? selected.canonicalName : shipped.get(versionId)!.name;
}

export function oecSearchMatches(item: ExerciseCatalogItem, query: string): boolean {
  const reading = oecForItem(item);
  if (!reading || !query.trim()) return false;
  const key = query.trim().toUpperCase();
  return reading.codes.some(code => code.startsWith(key))
    || oecForName(query).some(entry => entry.preferredId === reading.preferredId);
}

/** Optional interchange metadata for new drafts. Existing storage remains ID-based. */
export type OecReference = typeof oecRelease & { code: string; versionId?: string };

export function readOecReference(value: unknown): OecReference | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const ref = value as Partial<OecReference>;
  if (ref.system !== oecRelease.system || ref.registryRelease !== oecRelease.registryRelease ||
    (ref.mappingRelease !== undefined && ref.mappingRelease !== oecRelease.mappingRelease) ||
    typeof ref.code !== "string" || !ref.code.trim() ||
    (ref.versionId !== undefined && (typeof ref.versionId !== "string" || !ref.versionId.trim()))) return undefined;
  return { ...oecRelease, code: ref.code.trim().toUpperCase(), versionId: ref.versionId };
}

export function referenceForExercise(exercise: { name: string; canonicalExerciseId?: string }): OecReference | undefined {
  const entry = exercise.canonicalExerciseId ? oecForId(exercise.canonicalExerciseId) : undefined;
  if (!entry || entry.kind !== "exercise" || entry.precision !== "specified") return undefined;
  if (!oecForName(exercise.name).some(owner => owner.id === entry.id || owner.id === entry.preferredId)) return undefined;
  return { ...oecRelease, code: entry.codes[0], versionId: entry.id };
}

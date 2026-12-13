import registryJson from "@/lib/oec/registry.generated.json";
import mappingJson from "@/lib/oec/mapping.generated.json";
import metadataJson from "@/lib/oec/metadata.generated.json";
import { createVerifiedContext, type ReleaseContext } from "@/lib/oec/core/context";
import { labelCode } from "@/lib/oec/core/code-labels";
import { parseCode } from "@/lib/oec/core/parse";
import { resolvePrescription } from "@/lib/oec/core/prescription";
import { indexRegistry } from "@/lib/oec/core/registry";
import { validateExpression } from "@/lib/oec/core/validate";
import type { MappingBundle } from "@/lib/oec/core/mapping-types";
import type { Concept, RegistryBundle, Resolution } from "@/lib/oec/core/types";
import { normalizeExerciseName, toTitleCase } from "./normalize";
import type { ExerciseCatalogItem } from "./exercises";
import type { ModifierCategory, MovementDefinition, MovementModifierDefinition } from "./registries";

type OecMetadata = {
  manifest: {
    system: string;
    registryRelease: string;
    mappingRelease: string;
    registrySha256: string;
    mappingSha256: string;
  };
  baseMuscles: Record<string, { primary: string[]; secondary: string[] }>;
  legacyRedirects: Record<string, string>;
};

const metadata = metadataJson as unknown as OecMetadata;
export const oecRegistry = registryJson as unknown as RegistryBundle;
export const oecMapping = mappingJson as unknown as MappingBundle;
export const oecContext: ReleaseContext = createVerifiedContext({
  registry: oecRegistry,
  mapping: oecMapping,
  registrySha256: metadata.manifest.registrySha256,
  mappingSha256: metadata.manifest.mappingSha256,
});

export const oecRelease = {
  system: metadata.manifest.system,
  registryRelease: metadata.manifest.registryRelease,
  mappingRelease: metadata.manifest.mappingRelease,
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

const regIndex = indexRegistry(oecRegistry);

// OEC axis code -> trAIner ModifierCategory
const AXIS_CATEGORY: Record<string, ModifierCategory> = {
  EQ: "implement",
  AR: "implement",
  GW: "grip",
  GR: "grip",
  BP: "position",
  UA: "position",
  SN: "stance",
  PR: "support",
  RK: "support",
  RM: "range-of-motion",
  LT: "laterality",
  SD: "laterality",
  AT: "attachment",
};

// OEC pattern code -> trAIner movementPatterns labels
const PATTERN_TO_MOVEMENT: Record<string, string[]> = {
  SQ: ["squat", "strength"],
  SH: ["hinge", "hip hinge", "strength"],
  SL: ["lunge", "strength"],
  SP: ["horizontal press", "push", "strength"],
  SV: ["overhead", "push", "strength"],
  SR: ["horizontal pull", "pull", "strength"],
  SU: ["vertical pull", "pull", "strength"],
  SD: ["push", "strength"],
  SC: ["carry", "strength"],
  SF: ["pull", "isolation", "strength"],
  SX: ["push", "isolation", "strength"],
  SS: ["isolation", "strength"],
  SK: ["isolation", "strength"],
  SG: ["isolation", "strength"],
  SA: ["isolation", "strength"],
  ST: ["core", "strength"],
  SW: ["isolation", "strength"],
  SN: ["isolation", "strength"],
  SY: ["strength"],
  PJ: ["power", "plyometric"],
  PT: ["power"],
  PW: ["power", "olympic"],
  PB: ["hinge", "power"],
  CD: ["conditioning"],
};

// Normalize OEC equipment axis labels to the familiar equipment strings used in filters/UI.
const EQUIPMENT_LABEL_MAP: Record<string, string> = {
  "resistance band": "resistance band",
  "safety squat bar": "safety bar",
  "trap bar": "trap bar",
  "ez bar": "ez bar",
  "ez curl bar": "ez bar",
  "medicine ball": "medicine ball",
  "smith machine": "smith machine",
};

function normalizeEquipmentLabel(raw: string): string {
  const lower = raw.toLowerCase();
  return EQUIPMENT_LABEL_MAP[lower] ?? lower;
}

// Index OEC registry aliases by target code.
const aliasesByCode = new Map<string, string[]>();
for (const alias of oecRegistry.aliases ?? []) {
  const list = aliasesByCode.get(alias.code) ?? [];
  if (!list.includes(alias.alias)) list.push(alias.alias);
  aliasesByCode.set(alias.code, list);
}

const NON_MOVEMENT_BASES = new Set(
  oecRegistry.concepts
    .filter((c) => c.kind === "base" && (c.parents.includes("XX") || c.parents.includes("XU")))
    .map((c) => c.code),
);

// Build MovementDefinitions from OEC base concepts (all 789 movement bases).
const baseConcepts: Concept[] = oecRegistry.concepts.filter(
  (c) => c.kind === "base" && !NON_MOVEMENT_BASES.has(c.code),
);
const PRIORITY_BASES = new Map<string, number>([
  ["SQA1", 1], ["SHA1", 2], ["SHA2", 3], ["SHA3", 4], ["SLA2", 5], ["SPA1", 6],
  ["SVA1", 7], ["SRA1", 8], ["SUA1", 9], ["SUA2", 10], ["SFA1", 11], ["SXA1", 12],
  ["SXA2", 13], ["SSA1", 14], ["SSA4", 15], ["SDA1", 16], ["SPA2", 17],
]);

export const oecMovements: readonly MovementDefinition[] = baseConcepts
  .map((concept, idx) => ({
    id: concept.code,
    name: concept.label,
    aliases: aliasesByCode.get(concept.code) ?? [],
    sortOrder: PRIORITY_BASES.get(concept.code) ?? 100 + idx,
    allowedModifierCategories: [],
    allowedModifierIds: Object.entries(concept.allowed ?? {}).flatMap(([axis, vals]) =>
      vals.map((v) => `${axis}${v}`),
    ),
    maxIdentityModifiers: 8,
    displayTemplate: concept.label,
  }))
  .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

// Build MovementModifierDefinitions from OEC axes & values.
const modifierList: MovementModifierDefinition[] = [];
let modOrder = 1;
for (const axis of oecRegistry.axes) {
  const category: ModifierCategory = AXIS_CATEGORY[axis.axis] ?? "execution";
  for (const val of axis.values) {
    modifierList.push({
      id: `${axis.axis}${val.value}`,
      name: toTitleCase(val.label),
      aliases: [],
      category,
      exclusiveGroup: axis.cardinality === "single" ? axis.axis : undefined,
      identity: true,
      sortOrder: modOrder++,
    });
  }
}
export const oecModifiers: readonly MovementModifierDefinition[] = modifierList;

export const oecLegacyRedirects: ReadonlyMap<string, string> = new Map(
  Object.entries(metadata.legacyRedirects),
);

function formatDisplayLabel(raw: string): string {
  // OEC labels use sentence case; title-case them for consistent display across trAIner.
  return toTitleCase(raw);
}

function buildCatalogItem(code: string, registeredLabel?: string): ExerciseCatalogItem | undefined {
  const labelled = labelCode(code, oecRegistry);
  if (!labelled.ok) return undefined;

  const baseCode = labelled.base.code;
  const equipment = labelled.modifiers
    .filter((m) => m.axis === "EQ")
    .map((m) => normalizeEquipmentLabel(m.valueLabel));

  const patterns = new Set<string>();
  const tags = new Set<string>();
  for (const pat of labelled.patterns) {
    const mapped = PATTERN_TO_MOVEMENT[pat.code];
    if (mapped) {
      for (const p of mapped) patterns.add(p);
    }
    tags.add(pat.section.label.toLowerCase());
    tags.add(pat.label.toLowerCase());
  }

  const muscles = metadata.baseMuscles[baseCode] ?? { primary: [], secondary: [] };
  const name = registeredLabel
    ? formatDisplayLabel(registeredLabel)
    : labelled.modifiers.length > 0
      ? formatDisplayLabel(`${labelled.base.label} (${labelled.modifiers.map((m) => m.valueLabel).join(", ")})`)
      : formatDisplayLabel(labelled.base.label);

  return {
    id: code,
    name,
    aliases: aliasesByCode.get(code) ?? [],
    equipment,
    movementPatterns: [...patterns],
    muscles: { primary: [...muscles.primary], secondary: [...muscles.secondary] },
    tags: [...tags],
    movementId: baseCode,
    movementModifierIds: labelled.modifiers.map((m) => m.token),
  };
}

// Build the full OEC catalog from all registered expressions (excluding non-movement X* session/unspecified codes).
const registeredByCode = new Map<string, ExerciseCatalogItem>();
const dynamicCache = new Map<string, ExerciseCatalogItem>();
const entryByCode = new Map<string, OecEntry>();
const byNameKey = new Map<string, OecEntry>();
const byWords = new Map<string, OecEntry[]>();

const nameKey = (s: string) => s.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
const words = (s: string) =>
  nameKey(s)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

function addSpelling(key: string, entry: OecEntry) {
  if (!key) return;
  const list = byWords.get(key) ?? [];
  if (!list.includes(entry)) list.push(entry);
  byWords.set(key, list);
}

function makeEntry(code: string, item: ExerciseCatalogItem): OecEntry {
  const existing = entryByCode.get(code);
  if (existing) return existing;
  const parsed = parseCode(code);
  let precision: OecEntry["precision"] = "specified";
  if (parsed.ok && parsed.expression.kind === "base") {
    const concept = regIndex.concepts.get(parsed.expression.base);
    if (concept?.identifyingAxes?.length) {
      const presentAxes = new Set(parsed.expression.modifiers.map((m) => m.axis));
      if (concept.identifyingAxes.some((ax) => !presentAxes.has(ax))) {
        precision = "partial";
      }
    }
  }
  const entry: OecEntry = {
    id: code,
    preferredId: code,
    canonicalName: item.name,
    versionIds: [code],
    codes: [code],
    kind: "exercise",
    precision,
    aliases: item.aliases,
  };
  entryByCode.set(code, entry);
  return entry;
}

for (const expr of oecRegistry.expressions) {
  if (NON_MOVEMENT_BASES.has(expr.code.split(".")[0])) continue;
  const item = buildCatalogItem(expr.code, expr.label);
  if (!item) continue;
  registeredByCode.set(expr.code, item);
  const entry = makeEntry(expr.code, item);
  byNameKey.set(nameKey(item.name), entry);
  addSpelling(words(item.name), entry);
  for (const alias of item.aliases) {
    addSpelling(words(alias), entry);
  }
}

// Ensure every non-X base concept is also registered as a selectable catalog entry if not already in expressions.
for (const concept of baseConcepts) {
  if (registeredByCode.has(concept.code)) continue;
  const item = buildCatalogItem(concept.code, concept.label);
  if (!item) continue;
  registeredByCode.set(concept.code, item);
  const entry = makeEntry(concept.code, item);
  if (!byNameKey.has(nameKey(item.name))) byNameKey.set(nameKey(item.name), entry);
  addSpelling(words(item.name), entry);
}

export const oecCatalog: ExerciseCatalogItem[] = [...registeredByCode.values()];

/**
 * Resolves any registered OR valid dynamically composed OEC code into an ExerciseCatalogItem.
 */
export function oecCatalogItem(code: string): ExerciseCatalogItem | undefined {
  const trimmed = code.trim().toUpperCase();
  if (!trimmed) return undefined;
  const reg = registeredByCode.get(trimmed);
  if (reg) return reg;
  const cached = dynamicCache.get(trimmed);
  if (cached) return cached;

  const parsed = parseCode(trimmed);
  if (!parsed.ok || parsed.expression.kind !== "base") return undefined;
  const validated = validateExpression(parsed.expression, oecRegistry);
  if (!validated.valid || !validated.code) return undefined;
  const canonical = validated.code;
  const regCanonical = registeredByCode.get(canonical);
  if (regCanonical) return regCanonical;
  const cachedCanonical = dynamicCache.get(canonical);
  if (cachedCanonical) return cachedCanonical;

  const built = buildCatalogItem(canonical);
  if (!built) return undefined;
  dynamicCache.set(canonical, built);
  makeEntry(canonical, built);
  return built;
}

/** Runs OEC's browser-safe compositional free-text resolver. */
export function resolveOecText(name: string, notes?: string): Resolution {
  return resolvePrescription(notes ? { name, notes } : { name }, oecContext).reading;
}

export function oecForItem(item: ExerciseCatalogItem): OecEntry | undefined {
  const id = item.id;
  if (registeredByCode.get(id) === item || dynamicCache.get(id) === item) {
    return entryByCode.get(id) ?? makeEntry(id, item);
  }
  return undefined;
}

export function oecForId(id: string): OecEntry | undefined {
  const existing = entryByCode.get(id);
  if (existing) return existing;
  const item = oecCatalogItem(id);
  return item ? makeEntry(item.id, item) : undefined;
}

export function oecForName(name: string): readonly OecEntry[] {
  const exact = byNameKey.get(nameKey(name));
  return exact ? [exact] : byWords.get(words(name)) ?? [];
}

export function oecForCode(code: string): readonly OecEntry[] {
  const item = oecCatalogItem(code);
  if (!item) return [];
  return [makeEntry(item.id, item)];
}

/** Read codes before punctuation removal. Even an invalid code stays on this path. */
export function oecCodeInput(name: string): string | undefined {
  const value = name.trim();
  if (/^oec\s*:/i.test(value)) return value.replace(/^oec\s*:\s*/i, "");
  if (/^[a-z]{3}\d/i.test(value)) return value;
  return undefined;
}

/** A chooser selection replaces a bare code in both the occurrence and template. */
export function resolvedCodeLabel(name: string, versionId: string): string {
  const code = oecCodeInput(name);
  if (code === undefined) return name;
  return oecCatalogItem(versionId)?.name ?? name;
}

export function oecSearchMatches(item: ExerciseCatalogItem, query: string): boolean {
  const reading = oecForItem(item);
  if (!reading || !query.trim()) return false;
  const key = query.trim().toUpperCase();
  if (reading.codes.some((c) => c.startsWith(key))) return true;
  if (oecForName(query).some((entry) => entry.preferredId === reading.preferredId)) return true;
  const normQuery = normalizeExerciseName(query);
  return item.aliases.some((alias) => normalizeExerciseName(alias).includes(normQuery));
}

export type OecReference = typeof oecRelease & { code: string; versionId?: string };

export function readOecReference(value: unknown): OecReference | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const ref = value as Partial<OecReference>;
  if (
    ref.system !== oecRelease.system ||
    ref.registryRelease !== oecRelease.registryRelease ||
    (ref.mappingRelease !== undefined && ref.mappingRelease !== oecRelease.mappingRelease) ||
    typeof ref.code !== "string" ||
    !ref.code.trim() ||
    (ref.versionId !== undefined && (typeof ref.versionId !== "string" || !ref.versionId.trim()))
  ) {
    return undefined;
  }
  return { ...oecRelease, code: ref.code.trim().toUpperCase(), versionId: ref.versionId };
}

export function referenceForExercise(exercise: {
  name: string;
  canonicalExerciseId?: string;
}): OecReference | undefined {
  const entry = exercise.canonicalExerciseId ? oecForId(exercise.canonicalExerciseId) : undefined;
  if (!entry || entry.kind !== "exercise") return undefined;
  const owners = oecForName(exercise.name);
  if (owners.length) {
    if (!owners.some((owner) => owner.id === entry.id || owner.preferredId === entry.id)) return undefined;
  } else if (oecCodeInput(exercise.name) === undefined) {
    const reading = resolveOecText(exercise.name);
    if (reading.status !== "matched" || reading.target?.kind !== "exercise" || reading.target.exercise.code !== entry.id) {
      return undefined;
    }
  }
  return { ...oecRelease, code: entry.codes[0], versionId: entry.id };
}

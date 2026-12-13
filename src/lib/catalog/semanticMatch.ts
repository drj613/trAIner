import type { ExerciseCatalogItem } from "./exercises";
import { normalizeExerciseName } from "./normalize";
import { oecForItem, type OecEntry } from "./oec";
import type { DisambiguationRule } from "./registries";

const STOP_WORDS = new Set(["with", "using", "the"]);

const PHRASE_REPLACEMENTS: readonly [RegExp, string][] = [
  [/\bresistance bands?\b/g, "band"],
  [/\bbody weights?\b/g, "bodyweight"],
  [/\bsafety squat bars?\b/g, "safety bar"],
  [/\b(?:one|1) arms?\b/g, "single arm"],
  [/\b(?:one|1) legged\b/g, "single leg"],
  [/\b(?:one|1) legs?\b/g, "single leg"],
  [/\bsingle legged\b/g, "single leg"],
  [/\bpull ups?\b/g, "pullup"],
  [/\bpush ups?\b/g, "pushup"],
  [/\bchin ups?\b/g, "chinup"],
  [/\bsit ups?\b/g, "situp"],
  [/\bstep ups?\b/g, "stepup"],
  [/\bclose grip\b/g, "closegrip"],
  [/\bwide grip\b/g, "widegrip"],
  [/\bneutral grip\b/g, "neutralgrip"],
  [/\bconventional barbell deadlifts?\b/g, "barbell deadlift"],
];

const RELAXABLE_MODIFIERS: readonly {
  tokens: readonly string[];
  conflicts?: readonly string[];
}[] = [
  { tokens: ["paused"] },
  { tokens: ["pause"] },
  { tokens: ["tempo"] },
  { tokens: ["eccentric"] },
  { tokens: ["slow"] },
  { tokens: ["controlled"] },
  { tokens: ["strict"] },
  { tokens: ["standing"], conflicts: ["seated", "lying", "supine", "prone", "kneeling", "incline", "decline"] },
  { tokens: ["flat"], conflicts: ["incline", "decline", "standing", "seated"] },
  { tokens: ["lean", "away"], conflicts: ["seated", "lying", "incline", "decline", "bent"] },
  { tokens: ["leaning"], conflicts: ["seated", "lying", "incline", "decline", "bent"] },
  { tokens: ["pronated", "grip"], conflicts: ["supinated", "underhand", "neutral", "neutralgrip", "reverse"] },
  { tokens: ["pronated"], conflicts: ["supinated", "underhand", "neutral", "neutralgrip", "reverse"] },
];

const TOKEN_SYNONYMS: Record<string, string> = {
  db: "dumbbell",
  dumbbells: "dumbbell",
  bb: "barbell",
  barbells: "barbell",
  kb: "kettlebell",
  kettlebells: "kettlebell",
  bw: "bodyweight",
  ssb: "safety bar",
  banded: "band",
  bands: "band",
  cables: "cable",
  machines: "machine",
  plates: "plate",
  rings: "ring",
  handles: "handle",
  sleds: "sled",
  ropes: "rope",
  benches: "bench",
  bicep: "biceps",
  tricep: "triceps",
  glutes: "glute",
  delts: "delt",
  deltoid: "delt",
  deltoids: "delt",
  traps: "trap",
  lats: "lat",
  pecs: "pec",
  quads: "quad",
  calves: "calf",
  hamstrings: "hamstring",
  shoulders: "shoulder",
  hips: "hip",
  legs: "leg",
  arms: "arm",
  knees: "knee",
  wrists: "wrist",
  ankles: "ankle",
  farmers: "farmer",
  curls: "curl",
  raises: "raise",
  rows: "row",
  presses: "press",
  squats: "squat",
  deadlifts: "deadlift",
  lunges: "lunge",
  dips: "dip",
  extensions: "extension",
  flyes: "fly",
  flies: "fly",
  flys: "fly",
  shrugs: "shrug",
  pulldowns: "pulldown",
  pushdowns: "pushdown",
  crunches: "crunch",
  bridges: "bridge",
  thrusts: "thrust",
  walks: "walk",
  carries: "carry",
  holds: "hold",
  slides: "slide",
  rocks: "rock",
  swings: "swing",
  pulls: "pull",
  rotations: "rotation",
  abductions: "abduction",
  adductions: "adduction",
  kicks: "kick",
  drags: "drag",
  slams: "slam",
  jumps: "jump",
  taps: "tap",
  switches: "switch",
  kickbacks: "kickback",
  pullovers: "pullover",
  stretches: "stretch",
  planks: "plank",
  pullups: "pullup",
  pushups: "pushup",
  chinups: "chinup",
  situps: "situp",
  stepups: "stepup",
};

const ACRONYM_EXPANSIONS: Record<string, readonly string[]> = {
  rdl: ["romanian", "deadlift"],
  ohp: ["overhead", "press"],
};

function stripAcronymParens(value: string): string {
  return value.replace(/\(([A-Z]{2,6})\)/g, " ");
}

export function semanticTokens(value: string): string[] {
  let text = normalizeExerciseName(value);
  for (const [pattern, replacement] of PHRASE_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }
  const rawTokens = text.split(" ").filter(Boolean);
  const rawSet = new Set(rawTokens);
  const tokens = new Set<string>();
  for (const token of rawTokens) {
    if (STOP_WORDS.has(token)) continue;
    const expansion = ACRONYM_EXPANSIONS[token];
    if (expansion && !expansion.every((word) => rawSet.has(word))) {
      for (const word of expansion) tokens.add(word);
      continue;
    }
    const mapped = TOKEN_SYNONYMS[token] ?? token;
    for (const part of mapped.split(" ")) {
      if (part && !STOP_WORDS.has(part)) tokens.add(part);
    }
  }
  return [...tokens].sort();
}

export function semanticKey(value: string): string {
  return semanticTokens(value).join("|");
}

export function semanticSimilarity(left: string, right: string): number {
  const leftTokens = new Set(semanticTokens(left));
  const rightTokens = new Set(semanticTokens(right));
  if (leftTokens.size === 0 || rightTokens.size === 0) return 0;
  let intersection = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) intersection += 1;
  }
  const union = new Set([...leftTokens, ...rightTokens]).size;
  return union === 0 ? 0 : intersection / union;
}

type SemanticIndex = {
  exact: Map<string, ExerciseCatalogItem[]>;
  stripped: Map<string, ExerciseCatalogItem[]>;
  withEquipment: Map<string, ExerciseCatalogItem[]>;
};

const indexCache = new WeakMap<ReadonlyMap<string, ExerciseCatalogItem>, SemanticIndex>();
const disambiguationKeyCache = new WeakMap<ReadonlyMap<string, DisambiguationRule>, Set<string>>();

function addEntry(map: Map<string, ExerciseCatalogItem[]>, key: string, item: ExerciseCatalogItem) {
  if (!key) return;
  const list = map.get(key);
  if (!list) {
    map.set(key, [item]);
    return;
  }
  if (!list.includes(item)) list.push(item);
}

function getIndex(catalogById: ReadonlyMap<string, ExerciseCatalogItem>): SemanticIndex {
  const cached = indexCache.get(catalogById);
  if (cached) return cached;

  const exact = new Map<string, ExerciseCatalogItem[]>();
  const stripped = new Map<string, ExerciseCatalogItem[]>();
  const withEquipment = new Map<string, ExerciseCatalogItem[]>();

  for (const item of catalogById.values()) {
    const oec = oecForItem(item);
    const baseTokens = semanticTokens(item.name);
    const baseKey = baseTokens.join("|");
    addEntry(exact, baseKey, item);

    const strippedName = stripAcronymParens(item.name);
    if (strippedName !== item.name) {
      const strippedKey = semanticKey(strippedName);
      if (strippedKey && strippedKey !== baseKey) {
        addEntry(stripped, strippedKey, item);
      }
    }

    // For built-in OEC items, index only OEC-approved aliases so intentionally
    // lossy legacy aliases (such as "90 90 stretch") stay out of auto-matching.
    const aliases = oec ? oec.aliases : item.aliases;
    for (const alias of aliases) {
      addEntry(exact, semanticKey(alias), item);
    }

    if (item.equipment.length === 1) {
      const eqTokens = semanticTokens(item.equipment[0]);
      if (eqTokens.length) {
        const merged = [...new Set([...baseTokens, ...eqTokens])].sort().join("|");
        if (merged !== baseKey) {
          addEntry(withEquipment, merged, item);
        }
      }
    }
  }

  const built = { exact, stripped, withEquipment };
  indexCache.set(catalogById, built);
  return built;
}

function getUnderspecifiedKeys(disambiguations: ReadonlyMap<string, DisambiguationRule>): Set<string> {
  const cached = disambiguationKeyCache.get(disambiguations);
  if (cached) return cached;

  const keys = new Set<string>();
  for (const rule of disambiguations.values()) {
    if (rule.kind === "underspecified-name") {
      const key = semanticKey(rule.normalizedName);
      if (key) keys.add(key);
    }
  }
  disambiguationKeyCache.set(disambiguations, keys);
  return keys;
}

function resolveBucket(
  bucket: readonly ExerciseCatalogItem[] | undefined,
  catalogById: ReadonlyMap<string, ExerciseCatalogItem>,
): { item: ExerciseCatalogItem; oec?: OecEntry } | undefined {
  if (!bucket || bucket.length === 0) return undefined;

  const groupIds = new Set<string>();
  for (const item of bucket) {
    groupIds.add(oecForItem(item)?.preferredId ?? item.id);
  }
  if (groupIds.size !== 1) return undefined;

  if (bucket.length === 1) {
    const item = bucket[0];
    return { item, oec: oecForItem(item) };
  }

  const [preferredId] = groupIds;
  const preferred = catalogById.get(preferredId) ?? bucket[0];
  return { item: preferred, oec: oecForItem(preferred) };
}

function lookupExactTiers(
  key: string,
  index: SemanticIndex,
  catalogById: ReadonlyMap<string, ExerciseCatalogItem>,
): { item: ExerciseCatalogItem; oec?: OecEntry } | undefined {
  return (
    resolveBucket(index.exact.get(key), catalogById) ??
    resolveBucket(index.stripped.get(key), catalogById) ??
    resolveBucket(index.withEquipment.get(key), catalogById)
  );
}

/**
 * Deterministic, order-independent semantic match over the catalog and OEC
 * preferred groups. Resolves only when the canonicalized token multiset maps
 * unambiguously to a single catalog item or single OEC preferred group.
 */
export function semanticMatchExercise(
  preparedNormalizedName: string,
  catalogById: ReadonlyMap<string, ExerciseCatalogItem>,
  disambiguations: ReadonlyMap<string, DisambiguationRule>,
): { item: ExerciseCatalogItem; oec?: OecEntry } | undefined {
  const tokens = semanticTokens(preparedNormalizedName);
  const key = tokens.join("|");
  if (!key) return undefined;
  const underspecified = getUnderspecifiedKeys(disambiguations);
  if (underspecified.has(key)) return undefined;

  const index = getIndex(catalogById);
  const direct = lookupExactTiers(key, index, catalogById);
  if (direct) return direct;

  // Bare "Weighted Dip(s)" corresponds to OEC SDA1.LDAW ("weighted tricep dips").
  if (key === "dip|weighted") {
    const weightedDip = lookupExactTiers("dip|triceps|weighted", index, catalogById);
    if (weightedDip) return { item: weightedDip.item };
  }

  // Tier 3: relax non-equipment execution/posture modifiers when no dedicated
  // catalog variation exists. Keep `oec` unset so displayName preserves the
  // athlete's more specific variation wording (e.g. "Lean-Away ...", "Paused ...").
  const remaining = new Set(tokens);
  const conflictGuards = new Set<string>();
  let relaxed = false;
  for (const rule of RELAXABLE_MODIFIERS) {
    if (rule.tokens.every((token) => remaining.has(token))) {
      for (const token of rule.tokens) remaining.delete(token);
      for (const conflict of rule.conflicts ?? []) conflictGuards.add(conflict);
      relaxed = true;
    }
  }
  if (!relaxed || remaining.size < 2) return undefined;

  const relaxedKey = [...remaining].sort().join("|");
  if (underspecified.has(relaxedKey)) return undefined;

  const fallback = lookupExactTiers(relaxedKey, index, catalogById);
  if (!fallback) return undefined;

  if (conflictGuards.size > 0) {
    const targetTokens = new Set(semanticTokens(fallback.item.name));
    for (const conflict of conflictGuards) {
      if (targetTokens.has(conflict)) return undefined;
    }
  }
  return { item: fallback.item };
}

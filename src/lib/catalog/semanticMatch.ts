import type { ExerciseCatalogItem } from "./exercises";
import { normalizeExerciseName } from "./normalize";
import { oecForItem, type OecEntry } from "./oec";
import type { DisambiguationRule } from "./registries";

const STOP_WORDS = new Set(["with", "using", "the"]);

// Support furniture and generic placeholders are excluded from Tier 2 load-equipment
// augmentation so lifts like Bulgarian Split Squat (["dumbbell", "bench"]) still
// resolve "Dumbbell Bulgarian Split Squat" and "other" never pollutes the index.
const NON_LOAD_EQUIPMENT = new Set([
  "other",
  "bench",
  "incline bench",
  "decline bench",
  "rack",
  "box",
  "wall",
  "floor",
  "mat",
  "plyo box",
]);

const PHRASE_REPLACEMENTS: readonly [RegExp, string][] = [
  [/\bresistance bands?\b/g, "band"],
  [/\bbody weights?\b/g, "bodyweight"],
  [/\bsafety squat bars?\b/g, "safety bar"],
  [/\b(?:one|1) arms?\b/g, "single arm"],
  [/\b(?:one|1) legged\b/g, "single leg"],
  [/\b(?:one|1) legs?\b/g, "single leg"],
  [/\bsingle legged\b/g, "single leg"],
  [/\b(?:two|2) hand(?:ed)?\b/g, "two hand"],
  [/\b(?:two|2) arms?\b/g, "two arm"],
  [/\bhex bars?\b/g, "trap bar"],
  [/\bsz bars?\b/g, "ez bar"],
  [/\bstiff legg?ed\b/g, "stiff leg"],
  [/\bstraight legg?ed\b/g, "straight leg"],
  [/\b45 degrees?\b/g, "45"],
  [/\bmed(?:icine)? balls?\b/g, "medicine ball"],
  [/\bconcept\s*2\b/g, " "],
  [/\bski\s*ergs?\b/g, "ski ergometer"],
  [/\bpull ups?\b/g, "pullup"],
  [/\bpush ups?\b/g, "pushup"],
  [/\bchin ups?\b/g, "chinup"],
  [/\bsit ups?\b/g, "situp"],
  [/\bstep ups?\b/g, "stepup"],
  [/\bpull downs?\b/g, "pulldown"],
  [/\bpush downs?\b/g, "pushdown"],
  [/\bpull overs?\b/g, "pullover"],
  [/\bskull crushers?\b/g, "skullcrusher"],
  [/\bcross overs?\b/g, "crossover"],
  [/\bcross body\b/g, "crossbody"],
  [/\bhyper extensions?\b/g, "hyperextension"],
  [/\bover head\b/g, "overhead"],
  [/\bbenchpress\b/g, "bench press"],
  [/\bside lying\b/g, "sidelying"],
  [/\broll outs?\b/g, "rollout"],
  [/\bhammercurls?\b/g, "hammer curl"],
  [/\bsee saw\b/g, "seesaw"],
  [/\bface pulls?\b/g, "facepull"],
  [/\bjack kni(?:fe|ves)\b/g, "jackknife"],
  [/\bdead bugs?\b/g, "deadbug"],
  [/\bdead hangs?\b/g, "deadhang"],
  [/\bkick backs?\b/g, "kickback"],
  [/\bsledge hammers?\b/g, "sledgehammer"],
  [/\bstair masters?\b/g, "stairmaster"],
  [/\bstep mills?\b/g, "stepmill"],
  [/\bfall outs?\b/g, "fallout"],
  [/\bshin box\b/g, "shinbox"],
  [/\bclose grip\b/g, "closegrip"],
  [/\bwide grip\b/g, "widegrip"],
  [/\bneutral grip\b/g, "neutralgrip"],
  [/\b(?:reverse|supinated|underhand) grip\b/g, "supinated"],
  [/\bunderhand\b/g, "supinated"],
  [/\bconventional(?: barbell)? deadlifts?\b/g, "barbell deadlift"],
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
  {
    tokens: ["standing"],
    conflicts: [
      "seated", "lying", "supine", "prone", "kneeling", "incline", "decline",
      "floor", "situp", "crunch", "bench", "preacher", "ball", "bent", "sidelying",
    ],
  },
  {
    tokens: ["flat"],
    conflicts: ["incline", "decline", "standing", "seated", "kneeling", "half", "pulldown", "crunch", "pullup", "floor"],
  },
  { tokens: ["lean", "away"], conflicts: ["seated", "lying", "incline", "decline", "bent"] },
  { tokens: ["leaning"], conflicts: ["seated", "lying", "incline", "decline", "bent"] },
  {
    tokens: ["pronated", "grip"],
    conflicts: ["supinated", "underhand", "neutral", "neutralgrip", "reverse", "curl", "hammer", "chinup"],
  },
  {
    tokens: ["pronated"],
    conflicts: ["supinated", "underhand", "neutral", "neutralgrip", "reverse", "curl", "hammer", "chinup"],
  },
];

// Timed tempo/stretch phrases like "2-second eccentric" or "2-second stretch"
// that can be safely relaxed in Tier 3 when no dedicated catalog version exists.
const RELAXABLE_TIMED_PHRASE = /\b\d+\s+seconds?\s+(?:eccentric|stretch|hold)\b/g;

const TOKEN_SYNONYMS: Record<string, string> = {
  db: "dumbbell",
  dumbbells: "dumbbell",
  dumbell: "dumbbell",
  bb: "barbell",
  barbells: "barbell",
  kb: "kettlebell",
  kettlebells: "kettlebell",
  bw: "bodyweight",
  ssb: "safety bar",
  banded: "band",
  bands: "band",
  balls: "ball",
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
  palms: "palm",
  hands: "hand",
  obliques: "oblique",
  adductors: "adductor",
  flexors: "flexor",
  extensors: "extensor",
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
  walking: "walk",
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
  skullcrushers: "skullcrusher",
  crossovers: "crossover",
  hyperextensions: "hyperextension",
  burpees: "burpee",
  circles: "circle",
  rollouts: "rollout",
  facepulls: "facepull",
  deadbugs: "deadbug",
  deadhangs: "deadhang",
};

const ACRONYM_EXPANSIONS: Record<string, readonly string[]> = {
  rdl: ["romanian", "deadlift"],
  ohp: ["overhead", "press"],
  ghr: ["glute", "ham", "raise"],
};

// Exact canonical-key mappings for high-frequency everyday exercise names whose
// catalog entry uses different wording or a catalog typo. Matched only on exact
// semanticKey and resolved without OEC renaming so the athlete's wording stays intact.
const SEMANTIC_CANONICAL_ID_BY_KEY: Record<string, string> = {
  "dip|weighted": "weighted-tricep-dips",
  "broad|jump": "standing-long-jump",
  "cat|cow": "hands-and-knees-segmental-cat-cow",
  "rower": "rowing-machine",
  "rowing": "rowing-machine",
  "assault|bike": "assault-bike-sprint",
  "bike|echo": "assault-bike-sprint",
  "bike|fan": "assault-bike-sprint",
  "ab|rollout|wheel": "ab-wheel",
  "deck|fly|pec": "pec-deck",
  "bench|flat": "barbell-bench-press",
  "barbell|dead|row|stop": "pendlay-row",
  "block|pull": "rack-pull",
  "abduction|machine": "seated-hip-abduction",
  "incline|treadmill|walk": "walking-on-incline-treadmill",
  "shrimp|squat": "shrimp-squad",
  "dip|machine|triceps": "machine-dips",
  "delt|dumbbell|fly|rear": "dumbbell-rear-fly",
  "alternating|curl|dumbbell": "alternating-biceps-curls-with-dumbbell",
  "extension|leg|seated": "leg-extension",
  "chest|machine|press|seated": "machine-chest-press",
  "bar|front|safety|squat": "ssb-reverse-front-squat",
  "bar|pin|safety|squat": "ssb-anderson-squat",
  "calf|leg|press|raise": "calf-raise-leg-press-machine",
  "bar|lat|pulldown|v": "v-bar-pulldown",
  "bar|pushdown|triceps|v": "cable-triceps-pushdown-v-bar",
  "chest|row|supported": "chest-supported-dumbbell-row",
  "cable|curl|hammer": "hammer-curl-cable-with-rope",
  "arm|kettlebell|swing|two": "2-handed-kettlebell-swing",
  "bridge|floor|glute": "glute-bridge",
  "bar|bench|closegrip|ez|press": "close-grip-ez-bar-press",
  "bar|biceps|curl|ez": "ez-bar-curl",
  "45|leg|press": "sled-45-leg-press",
  "45|back|extension": "back-extension",
  "45|hyperextension": "hyperextension",
};

function stripAcronymParens(value: string): string {
  return value.replace(/\(([A-Z]{2,6})\)/g, " ");
}

function stripDiacritics(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}

export function semanticTokens(value: string): string[] {
  let text = normalizeExerciseName(stripDiacritics(value));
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
  leverAsMachine: Map<string, ExerciseCatalogItem[]>;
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
  const leverAsMachine = new Map<string, ExerciseCatalogItem[]>();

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

    // Augment with the exercise's single primary load equipment (ignoring
    // support furniture like "bench" or generic "other").
    const loadEquipment = item.equipment.filter((eq) => !NON_LOAD_EQUIPMENT.has(eq.toLowerCase()));
    if (loadEquipment.length === 1) {
      const eqTokens = semanticTokens(loadEquipment[0]);
      if (eqTokens.length) {
        const merged = [...new Set([...baseTokens, ...eqTokens])].sort().join("|");
        if (merged !== baseKey) {
          addEntry(withEquipment, merged, item);
        }
      }
    }

    // Upstream free-exercise-db names many plate-loaded/selectorized machines
    // "lever ..."; index a "machine ..." equivalent as a fallback tier.
    if (baseTokens.includes("lever")) {
      const machineKey = [...new Set(baseTokens.map((t) => (t === "lever" ? "machine" : t)))].sort().join("|");
      if (machineKey !== baseKey) {
        addEntry(leverAsMachine, machineKey, item);
      }
    }
  }

  const built = { exact, stripped, withEquipment, leverAsMachine };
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

type BucketOutcome =
  | { kind: "empty" }
  | { kind: "ambiguous" }
  | { kind: "matched"; item: ExerciseCatalogItem; oec?: OecEntry };

function resolveBucket(
  bucket: readonly ExerciseCatalogItem[] | undefined,
  catalogById: ReadonlyMap<string, ExerciseCatalogItem>,
): BucketOutcome {
  if (!bucket || bucket.length === 0) return { kind: "empty" };

  const groupIds = new Set<string>();
  for (const item of bucket) {
    groupIds.add(oecForItem(item)?.preferredId ?? item.id);
  }
  if (groupIds.size !== 1) return { kind: "ambiguous" };

  if (bucket.length === 1) {
    const item = bucket[0];
    return { kind: "matched", item, oec: oecForItem(item) };
  }

  const [preferredId] = groupIds;
  const preferred = catalogById.get(preferredId);
  // Prefer the OEC preferred record unless it has empty primary muscles while a
  // tied sibling in the bucket carries populated primary muscles.
  const winner =
    preferred && (preferred.muscles.primary.length > 0 || bucket.every((item) => item.muscles.primary.length === 0))
      ? preferred
      : bucket.find((item) => item.muscles.primary.length > 0) ?? preferred ?? bucket[0];
  return { kind: "matched", item: winner, oec: oecForItem(winner) };
}

function lookupExactTiers(
  key: string,
  index: SemanticIndex,
  catalogById: ReadonlyMap<string, ExerciseCatalogItem>,
): { item: ExerciseCatalogItem; oec?: OecEntry } | undefined {
  for (const tier of [index.exact, index.stripped, index.withEquipment, index.leverAsMachine]) {
    const outcome = resolveBucket(tier.get(key), catalogById);
    if (outcome.kind === "matched") return { item: outcome.item, oec: outcome.oec };
    // Never fall through a genuine collision into a looser tier (e.g. a
    // "barbell|squat" collision in exact must not fall through to withEquipment).
    if (outcome.kind === "ambiguous") return undefined;
  }
  return undefined;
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

  const mappedId = Object.hasOwn(SEMANTIC_CANONICAL_ID_BY_KEY, key)
    ? SEMANTIC_CANONICAL_ID_BY_KEY[key]
    : undefined;
  if (mappedId) {
    const mapped = catalogById.get(mappedId);
    if (mapped) return { item: mapped };
  }

  // Tier 3: relax non-equipment execution/posture modifiers (and timed
  // eccentric/stretch cues) when no dedicated catalog variation exists.
  // Keep `oec` unset so displayName preserves the athlete's descriptive wording.
  const withoutTimed = preparedNormalizedName.replace(RELAXABLE_TIMED_PHRASE, " ").trim();
  const baseTokens = withoutTimed !== preparedNormalizedName ? semanticTokens(withoutTimed) : tokens;
  const remaining = new Set(baseTokens);
  const conflictGuards = new Set<string>();
  let relaxed = withoutTimed !== preparedNormalizedName;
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
    const targetTokens = new Set([
      ...semanticTokens(fallback.item.name),
      ...fallback.item.equipment.flatMap((eq) => semanticTokens(eq)),
    ]);
    for (const conflict of conflictGuards) {
      if (targetTokens.has(conflict)) return undefined;
    }
  }
  return { item: fallback.item };
}

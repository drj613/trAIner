import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MappingBundle } from "../../src/lib/oec/core/mapping-types";
import type { RegistryBundle } from "../../src/lib/oec/core/types";

const checkout = process.argv[2];
if (!checkout) throw new Error("Usage: bun scripts/oec/sync.ts <OEC checkout>");

const distDir = join(checkout, "dist/trainer");
const outDir = "src/lib/oec";
mkdirSync(outDir, { recursive: true });

const readJson = <T>(file: string): T => JSON.parse(readFileSync(join(distDir, file), "utf8")) as T;

const manifest = readJson<{
  system: string;
  registryRelease: string;
  mappingRelease: string;
  registrySha256: string;
  mappingSha256: string;
}>("manifest.json");
const rawRegistry = readJson<RegistryBundle & { ledger?: unknown; semanticDiff?: unknown }>("registry.json");
const rawMapping = readJson<MappingBundle>("mapping.json");
const crosswalk = readJson<{
  records: {
    original: {
      id: string;
      name: string;
      muscles?: { primary?: string[]; secondary?: string[] };
    };
    reading: {
      status: string;
      target: { kind: "exercise"; exercise: { code: string } } | { kind: "choice" | "sequence"; components: { code: string }[] };
      sourceEntry: { activity: string };
    };
  }[];
}>("crosswalk.json");

assert.equal(rawRegistry.system, manifest.system);
assert.equal(rawRegistry.registryRelease, manifest.registryRelease);
assert.equal(rawMapping.mappingRelease, manifest.mappingRelease);

// Strip build-only audit metadata (ledger & semanticDiff) from the runtime registry.
const runtimeRegistry = {
  ...rawRegistry,
  ledger: [],
  semanticDiff: { previousRelease: "", added: [], removed: [], changed: [] },
};

// Strip legacy trAIner source catalogue from mapping so resolution is 100% pure OEC.
const runtimeMapping = {
  ...rawMapping,
  lexicalRules: {
    ...rawMapping.lexicalRules,
    catalogue: undefined,
  },
};

// Known canonicalizable muscle labels (must match src/lib/analysis/muscles.ts).
const VALID_MUSCLES = new Set([
  "chest", "upper chest", "pectorals", "lats", "back", "middle back", "mid back", "upper back",
  "traps", "rhomboids", "spinal erectors", "erectors", "back extensors", "lower back",
  "hip abductors", "hip adductors", "front delts", "shoulders", "side delts", "rear delts",
  "biceps", "brachialis", "triceps", "forearms", "wrists", "wrist flexors", "wrist extensors",
  "grip muscles", "hands", "quadriceps", "quads", "hamstrings", "glutes", "glute medius",
  "hips", "hip rotators", "calves", "soleus", "shins", "abdominals", "rectus abdominis",
  "lower abs", "abs", "core", "obliques", "hip flexors", "adductors", "groin", "inner thighs",
  "abductors", "rotator cuff", "scapular stabilizers", "shoulder stabilizers",
  "serratus anterior", "neck", "sternocleidomastoid", "neck stabilizers", "neck flexors",
]);

const normalizeLabel = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, " ");

const PATTERN_DEFAULT_MUSCLES: Record<string, { primary: string[]; secondary: string[] }> = {
  SQ: { primary: ["quads", "glutes"], secondary: ["hamstrings", "core"] },
  SH: { primary: ["glutes", "hamstrings"], secondary: ["lower back"] },
  SL: { primary: ["quads", "glutes"], secondary: ["hamstrings", "adductors"] },
  SP: { primary: ["chest"], secondary: ["triceps", "front delts"] },
  SV: { primary: ["front delts", "side delts"], secondary: ["triceps"] },
  SR: { primary: ["upper back", "lats"], secondary: ["biceps", "rear delts"] },
  SU: { primary: ["lats", "upper back"], secondary: ["biceps"] },
  SC: { primary: ["forearms", "core"], secondary: ["traps"] },
  SF: { primary: ["biceps"], secondary: ["forearms"] },
  SX: { primary: ["triceps"], secondary: [] },
  SS: { primary: ["side delts"], secondary: ["traps"] },
  SK: { primary: ["quads"], secondary: [] },
  SG: { primary: ["glutes"], secondary: ["abductors"] },
  SA: { primary: ["calves"], secondary: [] },
  ST: { primary: ["core"], secondary: [] },
  SW: { primary: ["forearms"], secondary: [] },
  SN: { primary: ["neck"], secondary: [] },
  SD: { primary: ["chest", "triceps"], secondary: ["front delts"] },
  SY: { primary: ["shoulders", "core"], secondary: ["forearms"] },
  PJ: { primary: ["quads", "glutes"], secondary: ["calves"] },
  PT: { primary: ["core", "shoulders"], secondary: ["chest", "triceps"] },
  PW: { primary: ["glutes", "quads"], secondary: ["hamstrings", "traps", "shoulders"] },
  PB: { primary: ["glutes", "hamstrings"], secondary: ["lower back", "core"] },
  CD: { primary: ["quads", "glutes"], secondary: ["calves", "core"] },
};

// Accumulate crosswalk muscle votes per 4-character OEC base.
const baseVotes = new Map<string, {
  recordsWithPrimary: number;
  primary: Map<string, number>;
  secondary: Map<string, number>;
}>();

const legacyRedirects: Record<string, string> = {};

for (const { original, reading } of crosswalk.records) {
  if (reading.status !== "matched") continue;
  const { target, sourceEntry } = reading;
  if (target.kind === "exercise" && sourceEntry.activity === "movement") {
    const code = target.exercise.code;
    legacyRedirects[original.id] = code;

    const base = code.split(".")[0];
    const prim = (original.muscles?.primary ?? []).map(normalizeLabel).filter((m) => VALID_MUSCLES.has(m));
    const sec = (original.muscles?.secondary ?? []).map(normalizeLabel).filter((m) => VALID_MUSCLES.has(m));
    if (prim.length > 0) {
      let stats = baseVotes.get(base);
      if (!stats) {
        stats = { recordsWithPrimary: 0, primary: new Map(), secondary: new Map() };
        baseVotes.set(base, stats);
      }
      stats.recordsWithPrimary += 1;
      for (const m of new Set(prim)) stats.primary.set(m, (stats.primary.get(m) ?? 0) + 1);
      for (const m of new Set(sec)) stats.secondary.set(m, (stats.secondary.get(m) ?? 0) + 1);
    }
  }
}

const baseMuscles: Record<string, { primary: string[]; secondary: string[] }> = {};

for (const concept of rawRegistry.concepts) {
  if (concept.kind !== "base") continue;
  const stats = baseVotes.get(concept.code);
  if (stats && stats.recordsWithPrimary > 0) {
    const sortedPrimary = [...stats.primary.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const threshold = Math.max(1, Math.ceil(stats.recordsWithPrimary * 0.4));
    let primary = sortedPrimary.filter(([, count]) => count >= threshold).map(([m]) => m);
    if (primary.length === 0) primary = [sortedPrimary[0][0]];
    const primarySet = new Set(primary);
    const secThreshold = Math.max(1, Math.ceil(stats.recordsWithPrimary * 0.35));
    const secondary = [...stats.secondary.entries()]
      .filter(([m, count]) => !primarySet.has(m) && count >= secThreshold)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([m]) => m);
    baseMuscles[concept.code] = { primary, secondary };
    continue;
  }
  const pattern = concept.parents[0];
  if (pattern && PATTERN_DEFAULT_MUSCLES[pattern]) {
    baseMuscles[concept.code] = PATTERN_DEFAULT_MUSCLES[pattern];
  }
}

// Sanity overrides for key bases where upstream free-exercise-db had noisy consensus.
const CURATED_BASE_MUSCLES: Record<string, { primary: string[]; secondary: string[] }> = {
  SHA1: { primary: ["glutes", "hamstrings", "lower back"], secondary: ["quads", "traps", "forearms"] },
  SHA2: { primary: ["glutes", "hamstrings"], secondary: ["lower back", "forearms"] },
  SHA3: { primary: ["glutes"], secondary: ["hamstrings"] },
  SQA1: { primary: ["quads", "glutes"], secondary: ["hamstrings", "core"] },
  SFA1: { primary: ["biceps"], secondary: ["forearms"] },
  SXA1: { primary: ["triceps"], secondary: [] },
  SXA2: { primary: ["triceps"], secondary: [] },
  SSA1: { primary: ["side delts"], secondary: ["front delts", "traps"] },
  SSA4: { primary: ["rear delts"], secondary: ["upper back"] },
  SVA1: { primary: ["front delts", "side delts"], secondary: ["triceps"] },
  SDA1: { primary: ["chest", "triceps"], secondary: ["front delts"] },
  SPA1: { primary: ["chest"], secondary: ["triceps", "front delts"] },
  SPA2: { primary: ["chest"], secondary: ["triceps", "front delts", "core"] },
  SUA1: { primary: ["lats", "upper back"], secondary: ["biceps", "forearms"] },
  SUA2: { primary: ["lats", "upper back"], secondary: ["biceps"] },
  SRA1: { primary: ["upper back", "lats"], secondary: ["biceps", "rear delts"] },
  SKA2: { primary: ["hamstrings"], secondary: ["calves"] },
  SKA1: { primary: ["quads"], secondary: [] },
  SGA1: { primary: ["glutes", "abductors"], secondary: [] },
};
Object.assign(baseMuscles, CURATED_BASE_MUSCLES);

const metadata = {
  manifest,
  baseMuscles,
  legacyRedirects,
};

writeFileSync(join(outDir, "registry.generated.json"), JSON.stringify(runtimeRegistry) + "\n");
writeFileSync(join(outDir, "mapping.generated.json"), JSON.stringify(runtimeMapping) + "\n");
writeFileSync(join(outDir, "metadata.generated.json"), JSON.stringify(metadata) + "\n");

console.log(
  `Synced OEC ${manifest.registryRelease} / ${manifest.mappingRelease}: ` +
  `${runtimeRegistry.concepts.filter((c) => c.kind === "base").length} bases, ` +
  `${runtimeRegistry.expressions.length} expressions, ` +
  `${Object.keys(baseMuscles).length} baseMuscles, ` +
  `${Object.keys(legacyRedirects).length} legacyRedirects.`,
);

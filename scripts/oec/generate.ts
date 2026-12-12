import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkDigest, checkOutput, outputFile, parseSource, release, sourceFile, type Row, type Source } from "./checks";

const checkout = process.argv[2];
if (!checkout) throw new Error("Usage: bun scripts/oec/generate.ts <OEC checkout>");
const source = parseSource(readFileSync(sourceFile));

// Read pinned bytes only. No application code executes from the external checkout.
function read<T>(file: string, sha256: string): T {
  const bytes = readFileSync(join(checkout, "dist/trainer", file));
  checkDigest(bytes, sha256, file);
  return JSON.parse(bytes.toString("utf8"));
}

type Target = { kind: "exercise" | "sequence" | "choice"; codes: string[]; activity: string };
type MappingRow = Source & Target & { preferredId?: string; autoAliases?: string[] };
type Group = Target & { name: string; aliases: string[]; versionIds: string[]; names: string[] };
type Ref = { system: string; registryRelease: string; code: string };
type RecordEntry = {
  original: Source;
  reading: {
    status: string; registered: boolean; canonicalName: string;
    sourceEntry: { source: string; id: string; activity: string };
    target: { kind: "exercise"; exercise: Ref } | { kind: "choice" | "sequence"; components: Ref[] };
    completeness: string; fidelity: string; uncertainty?: string;
  };
};

const manifest = read<typeof release & { registryParent: string }>(
  "manifest.json", "72e85e0130b1eb41c02c6246bf9fd592d6871fd4d5bea1b832b52556d782ef7f",
);
const registry = read<{
  system: string; registryRelease: string; semanticDiff: { previousRelease: string }; expressions: { code: string }[];
}>("registry.json", release.registrySha256);
const mapping = read<{
  mappingRelease: string; registryRelease: string; registrySha256: string;
  lexicalRules: { catalogue: { source: string; sourceSha256: string; entries: MappingRow[] } };
}>("mapping.json", release.mappingSha256);
const canonical = read<{ manifest: typeof manifest; entries: Group[] }>(
  "canonical.json", "7ec2c1a44bbd6453a0ddd1c74ad6eb1f2c3c0cb6116d395226acdcd32fa4a5d2",
);
const crosswalk = read<{ manifest: typeof manifest; records: RecordEntry[] }>(
  "crosswalk.json", "f42c0425ec2415dd1d34abe90d3379bbf6e93e79c12300276782109f8ad10a02",
);
assert.deepEqual(canonical.manifest, manifest);
assert.deepEqual(crosswalk.manifest, manifest);
for (const key of Object.keys(release) as (keyof typeof release)[]) assert.equal(manifest[key], release[key]);
assert.equal(registry.system, release.system);
assert.equal(registry.registryRelease, release.registryRelease);
assert.equal(registry.semanticDiff.previousRelease, "trainer-draft-1");
assert.equal(manifest.registryParent, "67e43f4189b0773463f744907ccabe031c1f273874574a440d2fd90fba6a917a");
assert.equal(mapping.registryRelease, registry.registryRelease);
assert.equal(mapping.registrySha256, release.registrySha256);
assert.equal(mapping.mappingRelease, release.mappingRelease);
const catalogue = mapping.lexicalRules.catalogue;
assert.equal(catalogue.source, "trainer:built-in");
assert.equal(catalogue.sourceSha256, release.sourceSha256);
assert.equal(catalogue.entries.length, source.length);
assert.equal(crosswalk.records.length, source.length);

const registered = new Set(registry.expressions.map(entry => entry.code));
const groups = new Map<string, Group>();
for (const group of canonical.entries) {
  assert(group.versionIds.length && group.names.length === group.versionIds.length);
  assert(group.names.includes(group.name));
  for (const id of group.versionIds) {
    assert(!groups.has(id), `Duplicate version ${id}`);
    groups.set(id, group);
  }
}
assert.equal(groups.size, source.length);
const rows: Record<string, Row> = Object.create(null);
for (const [i, item] of source.entries()) {
  const { id, name, aliases } = item;
  const group = groups.get(id);
  const entry = catalogue.entries[i];
  const { original, reading } = crosswalk.records[i];
  assert(group && group.names[group.versionIds.indexOf(id)] === name, `Missing group for ${id}`);
  assert.deepEqual(original, item);
  assert.equal(entry.id, id);
  assert.equal(entry.name, name);
  assert.deepEqual(entry.aliases, aliases);
  const preferred = group.versionIds[group.names.indexOf(group.name)];
  assert.equal(entry.preferredId ?? id, preferred);
  assert.equal(reading.canonicalName, group.name);
  assert.equal(reading.status, "matched");
  assert(reading.registered);
  assert.deepEqual(reading.sourceEntry, { source: catalogue.source, id, activity: entry.activity });
  assert.equal(entry.activity, group.activity);
  const { target } = reading;
  assert.equal(target.kind, group.kind);
  assert.equal(entry.kind, group.kind);
  const refs = target.kind === "exercise" ? [target.exercise] : target.components;
  for (const ref of refs) {
    assert.equal(ref.system, release.system);
    assert.equal(ref.registryRelease, release.registryRelease);
    assert(registered.has(ref.code));
  }
  assert.deepEqual(refs.map(ref => ref.code), group.codes);
  assert.deepEqual(entry.codes, group.codes);
  const expression = group.codes.join(group.kind === "choice" ? "|" : "+");
  const precision = group.activity !== "movement" ? group.activity
    : reading.uncertainty ? "uncertain"
    : reading.fidelity === "broader" ? "broader" : reading.completeness;
  // Only aliases approved both by this owner and by the final collision check.
  const indexes = aliases.flatMap((label, index) =>
    entry.autoAliases?.includes(label) && group.aliases.includes(label) ? [index] : []);
  rows[id] = [preferred === id ? "" : preferred, expression, precision, indexes];
}

// One source ID per line keeps future release diffs local. Do not copy names,
// descriptions, exercise metadata, private mappings or workout data.
const lines = Object.entries(release)
  .map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)},`);
const records = Object.entries(rows).map(([id, row]) => `    ${JSON.stringify(id)}: ${JSON.stringify(row)}`);
const bytes = Buffer.from(["{", ...lines, '  "rows": {', records.join(",\n"), "  }", "}", ""].join("\n"));
checkOutput(bytes, source);
writeFileSync(outputFile, bytes);

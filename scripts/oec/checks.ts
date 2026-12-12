import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { normalizeExerciseName } from "../../src/lib/catalog/normalize";

export const sourceFile = "src/lib/catalog/exercises.generated.json";
export const outputFile = "src/lib/catalog/oec.generated.json";

// Pin both halves of the OEC release. Re-running the exporter must never silently
// opt existing users into a new coding or a new source catalogue.
export const release = {
  system: "urn:uuid:8ddaa3cf-18c0-4b4c-bb0e-b914e5a4cc5c",
  registryRelease: "trainer-draft-2",
  mappingRelease: "trainer-private-2",
  sourceSha256: "f2a3127b887eb0616f92d18a6b1eae4a1e70b76242fefd58f86725a1689f6ab6",
  registrySha256: "5637a9c29427ccc953fe3cbabc7884633accd7cb6663c054f7d6479451de296d",
  mappingSha256: "9e56d0325d5171ceae805a4f5607f269df7fb91cad698ade1df5e5dab4899cb0",
};
export const outputSha256 = "67bc00a5344f910b5640e878ce9065e5256b1f9fa48279898d21feec0e5b9958";

export type Source = { id: string; name: string; aliases: string[] };
export type Row = [preferredId: string, expression: string, precision: string, approvedAliasIndexes: number[]];
export type Table = typeof release & { rows: Record<string, Row> };

export function checkDigest(bytes: Buffer, expected: string, file: string): void {
  const actual = createHash("sha256").update(bytes).digest("hex");
  assert.equal(actual, expected, `Unexpected ${file} digest (${actual}). Check the pinned OEC release and regenerate the table.`);
}

export function parseSource(bytes: Buffer): Source[] {
  checkDigest(bytes, release.sourceSha256, sourceFile);
  return JSON.parse(bytes.toString("utf8"));
}

const code = /^[A-HJ-NP-Z]{2}[A-HJ-NP-Z0-9]{2}(?:\.[A-HJ-NP-Z]{2}[A-HJ-NP-Z0-9]{2})*$/;
const levels = new Set(["specified", "partial", "broader", "uncertain", "session", "unspecified"]);

export function validateTable({ rows, ...metadata }: Table, source: Source[]): void {
  assert.deepEqual(metadata, release, "OEC release mismatch");
  assert.equal(source.length, 3510);
  assert.equal(new Set(source.map(item => item.id)).size, source.length);
  assert.equal(Object.keys(rows).length, source.length);
  const owners = new Map<string, Set<string>>();
  const approved = new Set<string>();
  let preferred = 0;
  for (const { id, name, aliases } of source) {
    assert(Object.hasOwn(rows, id), `Missing OEC row for ${id}`);
    const [parent, expression, precision, indexes] = rows[id];
    assert.equal(rows[id].length, 4);
    assert(levels.has(precision), `Invalid precision for ${id}`);
    assert(!expression.includes("+") || !expression.includes("|"), `Mixed OEC operators for ${id}`);
    assert(expression.split(/[+|]/).every(part => code.test(part)), `Invalid OEC expression for ${id}`);
    if (parent === "") preferred++;
    else {
      assert(Object.hasOwn(rows, parent) && rows[parent][0] === "", `Invalid preferred ID for ${id}`);
      assert.equal(expression, rows[parent][1], `Non-equivalent preferred target for ${id}`);
    }
    for (const label of [name, ...aliases]) {
      const key = normalizeExerciseName(label);
      if (!owners.has(key)) owners.set(key, new Set());
      owners.get(key)!.add(parent || id);
    }
    for (const i of indexes) {
      assert(Number.isInteger(i) && i >= 0 && i < aliases.length, `Alias index out of bounds for ${id}`);
      assert(!approved.has(aliases[i]), `Duplicate approved alias for ${id}`);
      approved.add(aliases[i]);
    }
  }
  for (const alias of approved) {
    const key = normalizeExerciseName(alias);
    assert(key && owners.get(key)?.size === 1, "Ambiguous automatic alias");
  }
  assert.equal(preferred, 2970);
  assert.equal(approved.size, 532);
}

export function checkOutput(bytes: Buffer, source: Source[]): void {
  checkDigest(bytes, outputSha256, outputFile);
  validateTable(JSON.parse(bytes.toString("utf8")), source);
}

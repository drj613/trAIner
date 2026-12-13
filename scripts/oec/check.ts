import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCode } from "../../src/lib/oec/core/parse";
import { validateExpression } from "../../src/lib/oec/core/validate";
import type { RegistryBundle } from "../../src/lib/oec/core/types";
import type { MappingBundle } from "../../src/lib/oec/core/mapping-types";

const registry = JSON.parse(readFileSync("src/lib/oec/registry.generated.json", "utf8")) as RegistryBundle;
const mapping = JSON.parse(readFileSync("src/lib/oec/mapping.generated.json", "utf8")) as MappingBundle;
const metadata = JSON.parse(readFileSync("src/lib/oec/metadata.generated.json", "utf8")) as {
  manifest: { system: string; registryRelease: string; mappingRelease: string };
  baseMuscles: Record<string, { primary: string[]; secondary: string[] }>;
  legacyRedirects: Record<string, string>;
};

assert.equal(registry.system, metadata.manifest.system);
assert.equal(registry.registryRelease, metadata.manifest.registryRelease);
assert.equal(mapping.registryRelease, metadata.manifest.registryRelease);
assert.equal(mapping.mappingRelease, metadata.manifest.mappingRelease);
assert.equal(mapping.lexicalRules.catalogue, undefined, "Legacy source catalogue must be stripped from runtime mapping.");
assert(registry.concepts.length >= 700, "Expected OEC base concepts");
assert(registry.expressions.length >= 3000, "Expected OEC registered expressions");
assert(Object.keys(metadata.baseMuscles).length >= 500, "Expected OEC base muscle metadata");
assert(Object.keys(metadata.legacyRedirects).length >= 3000, "Expected legacy trAIner ID redirects");

for (const expr of registry.expressions) {
  const parsed = parseCode(expr.code);
  assert(parsed.ok, `Unparseable OEC expression ${expr.code}`);
  const res = validateExpression(parsed.expression, registry);
  assert(res.valid, `Invalid registered OEC expression ${expr.code}`);
}

console.log(
  `OEC catalog OK: ${registry.expressions.length} expressions, ` +
  `${Object.keys(metadata.baseMuscles).length} base muscle profiles, ` +
  `${Object.keys(metadata.legacyRedirects).length} legacy redirects.`,
);

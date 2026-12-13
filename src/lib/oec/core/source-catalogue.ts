import type { SourceCatalogue, SourceReading } from "./mapping-types";
import { modifierFromToken, parseCode } from "./parse";
import type { ReleaseContext } from "./context";
import { normalizeText } from "./text";
import type { ComponentCompleteness, OecReference, Resolution } from "./types";
import { validateExpression } from "./validate";

// Punctuation can distinguish catalogue entries. Only use more permissive
// normalization when it identifies exactly one primary name.
export const sourceNameKey = (text: string) => text.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();

function buildIndex(catalogue: SourceCatalogue) {
	const ids = new Map<string, SourceReading>();
	const names = new Map<string, SourceReading>();
	const loose = new Map<string, SourceReading | null>();
	const search = new Map<string, Set<SourceReading>>();
	for (const row of catalogue.entries) {
		ids.set(row.id, row);
		names.set(sourceNameKey(row.name), row);
		const key = normalizeText(row.name);
		if (key) loose.set(key, loose.has(key) ? null : row);
		for (const label of [row.name, ...row.aliases]) {
			const term = normalizeText(label);
			if (!term) continue;
			if (!search.has(term)) search.set(term, new Set());
			search.get(term)!.add(row);
		}
	}
	const automatic = new Map<string, SourceReading>();
	const targets = new Map<string, SourceReading | null>();
	for (const [key, owner] of loose) {
		if (owner !== null) continue;
		const roots = new Set([...search.get(key)!].map(o => o.preferredId ?? o.id));
		if (roots.size === 1) automatic.set(key, ids.get([...roots][0]!)!);
	}
	for (const row of catalogue.entries) {
		const preferred = row.preferredId ?? row.id;
		for (const alias of row.autoAliases ?? []) {
			const key = normalizeText(alias);
			if (loose.has(key)) continue;
			const owners = search.get(key)!;
			if ([...owners].every(o => (o.preferredId ?? o.id) === preferred)) automatic.set(key, ids.get(preferred)!);
		}
		if (!row.preferredId && row.kind === "exercise" && row.activity === "movement") {
			const code = row.codes[0]!;
			targets.set(code, targets.has(code) || row.leftOut || row.uncertainty || row.outsideCode ? null : row);
		}
	}
	return { ids, names, loose, search, automatic, targets };
}

const indexes = new WeakMap<SourceCatalogue, ReturnType<typeof buildIndex>>();
function index(catalogue: SourceCatalogue) {
	let result = indexes.get(catalogue);
	if (!result) indexes.set(catalogue, result = buildIndex(catalogue));
	return result;
}

/** Search returns every owner. An alias must not redirect logs or override an explicit name. */
export function sourceIdsForName(text: string, ctx: ReleaseContext): string[] {
	const catalogue = ctx.mapping.lexicalRules.catalogue;
	if (!catalogue) return [];
	return Array.from(index(catalogue).search.get(normalizeText(text)) ?? [], (r) => r.id);
}

/** One display row per approved group, with every version preserved for a separate setup choice. */
export function canonicalCatalogue(ctx: ReleaseContext) {
	const catalogue = ctx.mapping.lexicalRules.catalogue;
	if (!catalogue) return [];
	const { ids, automatic } = index(catalogue);
	const groups = new Map<string, { name: string; kind: SourceReading["kind"]; codes: string[];
		activity: SourceReading["activity"]; versionIds: string[]; names: string[]; aliases: string[] }>();
	for (const row of catalogue.entries) {
		const id = row.preferredId ?? row.id;
		const root = ids.get(id)!;
		if (!groups.has(id)) groups.set(id, { name: root.name, kind: root.kind, codes: root.codes.slice(),
			activity: root.activity, versionIds: [], names: [], aliases: [] });
		const group = groups.get(id)!;
		group.versionIds.push(row.id);
		group.names.push(row.name);
		for (const alias of row.autoAliases ?? []) {
			if (automatic.get(normalizeText(alias)) === root && !group.aliases.includes(alias)) group.aliases.push(alias);
		}
	}
	return [...groups.values()].sort((a,b) => a.name.localeCompare(b.name, "en"));
}

/** Composed text may use a unique equivalent name, never a near neighbour with omitted facts. */
export function nameForExpression(ctx: ReleaseContext, code: string) {
	const catalogue = ctx.mapping.lexicalRules.catalogue;
	return catalogue && index(catalogue).targets.get(code)?.name;
}

export function resolveSourceId(source: string, id: string, ctx: ReleaseContext): Resolution {
	const catalogue = ctx.mapping.lexicalRules.catalogue;
	const row = catalogue?.source === source ? index(catalogue).ids.get(id) : undefined;
	return row ? read(row, ctx, new Map()) : { status: "unmatched", suggestions: [] };
}

export function resolveSourceName(text: string, ctx: ReleaseContext, supplied: ReadonlyMap<string, string>): Resolution | undefined {
	const catalogue = ctx.mapping.lexicalRules.catalogue;
	if (!catalogue) return;
	const lookup = index(catalogue);
	const key = normalizeText(text);
	const row = lookup.names.get(sourceNameKey(text)) ?? lookup.loose.get(key);
	if (row) return read(row, ctx, supplied);
	const alias = lookup.automatic.get(key);
	if (alias) return read(alias, ctx, supplied, key);
}

function read(row: SourceReading, ctx: ReleaseContext, supplied: ReadonlyMap<string, string>, alias?: string): Resolution {
	if (row.kind !== "exercise" && supplied.size) {
		return { status: "invalid", issues: [{ code: "ambiguous-input", message: "Specify which component the attributes describe." }] };
	}
	const { registryRelease, system } = ctx.registry;
	const refs: OecReference[] = [];
	const parts: ComponentCompleteness[] = [];
	let registered = true;
	for (const code of row.codes) {
		const parsed = parseCode(code);
		if (!parsed.ok || parsed.expression.kind !== "base") throw new Error("Invalid catalogue expression " + code);
		const expression = parsed.expression;
		for (const token of supplied.keys()) {
			if (!expression.modifiers.some((m) => m.axis + m.value === token)) expression.modifiers.push(modifierFromToken(token));
		}
		const v = validateExpression(expression, ctx.registry);
		if (!v.valid) return { status: "invalid", issues: v.issues };
		refs.push({ system, registryRelease, code: v.code, expression: v.expression });
		parts.push({ completeness: v.completeness, missingIdentifyingAxes: v.missingIdentifyingAxes });
		registered &&= v.registered;
	}
	const broader = row.leftOut ?? row.uncertainty;
	const catalogue = ctx.mapping.lexicalRules.catalogue!;
	const preferred = row.preferredId ? index(catalogue).ids.get(row.preferredId)! : row;
	const same = refs.every((ref, i) => ref.code === row.codes[i]);
	return {
		status: "matched", registered,
		...(same && { canonicalName: preferred.name }),
		...(!alias && same && { sourceEntry: { source: catalogue.source, id: row.id, activity: row.activity } }),
		target: row.kind === "exercise" ? { kind: "exercise", exercise: refs[0]! } : { kind: row.kind, components: refs },
		...(row.kind !== "exercise" ? { components: parts } : {}),
		completeness: parts.every((p) => p.completeness === "specified") ? "specified" : "partial",
		missingIdentifyingAxes: [...new Set(parts.flatMap((p) => p.missingIdentifyingAxes))].sort(),
		fidelity: broader ? "broader" : "equivalent",
		...(broader ? { leftOut: [broader] } : {}),
		...(row.outsideCode ? { outsideCode: [row.outsideCode] } : {}),
		...(row.uncertainty ? { uncertainty: row.uncertainty } : {}),
		evidence: [
			{ kind: "alias", ref: alias ?? row.id, note: catalogue.source },
			...Array.from(supplied, ([token, ref]) => ({ kind: "lexical-rule" as const, ref, note: token })),
		],
	};
}

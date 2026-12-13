import { labelCode, type ConceptLabel, type LabelledModifier, type PatternLabel } from "./code-labels";
import { indexRegistry } from "./registry";
import { normalizeText } from "./text";
import type { Concept, Registry } from "./types";

/** One registered expression, joined to its section, pattern parents, base and labelled axis values. */
export interface CatalogueEntry {
	code: string;
	label: string;
	commonName?: string;
	base: ConceptLabel & Pick<Concept, "tier" | "entails">;
	/** Every pattern parent of the base, each with its own section. */
	patterns: PatternLabel[];
	modifiers: LabelledModifier[];
}

export interface CountedLabel extends ConceptLabel {
	count: number;
}

export interface CatalogueFacets {
	/** Every section in the release, in registry order, including those with a count of 0. */
	sections: CountedLabel[];
	/** Every pattern, in registry order, each with its section. */
	patterns: (CountedLabel & { section: ConceptLabel })[];
	/** Every Equipment (EQ) value, including equipment entailed by the base. */
	equipment: { token: string; label: string; count: number }[];
	/** Expressions with no stated or entailed equipment. */
	noEquipment: number;
}

export const EQUIPMENT_AXIS = "EQ";
/** The `equipment` filter value for expressions with no stated or entailed equipment. */
export const NO_EQUIPMENT = "none";
const cache = new WeakMap<Registry, CatalogueEntry[]>();

function equipmentOf(entry: CatalogueEntry): string | undefined {
	return entry.modifiers.find((m) => m.axis === EQUIPMENT_AXIS)?.token
		?? entry.base.entails?.find((t) => t.startsWith(EQUIPMENT_AXIS));
}

/** All registered expressions, in registry order, labelled. Codes labelCode cannot join are left out. */
export function catalogueEntries(registry: Registry): CatalogueEntry[] {
	const hit = cache.get(registry);
	if (hit) return hit;
	const entries: CatalogueEntry[] = [];
	const index = indexRegistry(registry);
	for (const e of registry.expressions) {
		const labelled = labelCode(e.code, registry);
		if (!labelled.ok) continue;
		const { tier, entails } = index.concepts.get(labelled.base.code)!;
		entries.push({
			code: e.code,
			label: e.label,
			...(e.commonName ? { commonName: e.commonName } : {}),
			base: { ...labelled.base, ...(tier ? { tier } : {}), ...(entails ? { entails } : {}) },
			patterns: labelled.patterns,
			modifiers: labelled.modifiers,
		});
	}
	cache.set(registry, entries);
	return entries;
}

/** Counts over the entries given, against the release's full lists of sections, patterns and equipment. */
export function catalogueFacets(registry: Registry, entries: readonly CatalogueEntry[]): CatalogueFacets {
	const index = indexRegistry(registry);
	const sectionCounts = new Map<string, number>();
	const patternCounts = new Map<string, number>();
	const equipmentCounts = new Map<string, number>();
	let noEquipment = 0;
	for (const e of entries) {
		for (const s of new Set(e.patterns.map((p) => p.section.code))) sectionCounts.set(s, (sectionCounts.get(s) ?? 0) + 1);
		for (const p of e.patterns) patternCounts.set(p.code, (patternCounts.get(p.code) ?? 0) + 1);
		const equipment = equipmentOf(e);
		if (equipment) equipmentCounts.set(equipment, (equipmentCounts.get(equipment) ?? 0) + 1);
		else noEquipment++;
	}
	const concepts = registry.concepts;
	return {
		sections: concepts.filter((c) => c.kind === "section").map((c) => ({ code: c.code, label: c.label, count: sectionCounts.get(c.code) ?? 0 })),
		patterns: concepts
			.filter((c) => c.kind === "pattern")
			.flatMap((c) => {
				const section = c.parents[0] ? index.concepts.get(c.parents[0]) : undefined;
				return section ? [{ code: c.code, label: c.label, section: { code: section.code, label: section.label }, count: patternCounts.get(c.code) ?? 0 }] : [];
			}),
		equipment: (index.axes.get(EQUIPMENT_AXIS)?.axis.values ?? []).map((v) => ({
			token: EQUIPMENT_AXIS + v.value,
			label: v.label,
			count: equipmentCounts.get(EQUIPMENT_AXIS + v.value) ?? 0,
		})),
		noEquipment,
	};
}

/** Each filter is optional. Different filters combine with AND; the values inside a list combine with OR. */
export interface CatalogueFilters {
	/** Free text. Every word must appear in the code, label, common name or base label, after normalizeText. */
	q?: string;
	/** Section codes. Matches an expression with a pattern parent in any of them. */
	sections?: readonly string[];
	/** Pattern codes. Matches an expression under any of them. */
	patterns?: readonly string[];
	/** Equipment tokens such as "EQBB", or NO_EQUIPMENT for expressions with no EQ value. */
	equipment?: readonly string[];
}

/** The entries that pass every filter given, in their original order. Values are not checked against a registry. */
export function filterCatalogue(entries: readonly CatalogueEntry[], filters: CatalogueFilters): CatalogueEntry[] {
	const words = normalizeText(filters.q ?? "").split(" ").filter(Boolean);
	const sections = filters.sections ? new Set(filters.sections) : null;
	const patterns = filters.patterns ? new Set(filters.patterns) : null;
	const equipment = filters.equipment ? new Set(filters.equipment) : null;
	return entries.filter((e) => {
		if (sections && !e.patterns.some((p) => sections.has(p.section.code))) return false;
		if (patterns && !e.patterns.some((p) => patterns.has(p.code))) return false;
		if (equipment && !equipment.has(equipmentOf(e) ?? NO_EQUIPMENT)) return false;
		if (words.length === 0) return true;
		const haystack = normalizeText([e.code, e.label, e.commonName ?? "", e.base.label].join(" "));
		return words.every((w) => haystack.includes(w));
	});
}

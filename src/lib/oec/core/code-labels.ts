import { parseCode } from "./parse";
import { indexRegistry } from "./registry";
import type { Issue, Registry } from "./types";

export interface ConceptLabel {
	code: string;
	label: string;
}

export interface PatternLabel extends ConceptLabel {
	/** The section this pattern sits under. Patterns of one base can sit in different sections. */
	section: ConceptLabel;
}

export interface LabelledModifier {
	/** Two-letter axis plus two-character value, such as "EQBB". */
	token: string;
	axis: string;
	axisLabel: string;
	value: string;
	valueLabel: string;
}

export interface LabelledCode {
	code: string;
	base: ConceptLabel;
	/** Every pattern the base sits under, in the registry's order, each with its own section. Wall ball (PTA7) has PT under P and SQ under S. */
	patterns: PatternLabel[];
	/** In code order. */
	modifiers: LabelledModifier[];
}

export type LabelCodeResult = ({ ok: true } & LabelledCode) | { ok: false; issues: Issue[] };

/**
 * Joins a base code to its section, base, pattern parents and labelled modifiers from the registry.
 * Parse failures come back as parseCode reports them; so do codes the registry does not know.
 * Grouping codes are not labelled. Never throws.
 */
export function labelCode(code: string, registry: Registry): LabelCodeResult {
	const parsed = parseCode(code);
	if (!parsed.ok) return parsed;
	const expression = parsed.expression;
	if (expression.kind === "grouping") return fail("kind-mismatch", `${code} is a grouping code, not a base.`, [code]);

	const index = indexRegistry(registry);
	const base = index.concepts.get(expression.base);
	if (!base) return fail("unknown-concept", `${expression.base} is not in release ${registry.registryRelease}.`, [expression.base]);
	if (base.kind !== "base") return fail("kind-mismatch", `${expression.base} is not a base.`, [expression.base]);

	const patterns: PatternLabel[] = [];
	for (const parent of base.parents) {
		const pattern = index.concepts.get(parent);
		const section = pattern?.parents[0] ? index.concepts.get(pattern.parents[0]) : undefined;
		if (!pattern || !section) continue;
		patterns.push({
			code: pattern.code,
			label: pattern.label,
			section: { code: section.code, label: section.label },
		});
	}
	if (patterns.length === 0) return fail("unknown-concept", `${base.code} has no pattern and section in release ${registry.registryRelease}.`, [base.code]);

	const modifiers: LabelledModifier[] = [];
	for (const m of expression.modifiers) {
		const token = m.axis + m.value;
		const axis = index.axes.get(m.axis)?.axis;
		if (!axis) return fail("unknown-axis", `Axis ${m.axis} is not in release ${registry.registryRelease}.`, [token]);
		const value = index.values.get(token)?.value;
		if (!value) return fail("unknown-value", `${token} is not a value in release ${registry.registryRelease}.`, [token]);
		modifiers.push({ token, axis: m.axis, axisLabel: axis.name, value: m.value, valueLabel: value.label });
	}

	return {
		ok: true,
		code,
		base: { code: base.code, label: base.label },
		patterns,
		modifiers,
	};
}

function fail(code: Issue["code"], message: string, subjects: string[]): LabelCodeResult {
	return { ok: false, issues: [{ code, message, subjects }] };
}

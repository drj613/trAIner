import { AXIS, axisOf, formatExpression, parseCode, VALUE } from "./parse";
import { indexRegistry, ruleApplies, rulesFor, type RegistryIndex } from "./registry";
import type { Completeness, Expression, Issue, Modifier, Registry, TargetInput, ValidationResult } from "./types";

export function validateExpression(expression: Expression, registry: Registry): ValidationResult {
	const index = indexRegistry(registry);
	const issues: Issue[] = [];

	if (expression.kind === "grouping") {
		const concept = index.concepts.get(expression.grouping);
		if (!concept) return invalid("unknown-concept", `${expression.grouping} is not in release ${registry.registryRelease}.`, [expression.grouping]);
		if (concept.kind === "base") return invalid("kind-mismatch", `${expression.grouping} is a base, not a grouping concept.`, [expression.grouping]);
		// A grouping code is registered when its concept is active. The flat export lists base expressions only.
		return {
			valid: true,
			registered: concept.status !== "retired",
			retired: concept.status === "retired",
			canonical: true,
			code: expression.grouping,
			expression,
			completeness: "partial",
			missingIdentifyingAxes: [],
		};
	}

	const base = index.concepts.get(expression.base);
	if (!base) return invalid("unknown-concept", `${expression.base} is not in release ${registry.registryRelease}.`, [expression.base]);
	if (base.kind !== "base") return invalid("kind-mismatch", `${expression.base} is not a base.`, [expression.base]);

	const entailed = new Set(base.entails);
	const seen = new Set<string>();
	for (const { axis, value } of expression.modifiers) {
		const token = axis + value;
		if (!AXIS.test(axis) || !VALUE.test(value)) {
			issues.push({ code: "malformed", message: "A modifier needs a two-letter axis and a two-character value.", subjects: [token] });
			continue;
		}
		if (seen.has(token)) {
			issues.push({ code: "duplicate-token", message: `${token} appears more than once.`, subjects: [token] });
			continue;
		}
		seen.add(token);
		const axisEntry = index.axes.get(axis);
		if (!axisEntry) {
			issues.push({ code: "unknown-axis", message: `Axis ${axis} does not exist.`, subjects: [token] });
			continue;
		}
		if (!index.values.has(token)) {
			issues.push({ code: "unknown-value", message: `${token} is not a value on axis ${axis} (${axisEntry.axis.name}).`, subjects: [token] });
			continue;
		}
		if (!entailed.has(token) && !(base.allowed?.[axis] ?? []).includes(value)) {
			issues.push({ code: "value-not-allowed", message: `${base.code} (${base.label}) does not allow ${token}.`, subjects: [base.code, token] });
		}
	}

	// An explicitly repeated fact is invalid. Stating a base fact once is valid,
	// and the fact participates in cardinality and pair rules even when omitted.
	for (const token of entailed) seen.add(token);
	const perAxis = new Map<string, string[]>();
	for (const token of seen) {
		const axis = axisOf(token);
		perAxis.set(axis, [...(perAxis.get(axis) ?? []), token]);
	}
	for (const [axis, list] of perAxis) {
		if (index.axes.get(axis)?.axis.cardinality === "single" && list.length > 1) {
			issues.push({ code: "axis-cardinality", message: `Axis ${axis} takes one value, got ${list.join(", ")}.`, subjects: list });
		}
	}

	const present = [...seen];
	const rules = rulesFor(index, base);
	if (issues.length === 0) {
		for (const rule of rules) {
			for (const trigger of ruleApplies(rule.when, present)) {
				if ("requires" in rule && !seen.has(rule.requires)) {
					issues.push({ code: "requires", message: `${trigger} requires ${rule.requires}.`, subjects: [trigger, rule.requires] });
				}
				if ("excludes" in rule) {
					for (const ex of rule.excludes) {
						if (seen.has(ex)) issues.push({ code: "excludes", message: `${trigger} cannot appear with ${ex}.`, subjects: [trigger, ex] });
					}
				}
			}
		}
	}

	if (issues.length > 0) return { valid: false, issues: dedupe(issues) };

	const sorted = sortModifiers(index, expression.modifiers.filter((m) => !entailed.has(m.axis + m.value)));
	const canonicalExpression: Expression = { kind: "base", base: base.code, modifiers: sorted };
	const code = formatExpression(canonicalExpression);
	// An identifying axis is missing only if some allowed value could still be stated.
	// If every value on it is excluded by what is already stated, nothing is unknown there.
	const couldAdd = (token: string) =>
		!rules.some((r) => "excludes" in r && ((ruleApplies(r.when, [token]).length > 0 && r.excludes.some((x) => seen.has(x))) || (ruleApplies(r.when, present).length > 0 && r.excludes.includes(token))));
	const missing = (base.identifyingAxes ?? []).filter((a) => !perAxis.has(a) && (base.allowed?.[a] ?? []).some((v) => couldAdd(a + v)));
	const completeness: Completeness = missing.length === 0 ? "specified" : "partial";
	return {
		valid: true,
		registered: index.registered.has(code),
		retired: base.status === "retired",
		canonical: code === formatExpression(expression),
		code,
		expression: canonicalExpression,
		completeness,
		missingIdentifyingAxes: missing,
	};
}

/**
 * Checks an exercise, sequence or explicit choice. All components must be valid,
 * registered and canonical. Alternatives must be distinct.
 */
export function validateTarget(target: TargetInput, registry: Registry): Issue[] {
	const refs = target.kind === "exercise" ? [target.exercise] : target.components;
	const issues: Issue[] = [];
	if (target.kind === "sequence" && refs.length < 2) {
		issues.push({ code: "malformed", message: "A sequence needs at least two components, in order." });
	}
	if (target.kind === "choice" && (refs.length < 2 || new Set(refs.map((r) => r.code)).size !== refs.length)) {
		issues.push({ code: "malformed", message: "A choice needs at least two distinct alternatives." });
	}
	for (const ref of refs) {
		if (ref.system !== registry.system) {
			issues.push({ code: "release-mismatch", message: `${ref.code} names system ${ref.system}, not ${registry.system}.`, subjects: [ref.code] });
			continue;
		}
		if (ref.registryRelease !== registry.registryRelease) {
			issues.push({ code: "release-mismatch", message: `${ref.code} names release ${ref.registryRelease}, not ${registry.registryRelease}.`, subjects: [ref.code] });
			continue;
		}
		const parsed = parseCode(ref.code);
		if (!parsed.ok) {
			issues.push(...parsed.issues);
			continue;
		}
		const v = validateExpression(parsed.expression, registry);
		if (!v.valid) issues.push(...v.issues);
		else if (!v.canonical) issues.push({ code: "malformed", message: `${ref.code} is not canonical; write ${v.code}.`, subjects: [ref.code] });
		else if (!v.registered) issues.push({ code: "not-registered", message: `${ref.code} is valid but not registered.`, subjects: [ref.code] });
		else if (v.retired) issues.push({ code: "retired", message: `${ref.code} uses a retired concept and cannot be a new target.`, subjects: [ref.code] });
	}
	return issues;
}

/** Sorts a valid expression and omits only the tokens explicitly entailed by its base. */
export function canonicalize(expression: Expression, registry: Registry): string {
	const result = validateExpression(expression, registry);
	if (!result.valid) throw new Error(`Cannot canonicalize an invalid expression: ${result.issues.map((i) => i.message).join(" ")}`);
	return result.code;
}

function sortModifiers(index: RegistryIndex, modifiers: Modifier[]): Modifier[] {
	const key = (m: Modifier) => {
		const v = index.values.get(m.axis + m.value)!;
		return [index.axes.get(m.axis)!.position, v.position] as const;
	};
	return [...modifiers].sort((a, b) => {
		const [ka, va] = key(a);
		const [kb, vb] = key(b);
		return ka - kb || va - vb;
	});
}

function invalid(code: Issue["code"], message: string, subjects: string[]): ValidationResult {
	return { valid: false, issues: [{ code, message, subjects }] };
}

function dedupe(issues: Issue[]): Issue[] {
	const seen = new Set<string>();
	return issues.filter((i) => {
		const k = `${i.code}|${i.message}`;
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
}

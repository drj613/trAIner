import type { Expression, Modifier, ParseResult } from "./types";

// A-Z minus I and O, then 0-9.
const LETTER = "[A-HJ-NP-Z]";
const CHAR = "[A-HJ-NP-Z0-9]";
const GROUPING = new RegExp(`^${LETTER}{1,2}$`);
const BASE = new RegExp(`^${LETTER}{3}[0-9]$`);
export const BASE_PREFIX = new RegExp(`^${LETTER}{2}(?:${LETTER}[0-9]?)?$`);
export const AXIS = new RegExp(`^${LETTER}{2}$`);
export const VALUE = new RegExp(`^${CHAR}{2}$`);
export const TOKEN = new RegExp(`^${LETTER}{2}${CHAR}{2}$`);
export const TRIGGER = new RegExp(`^${LETTER}{2}(?:${CHAR}{2})?$`);

/** Split only tokens whose AAVV shape has already been checked. */
export function axisOf(token: string): string {
	return token.slice(0, 2);
}

export function modifierFromToken(token: string): Modifier {
	return { axis: axisOf(token), value: token.slice(2) };
}

/** Strict parser. It never trims, upper-cases, or repairs input. */
export function parseCode(code: string): ParseResult {
	if (typeof code !== "string" || code.length === 0) {
		return malformed("A code must be a non-empty string.");
	}
	const parts = code.split(".");
	const head = parts[0] ?? "";
	const rest = parts.slice(1);

	if (GROUPING.test(head)) {
		if (rest.length > 0) {
			return {
				ok: false,
				issues: [
					{
						code: "modifier-on-grouping",
						message: `Grouping code ${head} cannot take modifiers.`,
						subjects: [head],
					},
				],
			};
		}
		return { ok: true, expression: { kind: "grouping", grouping: head } };
	}

	if (!BASE.test(head)) {
		return malformed(`"${head}" is not a grouping code or a base code.`, [head]);
	}

	const modifiers: Modifier[] = [];
	for (const part of rest) {
		if (!TOKEN.test(part)) {
			return malformed(`"${part}" is not a modifier token.`, [part]);
		}
		modifiers.push(modifierFromToken(part));
	}
	return { ok: true, expression: { kind: "base", base: head, modifiers } };
}

export function formatExpression(expression: Expression): string {
	if (expression.kind === "grouping") return expression.grouping;
	return [expression.base, ...expression.modifiers.map((m) => m.axis + m.value)].join(".");
}

/**
 * Checks a structured expression supplied over the wire. Each field is checked on its own,
 * so nothing is split, merged, repaired, or silently dropped.
 */
export function checkExpressionShape(expression: unknown): ParseResult {
	if (!isObject(expression)) return malformed("An expression must be an object.");
	const e = expression;
	if (e.kind === "grouping") {
		const extra = extraKeys(e, ["kind", "grouping"]);
		if (extra.length > 0) {
			const code = extra.includes("modifiers") ? "modifier-on-grouping" : "malformed";
			return { ok: false, issues: [{ code, message: `A grouping expression cannot have ${extra.join(", ")}.`, subjects: extra }] };
		}
		if (typeof e.grouping !== "string" || !GROUPING.test(e.grouping)) return malformed(`${JSON.stringify(e.grouping)} is not a grouping code.`);
		return { ok: true, expression: { kind: "grouping", grouping: e.grouping } };
	}
	if (e.kind === "base") {
		const extra = extraKeys(e, ["kind", "base", "modifiers"]);
		if (extra.length > 0) return malformed(`A base expression cannot have ${extra.join(", ")}.`, extra);
		if (typeof e.base !== "string" || !BASE.test(e.base)) return malformed(`${JSON.stringify(e.base)} is not a base code.`);
		if (!Array.isArray(e.modifiers)) return malformed("modifiers must be an array.");
		const modifiers: Modifier[] = [];
		for (const m of e.modifiers as unknown[]) {
			if (!isObject(m) || extraKeys(m, ["axis", "value"]).length > 0) return malformed("Each modifier must be an object with only axis and value.");
			if (typeof m.axis !== "string" || !AXIS.test(m.axis)) return malformed(`${JSON.stringify(m.axis)} is not a two-letter axis code.`);
			if (typeof m.value !== "string" || !VALUE.test(m.value)) return malformed(`${JSON.stringify(m.value)} is not a two-character value code.`);
			modifiers.push({ axis: m.axis, value: m.value });
		}
		return { ok: true, expression: { kind: "base", base: e.base, modifiers } };
	}
	return malformed('An expression needs kind "grouping" with grouping, or kind "base" with base and modifiers.');
}

function isObject(x: unknown): x is Record<string, unknown> {
	return typeof x === "object" && x !== null && !Array.isArray(x);
}

function extraKeys(o: Record<string, unknown>, allowed: string[]): string[] {
	return Object.keys(o).filter((k) => !allowed.includes(k));
}

function malformed(message: string, subjects?: string[]): ParseResult {
	return { ok: false, issues: [{ code: "malformed", message, ...(subjects ? { subjects } : {}) }] };
}

import type { ReleaseContext } from "./context";
import { resolve } from "./resolve";
import { normalizeText } from "./text";
import type { Resolution } from "./types";

/** Resolve one exercise slot, including an explicitly enumerated complex.
 * A title cannot establish the order or membership of a complex. Only accept
 * an unambiguous list, with one named implement and every component validated.
 * Preserve the caller's full notes and slot. Never infer a load or history.
 */
export function resolvePrescription(input: { name: string; notes?: string }, ctx: ReleaseContext): {
	reading: Resolution; notesComponents?: string[];
} {
	const { name, notes } = input;
	const reading = resolve({kind:"text",text:name}, ctx);
	if (!notes || reading.status !== "unmatched") return {reading};
	const complex = /^(empty )?(barbell|dumbbell|kettlebell) (.+) complex$/.exec(normalizeText(name));
	if (!complex) return {reading};
	const list = notes.split(/[.!?](?:\s|$)/, 1)[0]!;
	if (/\b(or|optional|instead|except|skip|not|avoid|alternate)\b/i.test(list)) return {reading};
	const parts = list.split(/\s*(?:,|\+|→)\s*/);
	if (parts.length < 2 || parts.length > 10 || !parts.some(p =>
		(" "+normalizeText(p)+" ").includes(" "+complex[3]+" "))) return {reading};
	if (parts.some(p => !/^[\p{L}][\p{L} '-]*$/u.test(p) || /\b(and|then|barbell|dumbbell|kettlebell)\b/i.test(p))) return {reading};
	const prefix = (complex[1] ?? "") + complex[2] + " ";
	const notesComponents = parts.map(p => prefix + p);
	const sequence = resolve({kind:"text", text:notesComponents.join(" + ")},ctx);
	if (sequence.status !== "matched" || sequence.target.kind !== "sequence" ||
		sequence.target.components.length !== parts.length || !sequence.registered ||
		sequence.fidelity !== "equivalent") return {reading};
	return {reading:sequence, notesComponents};
}

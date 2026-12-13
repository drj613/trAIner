// How free text is read: one alias plus modifier phrases, then checked against the registry.
// The resolver and the mapping compiler both use this, so the compiler tests the rules the service runs.
import type { LexicalRules } from "./mapping-types";
import { axisOf, modifierFromToken, parseCode } from "./parse";
import { indexRegistry } from "./registry";
import { hasConnector, normalizeText } from "./text";
import type { Completeness, Evidence, Issue, Modifier, RegistryBundle } from "./types";
import { validateExpression } from "./validate";

/** Everything a reading needs from a release: the registry's names and the mapping's lexical rules. */
export interface Lexicon {
	registry: RegistryBundle;
	rules: LexicalRules;
	/** Normalized alias text -> the codes it names. Registry aliases, plus labels and common names of registered expressions. */
	aliases: Map<string, string[]>;
	reservedNames: Set<string>;
	/** Normalized phrase -> the tokens it may state. One phrase can mean different things on different bases. */
	phrases: Map<string, string[]>;
	/** Tokens a phrase states together with one of its tokens, keyed `phrase|token`. */
	phraseAlso: Map<string, string[]>;
	/** Words that cancel a phrase's token when they are anywhere in the name, keyed `phrase|token`. */
	phraseNotWith: Map<string, string[]>;
	/** Where a phrase's token counts: base code starts it is limited to (`only`) or kept off (`not`), keyed `phrase|token`. */
	phraseBases: Map<string, { only?: string[]; not?: string[] }>;
	/** Reviewed outside-code phrases, normalized. */
	outsideCode: Set<string>;
	/** Base prefixes and expression selectors that limit an outside-code phrase. */
	outsideBases: Map<string, string[]>;
	/** Outside-code phrases that are also modifier phrases (`alsoPhrase`). A reading keeps these first, since they may state a fact. */
	outsideAlso: Set<string>;
	/** Reviewed identity facts the format cannot hold yet, normalized. */
	leftOut: Set<string>;
	/** Outside-code and left-out phrases together, for the last-resort pass. */
	strippable: Set<string>;
	/** Aliases by their words with the plural ending cut ("hip controlled articular rotations" and "...rotation" share a key). Only the relaxed reading uses it. */
	aliasForms: Map<string, string[]>;
	/** Multi-word names (aliases, phrases, outside-code and left-out phrases) that hold a connecting word, so the word can stay when connectors drop. */
	connectorSpans: Set<string>;
	maxAliasWords: number;
	maxPhraseWords: number;
	maxOutsideWords: number;
	maxStrippableWords: number;
}

/** A word without its plural ending. Both the alias and the input go through it, so over-cutting a word does no harm. */
export function wordForm(word: string): string {
	if (word.length > 3 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
	if (word.length > 4 && word.endsWith("sses")) return word.slice(0, -2);
	if (word.length > 3 && word.endsWith("s") && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
	return word;
}

const formOf = (key: string) => key.split(" ").map(wordForm).join(" ");

function aliasFormsOf(aliases: Map<string, string[]>): Map<string, string[]> {
	const forms = new Map<string, string[]>();
	for (const [k, codes] of aliases) {
		const f = formOf(k);
		forms.set(f, [...new Set([...(forms.get(f) ?? []), ...codes])]);
	}
	return forms;
}

/** A lexicon whose aliases also hold `extra` (a name that is already an alias keeps its own codes). */
export function withExtraAliases(lex: Lexicon, extra: Map<string, string[]>): Lexicon {
	const aliases = new Map(lex.aliases);
	for (const [k, codes] of extra) if (!aliases.has(k)) aliases.set(k, codes);
	return {
		...lex,
		aliases,
		aliasForms: aliasFormsOf(aliases),
		connectorSpans: new Set([...lex.connectorSpans, ...[...extra.keys()].filter(hasConnector)]),
		maxAliasWords: Math.max(lex.maxAliasWords, ...[...extra.keys()].map((k) => k.split(" ").length)),
	};
}

export function createLexicon(registry: RegistryBundle, rules: LexicalRules): Lexicon {
	const aliases = new Map<string, string[]>();
	for (const a of registry.aliases) aliases.set(a.alias, [...(aliases.get(a.alias) ?? []), a.code]);
	for (const e of registry.expressions) {
		for (const name of [e.label, e.commonName]) {
			if (!name) continue;
			const k = normalizeText(name);
			if (!(aliases.get(k) ?? []).includes(e.code)) aliases.set(k, [...(aliases.get(k) ?? []), e.code]);
		}
	}
	const phrases = new Map<string, string[]>();
	const phraseAlso = new Map<string, string[]>();
	const phraseNotWith = new Map<string, string[]>();
	const phraseBases = new Map<string, { only?: string[]; not?: string[] }>();
	for (const p of rules.phrases) {
		phrases.set(p.phrase, [...(phrases.get(p.phrase) ?? []), p.token]);
		if (p.also) phraseAlso.set(`${p.phrase}|${p.token}`, p.also);
		if (p.notWith) phraseNotWith.set(`${p.phrase}|${p.token}`, p.notWith);
		if (p.onBases || p.notOnBases) phraseBases.set(`${p.phrase}|${p.token}`, { ...(p.onBases ? { only: p.onBases } : {}), ...(p.notOnBases ? { not: p.notOnBases } : {}) });
	}
	const outsideCode = new Set(rules.outsideCode.map((o) => o.phrase));
	const outsideBases = new Map(rules.outsideCode.flatMap((o) => (o.onBases ? [[o.phrase, o.onBases] as [string, string[]]] : [])));
	const outsideAlso = new Set(rules.outsideCode.flatMap((o) => (o.alsoPhrase ? [o.phrase] : [])));
	const leftOut = new Set(rules.leftOutFacts.map((o) => o.phrase));
	const strippable = new Set([...outsideCode, ...leftOut]);
	const wordCount = (k: string) => k.split(" ").length;
	return {
		registry,
		rules,
		reservedNames: new Set(rules.reservedNames),
		aliases,
		phrases,
		phraseAlso,
		phraseNotWith,
		phraseBases,
		outsideCode,
		outsideBases,
		outsideAlso,
		leftOut,
		strippable,
		aliasForms: aliasFormsOf(aliases),
		connectorSpans: new Set([...aliases.keys(), ...phrases.keys(), ...strippable].filter(hasConnector)),
		maxAliasWords: Math.max(0, ...[...aliases.keys()].map(wordCount)),
		maxPhraseWords: Math.max(0, ...[...phrases.keys()].map(wordCount)),
		maxOutsideWords: Math.max(0, ...[...outsideCode].map(wordCount)),
		maxStrippableWords: Math.max(0, ...[...strippable].map(wordCount)),
	};
}

export interface Interpretation {
	base: string;
	tokens: Map<string, string>; // token -> where it came from
	evidence: Evidence[];
}

export interface InterpretOptions {
	/** Only use aliases of at most this many words. */
	maxAliasWords?: number;
	/** Collect readings at every alias length instead of stopping at the longest one that reads. */
	allLengths?: boolean;
	/**
	 * A looser reading, for when the strict one found nothing. A phrase may share a word with the alias beside it
	 * ("mini band" with "band pull apart"); words may sit inside an alias if they read as phrases ("battle rope
	 * alternating waves"); and an alias matches in the singular or the plural. Every word is still accounted for.
	 */
	relaxed?: boolean;
}

/**
 * Reads text as one alias plus modifier phrases. Every word must be accounted for.
 * A leftover word means the input says something this release cannot read, so there is no interpretation.
 * The longest alias span that gives any complete reading wins, unless `allLengths` is set.
 */
export function interpret(words: string[], lex: Lexicon, options: InterpretOptions = {}): Interpretation[] {
	const found: Interpretation[] = [];
	const top = Math.min(lex.maxAliasWords, options.maxAliasWords ?? Infinity, words.length);
	const relaxed = options.relaxed ?? false;
	for (let len = top; len >= 1; len--) {
		const atLength: Interpretation[] = [];
		for (let start = 0; start + len <= words.length; start++) {
			const span = words.slice(start, start + len).join(" ");
			const codes = lex.aliases.get(span) ?? (relaxed ? lex.aliasForms.get(formOf(span)) : undefined);
			if (!codes) continue;
			const covered = words.map((_, i) => i >= start && i < start + len);
			atLength.push(...readAround(words, covered, codes, span, lex, relaxed));
			if (relaxed) atLength.push(...readWithTwin(words, start, len, codes, span, lex));
		}
		if (atLength.length > 0 && !options.allLengths) return atLength;
		found.push(...atLength);
	}
	if (relaxed && found.length === 0) return gappedAliases(words, lex);
	return found;
}

/**
 * A name may give the same movement twice, once in English and once in Sanskrit: "crow pose (bakasana)".
 * A second alias that points at the same code as the first adds nothing, so its words are covered too.
 */
function readWithTwin(words: string[], start: number, len: number, codes: string[], span: string, lex: Lexicon): Interpretation[] {
	const out: Interpretation[] = [];
	const top = Math.min(lex.maxAliasWords, words.length - len);
	for (let tlen = top; tlen >= 1; tlen--) {
		for (let tstart = 0; tstart + tlen <= words.length; tstart++) {
			if (tstart < start + len && start < tstart + tlen) continue;
			const twin = words.slice(tstart, tstart + tlen).join(" ");
			if (twin === span) continue;
			const twinCodes = lex.aliases.get(twin);
			const shared = twinCodes?.filter((c) => codes.includes(c));
			if (!shared || shared.length === 0) continue;
			const covered = words.map((_, i) => (i >= start && i < start + len) || (i >= tstart && i < tstart + tlen));
			out.push(...readAround(words, covered, shared, span, lex, true));
		}
	}
	return out;
}

/** Readings of one alias over the words it covers: the other words must all read as phrases. */
function readAround(words: string[], covered: boolean[], codes: string[], span: string, lex: Lexicon, relaxed: boolean): Interpretation[] {
	const readings = readPhrases(words, covered, lex, relaxed);
	if (!readings) return [];
	const out: Interpretation[] = [];
	for (const code of codes) {
		const parsed = parseCode(code);
		if (!parsed.ok || parsed.expression.kind !== "base") continue;
		const base = parsed.expression.base;
		// A phrase with several tokens gives one reading per choice. Readings that do not validate drop out later.
		for (const modTokens of readings) {
			if (modTokens.some(([t, phrase]) => !phraseFitsBase(lex, phrase, t, base))) continue;
			const tokens = new Map<string, string>(parsed.expression.modifiers.map((m) => [m.axis + m.value, `alias:${span}`]));
			for (const [t, phrase] of modTokens) {
				if (!tokens.has(t)) tokens.set(t, `phrase:${phrase}`);
			}
			out.push({
				base: parsed.expression.base,
				tokens,
				evidence: [{ kind: "alias", ref: span }, ...modTokens.map(([, phrase]): Evidence => ({ kind: "lexical-rule", ref: phrase }))],
			});
		}
	}
	return out;
}

/** False when the phrase's token is limited to other bases, or kept off this one. A phrase with no limit fits every base. */
function phraseFitsBase(lex: Lexicon, phrase: string, token: string, base: string): boolean {
	const limit = lex.phraseBases.get(`${phrase}|${token}`);
	if (!limit) return true;
	if (limit.only && !limit.only.some((b) => base.startsWith(b))) return false;
	return !limit.not?.some((b) => base.startsWith(b));
}

const MAX_GAP_WORDS = 3;

/**
 * Aliases whose words appear in order in the text with other words between them, where those words read as phrases.
 * "battle rope alternating waves" holds the alias "battle rope waves" around the phrase "alternating".
 */
function gappedAliases(words: string[], lex: Lexicon): Interpretation[] {
	const forms = words.map(wordForm);
	const out: Interpretation[] = [];
	for (const [alias, codes] of lex.aliases) {
		const aw = alias.split(" ").map(wordForm);
		if (aw.length < 2 || aw.length >= words.length) continue;
		for (let start = 0; start < words.length; start++) {
			if (forms[start] !== aw[0]) continue;
			const picked = [start];
			let gap = 0;
			for (let k = 1; k < aw.length; k++) {
				let at = picked[k - 1]! + 1;
				while (at < words.length && forms[at] !== aw[k] && gap < MAX_GAP_WORDS) {
					at++;
					gap++;
				}
				if (at >= words.length || forms[at] !== aw[k]) break;
				picked.push(at);
			}
			if (picked.length !== aw.length || gap === 0) continue;
			const covered = words.map((_, i) => picked.includes(i));
			out.push(...readAround(words, covered, codes, alias, lex, false));
		}
	}
	return out;
}

/**
 * Consumes every uncovered word with known phrases, longest first. Returns null if any word is left over.
 * Otherwise returns every way to pick one token for each phrase used: one list of [token, phrase] per choice.
 * Covered words belong to the alias. A relaxed reading lets a phrase also reach over covered words next to it.
 */
function readPhrases(words: string[], covered: boolean[], lex: Lexicon, relaxed: boolean): [string, string][][] | null {
	const { phrases, maxPhraseWords: maxWords } = lex;
	const used: [string[], string][] = [];
	const done = [...covered];
	for (let i = 0; i < words.length; i++) {
		if (done[i]) continue;
		let best: { start: number; len: number; tokens: string[] } | undefined;
		// A phrase may begin on covered words just before this one only in a relaxed reading.
		let first = i;
		while (relaxed && first > 0 && covered[first - 1] && i - first < maxWords - 1) first--;
		for (let len = Math.min(maxWords, words.length - first); len >= 1 && !best; len--) {
			for (let start = relaxed ? first : i; start <= i; start++) {
				if (start + len > words.length || start + len <= i) continue;
				const span = words.slice(start, start + len);
				if (!relaxed && span.some((_, k) => covered[start + k])) continue;
				const key = span.join(" ");
				const tokens = phrases.get(key)?.filter((t) => !(lex.phraseNotWith.get(`${key}|${t}`) ?? []).some((w) => words.includes(w)));
				if (tokens && tokens.length > 0) {
					best = { start, len, tokens };
					break;
				}
			}
		}
		if (!best) return null;
		used.push([best.tokens, words.slice(best.start, best.start + best.len).join(" ")]);
		for (let k = best.start; k < best.start + best.len; k++) done[k] = true;
	}
	let choices: [string, string][][] = [[]];
	for (const [tokens, phrase] of used) {
		choices = choices.flatMap((c) => tokens.map((t): [string, string][] => [...c, ...[t, ...(lex.phraseAlso.get(`${phrase}|${t}`) ?? [])].map((x): [string, string] => [x, phrase])]));
	}
	return choices;
}

export function isSingle(axis: string, registry: RegistryBundle): boolean {
	return indexRegistry(registry).axes.get(axis)?.axis.cardinality !== "repeatable";
}

/** One interpretation after the reviewed entailments and the registry's rules have been applied to it. */
export interface Reading {
	interp: Interpretation;
	code?: string;
	registered?: boolean;
	retired?: boolean;
	completeness?: Completeness;
	missing?: string[];
	conflict?: string;
	issues?: Issue[];
}

/**
 * Turns interpretations into readings. `supplied` holds tokens the caller stated as structured attributes,
 * keyed by token with where each came from. A reading has a `code` only when it is valid.
 */
export function evaluate(interpretations: Interpretation[], supplied: Map<string, string>, lex: Lexicon): Reading[] {
	const { registry } = lex;
	const readings: Reading[] = [];
	for (const interp of interpretations) {
		const tokens = new Map(interp.tokens);
		let conflict: string | undefined;
		for (const [t, from] of supplied) {
			const clash = [...tokens.keys()].find((k) => axisOf(k) === axisOf(t) && k !== t && isSingle(axisOf(k), registry));
			if (clash) conflict = `Text states ${clash} but ${from} states ${t}.`;
			tokens.set(t, from);
		}
		// Reviewed entailments add a value only when its axis is unstated. They never override a stated fact.
		const evidence = [...interp.evidence, ...[...supplied.values()].map((ref): Evidence => ({ kind: "lexical-rule", ref }))];
		for (const e of lex.rules.entailments) {
			if (!tokens.has(e.when) || tokens.has(e.adds)) continue;
			const stated = [...tokens.keys()].find((k) => axisOf(k) === axisOf(e.adds) && isSingle(axisOf(k), registry));
			if (stated) {
				conflict ??= `${e.when} entails ${e.adds}, but the input states ${stated}.`;
				continue;
			}
			tokens.set(e.adds, `entailment:${e.when}`);
			evidence.push({ kind: "entailment", ref: `${e.when}->${e.adds}`, note: e.note });
		}
		const conflictsInText = findTextConflicts(tokens, registry);
		conflict ??= conflictsInText;
		if (conflict) {
			readings.push({ interp, conflict });
			continue;
		}
		const modifiers: Modifier[] = [...tokens.keys()].map(modifierFromToken);
		const v = validateExpression({ kind: "base", base: interp.base, modifiers }, registry);
		if (!v.valid) {
			readings.push({ interp, issues: v.issues });
			continue;
		}
		readings.push({ interp: { ...interp, evidence }, code: v.code, registered: v.registered, retired: v.retired, completeness: v.completeness, missing: v.missingIdentifyingAxes });
	}
	return readings;
}

function findTextConflicts(tokens: Map<string, string>, registry: RegistryBundle): string | undefined {
	const byAxis = new Map<string, string[]>();
	for (const t of tokens.keys()) byAxis.set(axisOf(t), [...(byAxis.get(axisOf(t)) ?? []), t]);
	for (const [axis, list] of byAxis) {
		if (list.length > 1 && isSingle(axis, registry)) return `The input states ${list.join(" and ")}, which cannot both hold.`;
	}
	return undefined;
}

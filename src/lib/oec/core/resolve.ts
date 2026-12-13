import { axisOf, parseCode } from "./parse";
import { createLexicon, evaluate, interpret, withExtraAliases, type Lexicon } from "./reading";
import { nameForExpression, resolveSourceName } from "./source-catalogue";
import { indexRegistry } from "./registry";
import type { ReleaseContext } from "./context";
import { loosenWords, normalizeText, singularWords, splitOutsideCode } from "./text";
import type { Assertion, Candidate, Issue, MappingInput, OecReference, Resolution } from "./types";
import { validateExpression } from "./validate";

const MAX_SUGGESTIONS = 3;

export function resolve(input: MappingInput, ctx: ReleaseContext): Resolution {
	const result = resolveText(input.text, input.attributes ?? {}, ctx);
	if (result.status === "matched" && result.target.kind === "exercise" && !result.canonicalName &&
		result.fidelity === "equivalent" && result.registered) {
		const name = nameForExpression(ctx, result.target.exercise.code);
		if (name) return { ...result, canonicalName: name };
	}
	return result;
}

// ---------------------------------------------------------------- free text

function resolveText(text: string, attributes: Record<string, string>, ctx: ReleaseContext): Resolution {
	const words = normalizeText(text).split(" ").filter(Boolean);
	if (words.length === 0) return { status: "invalid", issues: [{ code: "malformed", message: "Text input is empty." }] };
	const lex = lexiconFor(ctx);

	// Structured attributes are facts the caller supplies. An attribute OEC cannot express is reported, not dropped.
	const supplied = new Map<string, string>();
	const unrepresented: Assertion[] = [];
	for (const [name, raw] of Object.entries(attributes)) {
		const attrs = ctx.mapping.lexicalRules.attributes;
		const axis = Object.hasOwn(attrs, name) ? attrs[name] : undefined;
		const phrase = normalizeText(raw);
		const token = axis ? lex.phrases.get(phrase)?.find((t) => axisOf(t) === axis) : undefined;
		// Numeric values are scoped to their attribute. A bare number in a name may be dose.
		const numeric = axis && /^\d{1,2}$/.test(raw) ? axis + raw.padStart(2, "0") : undefined;
		if (token) {
			// The same phrase can assert several facts, e.g. "two kettlebells" or "left arm".
			for (const t of [token, ...(lex.phraseAlso.get(`${phrase}|${token}`) ?? [])]) supplied.set(t, `attribute:${name}`);
		} else if (numeric && indexRegistry(ctx.registry).values.has(numeric)) {
			supplied.set(numeric, `attribute:${name}`);
		} else unrepresented.push({ fact: name, value: raw });
	}
	if (unrepresented.length > 0) return { status: "needs-definition", unrepresentedAssertions: unrepresented };

	if (lex.reservedNames.has(words.join(" "))) return { status: "unmatched", suggestions: [] };
	const source = resolveSourceName(text, ctx, supplied);
	if (source) return source;
	const whole = readName(words, supplied, ctx);
	if (whole.status === "matched") return whole;
	// The whole name did not match. It may hold more than one movement. Attributes describe one movement, so with
	// attributes supplied the name is not split: they would have to be spread over parts they may not belong to.
	if (supplied.size === 0) {
		const several = readSeveral(text, ctx, false);
		if (several) return several;
	}
	// Last resort: a name that fails only because it states a known fact the format cannot hold yet. This runs
	// after every exact reading, whole and split, so a name that reads fully never takes a broader code.
	const broader = readName(words, supplied, ctx, true);
	if (broader.status === "matched") return broader;
	if (supplied.size === 0) {
		const several = readSeveral(text, ctx, true);
		if (several) return several;
	}
	return whole;
}

/**
 * Reads one name as written, then loosened, then without outside-code words. With `leftOut`, a last pass also takes out
 * reviewed left-out facts and returns the broader code. Ends in `unmatched` with suggestions if none match.
 */
function readName(words: string[], supplied: Map<string, string>, ctx: ReleaseContext, leftOut = false): Resolution {
	const exact = readWords(words, supplied, ctx);
	if (exact.status === "matched" || exact.status === "ambiguous") return exact;
	const known = knownWords(ctx);
	const lex = lexiconFor(ctx);
	// As written, then loosened, then without outside-code words, as in `readTiers`. A conflict with the registry
	// does not stop this: a reviewed outside-code phrase may explain it ("to wall" on a throw).
	const strict = readTiers(words, supplied, ctx, false, exact);
	if (strict.found) return strict.found;
	// Last, a name that is exactly a base's own label reads as that bare base: "snatch balance" is PWA6. Labels are
	// not aliases, so they never compete with alias readings; this runs only when nothing else matched.
	const { kept, removed, source } = strict.lastSplit;
	// Words limited to some bases ("standing" on a weight shift) may belong to the name on other bases, so one more
	// reading keeps them in the words.
	const restricted = new Set(removed.flatMap((r, i) => (lex.outsideBases.has(r) ? [i] : [])));
	const keptRestricted = restricted.size > 0 ? [splitOutsideCode(source, lex.outsideCode, lex.maxOutsideWords, restricted)] : [];
	const sources = [[words, []], ...strict.loose.map((l) => [l, []] as const), [kept, removed], ...keptRestricted.map((c) => [c.kept, c.removed] as const)] as const;
	for (const [w, outside] of sources) {
		// A bare label would discard structured attributes. The label lexicon below validates them.
		const bare = supplied.size === 0 ? readBaseLabel(w, ctx) : null;
		if (bare && removedFits(outside, bare, lex)) return outside.length > 0 ? { ...bare, outsideCode: [...outside] } : bare;
	}
	// The looser reading: aliases in either number, a phrase that shares a word with its alias, words inside an alias.
	// It runs only when every strict reading has failed, so it never changes what a name read before.
	const relaxed = readTiers(words, supplied, ctx, true, exact);
	if (relaxed.found) return relaxed.found;
	// A base's label inside a longer name ("tuck front lever raise") reads like an alias, with the other words as phrases.
	const withLabels = lexiconWithLabels(ctx);
	const labelKnown = knownWords(ctx, withLabels);
	for (const relax of [false, true]) {
		for (const [w, outside] of sources) {
			for (const l of [w, ...distinctWords(w, [loosenWords(w, labelKnown), loosenWords(w, labelKnown, withLabels.connectorSpans)])]) {
				const inside = readWords(l, supplied, ctx, withLabels, relax);
				if (inside.status === "matched" && removedFits(outside, inside, lex)) return outside.length > 0 ? { ...inside, outsideCode: [...outside] } : inside;
			}
		}
	}
	if (leftOut) {
		const broader = readBroader(words, strict.loose, known, supplied, ctx);
		if (broader) return broader;
	}
	// A retired reading leads the suggestions for an editor. Keep it from whichever pass found it.
	for (const r of [exact, strict.again, strict.stripped]) if (leadsWithRetired(r, ctx)) return r;
	if (exact.status === "invalid") return exact;
	// No single target. Suggestions see plurals made singular, so "mini squats" suggests what "mini squat" does.
	return { status: "unmatched", suggestions: suggest(singularWords(words, known), ctx) };
}

interface Tiers {
	found?: Resolution;
	/** The loosened word lists that differ from the words as written. */
	loose: string[][];
	again: Resolution;
	stripped: Resolution;
	/** The last outside-code split, which the bare-label reading uses, and the words it was made from. */
	lastSplit: { kept: string[]; removed: string[]; source: string[] };
}

/**
 * The readings of one name that are not about labels or left-out facts. Nothing matched as written, so: without
 * connecting words and with plurals made singular; then without reviewed coaching words and measures. The
 * loosened words go through the same reading, so they match only when they land on exactly one target.
 * `relaxed` makes every reading the looser one (see `InterpretOptions.relaxed`); the as-written words are read again too.
 */
function readTiers(words: string[], supplied: Map<string, string>, ctx: ReleaseContext, relaxed: boolean, exact: Resolution): Tiers {
	const known = knownWords(ctx);
	const lex = lexiconFor(ctx);
	const read = (w: string[]) => readWords(w, supplied, ctx, undefined, relaxed);
	const loosened = (w: string[]) => distinctWords(w, [loosenWords(w, known), loosenWords(w, known, lex.connectorSpans)]);
	const loose = loosened(words);
	const tiers: Tiers = { loose, again: exact, stripped: exact, lastSplit: { kept: [], removed: [], source: [] } };
	if (relaxed) {
		const r = read(words);
		if (r.status === "matched" || r.status === "ambiguous") return { ...tiers, found: r };
	}
	for (const l of loose) {
		tiers.again = read(l);
		if (tiers.again.status === "matched") return { ...tiers, found: tiers.again };
	}
	// Still nothing. Take out reviewed coaching words and measures, and read what is left. The words as written
	// go first when they differ from the loosened ones: an alias such as "skin the cat" holds a connecting word.
	const sources = [words, ...loose];
	const longest = sources.map((w) => splitOutsideCode(w, lex.outsideCode, lex.maxOutsideWords));
	tiers.lastSplit = { ...longest[longest.length - 1]!, source: sources[sources.length - 1]! };
	// The same words with the shortest reviewed phrase at each place come last, for a name where the longest one takes
	// a word the name needs ("low step" out of "low step down").
	const seen = new Set(longest.map((l) => l.kept.join(" ")));
	const shortest = sources.flatMap((w, n) => {
		const cut = splitOutsideCode(w, lex.outsideCode, lex.maxOutsideWords, new Set(), true);
		return seen.has(cut.kept.join(" ")) ? [] : [{ ...cut, n, short: true }];
	});
	const splits = [...longest.map((l, n) => ({ ...l, n, short: false })), ...shortest];
	for (const { kept, removed, n, short } of splits) {
		if (removed.length === 0 || kept.length === 0) continue;
		// Take out every reviewed phrase first. If that leaves nothing readable, put some back: a coaching word can
		// be part of a name ("breathing" in "90/90 diaphragmatic breathing").
		// A removed phrase that can also state a modifier ("left hand") is tried in the words first: a name that reads with it
		// keeps the fact, and one that does not reads without it.
		const alsoKept = new Set(removed.flatMap((r, i) => (lex.outsideAlso.has(r) ? [i] : [])));
		const choices = keepChoices(removed.length);
		if (alsoKept.size > 0 && alsoKept.size < removed.length) choices.unshift(alsoKept);
		for (const keep of choices) {
			// With words put back, first try without joining phrases, then with.
			const cuts = keep.size === 0 ? [{ kept, removed }] : [false, true].map((join) => splitOutsideCode(sources[n]!, lex.outsideCode, lex.maxOutsideWords, keep, short, join));
			for (const cut of cuts) {
				if (cut.kept.length === 0) continue;
				// What is left may hold connecting words the removed phrase was fastened to ("fists on floor" leaves "with").
				for (const rest of [cut.kept, ...loosened(cut.kept)]) {
					tiers.stripped = read(rest);
					if (tiers.stripped.status === "matched" && removedFits(cut.removed, tiers.stripped, lex)) return { ...tiers, found: { ...tiers.stripped, outsideCode: cut.removed } as Resolution };
				}
			}
		}
	}
	return tiers;
}

/** A merged base may need modifiers to recover the original phrase's scope. */
function removedFits(removed: readonly string[], read: Part, lex: Lexicon): boolean {
	const code = read.target.kind === "exercise" ? read.target.exercise.code : "";
	return removed.every((r) => {
		const only = lex.outsideBases.get(r);
		return !only || only.some((scope) => {
			if (!scope.includes(".")) return code.startsWith(scope);
			const [base, ...required] = scope.split(".");
			const [actual, ...tokens] = code.split(".");
			return base === actual && required.every((t) => tokens.includes(t));
		});
	});
}

/** The word lists that differ from `words`, once each. */
function distinctWords(words: string[], lists: string[][]): string[][] {
	const seen = new Set([words.join(" ")]);
	return lists.filter((l) => l.length > 0 && !seen.has(l.join(" ")) && seen.add(l.join(" ")));
}

/** Which removable items to leave in the words, in the order to try: none, then each one, then pairs. Capped, since each is a reading. */
function keepChoices(count: number): Set<number>[] {
	const all = Array.from({ length: Math.min(count, 5) }, (_, i) => i);
	const choices: Set<number>[] = [new Set()];
	for (let size = 1; size < all.length + 1 && size <= count; size++) {
		const pick = (from: number, chosen: number[]) => {
			if (chosen.length === size) {
				if (size < count) choices.push(new Set(chosen));
				return;
			}
			for (let i = from; i < all.length; i++) pick(i + 1, [...chosen, i]);
		};
		pick(0, []);
	}
	return choices;
}

/**
 * The name read without its reviewed left-out facts (and outside-code words), or null. The facts are identity the
 * format has no value for, so the code returned is broader than the name and says so. Only listed phrases are taken
 * out; any other unknown word still blocks the match.
 */
function readBroader(words: string[], loose: string[][], known: Set<string>, supplied: Map<string, string>, ctx: ReleaseContext): Part | null {
	const lex = lexiconFor(ctx);
	for (const w of [words, ...loose]) {
		const { kept, removed } = splitOutsideCode(w, lex.strippable, lex.maxStrippableWords);
		const leftOut = removed.filter((r) => lex.leftOut.has(r));
		if (leftOut.length === 0 || kept.length === 0) continue;
		const outside = removed.filter((r) => !lex.leftOut.has(r));
		for (const rest of [kept, ...distinctWords(kept, [loosenWords(kept, known), loosenWords(kept, known, lex.connectorSpans)])]) {
			const r = readWords(rest, supplied, ctx);
			if (r.status === "matched" && removedFits(outside, r, lex)) return { ...r, fidelity: "broader", leftOut, ...(outside.length > 0 ? { outsideCode: outside } : {}) };
		}
	}
	return null;
}

// A comma, plus sign, "then" or "followed by" always separates movements. "and" is looser, so it is tried last.
const SEQUENCE_SPLIT = /\s+\+\s+|\s+then\s+|\s+followed\s+by\s+|\s*,\s*/i;
const SEQUENCE_OR_AND_SPLIT = /\s+\+\s+|\s+then\s+|\s+followed\s+by\s+|\s*,\s*|\s+and\s+/i;
const CHOICE_SPLIT = /\s+or\s+/i;
const AND = /\s+and\s+/i;

/**
 * Reads a name that holds more than one movement. Only called after the whole name failed to match.
 * Returns null when it does not split, or when any part fails, so the caller keeps the whole-name answer.
 */
function readSeveral(text: string, ctx: ReleaseContext, leftOut: boolean): Resolution | null {
	const hasStrong = SEQUENCE_SPLIT.test(text);
	const splits: [RegExp, "sequence" | "choice"][] = [[SEQUENCE_SPLIT, "sequence"]];
	if (!hasStrong) splits.push([CHOICE_SPLIT, "choice"]);
	if (AND.test(text)) splits.push([SEQUENCE_OR_AND_SPLIT, "sequence"]);
	for (const [pattern, mode] of splits) {
		const read = readParts(text, pattern, ctx, leftOut);
		if (!read) continue;
		// Every other part was only outside-code words ("breathing and gentle ankle circles"): one movement is left.
		if (read.parts.length === 1) return { ...read.parts[0]!, outsideCode: read.outside };
		const result = mode === "sequence" ? asSequence(read.parts, read.outside) : asChoice(read.parts, ctx);
		if (result) return result;
	}
	return null;
}

type Part = Extract<Resolution, { status: "matched" }>;

/** Splits the raw text and reads each part by itself. A part of only outside-code words is dropped. Null if any other part fails. */
function readParts(text: string, pattern: RegExp, ctx: ReleaseContext, leftOut: boolean): { parts: Part[]; outside: string[] } | null {
	const pieces = text.split(pattern).map((p) => normalizeText(p).split(" ").filter(Boolean));
	if (pieces.length < 2) return null;
	const lex = lexiconFor(ctx);
	// For a pair of sides share the entire exercise. The shortest readable suffix
	// of "left and right side plank" would turn the left task into a generic plank.
	const isSide = (word: string | undefined) => word && lex.phrases.get(word)?.some((t) => axisOf(t) === lex.rules.attributes.side);
	for (let i = 0; i < pieces.length; i++) {
		const part = pieces[i]!;
		if (part.length !== 1 || !isSide(part[0])) continue;
		const next = pieces[i + 1], prev = pieces[i - 1];
		if (next && next.length > 1 && isSide(next[0])) pieces[i] = [...part, ...next.slice(1)];
		else if (prev && prev.length > 1 && isSide(prev.at(-1))) pieces[i] = [...prev.slice(0, -1), ...part];
	}
	const parts: Part[] = [];
	const outside: string[] = [];
	const dropped: string[] = [];
	for (const [i, words] of pieces.entries()) {
		if (words.length === 0) continue;
		const { kept, removed } = splitOutsideCode(words, lex.outsideCode, lex.maxOutsideWords);
		if (kept.length === 0) {
			// Words dropped with a whole part still count as left outside the code.
			outside.push(...removed);
			dropped.push(...removed);
			continue;
		}
		if (lexiconFor(ctx).reservedNames.has(words.join(" "))) return null;
		let r = readName(words, new Map(), ctx, leftOut);
		// "hip and ankle circles": a part that does not read alone may share the last words of the part after it,
		for (let k = 1; r.status !== "matched" && k < (pieces[i + 1]?.length ?? 0); k++) {
			r = readName([...words, ...pieces[i + 1]!.slice(-k)], new Map(), ctx, leftOut);
		}
		// "log clean and press": a part may also share the first words of the part before it.
		for (let k = 1; r.status !== "matched" && i > 0 && k < pieces[i - 1]!.length; k++) {
			r = readName([...pieces[i - 1]!.slice(0, k), ...words], new Map(), ctx, leftOut);
		}
		if (r.status !== "matched") return null;
		parts.push(r);
		outside.push(...(r.outsideCode ?? []));
	}
	if (parts.length < 1 || (parts.length < 2 && outside.length === 0)) return null;
	// A word limited to some bases ("hold" on a posture) was dropped with a part of its own, so it counts only if
	// one of the movements read is on such a base: "lateral steps and hold" is not a held posture.
	if (!dropped.every((d) => parts.some((p) => removedFits([d], p, lex)))) return null;
	return { parts, outside: [...new Set(outside)] };
}

function exerciseOf(part: Part): OecReference {
	// Parts come from the single-name path, so each one is one exercise.
	if (part.target.kind !== "exercise") throw new Error("a part of a split name matched a sequence");
	return part.target.exercise;
}

function asSequence(parts: Part[], outside: string[]): Resolution {
	const leftOut = parts.flatMap((p) => p.leftOut ?? []);
	return {
		status: "matched",
		target: { kind: "sequence", components: parts.map(exerciseOf) },
		fidelity: leftOut.length > 0 ? "broader" : "equivalent",
		completeness: parts.every((p) => p.completeness === "specified") ? "specified" : "partial",
		missingIdentifyingAxes: [...new Set(parts.flatMap((p) => p.missingIdentifyingAxes))].sort(),
		components: parts.map((p) => ({ completeness: p.completeness, missingIdentifyingAxes: p.missingIdentifyingAxes })),
		registered: parts.every((p) => p.registered),
		...(outside.length > 0 ? { outsideCode: outside } : {}),
		...(leftOut.length > 0 ? { leftOut } : {}),
		evidence: parts.flatMap((p) => p.evidence),
	};
}

/** "A or B": the reader has to choose. Needs at least two different exercises. A part with a left-out fact has no place in the candidates, so the name stays unmatched. */
function asChoice(parts: Part[], ctx: ReleaseContext): Resolution | null {
	if (parts.some((p) => p.leftOut)) return null;
	const codes = [...new Set(parts.map((p) => exerciseOf(p).code))];
	if (codes.length < 2) return null;
	return { status: "ambiguous", candidates: codes.map((c) => candidate(c, ctx)), missingFacts: ["choice"] };
}

/** Reads already-normalized words against the release. */
function readWords(words: string[], supplied: Map<string, string>, ctx: ReleaseContext, lexicon?: Lexicon, relaxed = false): Resolution {
	const lex = lexicon ?? lexiconFor(ctx);
	if (lex.reservedNames.has(words.join(" "))) return { status: "unmatched", suggestions: [] };
	const interpretations = interpret(words, lex, { relaxed });
	if (interpretations.length === 0) return { status: "unmatched", suggestions: suggest(words, ctx) };

	let outcomes = evaluate(interpretations, supplied, lex);
	// The longest alias wins only while it reads to a valid code. If it clashes with the other words, such as the
	// label "single leg dumbbell deadlift" beside the phrase "single arm single leg", a shorter alias that reads
	// every word to a valid code is used instead. Nothing is dropped: every word is still accounted for.
	if (!outcomes.some((o) => o.code)) {
		const shorter = evaluate(interpret(words, lex, { allLengths: true, relaxed }), supplied, lex).filter((o) => o.code);
		if (shorter.length > 0) outcomes = shorter;
	}

	const good = outcomes.filter((o) => o.code);
	const distinct = [...new Map(good.map((o) => [o.code!, o])).values()];
	if (distinct.length === 0) {
		const issues = outcomes.flatMap((o): Issue[] => o.issues ?? [{ code: "conflicting-assertions", message: o.conflict ?? "Conflicting assertions." }]);
		return { status: "invalid", issues };
	}
	if (distinct.length > 1) {
		return {
			status: "ambiguous",
			candidates: distinct.map((o) => candidate(o.code!, ctx)),
			missingFacts: differingAxes(distinct.map((o) => o.code!), ctx),
		};
	}
	const only = distinct[0]!;
	if (only.retired) {
		// Retired: a candidate for an editor, never a match.
		return { status: "unmatched", suggestions: [candidate(only.code!, ctx), ...suggest(words, ctx).filter((s) => refCode(s) !== only.code)].slice(0, MAX_SUGGESTIONS) };
	}
	// Valid is a match. `registered` says whether editors have listed this exact expression.
	return {
		status: "matched",
		target: { kind: "exercise", exercise: ref(only.code!, ctx) },
		fidelity: "equivalent",
		completeness: only.completeness!,
		missingIdentifyingAxes: only.missing!,
		registered: only.registered!,
		evidence: only.interp.evidence,
	};
}

const baseLabelCache = new WeakMap<ReleaseContext, Map<string, string>>();
/** Normalized label of every base that is not retired, to its code. A label two bases share reads as neither. */
function baseLabels(ctx: ReleaseContext): Map<string, string> {
	let labels = baseLabelCache.get(ctx);
	if (!labels) {
		const seen = new Map<string, string[]>();
		for (const c of indexRegistry(ctx.registry).concepts.values()) {
			if (c.kind !== "base" || c.status === "retired") continue;
			const k = normalizeText(c.label);
			seen.set(k, [...(seen.get(k) ?? []), c.code]);
		}
		labels = new Map([...seen].filter(([, codes]) => codes.length === 1).map(([k, codes]) => [k, codes[0]!]));
		baseLabelCache.set(ctx, labels);
	}
	return labels;
}

/** A match for the bare base whose label is exactly these words, or null. */
function readBaseLabel(words: readonly string[], ctx: ReleaseContext): Extract<Resolution, { status: "matched" }> | null {
	const label = words.join(" ");
	const code = label ? baseLabels(ctx).get(label) : undefined;
	const parsed = code ? parseCode(code) : undefined;
	if (!parsed?.ok) return null;
	const v = validateExpression(parsed.expression, ctx.registry);
	if (!v.valid || v.retired) return null;
	return {
		status: "matched",
		target: { kind: "exercise", exercise: ref(v.code, ctx) },
		fidelity: "equivalent",
		completeness: v.completeness,
		missingIdentifyingAxes: v.missingIdentifyingAxes,
		registered: v.registered,
		evidence: [{ kind: "alias", ref: label, note: "The base's own label." }],
	};
}

/** True when the first suggestion is a retired code, which is how `readWords` reports a retired reading. */
function leadsWithRetired(r: Resolution, ctx: ReleaseContext): boolean {
	const lead = r.status === "unmatched" ? r.suggestions[0] : undefined;
	const code = lead && refCode(lead);
	return Boolean(code) && indexRegistry(ctx.registry).concepts.get(code!.split(".")[0]!)?.status === "retired";
}

// ---------------------------------------------------------------- helpers

const lexiconCache = new WeakMap<ReleaseContext, Lexicon>();
function lexiconFor(ctx: ReleaseContext): Lexicon {
	let lex = lexiconCache.get(ctx);
	if (!lex) {
		lex = createLexicon(ctx.registry, ctx.mapping.lexicalRules);
		lexiconCache.set(ctx, lex);
	}
	return lex;
}

const labelLexiconCache = new WeakMap<ReleaseContext, Lexicon>();
/** The lexicon with every base's own label added as an alias. Only the last pass of `readName` uses it. */
function lexiconWithLabels(ctx: ReleaseContext): Lexicon {
	let lex = labelLexiconCache.get(ctx);
	if (!lex) {
		lex = withExtraAliases(lexiconFor(ctx), new Map([...baseLabels(ctx)].map(([label, code]) => [label, [code]])));
		labelLexiconCache.set(ctx, lex);
	}
	return lex;
}

const knownWordsCache = new WeakMap<Lexicon, Set<string>>();
/** Every word that appears in an alias or a modifier phrase of the release. */
function knownWords(ctx: ReleaseContext, lex: Lexicon = lexiconFor(ctx)): Set<string> {
	let known = knownWordsCache.get(lex);
	if (!known) {
		known = new Set([...lex.aliases.keys(), ...lex.phrases.keys()].flatMap((k) => k.split(" ")));
		knownWordsCache.set(lex, known);
	}
	return known;
}

function ref(code: string, ctx: ReleaseContext): OecReference {
	const parsed = parseCode(code);
	// Every code that reaches here was checked against the registry, so this holds. A corrupt release fails loudly.
	if (!parsed.ok) throw new Error(`release ${ctx.registry.registryRelease} holds an unparseable code: ${code}`);
	return { system: ctx.registry.system, registryRelease: ctx.registry.registryRelease, code, expression: parsed.expression };
}

function refCode(c: Candidate): string | undefined {
	return c.target.kind === "exercise" ? c.target.exercise.code : undefined;
}

function candidate(code: string, ctx: ReleaseContext, score?: number): Candidate {
	const index = indexRegistry(ctx.registry);
	const reg = index.registered.get(code);
	// The same rule as everywhere: a base expression is registered when the release lists it, a grouping code when its concept is active.
	const parsed = parseCode(code);
	const v = parsed.ok ? validateExpression(parsed.expression, ctx.registry) : undefined;
	return {
		target: { kind: "exercise", exercise: ref(code, ctx) },
		label: reg?.label ?? index.concepts.get(code)?.label ?? code,
		registered: Boolean(v?.valid && v.registered && !v.retired),
		...(score === undefined ? {} : { score }),
	};
}

function differingAxes(codes: string[], ctx: ReleaseContext): string[] {
	const parsed = codes.map((c) => parseCode(c)).flatMap((p) => (p.ok && p.expression.kind === "base" ? [p.expression] : []));
	if (new Set(parsed.map((p) => p.base)).size > 1) return ["movement"];
	const index = indexRegistry(ctx.registry);
	const axes = new Set<string>();
	const sets = parsed.map((p) => new Set(p.modifiers.map((m) => m.axis + m.value)));
	for (const s of sets) for (const t of s) if (!sets.every((o) => o.has(t))) axes.add(axisOf(t));
	return [...axes].map((a) => index.axes.get(a)?.axis.name.toLowerCase() ?? a);
}

/** Up to three registered expressions by word overlap. A retrieval score, not a probability. */
function suggest(words: string[], ctx: ReleaseContext): Candidate[] {
	const query = new Set(words);
	const names = lexiconFor(ctx).aliases;
	const best = new Map<string, number>();
	for (const [name, codes] of names) {
		const w = new Set(name.split(" "));
		const inter = [...query].filter((x) => w.has(x)).length;
		if (inter === 0) continue;
		const score = inter / (query.size + w.size - inter);
		for (const c of codes) best.set(c, Math.max(best.get(c) ?? 0, score));
	}
	return [...best.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, MAX_SUGGESTIONS)
		.map(([code, score]) => candidate(code, ctx, Math.round(score * 1000) / 1000));
}

/**
 * Normalizes free text for alias lookup: Unicode NFKC, lowercase, accents on Latin letters dropped ("relevé" is
 * "releve"), apostrophes removed, other punctuation turned into spaces, and runs of spaces collapsed.
 * It does not stem, reorder words, or fix spelling; `loosenWords` below is a separate step the resolver tries second.
 */
export function normalizeText(text: string): string {
	return text
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.normalize("NFKC")
		.toLowerCase()
		.replace(/['’`]/g, "")
		// A lone "a" fastened to the next word by a hyphen is part of that word ("A-skip", "A-march"), not the article.
		.replace(/[^\p{L}\p{N}]+/gu, (run, at: number, whole: string) => (run === "-" && isLoneA(whole, at) ? "-" : " "))
		.trim();
}

/** True when the hyphen at `at` follows a lone "a" and leads into a letter. */
function isLoneA(whole: string, at: number): boolean {
	return whole[at - 1] === "a" && !/[\p{L}\p{N}]/u.test(whole[at - 2] ?? " ") && /\p{L}/u.test(whole[at + 1] ?? "");
}

/** Small words that carry no exercise fact: "goblet squat with a dumbbell" says what "goblet squat dumbbell" says. "on" is the same: the words after it still say what it is on. */
const CONNECTORS = new Set(["with", "a", "an", "the", "on"]);

/**
 * A looser reading of normalized words, for the resolver to try only after the exact words found nothing.
 * It drops connecting words and turns a plural into its singular, but only when the plural is not a name
 * the release knows and the singular is. "press", "cross" and "triceps" are never cut, because no shorter
 * word in the release's names would fit. The other way works too: a word the release does not know, whose
 * plural it does, takes the plural, so "farmer carry" reads as "farmers carry". `known` holds every word in
 * the release's aliases and phrases.
 */
export function loosenWords(words: string[], known: ReadonlySet<string>, keep?: ReadonlySet<string>): string[] {
	const kept = keep ? protectedConnectors(words, keep) : new Set<number>();
	return singularWords(words.filter((w, i) => !CONNECTORS.has(w) || kept.has(i)), known);
}

/**
 * Positions of connecting words that sit inside a multi-word name the release knows, such as "on" in "hand on chair".
 * `spans` holds those names. A connector inside one of them is part of what the name says.
 */
function protectedConnectors(words: string[], spans: ReadonlySet<string>): Set<number> {
	const kept = new Set<number>();
	for (let i = 0; i < words.length; i++) {
		if (!CONNECTORS.has(words[i]!)) continue;
		for (let start = 0; start <= i && !kept.has(i); start++) {
			for (let end = i + 2; end <= Math.min(words.length, start + 8) && end > start + 1; end++) {
				if (spans.has(words.slice(start, end).join(" "))) {
					kept.add(i);
					break;
				}
			}
		}
	}
	return kept;
}

/** True when a name has a connecting word, so it is a candidate for `protectedConnectors`. */
export function hasConnector(key: string): boolean {
	return key.includes(" ") && key.split(" ").some((w) => CONNECTORS.has(w));
}

/** Only the plural step of `loosenWords`. */
export function singularWords(words: string[], known: ReadonlySet<string>): string[] {
	return words.map((w) => (known.has(w) ? w : singular(w, known)));
}

function singular(word: string, known: ReadonlySet<string>): string {
	const candidates = [word.endsWith("ies") ? `${word.slice(0, -3)}y` : "", word.endsWith("es") ? word.slice(0, -2) : "", word.endsWith("s") ? word.slice(0, -1) : ""];
	const cut = candidates.find((c) => c && known.has(c));
	if (cut) return cut;
	// A name the release knows only in the plural ("farmers", "soldiers"): the singular takes it.
	return known.has(`${word}s`) ? `${word}s` : word;
}

const MEASURE_UNITS = new Set([
	"kg", "kgs", "lb", "lbs", "sec", "secs", "second", "seconds", "s", "min", "mins", "minute", "minutes",
	"degree", "degrees", "deg", "m", "meter", "meters", "metre", "metres", "k", "km", "mile", "miles", "rep", "reps", "set", "sets", "mm", "cm",
]);
/** Runs of numbers that name a position, not an amount: "90/90" is the hip position. */
const NUMBER_NAMES = new Set(["90 90"]);
const MEASURE_LEADS = new Set(["at", "to", "for"]);
const NUMBER = /^\d+$/;
const NUMBER_WITH_UNIT = /^(\d+)([a-z]+)$/;

/** How many words from `i` make a measure: a number with its unit, a run of numbers, or an attached "16kg". 0 if none. */
function measureLength(words: string[], i: number): number {
	const word = words[i];
	if (word === undefined) return 0;
	const attached = NUMBER_WITH_UNIT.exec(word);
	if (attached) return MEASURE_UNITS.has(attached[2]!) ? 1 : 0;
	if (!NUMBER.test(word)) return 0;
	let n = 1;
	while (i + n < words.length && NUMBER.test(words[i + n]!)) n++;
	if (i + n < words.length && MEASURE_UNITS.has(words[i + n]!)) n++;
	return n;
}

/**
 * Takes the words a name carries that are not identity: reviewed phrases (`outside`, longest first) and measures.
 * A measure is a run of numbers, then one unit if the next word is a unit ("16 kg", "20", "3 sec"). "16kg" counts too.
 * "at", "to" or "for" right before a measure belongs to it ("at 60 degrees", "for 30 seconds").
 * Every other word is kept, so an unknown word still blocks a match. Both lists keep the order of the text.
 * `keep` holds the numbers (counting from 0, in order) of removable items to leave in the words instead.
 * `shortest` takes the shortest phrase at each place instead of the longest.
 * `join` goes again over what is left, so a phrase that two words make once another is out also counts.
 */
export function splitOutsideCode(words: string[], outside: ReadonlySet<string>, maxPhraseWords: number, keep: ReadonlySet<number> = new Set(), shortest = false, join = true): { kept: string[]; removed: string[] } {
	const kept: string[] = [];
	const removed: string[] = [];
	const leftIn = new Set<string>();
	let item = 0;
	let i = 0;
	while (i < words.length) {
		let took = 0;
		// Longest phrase first, or the shortest when asked: "low step" would take "step" out of "low step down".
		const room = Math.min(maxPhraseWords, words.length - i);
		const lengths = Array.from({ length: room }, (_, n) => (shortest ? n + 1 : room - n));
		took = lengths.find((len) => outside.has(words.slice(i, i + len).join(" "))) ?? 0;
		if (took === 0 && NUMBER_NAMES.has(words.slice(i, i + 2).join(" ")) && !MEASURE_UNITS.has(words[i + 2] ?? "")) {
			kept.push(words[i]!, words[i + 1]!);
			i += 2;
			continue;
		}
		if (took === 0) {
			const lead = MEASURE_LEADS.has(words[i]!) ? measureLength(words, i + 1) : 0;
			took = lead > 0 ? 1 + lead : measureLength(words, i);
		}
		if (took === 0) kept.push(words[i++]!);
		else if (keep.has(item++)) {
			// The caller wants this one left in the words, in case it is part of a name ("breathing" in "diaphragmatic breathing").
			leftIn.add(words.slice(i, i + took).join(" "));
			kept.push(...words.slice(i, i + took));
			i += took;
		} else {
			removed.push(words.slice(i, i + took).join(" "));
			i += took;
		}
	}
	// Taking a phrase out can join two words into another phrase ("sturdy" out of "from sturdy chair" leaves
	// "from chair"). Go again on what is left, so the second phrase counts too.
	// Words the caller asked to leave in are not taken out again, alone or inside a shorter phrase.
	if (join && removed.length > 0 && kept.length > 0) {
		const stay = new Set([...leftIn].flatMap((p) => p.split(" ")));
		const left = leftIn.size === 0 ? outside : new Set([...outside].filter((p) => !p.split(" ").every((w) => stay.has(w))));
		const again = splitOutsideCode(kept, left, maxPhraseWords, new Set(), shortest);
		if (again.removed.length > 0) return { kept: again.kept, removed: [...removed, ...again.removed] };
	}
	return { kept, removed };
}

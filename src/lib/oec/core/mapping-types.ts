import type { Alias } from "./types";

/**
 * Where the lexical rules came from.
 * "original": written for this project. Only original rules may go into a public build.
 * "derived": adapted from an outside list. "third-party": copied from one.
 */
export type LexicalProvenance = "original" | "derived" | "third-party";

/** An explicit reading in one private source catalogue. Names are whole labels,
 * never token substitutions. Only approved whole-name synonyms can auto-match. */
export interface SourceReading {
	id: string;
	name: string;
	aliases: string[];
	/** One hop to a preferred name within this snapshot. Never a history redirect. */
	preferredId?: string;
	/** Approved subset of aliases. Ambiguous ownership prevents auto-matching. */
	autoAliases?: string[];
	activity: "movement" | "session" | "unspecified";
	kind: "exercise" | "sequence" | "choice";
	codes: string[];
	leftOut?: string;
	outsideCode?: string;
	uncertainty?: string;
}

export interface SourceCatalogue {
	source: string;
	sourceSha256: string;
	entries: SourceReading[];
}

export interface LexicalRules {
	provenance: LexicalProvenance;
	catalogue?: SourceCatalogue;
	/** Normalized names owned by omitted movements. A smaller release must not reinterpret them. */
	reservedNames?: string[];
	/**
	 * A phrase in normalized text that states one modifier token. `also` lists tokens the same phrase states with it,
	 * for a phrase that holds two facts at once ("incline bench supported" is an incline bench and chest support).
	 * `notWith` lists words that cancel the phrase: it states nothing when one of them is also in the name
	 * ("supported" is a brace, but "supported seated" is the seat).
	 * `onBases` limits a phrase to some bases, and `notOnBases` keeps it off some, each by code or the start of a code
	 * ("SRA1"): "supported" is chest support on a row and a braced hand on most other bases.
	 */
	phrases: { phrase: string; token: string; also?: string[]; notWith?: string[]; onBases?: string[]; notOnBases?: string[] }[];
	/** Reviewed logical entailments. Text inputs only. */
	entailments: { when: string; adds: string; note: string }[];
	/** Structured attribute name -> the axis its values belong to. */
	attributes: Record<string, string>;
	/**
	 * Reviewed cross-length alias collisions. The resolver reads the longest alias that gives any complete
	 * reading. An entry says an alias text may hide a different reading built from shorter aliases and phrases.
	 */
	precedence: { text: string; note: string }[];
	/**
	 * Reviewed words and phrases that come with a name but are not identity, such as "easy" or "top set".
	 * They are read only after the name fails to match as written, and a match reports what was left out.
	 * A phrase here is never also an alias or a modifier phrase, unless the entry says `alsoPhrase`: the same words
	 * state a modifier on bases that allow it ("to wall" is the wall prop on a kick-up), and elsewhere only say where
	 * something goes ("to wall" is the target of a throw). The resolver reads the modifier first, so the entry matters
	 * only when that reading is invalid.
	 * `onBases` limits a phrase to a base prefix ("MY", "STD3") or a canonical expression. A selector
	 * such as "CWA1.DRLT" applies to any CWA1 with DRLT, including "CWA1.EQBD.DRLT".
	 */
	outsideCode: { phrase: string; note: string; alsoPhrase?: true; onBases?: string[] }[];
	/**
	 * Reviewed phrases that state an identity fact the format cannot hold yet, such as "weighted" or "offset".
	 * Unlike outside-code words they ARE identity. They are read only after every other reading fails: the
	 * resolver then returns the broader code and reports them in `leftOut`. A phrase here is never also an alias,
	 * a modifier phrase or an outside-code phrase, unless the entry says `alsoPhrase`: the phrase states a modifier
	 * on the bases that allow it, and is left out only where that reading is invalid ("supported").
	 */
	leftOutFacts: { phrase: string; note: string; alsoPhrase?: true }[];
}

export interface MappingBundle {
	schemaVersion: string;
	engineVersion: string;
	mappingRelease: string;
	registryRelease: string;
	registrySha256: string;
	visibility: "public" | "private";
	lexicalRules: LexicalRules;
}

export type { Alias };

// Shared types for the OEC engine. The JSON Schemas in spec/schemas mirror these.

export const SCHEMA_VERSION = "0.2.0";
export const ENGINE_VERSION = "0.2.0";

export type Token = string; // Two-letter axis + two-character value, such as "EQBB".

export interface Modifier {
	axis: string;
	value: string;
}

export type Expression =
	| { kind: "grouping"; grouping: string }
	| { kind: "base"; base: string; modifiers: Modifier[] };

export interface Issue {
	code: IssueCode;
	message: string;
	/** Tokens or concept codes the issue is about. */
	subjects?: string[];
}

export type IssueCode =
	| "malformed"
	| "modifier-on-grouping"
	| "unknown-concept"
	| "kind-mismatch"
	| "unknown-axis"
	| "unknown-value"
	| "duplicate-token"
	| "axis-cardinality"
	| "value-not-allowed"
	| "requires"
	| "excludes"
	| "unknown-release"
	| "release-mismatch"
	| "conflicting-assertions"
	| "ambiguous-input"
	| "not-registered"
	| "retired"
	| "range-inverted"
	| "out-of-scale";

export type ParseResult = { ok: true; expression: Expression } | { ok: false; issues: Issue[] };

export type ValidationResult =
	| {
			valid: true;
			registered: boolean;
			/** True when the base or grouping concept is retired. Retired base expressions stay registered as history but never match. */
			retired: boolean;
			/** True when the input was already in canonical order and stated no base entailments. */
			canonical: boolean;
			code: string;
			expression: Expression;
			completeness: Completeness;
			missingIdentifyingAxes: string[];
	  }
	| { valid: false; issues: Issue[] };

export type Completeness = "partial" | "specified";

// ---- Registry ----

export interface AxisValue {
	value: string;
	label: string;
	definition: string;
	/** Global rule: this value only makes sense with that token. */
	requires?: Token;
	/** Global rule: this value can never appear with these tokens. */
	excludes?: Token[];
}

export interface Axis {
	axis: string;
	name: string;
	definition: string;
	cardinality: "single" | "repeatable";
	values: AxisValue[];
}

/** `when` is a token ("RKHB") or a bare axis ("AT") meaning any value on that axis. */
export type PairRule = { when: string; requires: Token } | { when: string; excludes: Token[] };

export type ConceptKind = "section" | "pattern" | "base";
export const BASE_TIERS = ["core", "candidate", "archived"] as const;

export interface Concept {
	code: string;
	kind: ConceptKind;
	label: string;
	definition: string;
	parents: string[];
	/** Required on bases only. Archived identifiers stay reserved in the ledger, outside the working catalogue. */
	tier?: (typeof BASE_TIERS)[number];
	/** Base only. Facts true of every instance. Canonical codes omit these tokens. */
	entails?: Token[];
	/** Base only. Axis code -> optional values. */
	allowed?: Record<string, string[]>;
	/** Base only. */
	pairRules?: PairRule[];
	/** Base only. Axes that must be stated for an expression to be "specified". */
	identifyingAxes?: string[];
	/** Base only. Axes a prescription must state. */
	prescriptionRequiredAxes?: string[];
	/** Continuous hybrid movements: descriptive component references, not parents. */
	components?: string[];
	status?: "active" | "retired";
	replacedBy?: { code: string; relation: "replaced-by" | "split-into" }[];
}

export interface RegisteredExpression {
	code: string;
	label: string;
	commonName?: string;
}

export interface LedgerEntry {
	token: string;
	kind: "concept" | "axis" | "value";
	semanticHash: string;
	allocatedIn: string;
	events?: { release: string; event: "retired"; note: string }[];
}

export interface Registry {
	schemaVersion: string;
	registryRelease: string;
	system: string;
	axes: Axis[];
	concepts: Concept[];
	expressions: RegisteredExpression[];
}

export interface Alias {
	alias: string;
	code: string;
	/** Every alias must be classified. */
	kind: "name" | "abbreviation" | "spelling";
	/** Set on every alias in a reviewed collision, where one alias names several codes. */
	shared?: boolean;
}

export interface RegistryBundle extends Registry {
	engineVersion: string;
	aliases: Alias[];
	ledger: LedgerEntry[];
	semanticDiff: SemanticDiff;
}

export interface SemanticDiff {
	previousRelease: string | null;
	addedConcepts: string[];
	addedTokens: string[];
	addedExpressions: string[];
	widened: string[];
	/** Parents added to an existing concept, as "<code>+<parent>", such as "SPA1+SU". */
	parentsAdded: string[];
	retired: string[];
	labelChanges: string[];
}

// ---- Mapping ----

/** The identity of one exercise: system URI, registry release, and canonical code. This is what a caller sends. */
export interface ExerciseRef {
	system: string;
	registryRelease: string;
	code: string;
}

/** What the engine sends back: the identity plus the parsed form of the same code. The two always agree. */
export interface OecReference extends ExerciseRef {
	expression: Expression;
}

/** An exercise or sequence a caller names. Only the code is read; any `expression` is ignored. */
export type TargetInput =
	| { kind: "exercise"; exercise: ExerciseRef }
	| { kind: "sequence" | "choice"; components: ExerciseRef[] };

export type OecTarget =
	| { kind: "exercise"; exercise: OecReference }
	| { kind: "sequence" | "choice"; components: OecReference[] };

/** How fully one component of a matched sequence names its exercise. */
export interface ComponentCompleteness {
	completeness: Completeness;
	missingIdentifyingAxes: string[];
}

export interface Candidate {
	target: OecTarget;
	label: string;
	registered: boolean;
	/** Retrieval similarity. Not a probability of correctness. */
	score?: number;
}

export interface Assertion {
	/** What the input states, such as "equipment". */
	fact: string;
	value: string;
}

export interface Evidence {
	kind: "alias" | "lexical-rule" | "entailment";
	ref: string;
	note?: string;
}

export type Resolution =
	| {
			status: "matched";
			target: OecTarget;
			/** "broader" when the name stated facts the format cannot hold yet, so the target is broader than the name. Those facts are in `leftOut`. */
			fidelity: "equivalent" | "broader";
			/** "specified" only when every component is. */
			completeness: Completeness;
			/** For a sequence, every axis any component leaves out. */
			missingIdentifyingAxes: string[];
			/** Present for a sequence or explicit choice, in source order. */
			components?: ComponentCompleteness[];
			/** Preserved source ambiguity. Never silently accept this reading for a migration. */
			uncertainty?: string;
			/** Preferred display name. This never identifies the version that was performed. */
			canonicalName?: string;
			/** Only present on a match against a supplied source catalogue. */
			sourceEntry?: { source: string; id: string; activity: "movement" | "session" | "unspecified" };
			/** True when the target expression is registered in the release. For a sequence, only when every component is. */
			registered: boolean;
			/** Words and measures read as outside the code, as normalized text in the order they appeared. Absent when none were removed. */
			outsideCode?: string[];
			/** Present exactly when `fidelity` is "broader": the reviewed identity facts the name stated and the code could not, as normalized text in the order they appeared. */
			leftOut?: string[];
			evidence: Evidence[];
	  }
	| { status: "ambiguous"; candidates: Candidate[]; missingFacts: string[] }
	| { status: "unmatched"; suggestions: Candidate[] }
	| { status: "needs-definition"; unrepresentedAssertions: Assertion[] }
	| { status: "invalid"; issues: Issue[] };

export type MappingInput = { kind: "text"; text: string; attributes?: Record<string, string> };

export interface VersionTuple {
	schemaVersion: string;
	engineVersion: string;
	registryRelease: string;
	mappingRelease: string;
}

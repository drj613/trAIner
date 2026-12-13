import { oecLegacyRedirects, oecModifiers, oecMovements } from "./oec";

export type GeneratedArtifact<T> = {
  schemaVersion: 1;
  records: T[];
};

export type ModifierCategory =
  | "implement"
  | "grip"
  | "position"
  | "stance"
  | "support"
  | "range-of-motion"
  | "laterality"
  | "attachment"
  | "execution";

export type MovementDefinition = {
  id: string;
  name: string;
  aliases: string[];
  sortOrder: number;
  allowedModifierCategories: ModifierCategory[];
  allowedModifierIds: string[];
  maxIdentityModifiers: number;
  displayTemplate: string;
};

export type MovementModifierDefinition = {
  id: string;
  name: string;
  aliases: string[];
  category: ModifierCategory;
  exclusiveGroup?: string;
  identity: boolean;
  sortOrder: number;
  implies?: string[];
  excludes?: string[];
};

export type DisambiguationRule =
  | {
      id: string;
      kind: "underspecified-name";
      normalizedName: string;
      movementId: string;
      candidateExerciseIds: string[];
      matchedModifierIds: string[];
    }
  | {
      id: string;
      kind: "non-identity-phrase";
      normalizedPhrase: string;
      annotation: string;
      behavior: "strip" | "paused-duration" | "reject-alternative";
    };

export type ImportDisambiguation = Extract<DisambiguationRule, { kind: "underspecified-name" }>;

export function assertGeneratedArtifact<T>(
  artifact: unknown,
  artifactName: string,
): asserts artifact is GeneratedArtifact<T> {
  if (typeof artifact !== "object" || artifact === null || !("schemaVersion" in artifact)) {
    throw new Error(`Missing ${artifactName} schema version`);
  }

  const { schemaVersion, records } = artifact as { schemaVersion?: unknown; records?: unknown };
  if (schemaVersion !== 1) {
    throw new Error(`Unsupported ${artifactName} schema version: ${String(schemaVersion)}`);
  }
  if (!Array.isArray(records)) {
    throw new Error(`Invalid ${artifactName} records`);
  }
}

const BACK_SQUAT_CANDIDATES = ["SQA1.EQBB.RKBR", "SQA1.EQBB.RKHB", "SQA1.EQBB.RKLB"];
const SQUAT_CANDIDATES = ["SQA1.EQBB.RKBR", "SQA1.EQBB.RKFR", "SQA1.EQBW", "SQA1.EQDB", "SQA1.EQKB"];
const LATERAL_RAISE_CANDIDATES = ["SSA1.EQDB", "SSA1.EQCB", "SSA1.EQMC", "SSA1.EQBD"];
const SPLIT_SQUAT_CANDIDATES = ["SLA2.EQBW", "SLA2.PRRF", "SLA2.EQDB"];

export const disambiguationRules: readonly DisambiguationRule[] = [
  {
    id: "back-squat-choice",
    kind: "underspecified-name",
    normalizedName: "back squat",
    movementId: "SQA1",
    candidateExerciseIds: BACK_SQUAT_CANDIDATES,
    matchedModifierIds: ["EQBB", "RKBR"],
  },
  {
    id: "barbell-back-squat-choice",
    kind: "underspecified-name",
    normalizedName: "barbell back squat",
    movementId: "SQA1",
    candidateExerciseIds: BACK_SQUAT_CANDIDATES,
    matchedModifierIds: ["EQBB", "RKBR"],
  },
  {
    id: "squat-choice",
    kind: "underspecified-name",
    normalizedName: "squat",
    movementId: "SQA1",
    candidateExerciseIds: SQUAT_CANDIDATES,
    matchedModifierIds: [],
  },
  {
    id: "squats-choice",
    kind: "underspecified-name",
    normalizedName: "squats",
    movementId: "SQA1",
    candidateExerciseIds: SQUAT_CANDIDATES,
    matchedModifierIds: [],
  },
  {
    id: "row-choice",
    kind: "underspecified-name",
    normalizedName: "row",
    movementId: "SRA1",
    candidateExerciseIds: ["SRA1.EQBB.BPBT", "SRA1.EQCB", "SRA1.EQDB", "SRA1.EQMC"],
    matchedModifierIds: [],
  },
  {
    id: "lateral-raise-choice",
    kind: "underspecified-name",
    normalizedName: "lateral raise",
    movementId: "SSA1",
    candidateExerciseIds: LATERAL_RAISE_CANDIDATES,
    matchedModifierIds: [],
  },
  {
    id: "lateral-raises-choice",
    kind: "underspecified-name",
    normalizedName: "lateral raises",
    movementId: "SSA1",
    candidateExerciseIds: LATERAL_RAISE_CANDIDATES,
    matchedModifierIds: [],
  },
  {
    id: "shoulder-press-choice",
    kind: "underspecified-name",
    normalizedName: "shoulder press",
    movementId: "SVA1",
    candidateExerciseIds: ["SVA1.EQBB", "SVA1.EQDB", "SVA1.EQCB", "SVA1.EQBD"],
    matchedModifierIds: [],
  },
  {
    id: "split-squat-choice",
    kind: "underspecified-name",
    normalizedName: "split squat",
    movementId: "SLA2",
    candidateExerciseIds: SPLIT_SQUAT_CANDIDATES,
    matchedModifierIds: [],
  },
  {
    id: "split-squats-choice",
    kind: "underspecified-name",
    normalizedName: "split squats",
    movementId: "SLA2",
    candidateExerciseIds: SPLIT_SQUAT_CANDIDATES,
    matchedModifierIds: [],
  },
  {
    id: "phrase-competition",
    kind: "non-identity-phrase",
    normalizedPhrase: "competition",
    annotation: "competition standard",
    behavior: "strip",
  },
  {
    id: "phrase-pain-free-depth-to-a",
    kind: "non-identity-phrase",
    normalizedPhrase: "to a pain free depth",
    annotation: "pain-free depth",
    behavior: "strip",
  },
  {
    id: "phrase-pain-free-depth-to",
    kind: "non-identity-phrase",
    normalizedPhrase: "to pain free depth",
    annotation: "pain-free depth",
    behavior: "strip",
  },
  {
    id: "phrase-pain-free-depth",
    kind: "non-identity-phrase",
    normalizedPhrase: "pain free depth",
    annotation: "pain-free depth",
    behavior: "strip",
  },
  {
    id: "phrase-pain-free",
    kind: "non-identity-phrase",
    normalizedPhrase: "pain free",
    annotation: "pain-free",
    behavior: "strip",
  },
  {
    id: "phrase-1-second-paused",
    kind: "non-identity-phrase",
    normalizedPhrase: "1 second paused",
    annotation: "1-second pause",
    behavior: "paused-duration",
  },
  {
    id: "phrase-2-second-paused",
    kind: "non-identity-phrase",
    normalizedPhrase: "2 second paused",
    annotation: "2-second pause",
    behavior: "paused-duration",
  },
  {
    id: "phrase-3-second-paused",
    kind: "non-identity-phrase",
    normalizedPhrase: "3 second paused",
    annotation: "3-second pause",
    behavior: "paused-duration",
  },
  {
    id: "phrase-5-second-paused",
    kind: "non-identity-phrase",
    normalizedPhrase: "5 second paused",
    annotation: "5-second pause",
    behavior: "paused-duration",
  },
  {
    id: "phrase-alternative-or",
    kind: "non-identity-phrase",
    normalizedPhrase: "or",
    annotation: "alternative prescription",
    behavior: "reject-alternative",
  },
];

export const movementDefinitions: readonly MovementDefinition[] = oecMovements;
export const movementModifierDefinitions: readonly MovementModifierDefinition[] = oecModifiers;
export const importDisambiguations: readonly ImportDisambiguation[] = disambiguationRules.filter(
  (rule): rule is ImportDisambiguation => rule.kind === "underspecified-name",
);
export const nonIdentityPhraseRules: readonly Extract<DisambiguationRule, { kind: "non-identity-phrase" }>[] =
  disambiguationRules.filter(
    (rule): rule is Extract<DisambiguationRule, { kind: "non-identity-phrase" }> =>
      rule.kind === "non-identity-phrase",
  );

export const movementsById: ReadonlyMap<string, MovementDefinition> = new Map(
  movementDefinitions.map((movement) => [movement.id, movement]),
);
export const modifiersById: ReadonlyMap<string, MovementModifierDefinition> = new Map(
  movementModifierDefinitions.map((modifier) => [modifier.id, modifier]),
);
export const disambiguationsByNormalizedName: ReadonlyMap<string, DisambiguationRule> = new Map(
  disambiguationRules.map((rule) => [
    rule.kind === "underspecified-name" ? rule.normalizedName : rule.normalizedPhrase,
    rule,
  ]),
);
export const legacyExerciseIdRedirects: ReadonlyMap<string, string> = oecLegacyRedirects;

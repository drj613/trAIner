import { oecCatalog, oecCatalogItem } from "./oec";

export type {
  DisambiguationRule,
  GeneratedArtifact,
  ImportDisambiguation,
  ModifierCategory,
  MovementDefinition,
  MovementModifierDefinition,
} from "./registries";

export type ExerciseCatalogItem = {
  id: string;
  name: string;
  aliases: string[];
  equipment: string[];
  movementPatterns: string[];
  muscles: {
    primary: string[];
    secondary: string[];
  };
  tags: string[];
  movementId?: string;
  movementModifierIds: string[];
};

export const exerciseCatalog: ExerciseCatalogItem[] = oecCatalog;
export { oecCatalogItem };

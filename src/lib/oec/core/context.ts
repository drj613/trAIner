import type { MappingBundle } from "./mapping-types";
import type { RegistryBundle } from "./types";

declare const releaseChecked: unique symbol;

export interface ReleaseContext {
  readonly registry: RegistryBundle;
  readonly mapping: MappingBundle;
  readonly registrySha256: string;
  readonly mappingSha256: string;
  readonly [releaseChecked]: true;
}

export function createVerifiedContext(parts: {
  registry: RegistryBundle;
  mapping: MappingBundle;
  registrySha256: string;
  mappingSha256: string;
}): ReleaseContext {
  return parts as ReleaseContext;
}

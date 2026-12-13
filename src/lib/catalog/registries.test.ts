import {
  assertGeneratedArtifact,
  disambiguationRules,
  legacyExerciseIdRedirects,
  modifiersById,
  movementDefinitions,
  movementsById,
} from "./registries";

test("exposes OEC movement, modifier, redirect, and disambiguation registries", () => {
  expect(movementDefinitions.length).toBeGreaterThan(700);
  expect(movementsById.get("SQA1")).toMatchObject({ name: "Squat" });
  expect(modifiersById.get("EQBB")).toMatchObject({ name: "Barbell", identity: true });
  expect(legacyExerciseIdRedirects.get("barbell-curl")).toBe("SFA1.EQBB");
  expect(disambiguationRules).toEqual(expect.any(Array));
});

test("rejects generated artifacts with an unsupported schema version", () => {
  expect(() => assertGeneratedArtifact({ schemaVersion: 2, records: [] }, "fixture"))
    .toThrow("Unsupported fixture schema version: 2");
});

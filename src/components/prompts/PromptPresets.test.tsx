import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PromptPresetDocument } from "@/lib/programs/types";
import { DEFAULT_PERSONAS } from "@/lib/prompts/personas";
import { promptPresetRepo } from "@/lib/storage/promptPresetRepo";
import { PromptPresets } from "./PromptPresets";

jest.mock("@/lib/storage/promptPresetRepo", () => ({
  promptPresetRepo: { list: jest.fn(), save: jest.fn(), remove: jest.fn() },
}));

const repo = jest.mocked(promptPresetRepo);
const original: PromptPresetDocument = {
  id: "original", name: "Strength", personaIds: ["pl"], editedBlocks: {},
  fieldOn: { goals: false }, coachingOn: false, schemaOn: true,
  createdAt: "2026-01-01", updatedAt: "2026-01-01",
};

beforeEach(() => {
  jest.resetAllMocks();
  let rows = [original];
  repo.list.mockImplementation(async () => rows);
  repo.save.mockImplementation(async (preset) => {
    rows = [{ ...preset, updatedAt: "2026-02-01" }, ...rows];
  });
  repo.remove.mockImplementation(async (id) => { rows = rows.filter((p) => p.id !== id); });
});

function setup() {
  const user = userEvent.setup();
  const onLoad = jest.fn();
  render(<PromptPresets
    selectedIds={["rp", "pl"]}
    editedBlocks={{ rp: DEFAULT_PERSONAS.find((p) => p.id === "rp")!.block, pl: "Custom text" }}
    fieldOn={{ goals: true }}
    coachingOn
    routineFormat="json"
    onLoad={onLoad}
  />);
  return { user, onLoad };
}

it("saves a separate preset by keyboard, then identifies the selection when loaded", async () => {
  const { user, onLoad } = setup();
  const name = screen.getByRole("textbox", { name: "Preset name" });
  await user.type(name, "  Strength  {Enter}");
  const saved = repo.save.mock.calls[0][0];
  expect(saved).toMatchObject({
    name: "Strength", personaIds: ["rp", "pl"], fieldOn: { goals: true }, coachingOn: true, schemaOn: true, routineFormat: "json",
  });
  expect(saved.id).not.toEqual(original.id);
  expect(saved.editedBlocks).toEqual({ pl: "Custom text" });
  expect(name).toHaveValue("");
  expect(screen.getByText("Saved “Strength”.")).toBeVisible();
  const choices = screen.getAllByRole("button", { name: "Strength" });
  expect(choices).toHaveLength(2);
  await user.click(choices[0]);
  expect(onLoad).toHaveBeenCalledWith({ ...saved, updatedAt: "2026-02-01" });
  expect(screen.getByText("Loaded “Strength”.")).toBeVisible();
  expect(choices[0]).toHaveTextContent("Last loaded");
  expect(choices[1]).not.toHaveTextContent("Last loaded");
});

it("blocks a second submission until saving finishes and keeps the name on failure", async () => {
  let fail!: () => void;
  repo.save.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
  const { user } = setup();
  const name = screen.getByLabelText("Preset name");
  await user.type(name, "Mobility{Enter}{Enter}");
  expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
  expect(repo.save).toHaveBeenCalledTimes(1);
  await act(async () => fail());
  expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t save");
  expect(name).toHaveValue("Mobility");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("button", { name: "Mobility" })).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("preserves the deleted document and keeps Undo available if the restore fails", async () => {
  const { user, onLoad } = setup();
  await user.click(await screen.findByRole("button", { name: "Delete Strength" }));
  expect(screen.queryByRole("button", { name: "Strength" })).toBeNull();
  repo.save.mockRejectedValueOnce(new Error("Storage error"));
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t restore");
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(repo.save).toHaveBeenLastCalledWith(original);
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Strength" }));
  expect(onLoad).toHaveBeenCalledWith({ ...original, updatedAt: "2026-02-01" });
});

it("allows a failed read to be retried and keeps the row visible if deletion fails", async () => {
  repo.list.mockRejectedValueOnce(new Error("Storage error"));
  const { user } = setup();
  await user.click(await screen.findByRole("button", { name: "Retry" }));
  expect(screen.queryByRole("alert")).toBeNull();
  repo.remove.mockRejectedValueOnce(new Error("Storage error"));
  await user.click(screen.getByRole("button", { name: "Delete Strength" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t delete");
  expect(screen.getByRole("button", { name: "Strength" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

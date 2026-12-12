import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { PersonaInstructions } from "./PersonaInstructions";
import { DEFAULT_PERSONAS } from "@/lib/prompts/personas";

const persona = DEFAULT_PERSONAS[0];

function LiveInstructions({ initialText = persona.block }: { initialText?: string }) {
  const [text, setText] = useState(initialText);
  return (
    <>
      <PersonaInstructions name={persona.name} text={text} defaultText={persona.block} onChange={setText} />
      <div data-testid="prompt">{text}</div>
    </>
  );
}

test("shows labeled philosophy, methodology and principles without XML or an editor", () => {
  const { container } = render(<PersonaInstructions name={persona.name} text={persona.block} onChange={jest.fn()} />);
  expect(screen.getByRole("heading", { name: "Philosophy" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Methodology" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Programming principles" })).toBeVisible();
  expect(screen.getAllByRole("listitem").length).toBeGreaterThan(3);
  expect(container.textContent).not.toContain("<coach_persona>");
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});

test("edits a labeled principle while preserving the rest of the copied source", () => {
  const onChange = jest.fn();
  render(<PersonaInstructions name={persona.name} text={persona.block} onChange={onChange} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit coach details" }));
  fireEvent.change(screen.getByLabelText("Principle 1"), { target: { value: "Train consistently & patiently." } });
  const updated = onChange.mock.calls[0][0] as string;
  expect(updated).toContain("<principle>Train consistently &amp; patiently.</principle>");
  expect(updated).toContain(persona.block.match(/<methodology>[\s\S]*?<\/methodology>/)![0]);
});

test("custom instructions stay verbatim and can be edited without XML", () => {
  const onChange = jest.fn();
  render(<PersonaInstructions name={persona.name} text="My own instructions." onChange={onChange} />);
  expect(screen.getByText("My own instructions.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Edit coach details" }));
  fireEvent.change(screen.getByLabelText(persona.name), { target: { value: "New custom instructions." } });
  expect(onChange).toHaveBeenCalledWith("New custom instructions.");
});

test("shows live structured edits and cancels back to the last accepted version", () => {
  render(<LiveInstructions />);
  const edit = () => fireEvent.click(screen.getByRole("button", { name: "Edit coach details" }));
  const update = (value: string) => fireEvent.change(screen.getByLabelText("Principle 1"), { target: { value } });
  edit();
  expect(screen.getByLabelText("Philosophy")).toHaveFocus();
  update("First revision.");
  expect(screen.getByTestId("prompt")).toHaveTextContent("<principle>First revision.</principle>");
  fireEvent.click(screen.getByRole("button", { name: "Done editing" }));
  const accepted = screen.getByTestId("prompt").textContent;
  edit();
  update("New draft.");
  fireEvent.click(screen.getByRole("button", { name: "Cancel editing" }));
  expect(screen.getByRole("button", { name: "Edit coach details" })).toHaveFocus();
  expect(screen.getByTestId("prompt").textContent).toBe(accepted);
  expect(screen.getByText("First revision.")).toBeVisible();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});

test("explains a full replacement and keeps the original until custom instructions are written", () => {
  render(<LiveInstructions />);
  fireEvent.click(screen.getByRole("button", { name: "Write custom instructions" }));
  const editor = screen.getByLabelText(persona.name);
  expect(editor).toHaveFocus();
  expect(editor).toHaveAccessibleDescription(/replaces.*philosophy.*methodology.*principles/i);
  expect(editor).toHaveValue("");
  const prompt = screen.getByTestId("prompt");
  expect(prompt.textContent).toBe(persona.block);
  fireEvent.change(editor, { target: { value: "Custom coaching." } });
  expect(prompt.textContent).toBe("Custom coaching.");
  fireEvent.change(editor, { target: { value: "   " } });
  expect(prompt.textContent).toBe(persona.block);
  fireEvent.change(editor, { target: { value: "Another draft." } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel editing" }));
  expect(prompt.textContent).toBe(persona.block);
  expect(screen.queryByRole("button", { name: "Restore default" })).not.toBeInTheDocument();
});

test("restores a customized coach only after confirmation", () => {
  render(<LiveInstructions initialText="From my preset." />);
  const prompt = screen.getByTestId("prompt");
  const restore = () => fireEvent.click(screen.getByRole("button", { name: "Restore default" }));
  restore();
  expect(prompt.textContent).toBe("From my preset.");
  expect(screen.getByRole("button", { name: "Keep edits" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Keep edits" }));
  expect(prompt.textContent).toBe("From my preset.");
  restore();
  fireEvent.click(screen.getByRole("button", { name: "Confirm restore" }));
  expect(screen.getByRole("button", { name: "Edit coach details" })).toHaveFocus();
  expect(prompt.textContent).toBe(persona.block);
  expect(screen.getByRole("heading", { name: "Programming principles" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Restore default" })).not.toBeInTheDocument();
});

test.each(DEFAULT_PERSONAS)("prettifies $name without changing its source", (coach) => {
  const onChange = jest.fn();
  const { container } = render(<PersonaInstructions name={coach.name} text={coach.block} onChange={onChange} />);
  expect(screen.getByRole("heading", { name: "Programming principles" })).toBeVisible();
  expect(container.textContent).not.toMatch(/<\/?(?:coach_persona|principle|methodology|philosophy)>/);
  expect(onChange).not.toHaveBeenCalled();
});

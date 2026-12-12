import { useId, useLayoutEffect, useRef, useState } from "react";
import { PromptDetails } from "./PromptDetails";

type Field = { label: string; value: string; start: number; end: number };

function personaFields(text: string): Field[] | null {
  if (!/^\s*<coach_persona>[\s\S]*<\/coach_persona>\s*$/.test(text)) return null;
  const fields: Field[] = [];
  let principle = 0;
  for (const match of text.matchAll(/<(philosophy|methodology|principle)>([\s\S]*?)<\/\1>/g)) {
    const label = match[1] === "principle" ? `Principle ${++principle}` : match[1] === "philosophy" ? "Philosophy" : "Methodology";
    const start = match.index + match[1].length + 2;
    fields.push({ label, value: match[2].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&"), start, end: start + match[2].length });
  }
  const remainder = text.replace(/<(philosophy|methodology|principle)>[\s\S]*?<\/\1>/g, "").replace(/<\/?(?:coach_persona|programming_principles)>/g, "").trim();
  return fields.length && !remainder ? fields : null;
}

type GrowingInputProps = {
  label: string;
  value: string;
  onChange: (text: string) => void;
  descriptionId?: string;
  autoFocus?: boolean;
};

function GrowingInput({ label, value, onChange, descriptionId, autoFocus }: GrowingInputProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const input = ref.current;
    if (!input) return;
    const grow = () => {
      input.style.height = "auto";
      input.style.height = `${input.scrollHeight}px`;
    };
    grow();
    if (typeof ResizeObserver === "undefined") return;
    let width = input.clientWidth;
    const observer = new ResizeObserver(() => {
      if (input.clientWidth === width) return;
      width = input.clientWidth;
      grow();
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [value]);
  return (
    <label className="block min-w-0 text-sm">
      <span className="font-semibold">{label}</span>
      <textarea
        ref={ref}
        aria-label={label}
        aria-describedby={descriptionId}
        autoFocus={autoFocus}
        rows={3}
        className="input mt-2 w-full min-w-0 text-sm leading-relaxed"
        style={{ overflow: "hidden", resize: "none", overflowWrap: "anywhere" }}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

type PersonaInstructionsProps = {
  name: string;
  text: string;
  defaultText?: string;
  onChange: (text: string) => void;
};

export function PersonaInstructions({ name, text, defaultText, onChange }: PersonaInstructionsProps) {
  const [edit, setEdit] = useState<{ initial: string; customDraft?: string } | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const hintId = useId();
  const editButton = useRef<HTMLButtonElement>(null);
  const wasReviewing = useRef(true);
  const reviewing = !edit && !confirmRestore;
  useLayoutEffect(() => {
    if (reviewing && !wasReviewing.current) editButton.current?.focus();
    wasReviewing.current = reviewing;
  }, [reviewing]);

  const fields = personaFields(text);
  const updateField = (field: Field, value: string) => {
    const escaped = value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    onChange(text.slice(0, field.start) + escaped + text.slice(field.end));
  };

  return (
    <div className="stack min-w-0 mt-3" style={{ overflowWrap: "anywhere" }}>
      <div className="flex flex-wrap items-center gap-2">
        {edit ? (
          <>
            <button type="button" className="button" onClick={() => setEdit(null)}>Done editing</button>
            <button type="button" className="button secondary" onClick={() => {
              if (text !== edit.initial) onChange(edit.initial);
              setEdit(null);
            }}>Cancel editing</button>
          </>
        ) : confirmRestore && defaultText !== undefined ? (
          <>
            <p className="text-sm w-full">Replace your edits with this coach’s default instructions?</p>
            <button type="button" className="button secondary" autoFocus onClick={() => setConfirmRestore(false)}>
              Keep edits
            </button>
            <button type="button" className="btn danger" onClick={() => {
              onChange(defaultText);
              setConfirmRestore(false);
            }}>Confirm restore</button>
          </>
        ) : (
          <>
            <button
              ref={editButton}
              type="button"
              className="button secondary"
              onClick={() => setEdit({ initial: text, customDraft: fields ? undefined : text })}
            >
              Edit coach details
            </button>
            {fields && (
              <button type="button" className="button secondary" onClick={() => setEdit({ initial: text, customDraft: "" })}>
                Write custom instructions
              </button>
            )}
            {defaultText !== undefined && text !== defaultText && (
              <button type="button" className="btn ghost" onClick={() => setConfirmRestore(true)}>
                Restore default
              </button>
            )}
          </>
        )}
      </div>
      {edit?.customDraft !== undefined ? (
        <>
          <p id={hintId} className="text-sm muted">
            {personaFields(edit.initial)
              ? "Your text replaces this coach’s philosophy, methodology and principles in the prompt."
              : "Your edits update the prompt as you type."}{" "}
            Leave it blank to keep the previous instructions.
          </p>
          <GrowingInput
            label={name}
            value={edit.customDraft}
            descriptionId={hintId}
            autoFocus
            onChange={(draft) => {
              setEdit({ ...edit, customDraft: draft });
              onChange(draft.trim() ? draft : edit.initial);
            }}
          />
        </>
      ) : edit && fields ? (
        fields.map((field, index) => (
          <GrowingInput
            key={field.label}
            label={field.label}
            value={field.value}
            autoFocus={index === 0}
            onChange={(value) => updateField(field, value)}
          />
        ))
      ) : fields ? (
        <>
          {fields.filter((field) => !field.label.startsWith("Principle ")).map((field) => (
            <section key={field.label}>
              <h3 className="text-sm font-semibold">{field.label}</h3>
              <p className="text-sm leading-relaxed muted mt-2 whitespace-pre-wrap">{field.value}</p>
            </section>
          ))}
          <section>
            <h3 className="text-sm font-semibold">Programming principles</h3>
            <ul className="list-disc pl-5 space-y-2 mt-2 text-sm leading-relaxed muted">
              {fields.filter((field) => field.label.startsWith("Principle ")).map((field) => (
                <li key={field.label} className="whitespace-pre-wrap">{field.value}</li>
              ))}
            </ul>
          </section>
        </>
      ) : <PromptDetails text={text} />}
    </div>
  );
}

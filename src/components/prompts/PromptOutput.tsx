import { useEffect, useRef, useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, ChevronUp, Copy, Eye, FileText, X } from "lucide-react";
import { markPromptCopied } from "@/lib/workspace/onboarding";
import { StudioSheet } from "./StudioSheet";

type PromptOutputProps = {
  format: "Markdown" | "JSON";
  mobileRequirements?: ReactElement;
  prompt: string;
  loading: boolean;
  coachCount: number;
  fieldCount: number;
  hasBrief: boolean;
  hasRecap: boolean;
  hasConstraints: boolean;
  coachingOn: boolean;
};

export function PromptOutput({ format, mobileRequirements, prompt, loading, coachCount, fieldCount, hasBrief, hasRecap, hasConstraints, coachingOn }: PromptOutputProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);
  const [manual, setManual] = useState(false);
  const [copied, setCopied] = useState("");
  const isCopied = copied === prompt && !loading;
  const count = prompt.length.toLocaleString();
  const sections = [
    ["Routine brief", hasBrief ? "Included" : "None"],
    ["Training recap", hasRecap ? "Included" : "None"],
    ["Coaches", String(coachCount)],
    ["Profile fields", String(fieldCount)],
    ["Injuries", hasConstraints ? "Included" : "None"],
    ["Extra coaching", coachingOn ? "On" : "Off"],
    ["Routine format", format],
  ];

  useEffect(() => {
    if (!preview) return;
    if (!dialog.current?.open) dialog.current?.showModal();
    if (manual) text.current?.select();
  }, [preview, manual]);

  function didCopy() {
    markPromptCopied();
    setCopied(prompt);
    setManual(false);
    dialog.current?.close();
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      didCopy();
    } catch {
      setCopied("");
      setManual(true);
      setPreview(true);
    }
  }

  const breakdown = (
    <>
      <div className="studio-heading">
        <h2><FileText />Your prompt</h2>
        <span className="studio-count">{loading ? "Loading…" : `${count} chars`}</span>
      </div>
      <dl className="studio-breakdown">
        {sections.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
    </>
  );
  const handoff = (
    <div className="studio-handoff">
      <h3>Using your prompt</h3>
      <p>Paste it into your AI chat. Discuss your routine first, then say <code>GENERATE IT</code> to get the {format} routine.</p>
      <Link to="/import">Go to Import <ArrowRight size={15} aria-hidden /></Link>
    </div>
  );

  return (
    <section aria-label="Copy complete prompt" className="panel studio-panel studio-output">
      {!mobileRequirements && breakdown}
      <div className="studio-actions">
        {mobileRequirements && (
          <StudioSheet
            label="Prompt details"
            className="studio-meta"
            trigger={
              <>
                <FileText size={14} aria-hidden />
                {loading ? "Loading…" : `${count} chars`} · {format}
                <ChevronUp size={15} aria-hidden />
              </>
            }
          >
            <div className="studio-panel">
              {breakdown}
              {handoff}
            </div>
            {mobileRequirements}
          </StudioSheet>
        )}
        <button type="button" className="button secondary" disabled={loading} onClick={() => setPreview(true)}>
          <Eye size={16} aria-hidden />Preview
        </button>
        <button type="button" className="button" disabled={loading} onClick={copyPrompt}>
          {isCopied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
          Copy prompt<span className="sr-only"> · {count} chars</span>
        </button>
        {isCopied && (
          <div className="studio-copied">
            <p role="status"><Check size={15} aria-hidden />Copied the complete prompt.</p>
            <Link to="/import">Go to Import <ArrowRight size={14} aria-hidden /></Link>
            <span>Paste in your AI chat. Send <code>GENERATE IT</code> when ready.</span>
          </div>
        )}
      </div>
      {!mobileRequirements && handoff}
      {preview && (
        <dialog
          className="studio-preview"
          aria-labelledby="preview-title"
          ref={dialog}
          onClose={() => { setPreview(false); setManual(false); }}
        >
          <div className="studio-heading">
            <h2 id="preview-title">Prompt preview</h2>
            <button type="button" className="btn ghost" aria-label="Close preview" onClick={() => dialog.current?.close()}>
              <X size={18} />
            </button>
          </div>
          {manual ? (
            <p role="alert">Clipboard access is unavailable. Select the text and use your device’s Copy command.</p>
          ) : (
            <p className="studio-caption">Review the exact text you’ll share with your AI chat.</p>
          )}
          <textarea
            ref={text}
            className="input"
            readOnly
            aria-label="Complete prompt"
            value={prompt}
            onCopy={(event) => {
              const input = event.currentTarget;
              if (input.selectionStart === 0 && input.selectionEnd === prompt.length) {
                // Keep the selection alive until the browser finishes the copy.
                requestAnimationFrame(didCopy);
              }
            }}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="button secondary" onClick={() => text.current?.select()}>Select all</button>
            <button type="button" className="button" onClick={copyPrompt}>
              <Copy size={16} aria-hidden />{manual ? "Try again" : "Copy prompt"}
            </button>
          </div>
        </dialog>
      )}
    </section>
  );
}

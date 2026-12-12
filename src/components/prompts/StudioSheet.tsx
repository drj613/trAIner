import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronRight, UserRound, UsersRound } from "lucide-react";
import type { CoachPersona } from "@/lib/prompts/personas";

type StudioSheetProps = {
  label: string;
  trigger: ReactNode;
  className: string;
  toolbar?: HTMLElement | null;
  children: ReactNode;
};

export function StudioSheet({ label, trigger, className, toolbar, children }: StudioSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const button = (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={label}
      className={className}
      onClick={() => dialog.current?.showModal()}
    >
      {trigger}
    </button>
  );

  return (
    <>
      {toolbar ? createPortal(button, toolbar) : button}
      <dialog className="studio-sheet" aria-label={label} ref={dialog}>
        <div className="studio-sheet-body" tabIndex={-1}>{children}</div>
        <button type="button" className="button" onClick={() => dialog.current?.close()}>
          <Check size={18} aria-hidden />Done
        </button>
      </dialog>
    </>
  );
}

export function CoachCard({ selected, children }: { selected: CoachPersona[]; children: ReactNode }) {
  const [first] = selected;
  const initials = first?.name.split(" ").map((word) => word[0]).join("").slice(0, 2);
  const extra = selected.slice(1).map(({ name }) => name).join(" · ");
  return (
    <section className="panel studio-panel">
      <div className="studio-heading">
        <h2><UsersRound />Coaches</h2>
        <span>{selected.length} selected</span>
      </div>
      <StudioSheet
        label={first ? `Choose coaches, currently ${selected.map(({ name }) => name).join(", ")}` : "Choose coaches"}
        className="studio-card-link studio-coach-link"
        trigger={
          <>
            <span className="studio-monogram" aria-hidden>{initials || <UsersRound size={18} />}</span>
            <span>
              <strong>{first?.name ?? "Choose coaches"}</strong>
              <span className="studio-caption">{extra || first?.tags.slice(1).map((tag) => tag[0].toUpperCase() + tag.slice(1)).join(" · ") || "Browse coaching styles"}</span>
            </span>
            <ChevronRight size={18} aria-hidden />
          </>
        }
      >
        {children}
      </StudioSheet>
    </section>
  );
}

export function ProfileCard({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <StudioSheet
      label={`Profile details, ${summary}`}
      className="studio-card-link studio-profile-link"
      trigger={
        <>
          <UserRound size={18} aria-hidden />
          <span>
            <strong>Profile details</strong>
            <span className="studio-caption">{summary}</span>
          </span>
          <ChevronRight size={18} aria-hidden />
        </>
      }
    >
      {children}
    </StudioSheet>
  );
}

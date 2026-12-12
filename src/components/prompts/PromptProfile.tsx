import { Link } from "react-router-dom";
import { UserRound, X } from "lucide-react";
import type { ProfileDocument } from "@/lib/programs/types";
import { INJURY_PRECAUTIONS, missingImportantFields, PROFILE_FIELDS, profileInjuries } from "@/lib/prompts/profileFields";
import { PromptDetails } from "./PromptDetails";
import { usePromptDraft } from "./PromptDraft";

type PromptProfileProps = {
  profile?: ProfileDocument;
  loading: boolean;
  enabled: Set<string>;
  constraints: string;
};

export function PromptProfile({ profile, loading, enabled, constraints }: PromptProfileProps) {
  const { draft: { fieldOn, injuries, injuryInput }, update } = usePromptDraft();
  const missing = profile ? missingImportantFields(profile, enabled, injuries) : [];
  const trimmed = injuryInput.trim();
  const saved = profile ? profileInjuries(profile) : [];
  const duplicate = injuries.includes(trimmed) || saved.includes(trimmed);
  const canAdd = fieldOn.injuries && trimmed && !duplicate;

  function addInjury() {
    if (canAdd) update({ injuries: [...injuries, trimmed], injuryInput: "" });
  }

  function toggle(key: string) {
    update({ fieldOn: { ...fieldOn, [key]: !fieldOn[key] } });
  }

  return (
    <section className="panel studio-panel" aria-labelledby="profile-fields">
      <div className="studio-heading">
        <h2 id="profile-fields"><UserRound />Profile details</h2>
        {!loading && <Link to="/profile">{profile ? "Edit profile" : "Set up profile"}</Link>}
      </div>
      {loading ? <p className="studio-caption">Loading profile…</p> : !profile ? (
        <p className="studio-caption" role="alert">No profile found. Add your goals, equipment and schedule to personalize this prompt.</p>
      ) : (
        <>
          <p className="studio-caption">Choose which details to share with your AI chat.</p>
          {missing.length > 0 && <p className="studio-note" role="note">Missing from this prompt — {missing.map((field) => field.label).join(", ")}.</p>}
          <div className="studio-fields">
            {PROFILE_FIELDS.filter((field) => field.group === "profile").map(({ key, label, render }) => {
              const value = render(profile);
              return (
                <section key={key} aria-label={`${label} prompt section`} className="studio-field">
                  <label className="studio-toggle">
                    <input type="checkbox" checked={fieldOn[key]} onChange={() => toggle(key)} />
                    {label}
                  </label>
                  {!fieldOn[key] ? (
                    <p className="studio-caption">Excluded from the copied prompt</p>
                  ) : !value ? (
                    <p className="studio-caption">No saved value</p>
                  ) : value.startsWith(`${label}: `) ? (
                    <p className="studio-caption">{value.slice(label.length + 2)}</p>
                  ) : (
                    <PromptDetails text={value} />
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
      <section className="studio-injuries" aria-label="Injuries prompt section">
        <label className="studio-toggle">
          <input type="checkbox" checked={fieldOn.injuries} onChange={() => toggle("injuries")} />
          Injuries
        </label>
        {!fieldOn.injuries ? (
          <p className="studio-caption">Excluded from the copied prompt, including temporary injuries.</p>
        ) : constraints ? (
          <>
            {saved.length > 0 && (
              <ul className="studio-caption pl-5">
                {saved.map((item, index) => <li key={index}>{item}</li>)}
              </ul>
            )}
            <details className="studio-details">
              <summary>Injury precautions</summary>
              <p className="studio-caption">{INJURY_PRECAUTIONS}</p>
            </details>
          </>
        ) : (
          <p className="studio-caption">Temporary injuries apply to this prompt only.</p>
        )}
        {injuries.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {injuries.map((injury) => (
              <button
                type="button"
                key={injury}
                className="btn studio-injury"
                aria-label={`Remove ${injury}`}
                onClick={() => update({ injuries: injuries.filter((item) => item !== injury) })}
              >
                <span>{injury}</span><X size={15} aria-hidden />
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2">
          <input
            className="input min-w-0 flex-1"
            aria-label="Temporary injury"
            placeholder="Add a temporary injury…"
            disabled={!fieldOn.injuries}
            value={injuryInput}
            onChange={(event) => update({ injuryInput: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) addInjury();
            }}
          />
          <button type="button" className="button secondary" disabled={!canAdd} onClick={addInjury}>Add</button>
        </div>
        {fieldOn.injuries && trimmed && (
          <p className="studio-caption">
            {duplicate ? "Already added to this prompt." : "Press Add or Enter to include this injury."}
          </p>
        )}
      </section>
    </section>
  );
}

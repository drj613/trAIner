"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Check, FileInput, ListPlus } from "lucide-react";
import { TrainingLogArt } from "./TrainingLogArt";
import { PageHeader } from "@/components/app/PageHeader";
import { Link, Navigate } from "react-router-dom";
import { logRepo } from "@/lib/storage/logRepo";
import { useLocalData } from "@/components/app/LocalDataProvider";
import { getRenderableDays } from "@/lib/programs/overrides";
import { resolveNextDay } from "@/lib/workout/dayResolver";
import { localDateString } from "@/lib/workout/localDate";
import { hasCopiedPrompt } from "@/lib/workspace/onboarding";

export function TodayClient() {
  const { programs, profile, loading } = useLocalData();
  const [dayResolving, setDayResolving] = useState(true);
  const [redirectTo, setRedirectTo] = useState<string | null>(null);

  const activeProgram = programs.find((p) => p.active) ?? programs[0];

  useEffect(() => {
    if (loading) return;
    if (!activeProgram) {
      setDayResolving(false);
      return;
    }
    const days = getRenderableDays(activeProgram);
    if (days.length === 0) {
      setDayResolving(false);
      return;
    }
    setDayResolving(true);
    let cancelled = false;
    logRepo
      .listForProgram(activeProgram.id)
      .then((logs) => {
        if (cancelled) return;
        const today = localDateString();
        const day = resolveNextDay(days, logs, today);
        if (day) setRedirectTo(`/programs/${activeProgram.id}/days/${day.id}`);
        setDayResolving(false);
      })
      .catch(() => {
        if (cancelled) return;
        if (days[0]) setRedirectTo(`/programs/${activeProgram.id}/days/${days[0].id}`);
        setDayResolving(false);
      });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, activeProgram?.id]);

  if (loading || dayResolving) {
    return <p className="muted">Loading…</p>;
  }

  if (redirectTo) return <Navigate to={redirectTo} replace />;

  const copied = hasCopiedPrompt();
  const steps = [
    {
      label: "Set up your profile",
      description: profile ? "Your training details are saved." : "Add your goals, schedule and equipment.",
      action: "Go to Profile",
      to: "/profile",
      done: !!profile,
    },
    {
      label: "Choose a coach in Prompt Studio",
      description: copied ? "You copied a prompt for your AI chat." : "Build a prompt to paste into your AI chat.",
      action: "Open studio",
      to: "/prompts",
      done: copied,
    },
    {
      label: "Import your routine",
      description: "Paste the routine from your chat and review the exercises.",
      action: "Open Import",
      to: "/import",
      done: false,
    },
  ];
  const current = copied ? 2 : steps.findIndex(step => !step.done);
  const today = new Date();

  return (
    <div className="today-onboarding">
      <PageHeader title="Today" action={
        <time dateTime={localDateString()} className="muted">
          {today.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}
        </time>
      } />
      <section aria-labelledby="setup-title" className="setup-guide">
        <div className="setup-intro">
          <div>
            <h2 id="setup-title">Plan your first routine</h2>
            <p>No active program yet. Start with a coach prompt or bring your own routine.</p>
            <div className="setup-progress">
              <span aria-hidden>{steps.map(step => <i key={step.to} data-done={step.done} />)}</span>
              {steps.filter(step => step.done).length} of {steps.length} steps complete
            </div>
          </div>
          <TrainingLogArt />
        </div>
        <ol className="onboarding-steps">
          {steps.map(({ label, description, to, done, action }, index) => (
            <li key={to}>
              <Link to={to} className="onboarding-step" aria-current={index === current ? "step" : undefined}>
                <span className="onboarding-marker" data-done={done} aria-hidden>
                  {done ? <Check size={17} /> : index + 1}
                </span>
                <span className="onboarding-copy">
                  <strong>{label}</strong>
                  <span>{description}</span>
                </span>
                <span className="onboarding-action">
                  {done ? "Done" : action} <ArrowRight size={15} aria-hidden />
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </section>
      <section className="onboarding-alternative">
        <h2>Already have a plan?</h2>
        <div className="flex flex-wrap gap-3">
          <Link to="/import" className="button secondary"><FileInput size={16} aria-hidden />Import routine</Link>
          <Link to="/programs/new" className="button secondary"><ListPlus size={17} aria-hidden />Build a routine manually</Link>
        </div>
      </section>
    </div>
  );
}

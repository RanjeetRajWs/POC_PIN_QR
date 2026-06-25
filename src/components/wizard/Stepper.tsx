"use client";

import Icon from "@/components/Icon";

export interface WizardStep {
  key: string;
  label: string;
}

/** Numbered step pills (matches the reference wizard). Completed steps and the
 *  current step are clickable; locked future steps are disabled. */
export default function Stepper({
  steps,
  current,
  unlockedThrough,
  onGo,
}: {
  steps: WizardStep[];
  current: number;
  unlockedThrough: number; // highest step index reachable
  onGo: (i: number) => void;
}) {
  return (
    <div className="stepper">
      {steps.map((s, i) => {
        const done = i < current;
        const active = i === current;
        const locked = i > unlockedThrough;
        return (
          <button
            key={s.key}
            className={`step-pill ${active ? "active" : ""} ${done ? "done" : ""}`}
            disabled={locked}
            onClick={() => !locked && onGo(i)}
          >
            <span className="step-no">{done ? <Icon name="check" size={13} /> : String(i + 1).padStart(2, "0")}</span>
            <span className="step-label">{s.label}</span>
            {locked && <span className="step-lock"><Icon name="lock" size={12} /></span>}
          </button>
        );
      })}
    </div>
  );
}

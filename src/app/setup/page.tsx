"use client";

import { useState } from "react";
import type { Site, ProjectTree } from "@/lib/types";
import { api } from "@/lib/api";
import Stepper, { type WizardStep } from "@/components/wizard/Stepper";
import StepProject from "@/components/wizard/StepProject";
import StepBuildings from "@/components/wizard/StepBuildings";
import StepReview from "@/components/wizard/StepReview";
import StepSelect, { flattenTree } from "@/components/wizard/StepSelect";
import StepBarcodes, { type GeneratedBarcode } from "@/components/wizard/StepBarcodes";

const STEPS: WizardStep[] = [
  { key: "building", label: "Building" },
  { key: "drawings", label: "Drawings" },
  { key: "review", label: "Floors & flats" },
  { key: "select", label: "Select flats" },
  { key: "barcodes", label: "Generate barcodes" },
];

export default function SetupWizard() {
  const [stepIdx, setStepIdx] = useState(0);
  const [project, setProject] = useState<Site | null>(null);
  const [tree, setTree] = useState<ProjectTree | null>(null);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [generated, setGenerated] = useState<GeneratedBarcode[]>([]);

  // Steps unlock as their prerequisite completes.
  const unlockedThrough = project ? (tree ? 4 : 2) : 0;

  async function loadTree(siteId: string) {
    const t = await api<ProjectTree>(`/api/projects/${siteId}/tree`);
    setTree(t);
    // Default everything to active/selected so all detected data is ready to use.
    setSelection(new Set(flattenTree(t).map((n) => n.key)));
    return t;
  }

  function reset() {
    setStepIdx(0);
    setProject(null);
    setTree(null);
    setSelection(new Set());
    setGenerated([]);
  }

  return (
    <>
      <div className="topbar">
        <div className="brand">
          Set up a new building <small>wizard</small>
        </div>
        <button className="btn ghost sm" onClick={reset}>
          Reset wizard
        </button>
      </div>

      <div className="container" style={{ maxWidth: 1100 }}>
        <p className="muted" style={{ marginTop: 0 }}>
          Name the building, upload its drawings to lay out floors → flats, pick exactly which flats
          you&apos;ll work on, then generate printable barcodes.
        </p>

        <Stepper
          steps={STEPS}
          current={stepIdx}
          unlockedThrough={unlockedThrough}
          onGo={(i) => setStepIdx(i)}
        />

        <div className="wizard-panel">
          {stepIdx === 0 && (
            <StepProject
              project={project}
              onSaved={(s) => {
                setProject(s);
                setStepIdx(1);
              }}
            />
          )}

          {stepIdx === 1 && project && (
            <StepBuildings
              siteId={project.id}
              onBack={() => setStepIdx(0)}
              onComplete={async () => {
                await loadTree(project.id);
                setStepIdx(2);
              }}
            />
          )}

          {stepIdx === 2 && tree && (
            <StepReview tree={tree} onBack={() => setStepIdx(1)} onNext={() => setStepIdx(3)} />
          )}

          {stepIdx === 3 && tree && (
            <StepSelect
              tree={tree}
              setTree={setTree}
              selection={selection}
              setSelection={setSelection}
              onBack={() => setStepIdx(2)}
              onNext={() => setStepIdx(4)}
            />
          )}

          {stepIdx === 4 && tree && project && (
            <StepBarcodes
              siteId={project.id}
              selection={selection}
              generated={generated}
              setGenerated={setGenerated}
              onBack={() => setStepIdx(3)}
            />
          )}
        </div>
      </div>
    </>
  );
}

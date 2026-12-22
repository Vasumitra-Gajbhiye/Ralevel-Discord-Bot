"use client";

import { useEffect, useState } from "react";
import {
  RESOURCES,
  RESOURCE_KINDS,
  getResourceTitle,
} from "@ralevel/shared/resourceCatalogue";
import { STUDY_COURSES } from "@ralevel/shared/studySources";

export type DefinitionExtras = {
  example: string;
  confusedTerm: string;
  confusedNote: string;
  resourceId: string;
  forRevision: number;
  reviewedBy: string;
  reviewedAt: string;
};

type Props = {
  definition: {
    _id: string;
    term: string;
    definition: string;
    revision?: number;
    extras?: DefinitionExtras;
  };
  scope: string;
  onClose: () => void;
  onSaved: () => void;
};

/** An example is hidden once the definition it was reviewed with changes. */
export function isExtrasOutdated({ extras, revision }: Props["definition"]) {
  return Boolean(extras) && extras?.forRevision !== (revision ?? 1);
}

/** Add, check or withdraw what /define shows under a definition. */
export function ExtrasModal({ definition, scope, onClose, onSaved }: Props) {
  const { extras } = definition;
  const [form, setForm] = useState({
    example: extras?.example ?? "",
    confusedTerm: extras?.confusedTerm ?? "",
    confusedNote: extras?.confusedNote ?? "",
    resourceId: extras?.resourceId ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !saving) onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [saving, onClose]);

  async function send(method: "PUT" | "DELETE") {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/definitions/${definition._id}/extras`, {
        method,
        headers: { "Content-Type": "application/json" },
        body:
          method === "PUT"
            ? JSON.stringify({ ...form, revision: definition.revision ?? 1 })
            : undefined,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? "Couldn’t save.");
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save.");
      setSaving(false);
    }
  }

  const set = (field: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [field]: e.target.value });

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={saving ? undefined : onClose}
    >
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="extras-modal-title"
        style={{ maxHeight: "90vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="extras-modal-title">
          {definition.term} ({scope})
        </h3>
        <p>{definition.definition}</p>
        {isExtrasOutdated(definition) ? (
          <p style={{ color: "var(--warn-text)" }}>
            ⚠ The definition changed after this was reviewed, so members can’t see it. Check it
            against the text above, then save it again.
          </p>
        ) : null}
        <form
          className="modal-form"
          onSubmit={(e) => {
            e.preventDefault();
            void send("PUT");
          }}
        >
          <div className="field">
            <label htmlFor="extras-example">Short example</label>
            <textarea
              id="extras-example"
              value={form.example}
              maxLength={500}
              rows={3}
              disabled={saving}
              onChange={set("example")}
            />
          </div>
          <div className="field">
            <label htmlFor="extras-confused-term">Commonly confused with</label>
            <input
              id="extras-confused-term"
              value={form.confusedTerm}
              maxLength={100}
              placeholder="e.g. Potential difference"
              disabled={saving}
              onChange={set("confusedTerm")}
            />
          </div>
          <div className="field">
            <label htmlFor="extras-confused-note">How they differ</label>
            <textarea
              id="extras-confused-note"
              value={form.confusedNote}
              maxLength={300}
              rows={2}
              disabled={saving}
              onChange={set("confusedNote")}
            />
          </div>
          <div className="field">
            <label htmlFor="extras-resource">Source or study link</label>
            <select
              id="extras-resource"
              value={form.resourceId}
              disabled={saving}
              onChange={set("resourceId")}
            >
              <option value="">None</option>
              {Object.values(STUDY_COURSES).map((course) => (
                <optgroup key={course.code} label={`${course.name} ${course.code}`}>
                  {RESOURCES.filter((r) => r.course === course.code && !r.paper).map((r) => (
                    <option key={r.id} value={r.id}>
                      {getResourceTitle(r)} ({RESOURCE_KINDS[r.kind]})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <span className="muted" style={{ fontSize: "0.8rem" }}>
              Shown only while Resource finder is on in Study tools.
            </span>
          </div>
          {extras ? (
            <p className="muted" style={{ fontSize: "0.8rem" }}>
              Last reviewed by {extras.reviewedBy} on{" "}
              {new Date(extras.reviewedAt).toLocaleDateString()}.
            </p>
          ) : null}
          {error ? <p className="modal-error">{error}</p> : null}
          <div className="modal-actions">
            {extras ? (
              <button
                type="button"
                className="btn btn-danger"
                disabled={saving}
                onClick={() => void send("DELETE")}
              >
                Withdraw
              </button>
            ) : null}
            <button type="button" className="btn" disabled={saving} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              Save as reviewed
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

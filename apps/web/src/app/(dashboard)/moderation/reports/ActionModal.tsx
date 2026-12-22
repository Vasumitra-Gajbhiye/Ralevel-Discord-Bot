"use client";

import { useEffect, useState } from "react";
import {
  REPORT_ACTIONS,
  REPORT_REASON_MAX,
  REPORT_RETENTION_DAYS,
  type ReportAction,
} from "@ralevel/db/reportConfig";

const EFFECTS: Record<ReportAction, string> = {
  claim: "The case is assigned to you, so others know you're on it.",
  release: "The case goes back to the queue for anyone to claim.",
  escalate:
    "The case moves to the top without an assignee, and admins are pinged if a staff channel is set.",
  dismiss: `Closes the case with nothing to act on. It's deleted after ${REPORT_RETENTION_DAYS} days.`,
  resolve: `Closes the case as dealt with. It's deleted after ${REPORT_RETENTION_DAYS} days.`,
};

type Props = {
  action: ReportAction;
  saving: boolean;
  error: string | null;
  onSubmit: (reason: string) => void;
  onClose: () => void;
};

/** Asks for the reason that is recorded with every action. */
export function ActionModal({ action, saving, error, onSubmit, onClose }: Props) {
  const [reason, setReason] = useState(action === "claim" ? "Reviewing" : "");

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !saving) onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [saving, onClose]);

  const { label } = REPORT_ACTIONS[action];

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
        aria-labelledby="report-action-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="report-action-title">{label} case</h3>
        <p>{EFFECTS[action]}</p>
        <form
          className="modal-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!saving) onSubmit(reason);
          }}
        >
          <div className="field">
            <label htmlFor="report-reason">Reason (only staff see this)</label>
            <textarea
              id="report-reason"
              rows={3}
              maxLength={REPORT_REASON_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={saving}
              autoFocus
              required
            />
          </div>
          {error ? <p className="modal-error">{error}</p> : null}
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={saving || !reason.trim()}
            >
              {saving ? "Saving…" : label}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

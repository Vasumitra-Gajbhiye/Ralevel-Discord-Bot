"use client";

import { useState } from "react";
import type { AnswerReview, ReportStaff } from "@ralevel/db";
import { ANSWER_ACTIONS, ANSWER_STATUSES, type AnswerAction } from "@ralevel/db/answerConfig";
import { buildWebsiteCopy, formatDay, topicLabel } from "./answerExport";

type Dates = "publishedAt" | "createdAt" | "updatedAt" | "expiresAt" | "history";
/** Dates arrive as strings. */
export type Answer = Omit<AnswerReview, Dates> & {
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
  history: (Omit<AnswerReview["history"][number], "at"> & { at: string })[];
};

const ACTIONS = Object.keys(ANSWER_ACTIONS) as AnswerAction[];
const staffName = (staff: ReportStaff | null) => (staff ? staff.name || staff.email : "The helper");
const actionLabel = (action: Answer["history"][number]["action"]) =>
  action === "nominate"
    ? "Suggested"
    : action === "resubmit"
      ? "Sent again"
      : ANSWER_ACTIONS[action].label;

const multiline = { margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;

function WebsiteCopy({ answer }: { answer: Answer }) {
  const [result, setResult] = useState("");
  const text = buildWebsiteCopy(answer);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setResult("Copied.");
    } catch {
      setResult("Couldn’t copy. Select the text instead.");
    }
  }

  return (
    <details>
      <summary>Copy for the website</summary>
      <div className="field" style={{ marginTop: "0.5rem" }}>
        <textarea
          readOnly
          rows={8}
          value={text}
          aria-label="Text for the website, in Markdown"
          onFocus={(e) => e.target.select()}
        />
      </div>
      <div className="row" style={{ marginTop: "0.5rem" }}>
        <button type="button" className="btn btn-sm" onClick={() => void copy()}>
          Copy
        </button>
        <span className="muted" role="status">
          {result}
        </span>
      </div>
    </details>
  );
}

type Props = {
  answer: Answer;
  disabled: boolean;
  onAction: (action: AnswerAction) => void;
};

/** One answer with everything a reviewer needs, readable on a phone. */
export function AnswerCard({ answer, disabled, onAction }: Props) {
  const { status, problems } = answer;
  const actions = ACTIONS.filter((action) => ANSWER_ACTIONS[action].from.includes(status));
  const blocked = [...new Set(actions.map((a) => problems[a]).filter((p) => p !== null))];

  return (
    <article className="card stack" aria-labelledby={`answer-${answer.id}`}>
      <div>
        <div className="row row-between">
          <h3 id={`answer-${answer.id}`} style={{ margin: 0, fontSize: "1rem" }}>
            <span className="muted">A{answer.answerNo}</span> {answer.title}
          </h3>
          <span className="badge">
            {answer.isExpired ? "Review date passed" : ANSWER_STATUSES[status]}
          </span>
        </div>
        <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
          {topicLabel(answer.topicId)} · exams in {answer.years} · check again by{" "}
          {formatDay(answer.reviewBy)}
        </p>
      </div>
      <p style={multiline}>{answer.explanation}</p>
      <div>
        <strong>Common mistake</strong>
        <p style={multiline}>{answer.misconception}</p>
      </div>
      <div>
        <strong>Source</strong>
        <p style={multiline}>{answer.source}</p>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: "0.85rem", overflowWrap: "anywhere" }}>
        {answer.origin === "reddit" ? (
          <>
            Inspired by{" "}
            <a
              href={answer.redditUrl}
              target="_blank"
              rel="noreferrer"
              style={{ color: "var(--accent)" }}
            >
              a public Reddit post
            </a>
            . Check that none of it was copied.
          </>
        ) : (
          "Inspired by a solved question. That doesn’t mean the answer was checked."
        )}
        {answer.url ? (
          <>
            {" "}
            Page:{" "}
            <a href={answer.url} target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}>
              {answer.url}
            </a>
            {status === "published" ? "" : " (not shown in /resource)"}
          </>
        ) : null}
        {answer.expiresAt
          ? ` Will be deleted ${new Date(answer.expiresAt).toLocaleDateString()}.`
          : ""}
      </p>
      {["approved", "published"].includes(status) ? <WebsiteCopy answer={answer} /> : null}
      <details>
        <summary className="muted">History ({answer.history.length})</summary>
        {answer.history.map((entry, index) => (
          <p key={index} style={{ margin: "0.4rem 0 0" }}>
            <strong>{actionLabel(entry.action)}</strong>
            <span className="muted" title={entry.by?.email}>
              {" "}
              · {staffName(entry.by)} · {new Date(entry.at).toLocaleString()}
            </span>
            {entry.reason ? (
              <span style={{ display: "block", overflowWrap: "anywhere" }}>{entry.reason}</span>
            ) : null}
          </p>
        ))}
      </details>
      {actions.length ? (
        <div className="row">
          {actions.map((action) => (
            <button
              key={action}
              type="button"
              className={`btn btn-sm ${["approve", "publish"].includes(action) ? "btn-primary" : ""}`}
              disabled={disabled || problems[action] !== null}
              onClick={() => onAction(action)}
            >
              {ANSWER_ACTIONS[action].label}
            </button>
          ))}
        </div>
      ) : null}
      {blocked.map((problem) => (
        <p key={problem} className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
          {problem}
        </p>
      ))}
    </article>
  );
}

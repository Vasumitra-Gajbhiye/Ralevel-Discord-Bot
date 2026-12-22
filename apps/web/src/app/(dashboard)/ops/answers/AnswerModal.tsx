"use client";

import { useEffect, useState } from "react";
import {
  ANSWER_ACTIONS,
  ANSWER_LIMITS,
  ANSWER_MAX_MONTHS,
  ANSWER_RETENTION_DAYS,
  addMonths,
  type AnswerAction,
  type AnswerContent,
} from "@ralevel/db/answerConfig";
import { STUDY_COURSES } from "@ralevel/shared/studySources";
import { STUDY_TOPICS, getSyllabusYears, getTopic } from "@ralevel/shared/studyTopics";

const EFFECTS: Record<AnswerAction, string> = {
  approve:
    "Approve it only if it’s correct for these exam years, original, and has no names, student messages or unreleased exam content. The website owner can then publish it.",
  request: "The helper sees your reason in Discord, without your name, and can send a new version.",
  reject: `The helper sees your reason in Discord, without your name. It’s deleted after ${ANSWER_RETENTION_DAYS} days.`,
  edit: "It leaves /resource and needs a new approval from someone else, then its page has to be confirmed again.",
  publish: "The page is opened once to check that it exists. Then /resource can show it.",
  withdraw: `It leaves /resource within 15 seconds and is deleted after ${ANSWER_RETENTION_DAYS} days. This doesn’t change the website: take the page down there too.`,
};
const DEFAULT_REASONS: Partial<Record<AnswerAction, string>> = {
  publish: "Compared with the page",
};

export type ActionFields = {
  reason: string;
  url?: string;
  confirmed?: boolean;
  content?: AnswerContent;
};

type Props = {
  action: AnswerAction;
  item: AnswerContent & { answerNo: number; url: string };
  saving: boolean;
  error: string | null;
  /** The answer changed meanwhile: what was typed can be copied, but not saved */
  stale: boolean;
  onSubmit: (fields: ActionFields) => void;
  onClose: () => void;
};

const TEXT_FIELDS = [
  { key: "title", label: "Title", rows: 1 },
  { key: "explanation", label: "Explanation", rows: 8 },
  { key: "misconception", label: "Common mistake", rows: 4 },
  { key: "source", label: "Source", rows: 1 },
] as const;

/** Asks for the reason that is recorded with every action, and what it needs. */
export function AnswerModal({ action, item, saving, error, stale, onSubmit, onClose }: Props) {
  const [reason, setReason] = useState(DEFAULT_REASONS[action] ?? "");
  const [url, setUrl] = useState(item.url);
  const [confirmed, setConfirmed] = useState(false);
  const [content, setContent] = useState<AnswerContent>({
    title: item.title,
    explanation: item.explanation,
    misconception: item.misconception,
    source: item.source,
    topicId: item.topicId,
    years: item.years,
    reviewBy: item.reviewBy,
  });
  const isEdit = action === "edit";

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      // An edit is too much typing to lose to a stray key or click.
      if (e.key === "Escape" && !saving && !isEdit) onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [saving, isEdit, onClose]);

  function setTopic(topicId: string) {
    const years = getSyllabusYears(getTopic(topicId)?.course ?? "");
    setContent((c) => ({
      ...c,
      topicId,
      years: years.includes(c.years) ? c.years : (years[0] ?? ""),
    }));
  }

  const { label } = ANSWER_ACTIONS[action];
  const isReady =
    reason.trim() !== "" &&
    !stale &&
    (action !== "publish" || (confirmed && url.trim() !== "")) &&
    (!isEdit || TEXT_FIELDS.every(({ key }) => content[key].trim()));

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={saving || isEdit ? undefined : onClose}
    >
      <div
        className="modal-panel"
        style={isEdit ? { maxWidth: "640px" } : undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby="answer-action-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="answer-action-title">
          {label} · A{item.answerNo}
        </h3>
        <p>{EFFECTS[action]}</p>
        <form
          className="modal-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (saving || !isReady) return;
            onSubmit({
              reason,
              ...(action === "publish" ? { url: url.trim(), confirmed } : {}),
              ...(isEdit ? { content } : {}),
            });
          }}
        >
          {isEdit ? (
            <>
              {TEXT_FIELDS.map(({ key, label: name, rows }) => (
                <div className="field" key={key}>
                  <label htmlFor={`answer-${key}`}>{name}</label>
                  <textarea
                    id={`answer-${key}`}
                    rows={rows}
                    style={rows === 1 ? { minHeight: 0 } : undefined}
                    maxLength={ANSWER_LIMITS[key]}
                    value={content[key]}
                    onChange={(e) => setContent((c) => ({ ...c, [key]: e.target.value }))}
                    disabled={saving}
                    required
                  />
                </div>
              ))}
              <div className="field">
                <label htmlFor="answer-topic">Topic</label>
                <select
                  id="answer-topic"
                  value={content.topicId}
                  onChange={(e) => setTopic(e.target.value)}
                  disabled={saving}
                >
                  {Object.values(STUDY_COURSES).map(({ code, name }) => (
                    <optgroup key={code} label={`${name} ${code}`}>
                      {STUDY_TOPICS.filter((t) => t.course === code).map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.ref} {t.title} ({t.level})
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              <div className="row">
                <div className="field">
                  <label htmlFor="answer-years">Exam years</label>
                  <select
                    id="answer-years"
                    value={content.years}
                    onChange={(e) => setContent((c) => ({ ...c, years: e.target.value }))}
                    disabled={saving}
                  >
                    {getSyllabusYears(getTopic(content.topicId)?.course ?? "").map((years) => (
                      <option key={years}>{years}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="answer-review-by">Check again by</label>
                  <input
                    id="answer-review-by"
                    type="date"
                    max={addMonths(new Date(), ANSWER_MAX_MONTHS)}
                    value={content.reviewBy}
                    onChange={(e) => setContent((c) => ({ ...c, reviewBy: e.target.value }))}
                    disabled={saving}
                    required
                  />
                </div>
              </div>
            </>
          ) : null}

          {action === "publish" ? (
            <>
              <div className="field">
                <label htmlFor="answer-url">Page address</label>
                <input
                  id="answer-url"
                  type="url"
                  placeholder="https://ralevel.com/…"
                  maxLength={ANSWER_LIMITS.url}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  disabled={saving}
                  autoFocus
                  required
                />
              </div>
              <label className="row" style={{ fontSize: "0.85rem", flexWrap: "nowrap" }}>
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  disabled={saving}
                />
                I’ve opened the page and its text matches the approved answer.
              </label>
            </>
          ) : null}

          <div className="field">
            <label htmlFor="answer-reason">Reason</label>
            <textarea
              id="answer-reason"
              rows={3}
              maxLength={ANSWER_LIMITS.reason}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={saving}
              autoFocus={!isEdit && action !== "publish"}
              required
            />
          </div>
          {error ? (
            <p className="modal-error" role="alert">
              {error}
              {stale ? " What you typed is still here to copy." : ""}
            </p>
          ) : null}
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose} disabled={saving}>
              {stale ? "Close" : "Cancel"}
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving || !isReady}>
              {saving ? "Saving…" : label}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

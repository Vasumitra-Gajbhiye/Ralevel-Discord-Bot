"use client";

import {
  FORMULA_CARDS,
  FORMULA_COURSES,
  getCardApprovalKey,
  getCardSources,
} from "@ralevel/shared/formulaCards";
import { STUDY_COURSES } from "@ralevel/shared/studySources";

type Props = {
  approvedCards: string[];
  onChange: (approvedCards: string[]) => void;
};

/** Lets a subject reviewer check each formula card and approve it for members. */
export function FormulaCardReview({ approvedCards, onChange }: Props) {
  const approvedCount = FORMULA_CARDS.filter((card) =>
    approvedCards.includes(getCardApprovalKey(card)),
  ).length;

  return (
    <div className="card stack">
      <div>
        <h3 style={{ margin: 0, fontSize: "1rem" }}>
          Formula cards ({approvedCount} of {FORMULA_CARDS.length} approved)
        </h3>
        <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
          Members only see approved cards. Ask someone who knows the subject to compare each
          card with its source before you approve it. If a card is edited later, it is hidden
          until it is approved again.
        </p>
      </div>
      {FORMULA_COURSES.map((code) => STUDY_COURSES[code]).map((course) => (
        <div key={course.code} className="stack" style={{ gap: "0.75rem" }}>
          <strong>
            {course.name} {course.code}
          </strong>
          {FORMULA_CARDS.filter((card) => card.course === course.code).map((card) => {
            const key = getCardApprovalKey(card);
            const approved = approvedCards.includes(key);
            const outdated =
              !approved && approvedCards.some((k) => k.startsWith(`${card.id}:`));
            return (
              <div
                key={card.id}
                style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start" }}
              >
                <input
                  id={`approve-${card.id}`}
                  type="checkbox"
                  style={{ marginTop: "0.2rem" }}
                  checked={approved}
                  onChange={(e) => {
                    // Also drops approvals of older versions of this card.
                    const others = approvedCards.filter((k) => !k.startsWith(`${card.id}:`));
                    onChange(e.target.checked ? [...others, key] : others);
                  }}
                />
                <div style={{ minWidth: 0 }}>
                  <label htmlFor={`approve-${card.id}`}>
                    {card.name}: {card.equation}
                  </label>
                  {outdated ? (
                    <div style={{ fontSize: "0.85rem", color: "var(--warn-text)" }}>
                      ⚠ Changed since it was approved, so it is hidden.
                    </div>
                  ) : null}
                  <div className="muted" style={{ fontSize: "0.85rem" }}>
                    {card.variables
                      .map((v) => `${v.symbol} = ${v.meaning} (${v.unit})`)
                      .join("; ")}
                    <br />
                    {card.note}
                    <br />
                    {card.level}. Page {card.page}, {card.section}:{" "}
                    {getCardSources(card).map((source, i) => (
                      <span key={source.url}>
                        {i > 0 ? ", " : null}
                        <a href={source.url} target="_blank" rel="noreferrer">
                          {source.title} {source.years}
                        </a>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

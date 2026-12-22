"use client";

import { useEffect, useMemo, useState } from "react";
import { OTHER_TOPIC } from "@ralevel/shared/studyTopics";
import { topicLabel } from "./answerExport";

type Totals = { searches: number; stillStuck: number; questions: number };
type Row = Partial<Totals> & { month: string; topicId: string };

const PERIODS = [1, 3, 12];

/** UTC month, `back` months ago: "2026-12" */
function monthsAgo(back: number): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1))
    .toISOString()
    .slice(0, 7);
}

const sum = ({ searches, stillStuck, questions }: Totals) => searches + stillStuck + questions;

function totalByTopic(rows: Row[], months: number): [string, Totals][] {
  const since = monthsAgo(months - 1);
  const totals = new Map<string, Totals>();
  for (const row of rows) {
    if (row.month < since) continue;
    const t = totals.get(row.topicId) ?? { searches: 0, stillStuck: 0, questions: 0 };
    totals.set(row.topicId, {
      searches: t.searches + (row.searches ?? 0),
      stillStuck: t.stillStuck + (row.stillStuck ?? 0),
      questions: t.questions + (row.questions ?? 0),
    });
  }
  return [...totals].sort(
    ([a, x], [b, y]) =>
      Number(a === OTHER_TOPIC) - Number(b === OTHER_TOPIC) || sum(y) - sum(x),
  );
}

/** What students couldn't find, to choose what to write next. Totals only. */
export function TopicGaps() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState(false);
  const [months, setMonths] = useState(3);

  useEffect(() => {
    fetch("/api/study/topic-gaps")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(res.statusText))))
      .then((data) => setRows(data.items))
      .catch(() => setError(true));
  }, []);

  const totals = useMemo(() => totalByTopic(rows ?? [], months), [rows, months]);

  return (
    <div className="card stack" style={{ marginTop: "1rem" }}>
      <div className="row row-between">
        <h3 style={{ margin: 0, fontSize: "1rem" }}>What students couldn’t find</h3>
        <div className="row">
          {PERIODS.map((period) => (
            <button
              key={period}
              type="button"
              className={`btn btn-sm ${period === months ? "btn-primary" : ""}`}
              aria-pressed={period === months}
              onClick={() => setMonths(period)}
            >
              {period === 1 ? "This month" : `${period} months`}
            </button>
          ))}
        </div>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
        Totals only: searches, questions and names are never stored. Counted while community
        answers are on. Searches and questions that don’t name a syllabus topic are under Other.
      </p>
      {error ? <p className="status err">Couldn’t load the totals.</p> : null}
      {!error && !rows ? <p className="muted">Loading…</p> : null}
      {rows && !totals.length ? <p className="muted">Nothing counted yet.</p> : null}
      {totals.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Topic</th>
                <th>Searches without a match</th>
                <th>Still stuck</th>
                <th>Help questions</th>
              </tr>
            </thead>
            <tbody>
              {totals.map(([topicId, t]) => (
                <tr key={topicId}>
                  <td>{topicId === OTHER_TOPIC ? "Other" : topicLabel(topicId)}</td>
                  <td>{t.searches}</td>
                  <td>{t.stillStuck}</td>
                  <td>{t.questions}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useGuildConfig } from "@/lib/useGuildConfig";

type Row = {
  month: string;
  subjectId: string;
  asked: number;
  invalid: number;
  replied: number;
  replyMinutes: number;
  unanswered: number;
  solved: number;
  pings: number;
};

function formatWait({ replied, replyMinutes }: Row): string {
  if (!replied) return "—";
  const minutes = Math.round(replyMinutes / replied);
  return minutes < 120 ? `${minutes} min` : `${(minutes / 60).toFixed(1)} h`;
}

/** Monthly help queue totals, to see whether questions get answered. */
export function HelpTotals() {
  const { config } = useGuildConfig();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetch("/api/study/help-stats")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(res.statusText))))
      .then((data) => setRows(data.items))
      .catch(() => setError(true));
  }, []);

  const subjectName = (id: string) =>
    config?.examLocking?.subjects?.find((s) => s.id === id)?.label ?? id;

  return (
    <div className="card stack">
      <div>
        <h3 style={{ margin: 0, fontSize: "1rem" }}>Help queue totals</h3>
        <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
          By the month a question was asked, for the last 12 months. Helpers work through the
          queue itself with <span className="mono">/helper</span> in Discord. Choose its channels
          in <Link href="/settings/study">Study tools</Link>.
        </p>
      </div>
      {error ? <p className="status err">Couldn’t load the totals.</p> : null}
      {!error && !rows ? <p className="muted">Loading…</p> : null}
      {rows?.length === 0 ? <p className="muted">No questions yet.</p> : null}
      {rows?.length ? (
        <>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Subject</th>
                  <th>Valid questions</th>
                  <th>Got a reply</th>
                  <th>Average wait</th>
                  <th>No reply in 24 h</th>
                  <th>Solved</th>
                  <th>Role pings</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={`${row.month}:${row.subjectId}`}>
                    <td>{row.month}</td>
                    <td>{subjectName(row.subjectId)}</td>
                    <td>{row.asked - row.invalid}</td>
                    <td>{row.replied}</td>
                    <td>{formatWait(row)}</td>
                    <td>{row.unanswered}</td>
                    <td>{row.solved}</td>
                    <td>{row.pings}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
            Valid leaves out questions staff closed as duplicates or spam; the other columns
            include them. A reply is any message from someone else in the thread. The bot doesn’t
            read it, so it may not be an answer. Solved is only counted when the student marks a
            reply.
          </p>
        </>
      ) : null}
    </div>
  );
}

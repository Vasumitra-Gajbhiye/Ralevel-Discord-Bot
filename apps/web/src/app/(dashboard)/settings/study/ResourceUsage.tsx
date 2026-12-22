"use client";

import { useEffect, useState } from "react";
import { STUDY_COURSES } from "@ralevel/shared/studySources";

type Row = {
  _id: string;
  month: string;
  course: string;
  searches: number;
  clarified: number;
  noMatch: number;
  helpful: number;
  stillStuck: number;
};

/** Monthly /resource totals, to show which course needs more links. */
export function ResourceUsage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetch("/api/study/resource-stats")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(res.statusText))))
      .then((data) => setRows(data.items))
      .catch(() => setError(true));
  }, []);

  return (
    <div className="card stack">
      <div>
        <h3 style={{ margin: 0, fontSize: "1rem" }}>Study link searches</h3>
        <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
          Totals per course for the last 12 months. Who searched and what they typed are
          never stored.
        </p>
      </div>
      {error ? <p className="status err">Couldn’t load the totals.</p> : null}
      {rows?.length === 0 ? <p className="muted">No searches yet.</p> : null}
      {rows?.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Month</th>
                <th>Course</th>
                <th>Searches</th>
                <th>Asked for details</th>
                <th>No exact match</th>
                <th>Helpful</th>
                <th>Still stuck</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row._id}>
                  <td>{row.month}</td>
                  <td>
                    {STUDY_COURSES[row.course]
                      ? `${STUDY_COURSES[row.course].name} ${row.course}`
                      : "Not covered or not given"}
                  </td>
                  <td>{row.searches}</td>
                  <td>{row.clarified}</td>
                  <td>{row.noMatch}</td>
                  <td>{row.helpful}</td>
                  <td>{row.stillStuck}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

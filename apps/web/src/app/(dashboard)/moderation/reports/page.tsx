"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReportCaseView, ReportStaff } from "@ralevel/db";
import {
  REPORT_ACTIONS,
  REPORT_CATEGORIES,
  REPORT_STATUSES,
  getReportActionProblem,
  type ReportAction,
} from "@ralevel/db/reportConfig";
import { PageHeader } from "@/components/PageHeader";
import { Pagination } from "@/components/Pagination";
import { ActionModal } from "./ActionModal";

type View = "active" | "closed";
/** Dates arrive as strings. */
type Case = Omit<ReportCaseView, "createdAt" | "closedAt" | "expiresAt" | "history"> & {
  createdAt: string;
  closedAt: string | null;
  expiresAt: string | null;
  history: (Omit<ReportCaseView["history"][number], "at"> & { at: string })[];
};

const VIEWS: { id: View; label: string }[] = [
  { id: "active", label: "Needs review" },
  { id: "closed", label: "Closed" },
];

const staffName = (staff: ReportStaff) => staff.name || staff.email;

function formatAge(from: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(from).getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} days`;
}

/** "Suspected leak", or "Suspected leak (3), Scam (2)" when reporters disagree. */
function formatCategories({ categoryCounts }: Case): string {
  const used = REPORT_CATEGORIES.filter((c) => categoryCounts[c.id] > 0).sort(
    (a, b) => categoryCounts[b.id] - categoryCounts[a.id],
  );
  return used.length === 1
    ? used[0].label
    : used.map((c) => `${c.label} (${categoryCounts[c.id]})`).join(", ");
}

const actionLabel = (action: Case["history"][number]["action"]) =>
  action === "reopen" ? "Reopened by a new report" : REPORT_ACTIONS[action].label;

export default function ReportsPage() {
  const [view, setView] = useState<View>("active");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Case[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [viewerId, setViewerId] = useState("");
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState<{ item: Case; action: ReportAction } | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // Ignores a slow answer for a tab or page that's no longer open
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    latestLoad.current += 1;
    const thisLoad = latestLoad.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/reports?view=${view}&page=${page}`);
      const data = await res.json().catch(() => ({}));
      if (thisLoad !== latestLoad.current) return;
      setForbidden(res.status === 403);
      if (!res.ok) {
        // Nothing stays on screen for someone who has lost access.
        setItems([]);
        setTotal(0);
        if (res.status !== 403) throw new Error(data.error || "Couldn't load the reports");
        return;
      }
      setItems(data.items);
      setTotal(data.total);
      setPageSize(data.pageSize);
      setViewerId(data.viewerId);
      const lastPage = Math.max(1, Math.ceil(data.total / data.pageSize));
      if (page > lastPage) setPage(lastPage);
    } catch (e) {
      if (thisLoad !== latestLoad.current) return;
      setError(e instanceof Error ? e.message : "Couldn't load the reports");
    } finally {
      if (thisLoad === latestLoad.current) setLoading(false);
    }
  }, [view, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const closeModal = useCallback(() => {
    setPending(null);
    setActionError(null);
  }, []);

  function openView(next: View) {
    if (next === view) return;
    setView(next);
    setPage(1);
    setItems([]);
    setTotal(0);
    setStatus(null);
  }

  async function submit(reason: string) {
    if (!pending) return;
    const { item, action } = pending;
    setSaving(true);
    setActionError(null);
    setStatus(null);
    try {
      const res = await fetch(`/api/reports/${item.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, revision: item.revision, reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        closeModal();
        setStatus(`${REPORT_ACTIONS[action].label}: saved.`);
        await load();
        return;
      }
      if ([403, 404, 409].includes(res.status)) {
        // The case isn't what they were looking at anymore: show what it is now.
        closeModal();
        await load();
        setError(data.error || "This case changed. Check it and try again.");
        return;
      }
      throw new Error(data.error || "Couldn't save. Please try again.");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Couldn't save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (forbidden) {
    return (
      <>
        <PageHeader title="Reports" />
        <div className="card">
          <p style={{ margin: 0 }}>
            You don’t have access to private reports. Someone who does can give it to
            you in <Link href="/settings/access">Settings → Access</Link>.
          </p>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Reports"
        description="Messages that members reported privately. Who reported them is never shown."
      />
      <div className="card stack">
        <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
          Reports never punish anyone by themselves. Open the message, then use the usual
          tools: <span className="mono">/warn</span>, <span className="mono">/timeout</span>{" "}
          or <span className="mono">/ban</span> in Discord, and{" "}
          <Link href="/moderation/warnings">Warnings</Link>,{" "}
          <Link href="/moderation/notes">Notes</Link> and{" "}
          <Link href="/moderation/logs">Mod logs</Link> for history.
        </p>
        <div className="row row-between">
          <div className="row">
            {VIEWS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                className={`btn btn-sm ${view === id ? "btn-primary" : ""}`}
                aria-pressed={view === id}
                onClick={() => openView(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
            Refresh
          </button>
        </div>
        {error ? <p className="status err">{error}</p> : null}
        {status ? <p className="status ok">{status}</p> : null}

        {loading && items.length === 0 ? <p className="muted">Loading…</p> : null}
        {!loading && !error && items.length === 0 ? (
          <p className="muted">
            {view === "active" ? "Nothing needs review." : "No closed cases."}
          </p>
        ) : null}

        {items.length ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Age</th>
                  <th>Reports</th>
                  <th>Status</th>
                  <th>Assigned</th>
                  <th>Message</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>{formatCategories(item)}</td>
                    <td
                      title={new Date(item.createdAt).toLocaleString()}
                      style={{ whiteSpace: "nowrap" }}
                    >
                      {formatAge(item.createdAt)}
                    </td>
                    <td>{item.reportCount}</td>
                    <td>
                      <span className="badge">{REPORT_STATUSES[item.status]}</span>
                      {item.expiresAt ? (
                        <div className="muted" style={{ fontSize: "0.75rem" }}>
                          Will be deleted {new Date(item.expiresAt).toLocaleDateString()}
                        </div>
                      ) : null}
                    </td>
                    <td title={item.assignee?.email}>
                      {item.assignee
                        ? `${staffName(item.assignee)}${item.assignee.id === viewerId ? " (you)" : ""}`
                        : "—"}
                    </td>
                    <td>
                      <a
                        href={item.messageUrl}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: "var(--accent)" }}
                        title="The link won't open if the message was deleted"
                      >
                        Open in Discord
                      </a>
                      <div className="mono muted">by {item.authorId}</div>
                    </td>
                    <td>
                      <div className="row">
                        {(Object.keys(REPORT_ACTIONS) as ReportAction[])
                          .filter((action) => !getReportActionProblem(item, action, viewerId))
                          .map((action) => (
                            <button
                              key={action}
                              type="button"
                              className="btn btn-sm"
                              disabled={loading || saving}
                              onClick={() => setPending({ item, action })}
                            >
                              {REPORT_ACTIONS[action].label}
                            </button>
                          ))}
                      </div>
                      {item.history.length ? (
                        <details style={{ marginTop: "0.5rem" }}>
                          <summary className="muted">History ({item.history.length})</summary>
                          {item.history.map((entry, index) => (
                            <p key={index} style={{ margin: "0.4rem 0 0", maxWidth: "28rem" }}>
                              <strong>{actionLabel(entry.action)}</strong>
                              <span className="muted" title={entry.by?.email}>
                                {entry.by ? ` · ${staffName(entry.by)}` : ""} ·{" "}
                                {new Date(entry.at).toLocaleString()}
                              </span>
                              {entry.reason ? (
                                <span style={{ display: "block", overflowWrap: "anywhere" }}>
                                  {entry.reason}
                                </span>
                              ) : null}
                            </p>
                          ))}
                        </details>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        <Pagination
          page={page}
          pageSize={pageSize}
          total={total}
          loading={loading}
          onPageChange={setPage}
        />
      </div>

      {pending ? (
        <ActionModal
          action={pending.action}
          saving={saving}
          error={actionError}
          onSubmit={(reason) => void submit(reason)}
          onClose={closeModal}
        />
      ) : null}
    </>
  );
}

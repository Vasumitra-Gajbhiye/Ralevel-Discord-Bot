"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AnswerView } from "@ralevel/db";
import { ANSWER_ACTIONS, type AnswerAction } from "@ralevel/db/answerConfig";
import { PageHeader } from "@/components/PageHeader";
import { Pagination } from "@/components/Pagination";
import { AnswerCard, type Answer } from "./AnswerCard";
import { AnswerModal, type ActionFields } from "./AnswerModal";
import { TopicGaps } from "./TopicGaps";

const VIEWS: { id: AnswerView; label: string; empty: string }[] = [
  { id: "review", label: "To review", empty: "Nothing is waiting for review." },
  { id: "publish", label: "Waiting to be published", empty: "Nothing is waiting to be published." },
  { id: "live", label: "Published", empty: "Nothing is published yet." },
  {
    id: "update",
    label: "Needs an update",
    empty: "Nothing needs changes, and no review date has passed.",
  },
  { id: "closed", label: "Closed", empty: "Nothing was rejected or withdrawn in the last 90 days." },
];

export default function AnswersPage() {
  const [view, setView] = useState<AnswerView>("review");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Answer[]>([]);
  const [counts, setCounts] = useState<Record<AnswerView, number> | null>(null);
  const [pageSize, setPageSize] = useState(10);
  const [isIdentified, setIsIdentified] = useState(true);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState<{ item: Answer; action: AnswerAction } | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  // Ignores a slow answer for a tab or page that's no longer open
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    latestLoad.current += 1;
    const thisLoad = latestLoad.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/answers?view=${view}&page=${page}`);
      const data = await res.json().catch(() => ({}));
      if (thisLoad !== latestLoad.current) return;
      setForbidden(res.status === 403);
      if (!res.ok) {
        // Nothing stays on screen for someone who has lost access.
        setItems([]);
        setCounts(null);
        if (res.status !== 403) throw new Error(data.error || "Couldn't load the answers");
        return;
      }
      setItems(data.items);
      setCounts(data.counts);
      setPageSize(data.pageSize);
      setIsIdentified(data.isIdentified);
      const lastPage = Math.max(1, Math.ceil(data.total / data.pageSize));
      if (page > lastPage) setPage(lastPage);
    } catch (e) {
      if (thisLoad !== latestLoad.current) return;
      setError(e instanceof Error ? e.message : "Couldn't load the answers");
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
    setStale(false);
  }, []);

  function openView(next: AnswerView) {
    if (next === view) return;
    setView(next);
    setPage(1);
    setItems([]);
    setStatus(null);
  }

  async function submit(fields: ActionFields) {
    if (!pending) return;
    const { item, action } = pending;
    setSaving(true);
    setActionError(null);
    setStatus(null);
    try {
      const res = await fetch(`/api/answers/${item.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, revision: item.revision, ...fields }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        closeModal();
        setStatus(`A${item.answerNo} · ${ANSWER_ACTIONS[action].label}: saved.`);
        await load();
        return;
      }
      setActionError(data.error || "Couldn't save. Please try again.");
      if ([403, 404, 409].includes(res.status)) {
        // Not what they were looking at anymore. The form stays, so its text can be copied.
        setStale(true);
        await load();
      }
    } catch {
      setActionError("Couldn't save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const { empty } = VIEWS.find((v) => v.id === view)!;

  return (
    <>
      <PageHeader
        title="Community answers"
        description="Answers helpers suggest in Discord. Someone else reviews each one before it goes on ralevel.com and into /resource."
      />
      {forbidden ? (
        <div className="card">
          <p style={{ margin: 0 }}>
            You don’t have access to review answers. Someone who does can give it to you in{" "}
            <Link href="/settings/access">Settings → Access</Link>.
          </p>
        </div>
      ) : (
        <div className="stack">
          {isIdentified ? null : (
            <div className="card">
              <p style={{ margin: 0 }}>
                To approve or edit, another reviewer has to add your Discord ID in{" "}
                <Link href="/settings/access">Settings → Access</Link>. It shows which answers you
                suggested yourself, so nobody approves their own.
              </p>
            </div>
          )}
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
                  {counts ? ` (${counts[id]})` : ""}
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
          {!loading && !error && items.length === 0 ? <p className="muted">{empty}</p> : null}

          {items.map((item) => (
            <AnswerCard
              key={item.id}
              answer={item}
              disabled={loading || saving}
              onAction={(action) => setPending({ item, action })}
            />
          ))}
          <Pagination
            page={page}
            pageSize={pageSize}
            total={counts?.[view] ?? 0}
            loading={loading}
            onPageChange={setPage}
          />
        </div>
      )}
      <TopicGaps />

      {pending ? (
        <AnswerModal
          action={pending.action}
          item={pending.item}
          saving={saving}
          error={actionError}
          stale={stale}
          onSubmit={(fields) => void submit(fields)}
          onClose={closeModal}
        />
      ) : null}
    </>
  );
}

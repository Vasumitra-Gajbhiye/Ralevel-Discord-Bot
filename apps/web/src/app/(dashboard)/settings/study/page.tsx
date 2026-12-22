"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  DEFAULT_HELP_STAFF_ROLE_KEYS,
  STUDY_FEATURES,
  isScheduleConfirmed,
} from "@ralevel/db/studyConfig";
import type { StudyConfig } from "@ralevel/db";
import { ChannelIdPicker } from "@/components/ChannelIdPicker";
import { PageHeader, RestartBanner } from "@/components/PageHeader";
import { RolePicker } from "@/components/RolePicker";
import { SaveActions } from "@/components/SaveActions";
import { ConfigConflictError, useGuildConfig, type GuildConfigData } from "@/lib/useGuildConfig";
import { isDraftDirty, useUnsavedChanges } from "@/lib/unsaved-changes";
import { FormulaCardReview } from "./FormulaCardReview";
import { ResourceLinkReview } from "./ResourceLinkReview";
import { ResourceUsage } from "./ResourceUsage";

function normalizeDraft(config: GuildConfigData | null): StudyConfig | null {
  if (!config) return null;
  return {
    features: Object.fromEntries(
      STUDY_FEATURES.map(({ id }) => [id, config.study?.features?.[id] === true]),
    ),
    scheduleConfirmedUntil: config.study?.scheduleConfirmedUntil ?? "",
    approvedCards: config.study?.approvedCards ?? [],
    withdrawnResources: config.study?.withdrawnResources ?? [],
    reportChannelId: config.study?.reportChannelId ?? "",
    helpChannelIds: config.study?.helpChannelIds ?? [],
    helpStaffRoleKeys: config.study?.helpStaffRoleKeys ?? DEFAULT_HELP_STAFF_ROLE_KEYS,
  };
}

export default function StudySettingsPage() {
  const { config, loading, error, saving, status, save, reload } = useGuildConfig();
  const [draft, setDraft] = useState<StudyConfig | null>(null);
  // The last save was refused because these settings were changed elsewhere.
  const [isOutdated, setIsOutdated] = useState(false);

  const saved = useMemo(() => normalizeDraft(config), [config]);
  const current = draft ?? saved;
  const isDirty = useMemo(() => isDraftDirty(draft, saved), [draft, saved]);

  function onDiscard() {
    setDraft(null);
    if (isOutdated) {
      setIsOutdated(false);
      void reload();
    }
  }

  const { saveBarRef } = useUnsavedChanges({ isDirty, onDiscard });

  if (loading) return <p className="muted">Loading…</p>;
  if (!current || !config) {
    return <p className="status err">{error ?? "Failed to load config"}</p>;
  }

  const subjects = (config.examLocking?.subjects ?? []).filter((s) => s.enabled);
  const withoutChannels = subjects.filter((s) => s.channels.length === 0).length;
  const confirmed = isScheduleConfirmed(current);
  const { reportChannelId, helpChannelIds } = current;
  const pickedChannel = (id: string) => ({
    id,
    label: config.channels.find((c) => c.channelId === id)?.label || id,
  });
  // The bot can't check exam restrictions for these, so it refuses questions there.
  const examChannels = new Set(subjects.flatMap((s) => s.channels.map((c) => c.id)));
  const helpWithoutSubject = helpChannelIds.filter((id) => !examChannels.has(id));
  // Same matching as checkSubject in apps/bot/utils/definitionCards.js
  const examNames = new Set(
    (config.examLocking?.subjects ?? []).flatMap((s) => [s.id, s.label.trim().toLowerCase()]),
  );
  const unmatchedDefinitions = (config.definitions?.subjects ?? []).filter(
    (s) => !examNames.has(s.id) && !examNames.has(s.label.trim().toLowerCase()),
  );

  async function onSave() {
    if (!current || !config) return;
    try {
      await save({ study: current, studyRevision: config.studyRevision ?? 0 });
      setDraft(null);
    } catch (e) {
      // useGuildConfig keeps the message of any other error
      setIsOutdated(e instanceof ConfigConflictError);
    }
  }

  return (
    <>
      <PageHeader
        title="Study tools"
        description="Turn study features on or off, confirm the exam schedule they rely on, approve formula cards and withdraw study links."
      />
      <RestartBanner />
      {error && !isOutdated ? <p className="status err">{error}</p> : null}
      {status ? <p className="status ok">{status}</p> : null}

      <div className="stack">
        <div className="card stack">
          <div>
            <h3 style={{ margin: 0, fontSize: "1rem" }}>Features</h3>
            <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
              Everything is off until you turn it on. Turning a feature off stops it
              within about 15 seconds, without a restart.
            </p>
          </div>
          {STUDY_FEATURES.map((feature) => (
            <label
              key={feature.id}
              style={{
                display: "flex",
                gap: "0.5rem",
                alignItems: "flex-start",
                opacity: feature.available ? 1 : 0.6,
              }}
            >
              <input
                type="checkbox"
                style={{ marginTop: "0.2rem" }}
                checked={current.features[feature.id]}
                disabled={!feature.available}
                onChange={(e) =>
                  setDraft({
                    ...current,
                    features: { ...current.features, [feature.id]: e.target.checked },
                  })
                }
              />
              <span>
                {feature.label}
                {feature.available ? null : " (not built yet)"}
                <span className="muted" style={{ display: "block", fontSize: "0.85rem" }}>
                  {feature.description}
                </span>
              </span>
            </label>
          ))}
        </div>

        <div className="card stack">
          <div>
            <h3 style={{ margin: 0, fontSize: "1rem" }}>Exam schedule</h3>
            <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
              Confirm this once every exam up to the date is in{" "}
              <Link href="/ops/exam-locking">Exam locking</Link>, for every subject and
              time zone. It is also how you confirm a period with no exams. Active locks
              always count as restrictions, whatever is set here.
            </p>
          </div>
          <div className="field" style={{ maxWidth: "16rem" }}>
            <label htmlFor="schedule-confirmed-until">
              Schedule is complete up to and including (UTC)
            </label>
            <input
              id="schedule-confirmed-until"
              type="date"
              value={current.scheduleConfirmedUntil}
              onChange={(e) =>
                setDraft({ ...current, scheduleConfirmedUntil: e.target.value })
              }
            />
          </div>
          {confirmed ? null : (
            <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--warn-text)" }}>
              ⚠ {current.scheduleConfirmedUntil ? "This date has passed" : "No date is set"}
              , so subjects without an active lock show as “can’t confirm” and
              reference cards and study links stay hidden.
            </p>
          )}
        </div>

        <div className="card stack" style={{ gap: "0.5rem" }}>
          <h3 style={{ margin: 0, fontSize: "1rem" }}>Subjects</h3>
          <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
            {subjects.length} subject{subjects.length === 1 ? "" : "s"} enabled in{" "}
            <Link href="/settings/exam-subjects">Exam subjects</Link>. Study features use
            that mapping to match exam locks to subjects.
          </p>
          {withoutChannels > 0 ? (
            <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--warn-text)" }}>
              ⚠ {withoutChannels} of them {withoutChannels === 1 ? "has" : "have"} no
              channels, so their status can’t be confirmed.
            </p>
          ) : null}
          {current.features.definitions && unmatchedDefinitions.length > 0 ? (
            <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--warn-text)" }}>
              ⚠ /define hides definitions for{" "}
              {unmatchedDefinitions.map((s) => s.label).join(", ")}, because no exam subject has
              the same name.
            </p>
          ) : null}
        </div>

        <div className="card stack">
          <div>
            <h3 style={{ margin: 0, fontSize: "1rem" }}>Private reports</h3>
            <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
              Staff review reports in <Link href="/moderation/reports">Reports</Link>.
              Choose who can see them in <Link href="/settings/access">Access</Link>.
            </p>
          </div>
          <div className="field">
            <label>Staff channel for new and escalated cases</label>
            <ChannelIdPicker
              channels={config.channels.filter((c) => c.channelId)}
              selected={reportChannelId ? [pickedChannel(reportChannelId)] : []}
              maxItems={1}
              onChange={(selected) =>
                setDraft({ ...current, reportChannelId: selected[0]?.id ?? "" })
              }
            />
          </div>
          <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
            {reportChannelId
              ? "Messages link to the reported post and never say who reported it. Everyone who can read the channel sees them. Nothing is posted if @everyone can see it."
              : "No channel chosen, so staff have to check the queue themselves."}
          </p>
        </div>

        <div className="card stack">
          <div>
            <h3 style={{ margin: 0, fontSize: "1rem" }}>Help queue</h3>
            <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
              In these channels <span className="mono">/helper</span> posts each question in its
              own thread and keeps it in a queue. Everywhere else it only pings, as before. Each
              channel needs a helper role in <Link href="/ops/helpers">Helpers</Link>.
            </p>
          </div>
          <div className="field">
            <label>Channels</label>
            <ChannelIdPicker
              channels={config.channels.filter((c) => c.channelId)}
              selected={helpChannelIds.map(pickedChannel)}
              removeConfirmMessage={(item) =>
                `Stop using the help queue in "${item.label}"? Open questions stay in the queue. Changes apply after you save.`
              }
              onChange={(selected) =>
                setDraft({ ...current, helpChannelIds: selected.map((c) => c.id) })
              }
            />
          </div>
          {helpWithoutSubject.length > 0 ? (
            <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--warn-text)" }}>
              ⚠ {helpWithoutSubject.map((id) => pickedChannel(id).label).join(", ")}{" "}
              {helpWithoutSubject.length === 1 ? "isn’t" : "aren’t"} in{" "}
              <Link href="/settings/exam-subjects">Exam subjects</Link>, so nobody can ask there.
            </p>
          ) : null}
          <div className="field">
            <label>Staff who see every subject and can close questions</label>
            <RolePicker
              roles={config.roles}
              selectedKeys={current.helpStaffRoleKeys}
              removeNoun="the help queue staff"
              onChange={(helpStaffRoleKeys) => setDraft({ ...current, helpStaffRoleKeys })}
            />
          </div>
          <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
            Helpers can take questions in their own channels without being staff. The bot needs
            Create Public Threads, Send Messages in Threads and Manage Threads in each channel.
          </p>
        </div>

        <FormulaCardReview
          approvedCards={current.approvedCards}
          onChange={(approvedCards) => setDraft({ ...current, approvedCards })}
        />

        <ResourceLinkReview
          withdrawn={current.withdrawnResources}
          onChange={(withdrawnResources) => setDraft({ ...current, withdrawnResources })}
        />

        <ResourceUsage />

        {isOutdated ? (
          <p className="status err" role="alert">
            Nothing was saved. Someone changed these settings after you opened this page. Your
            edits are still here. Note down what you need, then choose Discard to load the latest
            settings and make your changes again.
          </p>
        ) : null}
        <SaveActions
          saveBarRef={saveBarRef}
          isDirty={isDirty || isOutdated}
          saving={saving}
          onSave={onSave}
          onDiscard={onDiscard}
          saveLabel="Save study tools"
        />
      </div>
    </>
  );
}

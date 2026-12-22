"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  DefinitionsConfig,
  ExamLockingConfig,
  ModPointsConfig,
  StudyConfig,
} from "@ralevel/db";

export type GuildConfigData = {
  guildId: string;
  roles: { key: string; label: string; roleId: string }[];
  commandPermissions: Record<string, string[]>;
  commandDiscordPermissions: Record<string, string>;
  commandDisplayNames: Record<string, string>;
  commandMetadataOverrides: Record<string, unknown>;
  commandEphemeral: Record<string, boolean>;
  channels: { key: string; label: string; channelId: string }[];
  categories: { key: string; label: string; categoryId: string }[];
  features: Record<string, boolean>;
  reputation: {
    tiers: { roleKey: string; threshold: number; label: string }[];
    thankWords: string[];
    welcomeWords: string[];
    disabledChannels: { id: string; label: string }[];
    disabledCategories: { id: string; label: string }[];
  };
  ranks: {
    ladder: { roleKey: string; xp: number; name: string }[];
    levelUpChannelKey: string;
    boosterRoleKey: string;
    boosterMultiplier: number;
    disabledChannels: { id: string; label: string }[];
    disabledCategories: { id: string; label: string }[];
  };
  schedules: {
    finalizeHourIst: number;
    qotdHourIst: number;
    certificatesHourIst: number;
    certificatesForfeitHourIst: number;
  };
  welcome: {
    title: string;
    description: string;
    color: string;
    avatarSize: number;
    avatarX: number;
    avatarY: number;
  };
  certificates: {
    types: {
      id: string;
      label: string;
      enabled: boolean;
      requiredRoleKeys: string[];
      rewardRoleKey: string | null;
    }[];
    modRoleKeys: string[];
    extraModRoleIds: string[];
    panel: {
      channelId: string;
      panelMessageId: string | null;
      title: string;
      description: string;
      color: string;
      footer: string;
      showTimestamp: boolean;
      buttons: {
        certTypeId: string;
        label: string;
        style: "Primary" | "Secondary" | "Success" | "Danger";
        requiredRoleKeys?: string[];
        includeRepCount?: boolean;
      }[];
    };
  };
  confessions: {
    modChannelKey: string;
    ventChannelKey: string;
    approverRoleKeys: string[];
  };
  modmail: {
    forumChannelId: string;
    adminForumChannelId: string;
    categories: {
      value: string;
      label: string;
      description: string;
      routeToAdmin: boolean;
    }[];
  };
  tasks: {
    teams: {
      id: string;
      label: string;
      channelKey: string;
      allowedRoleKeys: string[];
    }[];
  };
  polls: {
    breakdownRoleKeys: string[];
    minOptions: number;
    maxOptions: number;
  };
  sticky: { defaultLineThreshold: number };
  helper: { pingDelayMs: number };
  definitions: DefinitionsConfig;
  examLocking: ExamLockingConfig;
  study: StudyConfig;
  /** Sent back with `study` so the API can refuse an outdated save; missing means 0 */
  studyRevision?: number;
  qotd: {
    reminderTemplate: string;
  };
  moderation: {
    banAppealApproverRoleKeys: string[];
    banMessages: {
      appealUrl: string;
      banAppealable: string;
      banNotAppealable: string;
      appealApproved: string;
      appealRejected: string;
    };
    points?: ModPointsConfig;
  };
  updatedAt?: string;
};

/** The settings were changed elsewhere after this page loaded them; nothing was saved. */
export class ConfigConflictError extends Error {}

export function useGuildConfig() {
  const [config, setConfig] = useState<GuildConfigData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/config");
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setConfig(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load config");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = useCallback(async (patch: Partial<GuildConfigData>) => {
    setSaving(true);
    setStatus(null);
    setError(null);
    try {
      const res = await fetch("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.status === 409) throw new ConfigConflictError((await res.json()).error);
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setConfig(data);
      setStatus("Saved. The bot will apply settings within about 15 seconds.");
      return data as GuildConfigData;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Save failed";
      setError(msg);
      throw e;
    } finally {
      setSaving(false);
    }
  }, []);

  return { config, setConfig, loading, error, saving, status, save, reload: load };
}

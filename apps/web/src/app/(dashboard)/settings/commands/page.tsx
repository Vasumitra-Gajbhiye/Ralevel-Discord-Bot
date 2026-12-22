"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { validateCommandDisplayNames } from "@ralevel/shared/commandDisplayNames";
import {
  buildMetadataOverrideFromEditable,
  type EditableMetadata,
} from "@ralevel/shared/commandMetadataOverrides";
import { CommandEditModal } from "@/components/CommandEditModal";
import { PageHeader, RestartBanner } from "@/components/PageHeader";
import { RolePicker } from "@/components/RolePicker";
import { SaveActions } from "@/components/SaveActions";
import { useGuildConfig } from "@/lib/useGuildConfig";
import { isDraftDirty, useUnsavedChanges } from "@/lib/unsaved-changes";

const DESCRIPTION_PREVIEW_LENGTH = 80;

type CatalogCommand = {
  name: string;
  displayName: string | null;
  effectiveName: string;
  description: string;
  defaultDescription: string;
  editableMetadata: EditableMetadata;
  contextMenu: boolean;
  defaultEphemeral: boolean;
  /** Replies are private whatever is saved here */
  alwaysPrivate: boolean;
  subcommands: CatalogSubcommand[];
};

/** Subcommand with its own role gate and ephemeral setting ("sticky add"). */
type CatalogSubcommand = {
  key: string;
  name: string;
  description: string;
  defaultEphemeral: boolean;
  alwaysPrivate: boolean;
};

/** Keys for commandPermissions / commandEphemeral rows. */
function getSettingKeys(command: CatalogCommand) {
  return command.subcommands.length
    ? command.subcommands.map((sub) => sub.key)
    : [command.name];
}

function truncateDescription(text: string, maxLength = DESCRIPTION_PREVIEW_LENGTH) {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

function buildPermissionsToSave(
  catalogNames: string[],
  current: Record<string, string[]>,
  saved: Record<string, string[]>,
  preservedKeys: string[],
) {
  const catalogSet = new Set([...catalogNames, ...preservedKeys]);
  const merged = { ...saved };

  for (const cmd of catalogNames) {
    merged[cmd] = current[cmd] ?? saved[cmd] ?? [];
  }

  for (const key of Object.keys(merged)) {
    if (!catalogSet.has(key)) {
      delete merged[key];
    }
  }

  return merged;
}

function buildEphemeralToSave(
  catalogNames: string[],
  current: Record<string, boolean>,
  saved: Record<string, boolean>,
  defaults: Record<string, boolean>,
  preservedKeys: string[],
) {
  const catalogSet = new Set([...catalogNames, ...preservedKeys]);
  const merged = { ...saved };

  for (const cmd of catalogNames) {
    merged[cmd] = current[cmd] ?? saved[cmd] ?? defaults[cmd] ?? false;
  }

  for (const key of Object.keys(merged)) {
    if (!catalogSet.has(key)) {
      delete merged[key];
    }
  }

  return merged;
}

function EditCommandIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M11.333 2.667l2 2-8.666 8.666H2.667v-2.666L11.333 2.667z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <path
        d="M9.333 4.667l2 2"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Open eye — reply visible to everyone (ephemeral: false) */
function EyeOpenIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

/** Closed eye — reply visible only to user (ephemeral: true) */
function EyeClosedIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.25" />
      <path
        d="M2.5 2.5l11 11"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function CommandsPage() {
  const { config, loading, error, saving, status, save } = useGuildConfig();
  const [draft, setDraft] = useState<Record<string, string[]> | null>(null);
  const [ephemeralDraft, setEphemeralDraft] = useState<Record<
    string,
    boolean
  > | null>(null);
  const [catalog, setCatalog] = useState<CatalogCommand[]>([]);
  const [preservedKeys, setPreservedKeys] = useState<string[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [pendingDiscordSync, setPendingDiscordSync] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [editingCommandName, setEditingCommandName] = useState<string | null>(
    null,
  );
  const [modalSaving, setModalSaving] = useState(false);

  const savedPermissions = useMemo(
    () => config?.commandPermissions ?? {},
    [config?.commandPermissions],
  );

  const savedEphemeral = useMemo(
    () => config?.commandEphemeral ?? {},
    [config?.commandEphemeral],
  );

  const savedDisplayNames = useMemo(
    () => config?.commandDisplayNames ?? {},
    [config?.commandDisplayNames],
  );

  const savedMetadataOverrides = useMemo(
    () => config?.commandMetadataOverrides ?? {},
    [config?.commandMetadataOverrides],
  );

  const ephemeralDefaults = useMemo(() => {
    const defaults: Record<string, boolean> = {};
    for (const cmd of catalog) {
      defaults[cmd.name] = cmd.defaultEphemeral ?? false;
      for (const sub of cmd.subcommands) {
        defaults[sub.key] = sub.defaultEphemeral ?? false;
      }
    }
    return defaults;
  }, [catalog]);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const res = await fetch("/api/commands/catalog");
      if (!res.ok) throw new Error(await res.text());
      const data = (await res.json()) as {
        commands: CatalogCommand[];
        preservedKeys?: string[];
      };
      setCatalog(data.commands);
      setPreservedKeys(data.preservedKeys ?? []);
    } catch (e) {
      setCatalogError(e instanceof Error ? e.message : "Failed to load catalog");
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const editableCommands = useMemo(() => {
    return catalog;
  }, [catalog]);

  const editingCommand = useMemo(() => {
    if (!editingCommandName) return null;
    return (
      editableCommands.find((command) => command.name === editingCommandName) ??
      null
    );
  }, [editableCommands, editingCommandName]);

  const commandNames = useMemo(() => {
    return editableCommands.flatMap(getSettingKeys).sort();
  }, [editableCommands]);

  const permissions = useMemo(() => {
    const base = draft ?? savedPermissions;
    const merged = { ...base };
    for (const cmd of commandNames) {
      if (!(cmd in merged)) {
        merged[cmd] = savedPermissions[cmd] ?? [];
      }
    }
    return merged;
  }, [draft, savedPermissions, commandNames]);

  const ephemeral = useMemo(() => {
    const base = ephemeralDraft ?? savedEphemeral;
    const merged = { ...base };
    for (const cmd of commandNames) {
      if (!(cmd in merged)) {
        merged[cmd] = savedEphemeral[cmd] ?? ephemeralDefaults[cmd] ?? false;
      }
    }
    return merged;
  }, [ephemeralDraft, savedEphemeral, commandNames, ephemeralDefaults]);

  const normalizedSaved = useMemo(() => {
    const merged = { ...savedPermissions };
    for (const cmd of commandNames) {
      if (!(cmd in merged)) {
        merged[cmd] = [];
      }
    }
    return merged;
  }, [savedPermissions, commandNames]);

  const normalizedSavedEphemeral = useMemo(() => {
    const merged = { ...savedEphemeral };
    for (const cmd of commandNames) {
      if (!(cmd in merged)) {
        merged[cmd] = ephemeralDefaults[cmd] ?? false;
      }
    }
    return merged;
  }, [savedEphemeral, commandNames, ephemeralDefaults]);

  const isPermissionsDirty = useMemo(
    () => isDraftDirty(draft, normalizedSaved),
    [draft, normalizedSaved],
  );

  const isEphemeralDirty = useMemo(
    () => isDraftDirty(ephemeralDraft, normalizedSavedEphemeral),
    [ephemeralDraft, normalizedSavedEphemeral],
  );

  const isDirty = isPermissionsDirty || isEphemeralDirty;

  const roles = config?.roles ?? [];

  function setCommandRoles(command: string, keys: string[]) {
    setDraft({ ...permissions, [command]: keys });
  }

  function toggleCommandEphemeral(command: string) {
    setEphemeralDraft({
      ...ephemeral,
      [command]: !ephemeral[command],
    });
  }

  function onDiscard() {
    setDraft(null);
    setEphemeralDraft(null);
  }

  async function onSave() {
    const patch: {
      commandPermissions?: Record<string, string[]>;
      commandEphemeral?: Record<string, boolean>;
    } = {};

    if (isPermissionsDirty) {
      patch.commandPermissions = buildPermissionsToSave(
        commandNames,
        permissions,
        savedPermissions,
        preservedKeys,
      );
    }
    if (isEphemeralDirty) {
      patch.commandEphemeral = buildEphemeralToSave(
        commandNames,
        ephemeral,
        savedEphemeral,
        ephemeralDefaults,
        preservedKeys,
      );
    }

    await save(patch);
    setDraft(null);
    setEphemeralDraft(null);
  }

  async function onSaveCommandEdit({
    displayName,
    editableMetadata,
  }: {
    displayName: string;
    editableMetadata: EditableMetadata;
  }) {
    if (!editingCommand) return;

    setModalSaving(true);
    try {
      const displayNameDraft = {
        ...savedDisplayNames,
        [editingCommand.name]: displayName,
      };
      const displayNameValidation = validateCommandDisplayNames(
        editableCommands,
        displayNameDraft,
      );
      if (!displayNameValidation.ok) {
        throw new Error(displayNameValidation.errors.join("; "));
      }

      const metadataOverride = buildMetadataOverrideFromEditable(
        {},
        editableMetadata,
      );
      const nextMetadataOverrides = {
        ...savedMetadataOverrides,
      };
      if (metadataOverride) {
        nextMetadataOverrides[editingCommand.name] = metadataOverride;
      } else {
        delete nextMetadataOverrides[editingCommand.name];
      }

      await save({
        commandDisplayNames: displayNameValidation.displayNames,
        commandMetadataOverrides: nextMetadataOverrides,
      });
      setEditingCommandName(null);
      setPendingDiscordSync(true);
      await loadCatalog();
    } finally {
      setModalSaving(false);
    }
  }

  async function onSync() {
    setSyncing(true);
    setSyncStatus(null);
    setSyncError(null);
    try {
      const res = await fetch("/api/commands/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Sync failed");
      }
      setSyncStatus(
        `Synced ${data.commandCount} command(s) to Discord successfully.`,
      );
      setPendingDiscordSync(false);
    } catch (e) {
      setSyncError(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  const { saveBarRef } = useUnsavedChanges({
    isDirty,
    onDiscard,
  });

  if (loading || catalogLoading) return <p className="muted">Loading…</p>;

  return (
    <>
      <PageHeader
        title="Command permissions"
        description="Select which role keys can run each slash command. Empty selection = public (no role gate). Use the eye icon to toggle whether replies are visible only to the user."
        actions={
          pendingDiscordSync ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={onSync}
              disabled={syncing || saving || modalSaving}
            >
              {syncing ? "Syncing…" : "Sync to Discord"}
            </button>
          ) : null
        }
      />
      <RestartBanner />
      {pendingDiscordSync ? (
        <div className="restart-banner">
          Command changes are saved but not live in Discord until you click{" "}
          <strong>Sync to Discord</strong>.
        </div>
      ) : null}
      {error ? <p className="status err">{error}</p> : null}
      {catalogError ? <p className="status err">{catalogError}</p> : null}
      {status ? <p className="status ok">{status}</p> : null}
      {syncError ? <p className="status err">{syncError}</p> : null}
      {syncStatus ? <p className="status ok">{syncStatus}</p> : null}

      <div className="card stack">
        <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
          Ban appeal approver roles are managed on{" "}
          <Link href="/moderation/ban-messages" style={{ color: "var(--accent)" }}>
            Moderation → Ban messages
          </Link>
          . Commands are synced from the bot catalog automatically. Click the pen
          icon on a command to edit its name, description, and option text.
          Closed eye = visible only to the user; open eye = visible to everyone.
        </p>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Command</th>
                <th>Allowed roles</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {editableCommands
                .slice()
                .sort((a, b) => a.effectiveName.localeCompare(b.effectiveName))
                .flatMap((command) => {
                  const cmd = command.name;
                  const isEphemeral = command.alwaysPrivate || (ephemeral[cmd] ?? false);
                  const perSubcommand = command.subcommands.length > 0;

                  const subcommandRows = command.subcommands.map((sub) => {
                    const subEphemeral = sub.alwaysPrivate || (ephemeral[sub.key] ?? false);
                    return (
                      <tr key={sub.key}>
                        <td style={{ paddingLeft: "1.5rem" }}>
                          <div className="stack" style={{ gap: "0.15rem" }}>
                            <span
                              className="mono"
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "0.35rem",
                              }}
                            >
                              {`/${command.effectiveName} ${sub.name}`}
                              <button
                                type="button"
                                className="btn btn-icon"
                                aria-label={
                                  sub.alwaysPrivate
                                    ? "Always visible only to user"
                                    : subEphemeral
                                      ? "Visible only to user (click to show to everyone)"
                                      : "Visible to everyone (click to show only to user)"
                                }
                                title={
                                  sub.alwaysPrivate
                                    ? "Always visible only to user"
                                    : subEphemeral
                                      ? "Visible only to user"
                                      : "Visible to everyone"
                                }
                                onClick={() => toggleCommandEphemeral(sub.key)}
                                disabled={saving || modalSaving || sub.alwaysPrivate}
                              >
                                {subEphemeral ? (
                                  <EyeClosedIcon />
                                ) : (
                                  <EyeOpenIcon />
                                )}
                              </button>
                            </span>
                            {sub.description ? (
                              <span
                                className="muted"
                                style={{ fontSize: "0.8rem", lineHeight: 1.4 }}
                                title={sub.description}
                              >
                                {truncateDescription(sub.description)}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td>
                          <RolePicker
                            roles={roles}
                            selectedKeys={permissions[sub.key] || []}
                            onChange={(keys) => setCommandRoles(sub.key, keys)}
                          />
                        </td>
                        <td />
                      </tr>
                    );
                  });

                  return [
                    <tr key={cmd}>
                      <td>
                        <div className="stack" style={{ gap: "0.15rem" }}>
                          <span
                            className="mono"
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.35rem",
                            }}
                          >
                            {command.contextMenu
                              ? command.effectiveName
                              : `/${command.effectiveName}`}
                            {perSubcommand ? null : (
                              <button
                                type="button"
                                className="btn btn-icon"
                                aria-label={
                                  command.alwaysPrivate
                                    ? "Always visible only to user"
                                    : isEphemeral
                                      ? "Visible only to user (click to show to everyone)"
                                      : "Visible to everyone (click to show only to user)"
                                }
                                title={
                                  command.alwaysPrivate
                                    ? "Always visible only to user"
                                    : isEphemeral
                                      ? "Visible only to user"
                                      : "Visible to everyone"
                                }
                                onClick={() => toggleCommandEphemeral(cmd)}
                                disabled={saving || modalSaving || command.alwaysPrivate}
                              >
                                {isEphemeral ? (
                                  <EyeClosedIcon />
                                ) : (
                                  <EyeOpenIcon />
                              )}
                            </button>
                            )}
                          </span>
                          {command.displayName ? (
                            <span className="muted" style={{ fontSize: "0.8rem" }}>
                              default: /{cmd}
                            </span>
                          ) : null}
                          {command.contextMenu ? (
                            <span className="muted" style={{ fontSize: "0.8rem" }}>
                              Message menu (right-click a message → Apps)
                            </span>
                          ) : null}
                          {command.description ? (
                            <span
                              className="muted"
                              style={{ fontSize: "0.8rem", lineHeight: 1.4 }}
                              title={command.description}
                            >
                              {truncateDescription(command.description)}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        {perSubcommand ? (
                          <span className="muted" style={{ fontSize: "0.8rem" }}>
                            Set per subcommand below
                          </span>
                        ) : (
                          <RolePicker
                            roles={roles}
                            selectedKeys={permissions[cmd] || []}
                            onChange={(keys) => setCommandRoles(cmd, keys)}
                          />
                        )}
                      </td>
                      <td style={{ width: "3rem", textAlign: "right" }}>
                        {command.contextMenu ? null : (
                          <button
                            type="button"
                            className="btn btn-icon"
                            aria-label={`Edit /${cmd}`}
                            onClick={() => setEditingCommandName(cmd)}
                            disabled={saving || modalSaving}
                          >
                            <EditCommandIcon />
                          </button>
                        )}
                      </td>
                    </tr>,
                    ...subcommandRows,
                  ];
                })}
            </tbody>
          </table>
        </div>
        <div className="row row-end">
          <SaveActions
            saveBarRef={saveBarRef}
            isDirty={isDirty}
            saving={saving}
            onSave={onSave}
            onDiscard={onDiscard}
            saveLabel="Save changes"
          />
        </div>
      </div>

      <CommandEditModal
        open={Boolean(editingCommand)}
        command={editingCommand}
        saving={modalSaving || saving}
        onCancel={() => setEditingCommandName(null)}
        onSave={onSaveCommandEdit}
      />
    </>
  );
}

import {
  environmentWriteFailure,
  type MatrixEnvironment,
} from "@t3tools/client-runtime/environment-matrix";
import { applySkillSync } from "@t3tools/client-runtime/tools-settings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettingsPatch } from "@t3tools/contracts/settings";
import {
  hasUrlPassword,
  SKILL_SYNC_FILE_PATH,
  type SkillSyncFile,
  type SkillSyncSettings,
  type SkillSyncStatus,
} from "@t3tools/contracts/skillSync";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { T, useGT, useMessages } from "gt-react";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useId, useState } from "react";

import { useEnvironments } from "../../state/environments";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { DraftInput } from "../ui/draft-input";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";

/** Links skills and rules from a git repository, and files added here, into every installed agent. */
export function SkillSyncSection({
  environmentId,
  settings,
  canEdit,
}: {
  readonly environmentId: EnvironmentId;
  readonly settings: SkillSyncSettings;
  readonly canEdit: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const query = useEnvironmentQuery(
    serverEnvironment.skillSyncStatus({ environmentId, input: {} }),
    m,
  );
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  const run = useAtomCommand(serverEnvironment.skillSyncRun);
  const deleteFile = useAtomCommand(serverEnvironment.skillSyncDeleteFile);
  const [busy, setBusy] = useState(false);
  const [passwordInUrl, setPasswordInUrl] = useState(false);
  const [editing, setEditing] = useState<SkillSyncFile | "new" | null>(null);
  const status = query.data;
  const error = query.error ?? status?.error ?? null;

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    await action();
    setBusy(false);
    query.refresh();
  };
  const change = (skillSync: NonNullable<ServerSettingsPatch["skillSync"]>) =>
    act(async () => {
      const saved = await updateSettings({ environmentId, input: { patch: { skillSync } } });
      if (saved._tag === "Success") await run({ environmentId, input: {} });
    });

  return (
    <SettingsSection
      id="skill-sync"
      title={gt`Skills and rules`}
      description={gt`Every installed agent on this environment gets these. Threads started afterwards use them.`}
      headerAction={
        <Button
          size="sm"
          variant="outline"
          disabled={!canEdit || !settings.enabled || busy}
          onClick={() => void act(() => run({ environmentId, input: {} }))}
        >
          {busy && <Spinner size="sm" />}
          <T>Sync now</T>
        </Button>
      }
    >
      <SettingsRow
        title={gt`Sync to all agents`}
        description={gt`Turning this off removes the links, never your own files.`}
        control={
          <Switch
            aria-label={gt`Sync to all agents`}
            checked={settings.enabled}
            disabled={!canEdit || busy}
            onCheckedChange={(enabled) => void change({ enabled })}
          />
        }
      />
      <SettingsRow
        title={gt`Git repository`}
        description={gt`Reads AGENTS.md and skills/<name>/SKILL.md, every 15 minutes. Anyone who can push to it can steer your agents.`}
        status={
          passwordInUrl ? (
            <span role="alert" className="text-destructive-foreground">
              <T>Remove the password or token. Sign in to git on the machine instead.</T>
            </span>
          ) : null
        }
        control={
          <DraftInput
            className="w-full sm:w-80"
            aria-label={gt`Git repository`}
            value={settings.repoUrl}
            disabled={!canEdit || busy}
            spellCheck={false}
            autoComplete="off"
            placeholder="https://github.com/me/skills.git"
            onCommit={(next) => {
              const repoUrl = next.trim();
              const blocked = hasUrlPassword(repoUrl);
              setPasswordInUrl(blocked);
              if (!blocked) void change({ repoUrl });
            }}
          />
        }
      />
      {settings.enabled || error !== null ? (
        <SettingsRow
          title={gt`Status`}
          description={<SyncStatus status={status} error={error} />}
        />
      ) : null}
      {settings.enabled && settings.repoUrl !== "" ? (
        <OtherMachinesRow
          environmentId={environmentId}
          settings={settings}
          disabled={!canEdit || busy}
        />
      ) : null}
      <SettingsRow
        title={gt`Custom files`}
        description={gt`Kept on this environment, outside the repository. A custom skill replaces the repository's skill of the same name.`}
        control={
          <Button
            size="sm"
            variant="outline"
            disabled={!canEdit || busy}
            onClick={() => setEditing("new")}
          >
            <PlusIcon aria-hidden />
            <T>Add file</T>
          </Button>
        }
      />
      {status?.files.map((file) => (
        <SettingsRow
          key={file.path}
          title={<span className="font-mono text-xs break-all">{file.path}</span>}
          control={
            <span className="flex gap-1">
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={!canEdit || busy}
                aria-label={gt`Edit ${{ path: file.path }}`}
                onClick={() => setEditing(file)}
              >
                <PencilIcon aria-hidden />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost-destructive"
                disabled={!canEdit || busy}
                aria-label={gt`Delete ${{ path: file.path }}`}
                onClick={() => {
                  if (window.confirm(gt`Delete ${{ path: file.path }}? This can't be undone.`)) {
                    void act(() => deleteFile({ environmentId, input: { path: file.path } }));
                  }
                }}
              >
                <Trash2Icon aria-hidden />
              </Button>
            </span>
          }
        />
      ))}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogPopup>
          {editing === null ? null : (
            <FileForm
              environmentId={environmentId}
              file={editing === "new" ? null : editing}
              takenPaths={status?.files.map(({ path }) => path) ?? []}
              onClose={() => setEditing(null)}
              onSaved={() => {
                setEditing(null);
                query.refresh();
              }}
            />
          )}
        </DialogPopup>
      </Dialog>
    </SettingsSection>
  );
}

function OtherMachinesRow({
  environmentId,
  settings,
  disabled,
}: {
  readonly environmentId: EnvironmentId;
  readonly settings: SkillSyncSettings;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environments } = useEnvironments();
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const run = useAtomCommand(serverEnvironment.skillSyncRun, { reportFailure: false });
  const [applying, setApplying] = useState(false);
  const others = environments.flatMap((other): MatrixEnvironment[] =>
    other.environmentId !== environmentId && other.connection.phase === "connected"
      ? [
          {
            environmentId: other.environmentId,
            label: other.label,
            machine: resolveEnvironmentMachineKind(other.serverConfig),
            online: true,
          },
        ]
      : [],
  );
  if (others.length === 0) return null;

  const apply = async () => {
    setApplying(true);
    const outcome = await applySkillSync(others, settings, { updateSettings, run });
    setApplying(false);
    const failure = environmentWriteFailure(outcome, m);
    toastManager.add(
      failure === null
        ? { type: "success", title: gt`Skills synced to all connected machines` }
        : stackedThreadToast({
            type: "error",
            title: gt`Skills not synced everywhere`,
            description: failure.message,
          }),
    );
  };

  return (
    <SettingsRow
      title={gt`Other machines`}
      description={gt`Turns on sync with this repository on ${{ machines: others.map(({ label }) => label).join(", ") }}. It replaces a repository already set there.`}
      control={
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || applying}
          aria-busy={applying}
          onClick={() => void apply()}
        >
          {applying && <Spinner size="sm" />}
          <T>Apply to all connected machines</T>
        </Button>
      }
    />
  );
}

function SyncStatus({
  status,
  error,
}: {
  readonly status: SkillSyncStatus | null;
  readonly error: string | null;
}) {
  const gt = useGT();
  const synced = status?.syncedAt == null ? null : new Date(status.syncedAt).toLocaleString();
  const commit = status?.commit ?? null;
  return (
    <span className="grid gap-1">
      {error === null ? null : (
        <span role="alert" className="break-words whitespace-pre-wrap text-destructive-foreground">
          {error}
        </span>
      )}
      <span>
        {synced === null ? gt`Not synced yet.` : gt`Last synced ${{ time: synced }}.`}
        {commit === null ? null : <span className="font-mono"> {commit}</span>}
      </span>
      {status?.agents.map(({ name, linked, conflicts }) => (
        <span key={name} className="grid gap-0.5">
          <span>
            {name}: {linked.join(", ")}
          </span>
          {conflicts.length === 0 ? null : (
            <span className="break-all text-warning-foreground">
              {gt`Left alone, because you already have something there: ${{ paths: conflicts.join(", ") }}`}
            </span>
          )}
        </span>
      ))}
    </span>
  );
}

function FileForm({
  environmentId,
  file,
  takenPaths,
  onClose,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly file: SkillSyncFile | null;
  readonly takenPaths: ReadonlyArray<string>;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const formId = useId();
  const save = useAtomCommand(serverEnvironment.skillSyncSaveFile, { reportFailure: false });
  const [path, setPath] = useState(file?.path ?? "skills/my-skill/SKILL.md");
  const [content, setContent] = useState(file?.content ?? "");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const submit = async () => {
    const target = path.trim();
    if (!SKILL_SYNC_FILE_PATH.test(target)) {
      setFailure(gt`Use AGENTS.md or skills/<name>/<file>, with letters, digits, dots, - and _.`);
      return;
    }
    if (file === null && takenPaths.includes(target)) {
      setFailure(gt`This file already exists. Edit it instead.`);
      return;
    }
    setSaving(true);
    const result = await save({ environmentId, input: { path: target, content } });
    setSaving(false);
    if (result._tag === "Failure") setFailure(formatEnvironmentQueryError(result.cause, m));
    else onSaved();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{file === null ? <T>Add file</T> : <T>Edit file</T>}</DialogTitle>
        <DialogDescription>
          <T>A skill needs a SKILL.md with a name and description at the top.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <form
          id={formId}
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">
              <T>Path</T>
            </span>
            <Input
              value={path}
              disabled={file !== null}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => {
                setPath(event.target.value);
                setFailure(null);
              }}
            />
          </label>
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">
              <T>Content</T>
            </span>
            <Textarea
              rows={10}
              value={content}
              spellCheck={false}
              onChange={(event) => setContent(event.target.value)}
            />
          </label>
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">
              <T>Or load a text file</T>
            </span>
            <input
              type="file"
              className="text-xs"
              onChange={(event) => {
                const picked = event.target.files?.[0];
                if (picked) void picked.text().then(setContent);
              }}
            />
          </label>
          {failure === null ? null : (
            <p role="alert" className="text-sm text-destructive-foreground">
              {failure}
            </p>
          )}
        </form>
      </DialogPanel>
      <DialogFooter variant="bare">
        <Button variant="outline" onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" form={formId} disabled={saving} aria-busy={saving}>
          <T>Save</T>
        </Button>
      </DialogFooter>
    </>
  );
}

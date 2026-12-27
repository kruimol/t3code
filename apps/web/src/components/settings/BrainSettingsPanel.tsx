import { useAtomValue } from "@effect/atom-react";
import { BRAIN_NOTE_PATH, type BrainNote } from "@t3tools/contracts/brain";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useId, useState } from "react";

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
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";

const noteName = (path: string) => path.slice("notes/".length, -".md".length);

/** The first line without `# topic:`, as agents see it in the index. */
const noteAbout = (content: string) =>
  (content.split("\n", 1)[0] ?? "").replace(/^#\s*(?:[^:]*:\s*)?/, "");

export function BrainSettingsPanel() {
  const { environment } = useSettingsScope();
  return (
    <SettingsPageContainer>
      {environment === null ? null : (
        <BrainSections key={environment.environmentId} environmentId={environment.environmentId} />
      )}
    </SettingsPageContainer>
  );
}

function BrainSections({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const query = useEnvironmentQuery(serverEnvironment.brainRead({ environmentId, input: {} }), m);
  const canEdit = useAtomValue(serverEnvironment.brainWrite.permissionAtom(environmentId));
  const write = useAtomCommand(serverEnvironment.brainWrite, { reportFailure: false });
  const undo = useAtomCommand(serverEnvironment.brainUndo, { reportFailure: false });
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<BrainNote | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saveWarning, setSaveWarning] = useState<string | null>(null);

  const act = async (action: () => ReturnType<typeof undo>) => {
    setBusy(true);
    const result = await action();
    setBusy(false);
    setFailure(result._tag === "Failure" ? formatEnvironmentQueryError(result.cause, m) : null);
    setSaveWarning(result._tag === "Success" ? result.value.warning : null);
    query.refresh();
  };

  const state = query.data;
  const problem = failure ?? query.error;
  const warning = saveWarning ?? state?.warning ?? null;
  const needle = search.trim().toLowerCase();
  const notes = (state?.notes ?? []).filter(
    ({ path, content }) =>
      noteName(path).toLowerCase().includes(needle) || content.toLowerCase().includes(needle),
  );
  const disabled = !canEdit || busy || state?.available !== true;

  return (
    <>
      <SettingsSection
        id="brain-notes"
        title={gt`Brain notes`}
        description={gt`Notes in ~/brain that all agents on this environment share. Changes are committed and pushed right away.`}
        headerAction={
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => setEditing("new")}>
            {busy ? <Spinner size="sm" /> : <PlusIcon aria-hidden />}
            <T>New note</T>
          </Button>
        }
      >
        {problem === null && warning === null ? null : (
          <SettingsRow
            title={problem === null ? gt`Not in sync` : gt`Something went wrong`}
            description={
              <span role="alert" className="break-words whitespace-pre-wrap">
                {problem ?? warning}
              </span>
            }
          />
        )}
        {state?.available === false ? (
          <SettingsRow
            title={gt`No brain on this environment`}
            description={gt`Clone your brain repository to ~/brain on this machine to use it here.`}
          />
        ) : (
          <SettingsRow
            title={gt`Search`}
            control={
              <Input
                type="search"
                className="w-full sm:w-80"
                aria-label={gt`Search notes`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            }
          />
        )}
        {state === null && query.isPending ? <SettingsRow title={gt`Loading notes…`} /> : null}
        {state?.available && notes.length === 0 ? (
          <SettingsRow title={needle === "" ? gt`No notes yet` : gt`No notes found`} />
        ) : null}
        {notes.map((note) => {
          const name = noteName(note.path);
          return (
            <SettingsRow
              key={note.path}
              title={name}
              description={noteAbout(note.content)}
              control={
                <span className="flex gap-1">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={disabled}
                    aria-label={gt`Open ${{ name }}`}
                    onClick={() => setEditing(note)}
                  >
                    <PencilIcon aria-hidden />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost-destructive"
                    disabled={disabled}
                    aria-label={gt`Delete ${{ name }}`}
                    onClick={() => {
                      if (window.confirm(gt`Delete ${{ name }}? You can undo this below.`)) {
                        void act(() =>
                          write({
                            environmentId,
                            input: { path: note.path, before: note.content, after: null },
                          }),
                        );
                      }
                    }}
                  >
                    <Trash2Icon aria-hidden />
                  </Button>
                </span>
              }
            />
          );
        })}
      </SettingsSection>
      {state === null || state.changes.length === 0 ? null : (
        <SettingsSection
          id="brain-changes"
          title={gt`Recent changes`}
          description={gt`Undo puts the notes from that change back. Changes by agents are listed too.`}
        >
          {state.changes.map(({ commit, message, changedAt, paths }) => (
            <SettingsRow
              key={commit}
              title={message}
              description={`${new Date(changedAt).toLocaleString()} · ${paths.map(noteName).join(", ")}`}
              control={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  aria-label={gt`Undo ${{ message }}`}
                  onClick={() => void act(() => undo({ environmentId, input: { commit } }))}
                >
                  <T>Undo</T>
                </Button>
              }
            />
          ))}
        </SettingsSection>
      )}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogPopup className="sm:max-w-3xl">
          {editing === null ? null : (
            <NoteForm
              environmentId={environmentId}
              note={editing === "new" ? null : editing}
              onClose={() => setEditing(null)}
              onSaved={(nextWarning) => {
                setEditing(null);
                setFailure(null);
                setSaveWarning(nextWarning);
                query.refresh();
              }}
            />
          )}
        </DialogPopup>
      </Dialog>
    </>
  );
}

function NoteForm({
  environmentId,
  note,
  onClose,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly note: BrainNote | null;
  readonly onClose: () => void;
  readonly onSaved: (warning: string | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const formId = useId();
  const write = useAtomCommand(serverEnvironment.brainWrite, { reportFailure: false });
  const [name, setName] = useState(note === null ? "" : noteName(note.path));
  const [content, setContent] = useState(note?.content ?? "# topic: what is in here\n\n- ");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const submit = async () => {
    const path = note?.path ?? `notes/${name.trim()}.md`;
    if (!BRAIN_NOTE_PATH.test(path)) {
      setFailure(gt`Use letters, digits, dots, - and _ in the name.`);
      return;
    }
    setSaving(true);
    const result = await write({
      environmentId,
      input: { path, before: note?.content ?? null, after: `${content.trimEnd()}\n` },
    });
    setSaving(false);
    if (result._tag === "Failure") setFailure(formatEnvironmentQueryError(result.cause, m));
    else onSaved(result.value.warning);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{note === null ? <T>New note</T> : name}</DialogTitle>
        <DialogDescription>
          <T>Agents pick notes by the first line. Never put passwords or keys in a note.</T>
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
          {note === null ? (
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">
                <T>Name</T>
              </span>
              <Input
                required
                value={name}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => setName(event.target.value)}
              />
            </label>
          ) : null}
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">
              <T>Content</T>
            </span>
            <Textarea
              rows={16}
              value={content}
              onChange={(event) => setContent(event.target.value)}
            />
          </label>
          {failure === null ? null : (
            <p role="alert" className="text-sm whitespace-pre-wrap text-destructive-foreground">
              {failure}
            </p>
          )}
        </form>
      </DialogPanel>
      <DialogFooter variant="bare">
        <Button variant="outline" onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button
          type="submit"
          form={formId}
          disabled={saving || content.trim() === ""}
          aria-busy={saving}
        >
          <T>Save</T>
        </Button>
      </DialogFooter>
    </>
  );
}

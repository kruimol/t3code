import { BRAIN_NOTE_PATH, type BrainNote } from "@t3tools/contracts/brain";
import { T, useGT, useMessages } from "gt-react";
import { Suspense, use, useId, useState } from "react";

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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import type { SaveToBrainRequest } from "./saveToBrainDialogState";

const NEW_NOTE = "new";
const noteName = (path: string) => path.slice("notes/".length, -".md".length);

export function SaveToBrainDialog({
  request,
  onClose,
}: {
  readonly request: SaveToBrainRequest;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const query = useEnvironmentQuery(
    serverEnvironment.brainRead({ environmentId: request.environmentId, input: {} }),
    m,
  );
  const loading = (
    <DialogPanel>
      <p role="status" className="flex items-center gap-2 text-muted-foreground text-sm">
        <Spinner size="sm" />
        <T>Shortening the reply…</T>
      </p>
    </DialogPanel>
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Save to brain</T>
          </DialogTitle>
          <DialogDescription>
            <T>All your agents can read this note in later threads.</T>
          </DialogDescription>
        </DialogHeader>
        {query.data?.available === false ? (
          <DialogPanel>
            <p role="alert" className="text-sm">
              <T>This environment has no brain folder.</T>
            </p>
          </DialogPanel>
        ) : query.data === null && query.error !== null ? (
          <DialogPanel>
            <p role="alert" className="text-destructive-foreground text-sm">
              {query.error}
            </p>
          </DialogPanel>
        ) : query.data === null ? (
          loading
        ) : (
          <Suspense fallback={loading}>
            <SaveForm
              request={request}
              notes={query.data.notes}
              refresh={query.refresh}
              onClose={onClose}
            />
          </Suspense>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function SaveForm({
  request,
  notes,
  refresh,
  onClose,
}: {
  readonly request: SaveToBrainRequest;
  readonly notes: ReadonlyArray<BrainNote>;
  readonly refresh: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const formId = useId();
  const shortened = use(request.shortened);
  const write = useAtomCommand(serverEnvironment.brainWrite, { reportFailure: false });
  const [text, setText] = useState(shortened ?? request.text);
  const [target, setTarget] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const submit = async () => {
    const isNew = target === NEW_NOTE;
    const path = isNew ? `notes/${name.trim()}.md` : target;
    if (path === null) return setFailure(gt`Pick a note.`);
    if (!BRAIN_NOTE_PATH.test(path)) {
      return setFailure(gt`Use letters, digits, dots, - and _ in the name.`);
    }
    const existing = notes.find((note) => note.path === path);
    if (isNew && existing) return setFailure(gt`This note already exists. Pick it from the list.`);
    const start = existing?.content.trimEnd() ?? `# ${name.trim()}: ${about.trim()}\n`;
    setSaving(true);
    setFailure(null);
    const result = await write({
      environmentId: request.environmentId,
      input: { path, before: existing?.content ?? null, after: `${start}\n${text.trim()}\n` },
    });
    setSaving(false);
    refresh();
    if (result._tag === "Failure") {
      setFailure(formatEnvironmentQueryError(result.cause, m));
      return;
    }
    toastManager.add({
      type: result.value.warning === null ? "success" : "warning",
      title: gt`Saved to ${{ note: noteName(path) }}`,
      description: result.value.warning ?? undefined,
    });
    onClose();
  };

  const noteItems = [
    ...notes.map(({ path }) => ({ value: path, label: noteName(path) })),
    { value: NEW_NOTE, label: gt`New note…` },
  ];

  return (
    <>
      <DialogPanel>
        <form
          id={formId}
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {shortened === null ? (
            <p role="status" className="text-sm text-warning-foreground">
              <T>The reply could not be shortened. This is the full text.</T>
            </p>
          ) : null}
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">
              <T>Text</T>
            </span>
            <Textarea rows={8} value={text} onChange={(event) => setText(event.target.value)} />
          </label>
          <div className="grid gap-1.5 text-sm">
            <span className="font-medium">
              <T>Note</T>
            </span>
            <Select items={noteItems} value={target} onValueChange={setTarget}>
              <SelectTrigger aria-label={gt`Note`}>
                <SelectValue placeholder={gt`Pick a note`} />
              </SelectTrigger>
              <SelectPopup>
                {noteItems.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          {target === NEW_NOTE ? (
            <>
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
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium">
                  <T>What is in it</T>
                </span>
                <Input required value={about} onChange={(event) => setAbout(event.target.value)} />
              </label>
            </>
          ) : null}
          {failure === null ? null : (
            <p role="alert" className="text-destructive-foreground text-sm whitespace-pre-wrap">
              {failure}
            </p>
          )}
        </form>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" form={formId} size="sm" disabled={saving || text.trim() === ""}>
          <T>Save</T>
        </Button>
      </DialogFooter>
    </>
  );
}

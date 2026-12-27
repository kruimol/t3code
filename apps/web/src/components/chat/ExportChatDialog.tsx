import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { EnvironmentRequestInvalidError } from "@t3tools/contracts/environmentHttp";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { downloadPlanAsTextFile, sanitizeFileSegment } from "~/proposedPlan";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useAtomCommand } from "~/state/use-atom-command";
import { chatExportEntries, chatToHtml, chatToMarkdown, printHtml } from "~/threadExport";
import { formatDateTimeTimestamp } from "~/timestampFormat";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

const isEnvironmentRequestInvalidError = Schema.is(EnvironmentRequestInvalidError);

type Format = "markdown" | "html" | "pdf";

export function ExportChatDialog({
  threadRef,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const ownerWindow = useOwnerWindow();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const loadTranscript = useAtomCommand(orchestrationEnvironment.threadTranscript, {
    reportFailure: false,
  });
  const [format, setFormat] = useState<Format>("markdown");
  const [tools, setTools] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [times, setTimes] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);
  const cancel = () => {
    cancelled.current = true;
    onClose();
  };

  const exportChat = async () => {
    setExporting(true);
    setError(null);
    const result = await loadTranscript({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    });
    if (cancelled.current) return;
    if (result._tag === "Failure") {
      setExporting(false);
      if (isAtomCommandInterrupted(result)) return;
      const failure = squashAtomCommandFailure(result);
      setError(
        isEnvironmentRequestInvalidError(failure) &&
          failure.reason === "thread_transcript_too_large"
          ? gt`This chat is over 50 MB, which is too large to export.`
          : gt`Could not load the chat. Check that its environment is connected, then try again.`,
      );
      return;
    }
    try {
      const { title, items } = result.value;
      const entries = chatExportEntries(items, {
        tools,
        thinking,
        formatTime: times ? (isoDate) => formatDateTimeTimestamp(isoDate, timestampFormat) : null,
      });
      const fileName = sanitizeFileSegment(title, "chat");
      if (format === "markdown") {
        downloadPlanAsTextFile(`${fileName}.md`, chatToMarkdown(title, entries));
      } else if (format === "html") {
        downloadPlanAsTextFile(`${fileName}.html`, chatToHtml(title, entries), "text/html");
      } else {
        await printHtml(chatToHtml(title, entries), ownerWindow.document);
      }
      onClose();
    } catch {
      setExporting(false);
      setError(gt`Could not create the file.`);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Export chat</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Saves the whole chat as a file. It can contain passwords or keys that were shown in
              the chat, so check it before you share it.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <ToggleGroup
              aria-label={gt`Format`}
              className="w-full *:flex-1"
              value={[format]}
              onValueChange={(next) => {
                if (next[0]) setFormat(next[0] as Format);
              }}
            >
              <Toggle value="markdown">Markdown</Toggle>
              <Toggle value="html">HTML</Toggle>
              <Toggle value="pdf">PDF</Toggle>
            </ToggleGroup>
            <div className="flex flex-col gap-2">
              <Option checked={tools} onChange={setTools} label={gt`Tool calls and results`} />
              <Option checked={thinking} onChange={setThinking} label={gt`Thinking`} />
              <Option checked={times} onChange={setTimes} label={gt`Times`} />
            </div>
            {format === "pdf" ? (
              <p className="text-muted-foreground text-sm">
                <T>The print window opens. Choose “Save as PDF” as the printer.</T>
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={cancel}>
            <T>Cancel</T>
          </Button>
          <Button size="sm" onClick={() => void exportChat()} disabled={exporting}>
            {exporting ? gt`Exporting…` : gt({ context: "verb, export the chat" })`Export`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function Option(props: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly label: string;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <Checkbox checked={props.checked} onCheckedChange={props.onChange} />
      {props.label}
    </label>
  );
}

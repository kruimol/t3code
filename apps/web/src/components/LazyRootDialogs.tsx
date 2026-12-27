import { useAtomValue } from "@effect/atom-react";
import { lazy, Suspense, useEffect } from "react";

import { exportChatDialog } from "./chat/exportChatDialogState";
import { closeSaveToBrainDialog, saveToBrainRequestAtom } from "./chat/saveToBrainDialogState";
import { finishCustomSnooze, useCustomSnoozeRequest } from "./customSnoozeDialogStore";
import { DialogWindow } from "./DialogWindow";
import { mcpAppDialogRequestAtom } from "./mcp/useInAnotherAppDialogStore";

const LazyCustomSnoozeDialog = lazy(() =>
  import("./CustomSnoozeDialog").then((module) => ({ default: module.CustomSnoozeDialog })),
);
const LazyUseInAnotherAppDialog = lazy(() =>
  import("./mcp/UseInAnotherAppDialog").then((module) => ({
    default: module.UseInAnotherAppDialog,
  })),
);

const LazyExportChatDialog = lazy(() =>
  import("./chat/ExportChatDialog").then((module) => ({ default: module.ExportChatDialog })),
);

export function ExportChatDialogHost() {
  const request = useAtomValue(exportChatDialog.atom);
  if (request === null) return null;
  const close = () => exportChatDialog.close(request);
  return (
    <DialogWindow key={request.id} onWindowClosed={close}>
      <Suspense fallback={null}>
        <LazyExportChatDialog threadRef={request.threadRef} onClose={close} />
      </Suspense>
    </DialogWindow>
  );
}

const LazySaveToBrainDialog = lazy(() =>
  import("./chat/SaveToBrainDialog").then((module) => ({ default: module.SaveToBrainDialog })),
);

export function SaveToBrainDialogHost() {
  const request = useAtomValue(saveToBrainRequestAtom);
  if (request === null) return null;
  return (
    <DialogWindow onWindowClosed={closeSaveToBrainDialog}>
      <Suspense fallback={null}>
        <LazySaveToBrainDialog request={request} onClose={closeSaveToBrainDialog} />
      </Suspense>
    </DialogWindow>
  );
}

export function CustomSnoozeDialogHost() {
  const request = useCustomSnoozeRequest((state) => state.request);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves any pending snooze request promise with null when the dialog host unmounts
  useEffect(() => () => finishCustomSnooze(null), []);
  if (!request) return null;
  return (
    <DialogWindow onWindowClosed={() => finishCustomSnooze(null)}>
      <Suspense fallback={null}>
        <LazyCustomSnoozeDialog />
      </Suspense>
    </DialogWindow>
  );
}

/** Hosted once at the root, so Cmd-K and Settings can open it from anywhere. */
export function UseInAnotherAppDialogHost() {
  const request = useAtomValue(mcpAppDialogRequestAtom);
  if (request === null) return null;
  return (
    <Suspense fallback={null}>
      <LazyUseInAnotherAppDialog requested={request.environmentId} />
    </Suspense>
  );
}

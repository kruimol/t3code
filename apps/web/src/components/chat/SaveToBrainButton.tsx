import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { BrainIcon } from "lucide-react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { openSaveToBrainDialog } from "./saveToBrainDialogState";

export function SaveToBrainButton({
  environmentId,
  text,
}: {
  readonly environmentId: EnvironmentId;
  readonly text: string;
}) {
  const gt = useGT();
  const allowed = useAtomValue(serverEnvironment.brainWrite.permissionAtom(environmentId));
  const shorten = useAtomCommand(serverEnvironment.brainShorten, { reportFailure: false });
  if (!allowed) return null;
  const label = gt`Save to brain`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          aria-label={label}
          onClick={() =>
            openSaveToBrainDialog({
              environmentId,
              text,
              shortened: shorten({ environmentId, input: { text } }).then((result) =>
                result._tag === "Success" ? result.value.text : null,
              ),
            })
          }
        />
      }
      label={<p>{label}</p>}
    >
      <BrainIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}

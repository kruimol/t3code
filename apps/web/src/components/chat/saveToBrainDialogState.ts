import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../rpc/atomRegistry";

export interface SaveToBrainRequest {
  readonly environmentId: EnvironmentId;
  readonly text: string;
  /** Null when shortening failed. */
  readonly shortened: Promise<string | null>;
}

export const saveToBrainRequestAtom = Atom.make<SaveToBrainRequest | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("save-to-brain:request"),
);
export const openSaveToBrainDialog = (request: SaveToBrainRequest) =>
  appAtomRegistry.set(saveToBrainRequestAtom, request);
export const closeSaveToBrainDialog = () => appAtomRegistry.set(saveToBrainRequestAtom, null);

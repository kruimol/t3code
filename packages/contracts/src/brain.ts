import * as Schema from "effect/Schema";

/** A file directly in `notes/`. The name can't start with a dot, so no path leaves the folder. */
export const BRAIN_NOTE_PATH = /^notes\/[A-Za-z0-9_][A-Za-z0-9._-]*\.md$/;
export const BrainNotePath = Schema.String.check(
  Schema.isMaxLength(200),
  Schema.isPattern(BRAIN_NOTE_PATH),
);
const BrainNoteContent = Schema.String.check(Schema.isMaxLength(1_000_000));

export const BrainNote = Schema.Struct({ path: BrainNotePath, content: Schema.String });
export type BrainNote = typeof BrainNote.Type;

export const BrainChange = Schema.Struct({
  commit: Schema.String,
  message: Schema.String,
  changedAt: Schema.Number,
  paths: Schema.Array(BrainNotePath),
});
export type BrainChange = typeof BrainChange.Type;

export const BrainState = Schema.Struct({
  /** False when the machine has no `~/brain`. */
  available: Schema.Boolean,
  notes: Schema.Array(BrainNote),
  /** Newest first. */
  changes: Schema.Array(BrainChange),
  /** Set when the notes are fine here but could not be exchanged with the remote. */
  warning: Schema.NullOr(Schema.String),
});
export type BrainState = typeof BrainState.Type;

export const BrainWriteInput = Schema.Struct({
  path: BrainNotePath,
  /** What the user saw, null for a new note. A write over anything else is refused. */
  before: Schema.NullOr(BrainNoteContent),
  /** Null deletes the note. */
  after: Schema.NullOr(BrainNoteContent),
});
export type BrainWriteInput = typeof BrainWriteInput.Type;

export const BrainUndoInput = Schema.Struct({
  commit: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40,64}$/)),
});

export const BrainShortenInput = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(200_000)),
});
export const BrainShortenResult = Schema.Struct({ text: Schema.String });

export class BrainError extends Schema.TaggedError<BrainError>()("BrainError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

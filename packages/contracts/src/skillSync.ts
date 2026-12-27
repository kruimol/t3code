import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { TrimmedString } from "./baseSchemas.ts";

export const SkillSyncSettings = Schema.Struct({
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /** Empty syncs only the files added in T3 Code. */
  repoUrl: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
});
export type SkillSyncSettings = typeof SkillSyncSettings.Type;

/** Settings reach every client, so a password or token in the address would too. */
export const hasUrlPassword = (url: string): boolean => /:\/\/[^/@]*:[^/@]*@/.test(url);

export const SkillSyncSettingsPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  repoUrl: Schema.optionalKey(
    TrimmedString.check(Schema.makeFilter((url) => !hasUrlPassword(url))),
  ),
});

/** `AGENTS.md` or a file in `skills/<name>/`. No part starts with a dot, so no path leaves the folder. */
export const SKILL_SYNC_FILE_PATH = /^(AGENTS\.md|skills(\/[A-Za-z0-9_][A-Za-z0-9._-]*){2,8})$/;
export const SkillSyncFilePath = Schema.String.check(
  Schema.isMaxLength(500),
  Schema.isPattern(SKILL_SYNC_FILE_PATH),
);

export const SkillSyncFile = Schema.Struct({
  path: SkillSyncFilePath,
  content: Schema.String.check(Schema.isMaxLength(1_000_000)),
});
export type SkillSyncFile = typeof SkillSyncFile.Type;

export const SkillSyncAgent = Schema.Struct({
  name: Schema.String,
  linked: Schema.Array(Schema.String),
  /** Paths left alone because something T3 Code didn't put there is in the way. */
  conflicts: Schema.Array(Schema.String),
});

export const SkillSyncStatus = Schema.Struct({
  syncedAt: Schema.NullOr(Schema.Number),
  commit: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  agents: Schema.Array(SkillSyncAgent),
  files: Schema.Array(SkillSyncFile),
});
export type SkillSyncStatus = typeof SkillSyncStatus.Type;

export class SkillSyncError extends Schema.TaggedError<SkillSyncError>()("SkillSyncError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

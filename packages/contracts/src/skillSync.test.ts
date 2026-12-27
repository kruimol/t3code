import { describe, expect, it } from "vite-plus/test";

import { hasUrlPassword, SKILL_SYNC_FILE_PATH } from "./skillSync.ts";

describe("skill sync input", () => {
  it.each(["AGENTS.md", "skills/a/SKILL.md", "skills/a/scripts/run.sh"])("accepts %s", (path) =>
    expect(SKILL_SYNC_FILE_PATH.test(path)).toBe(true),
  );
  it.each([
    "skills/../../.ssh/id",
    "/etc/passwd",
    "skills/a",
    "skills/.git/config",
    "skills/a//b",
    "skills\\a\\b",
    "other.md",
    "skills/a/SKILL.md\n",
  ])("rejects %j", (path) => expect(SKILL_SYNC_FILE_PATH.test(path)).toBe(false));

  it("finds passwords in repository addresses", () => {
    expect(hasUrlPassword("https://me:token@github.com/me/skills.git")).toBe(true);
    expect(hasUrlPassword("https://github.com/me/skills.git")).toBe(false);
    expect(hasUrlPassword("ssh://git@host:22/me/skills.git")).toBe(false);
    expect(hasUrlPassword("git@github.com:me/skills.git")).toBe(false);
  });
});

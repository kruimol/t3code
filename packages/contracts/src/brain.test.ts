import { expect, it } from "vite-plus/test";

import { BRAIN_NOTE_PATH } from "./brain.ts";

it.each(["notes/brain.md", "notes/t3code-fork.md", "notes/v1.2_a.md"])("accepts %s", (path) =>
  expect(BRAIN_NOTE_PATH.test(path)).toBe(true),
);
it.each([
  "notes/../brain.md",
  "notes/a/b.md",
  "notes/.hidden.md",
  "/etc/passwd.md",
  "README.md",
  "notes/a.sh",
  "notes/a\\b.md",
  "notes/a.md\n",
])("rejects %j", (path) => expect(BRAIN_NOTE_PATH.test(path)).toBe(false));

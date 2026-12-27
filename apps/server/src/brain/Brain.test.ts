import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as Brain from "./Brain.ts";

/** Stands in for `~/brain/brain`: same commands, exit codes and leftovers. */
const SCRIPT = `#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
die() { echo "brain: $*" >&2; exit 1; }
case "$1" in
  index)
    git fetch -q 2>/dev/null || { echo "warning: cannot reach remote" >&2; exit 0; }
    git merge -q --ff-only '@{u}' >/dev/null ;;
  save)
    git add -A
    if git diff --cached | grep -q '^+.*SECRET'; then git reset -q; die "possible secret"; fi
    git diff --cached --quiet || git commit -qm "$2"
    git push -q 2>/dev/null || die "committed locally, not pushed" ;;
esac
`;

const git = Effect.fn(function* (cwd: string, ...args: ReadonlyArray<string>) {
  const runner = yield* ProcessRunner.ProcessRunner;
  const { code, stdout, stderr } = yield* runner.run({ command: "git", args, cwd });
  assert.strictEqual(code, 0, stderr);
  return stdout.trim();
});

const NOTE = "notes/topic.md";

/** A brain with one pushed note holding "v1\n". */
const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const dir = `${yield* HostProcess.HomeDirectory}/brain`;
  const remote = yield* fs.makeTempDirectoryScoped();
  yield* git(remote, "init", "-q", "--bare", "-b", "main");
  yield* git(remote, "clone", "-q", remote, dir);
  yield* git(dir, "config", "user.name", "t");
  yield* git(dir, "config", "user.email", "t@example.com");
  yield* git(dir, "config", "commit.gpgsign", "false");
  yield* fs.makeDirectory(`${dir}/notes`);
  yield* fs.writeFileString(`${dir}/${NOTE}`, "v1\n");
  yield* fs.writeFileString(`${dir}/brain`, SCRIPT);
  yield* fs.chmod(`${dir}/brain`, 0o755);
  yield* git(dir, "add", "-A");
  yield* git(dir, "commit", "-qm", "first");
  yield* git(dir, "push", "-q", "-u", "origin", "main");
  return { fs, dir, remote, brain: yield* Brain.Brain };
});

const layerHome = Layer.effect(
  HostProcess.HomeDirectory,
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped()),
);

const layerTextGeneration = Layer.succeed(
  TextGeneration.TextGeneration,
  TextGenerationOperations.fromRunner("Test", ({ prompt, outputSchema }) =>
    Schema.decodeEffect(outputSchema)({
      transcription: prompt.includes("nothing useful") ? "  " : " - short \n",
    }).pipe(Effect.orDie),
  ),
);

const provide = Effect.provide(
  Brain.layer.pipe(
    Layer.provideMerge(layerTextGeneration),
    Layer.provideMerge(ServerSettings.ServerSettingsService.layerTest()),
    Layer.provideMerge(ProcessRunner.layer),
    Layer.provideMerge(layerHome),
    Layer.provideMerge(NodeServices.layer),
  ),
);

it.effect("reports a machine without a brain", () =>
  Effect.gen(function* () {
    const brain = yield* Brain.Brain;
    assert.deepStrictEqual(yield* brain.read, {
      available: false,
      notes: [],
      changes: [],
      warning: null,
    });
  }).pipe(provide),
);

it.effect("saves, deletes and undoes notes, and pushes each change", () =>
  Effect.gen(function* () {
    const { brain, dir, remote } = yield* setup;
    const edited = yield* brain.write({ path: NOTE, before: "v1\n", after: "v2\n" });
    assert.deepStrictEqual(edited.notes, [{ path: NOTE, content: "v2\n" }]);
    assert.isNull(edited.warning);
    assert.deepStrictEqual(edited.changes[0]?.paths, [NOTE]);
    assert.strictEqual(yield* git(remote, "show", `main:${NOTE}`), "v2");

    const added = yield* brain.write({ path: "notes/new.md", before: null, after: "new\n" });
    assert.strictEqual(added.notes.length, 2);
    const withoutNew = yield* brain.undo(added.changes[0]!.commit);
    assert.deepStrictEqual(
      withoutNew.notes.map(({ path }) => path),
      [NOTE],
    );

    const deleted = yield* brain.write({ path: NOTE, before: "v2\n", after: null });
    assert.deepStrictEqual(deleted.notes, []);
    const restored = yield* brain.undo(deleted.changes[0]!.commit);
    assert.deepStrictEqual(restored.notes, [{ path: NOTE, content: "v2\n" }]);
    assert.strictEqual(yield* git(dir, "status", "--porcelain"), "");
    assert.strictEqual(
      yield* git(remote, "rev-parse", "main"),
      yield* git(dir, "rev-parse", "HEAD"),
    );
  }).pipe(provide),
);

it.effect("keeps what someone else changed in the meantime", () =>
  Effect.gen(function* () {
    const { brain, dir, fs } = yield* setup;
    const { changes } = yield* brain.write({ path: NOTE, before: "v1\n", after: "v2\n" });
    yield* fs.writeFileString(`${dir}/${NOTE}`, "agent\n");
    yield* brain.write({ path: NOTE, before: "v2\n", after: "mine\n" }).pipe(Effect.flip);
    yield* brain.write({ path: NOTE, before: null, after: "mine\n" }).pipe(Effect.flip);
    yield* brain.undo(changes[0]!.commit).pipe(Effect.flip);
    assert.strictEqual(yield* fs.readFileString(`${dir}/${NOTE}`), "agent\n");
  }).pipe(provide),
);

it.effect("puts the old text back when the brain refuses the new one", () =>
  Effect.gen(function* () {
    const { brain, dir, fs } = yield* setup;
    const refused = yield* brain
      .write({ path: NOTE, before: "v1\n", after: "SECRET\n" })
      .pipe(Effect.flip);
    assert.include(refused.message, "possible secret");
    yield* brain.write({ path: "notes/new.md", before: null, after: "SECRET" }).pipe(Effect.flip);
    assert.strictEqual(yield* fs.readFileString(`${dir}/${NOTE}`), "v1\n");
    assert.strictEqual(yield* git(dir, "status", "--porcelain"), "");
  }).pipe(provide),
);

it.effect("keeps a note that could not be pushed, and says so", () =>
  Effect.gen(function* () {
    const { brain, fs, remote } = yield* setup;
    yield* fs.remove(remote, { recursive: true });
    const saved = yield* brain.write({ path: NOTE, before: "v1\n", after: "v2\n" });
    assert.deepStrictEqual(saved.notes, [{ path: NOTE, content: "v2\n" }]);
    assert.include(saved.warning, "not pushed");
    assert.include((yield* brain.read).warning, "cannot reach remote");
  }).pipe(provide),
);

it.effect("shortens text, and fails when the model returns nothing", () =>
  Effect.gen(function* () {
    const brain = yield* Brain.Brain;
    assert.strictEqual(yield* brain.shorten("a long story"), "- short");
    yield* brain.shorten("nothing useful").pipe(Effect.flip);
  }).pipe(provide),
);

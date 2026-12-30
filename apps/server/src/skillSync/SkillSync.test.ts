import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SkillSync from "./SkillSync.ts";

const git = Effect.fn(function* (cwd: string, ...args: ReadonlyArray<string>) {
  const runner = yield* ProcessRunner.ProcessRunner;
  const identity = ["user.name=t", "user.email=t@example.com", "commit.gpgsign=false"];
  const { code, stderr } = yield* runner.run({
    command: "git",
    args: [...identity.flatMap((entry) => ["-c", entry]), ...args],
    cwd,
  });
  assert.strictEqual(code, 0, stderr);
});

const write = Effect.fn(function* (file: string, content: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(file.slice(0, file.lastIndexOf("/")), { recursive: true });
  yield* fs.writeFileString(file, content);
});

/** A home with Claude and Vibe installed, and a repo holding skill "one" and AGENTS.md. */
const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const home = yield* HostProcess.HomeDirectory;
  const repo = yield* fs.makeTempDirectoryScoped();
  yield* fs.makeDirectory(`${home}/.claude`);
  yield* fs.makeDirectory(`${home}/.vibe`);
  yield* git(repo, "init", "-q", "-b", "main");
  yield* write(`${repo}/skills/one/SKILL.md`, "v1");
  yield* write(`${repo}/AGENTS.md`, "rules");
  yield* commit(repo);
  const settings = yield* ServerSettings.ServerSettingsService;
  yield* settings.updateSettings({ skillSync: { enabled: true, repoUrl: repo } });
  return { fs, home, repo, settings, sync: yield* SkillSync.SkillSync };
});

const commit = Effect.fn(function* (repo: string) {
  yield* git(repo, "add", "-A");
  yield* git(repo, "commit", "-qm", "change");
});

const layerHome = Layer.effect(
  HostProcess.HomeDirectory,
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped()),
);

const provide = Effect.provide(
  SkillSync.layer.pipe(
    Layer.provideMerge(ServerSettings.ServerSettingsService.layerTest()),
    Layer.provideMerge(ServerConfig.layerTest("/tmp", { prefix: "skill-sync-" })),
    Layer.provideMerge(ProcessRunner.layer),
    Layer.provideMerge(layerHome),
    Layer.provideMerge(NodeServices.layer),
  ),
);

it.effect("links the repo's skills and rules into installed agents, and follows changes", () =>
  Effect.gen(function* () {
    const { fs, home, repo, sync } = yield* setup;
    const first = yield* sync.run;
    assert.isNull(first.error);
    assert.deepStrictEqual(
      first.agents.map(({ name, linked, conflicts }) => [name, linked, conflicts]),
      [
        ["Claude", ["one", "AGENTS.md"], []],
        ["Mistral Vibe", ["one", "AGENTS.md"], []],
      ],
    );
    assert.strictEqual(yield* fs.readFileString(`${home}/.claude/skills/one/SKILL.md`), "v1");
    assert.strictEqual(yield* fs.readFileString(`${home}/.claude/CLAUDE.md`), "rules");
    assert.strictEqual(yield* fs.readFileString(`${home}/.vibe/AGENTS.md`), "rules");
    assert.isFalse(yield* fs.exists(`${home}/.agents`));

    yield* fs.remove(`${repo}/skills/one`, { recursive: true });
    yield* write(`${repo}/skills/two/SKILL.md`, "v2");
    yield* commit(repo);
    yield* fs.makeDirectory(`${home}/.codex`);
    assert.isNull((yield* sync.run).error);
    assert.deepStrictEqual(yield* fs.readDirectory(`${home}/.claude/skills`), ["two"]);
    assert.deepStrictEqual(yield* fs.readDirectory(`${home}/.agents/skills`), ["two"]);
  }).pipe(Effect.scoped, provide),
);

it.effect("leaves the user's own files and links alone and reports them", () =>
  Effect.gen(function* () {
    const { fs, home, sync } = yield* setup;
    yield* write(`${home}/.claude/CLAUDE.md`, "mine");
    yield* write(`${home}/.claude/skills/own/SKILL.md`, "mine");
    yield* fs.makeDirectory(`${home}/.vibe/skills`);
    yield* fs.symlink(`${home}/gone`, `${home}/.vibe/skills/one`);
    const status = yield* sync.run;
    assert.deepStrictEqual(
      status.agents.map(({ conflicts }) => conflicts),
      [[`${home}/.claude/CLAUDE.md`], [`${home}/.vibe/skills/one`]],
    );
    assert.strictEqual(yield* fs.readFileString(`${home}/.claude/CLAUDE.md`), "mine");
    assert.strictEqual(yield* fs.readFileString(`${home}/.claude/skills/own/SKILL.md`), "mine");
    assert.strictEqual(yield* fs.readLink(`${home}/.vibe/skills/one`), `${home}/gone`);
  }).pipe(Effect.scoped, provide),
);

it.effect("reports a link it can't make and still makes the others", () =>
  Effect.gen(function* () {
    const { fs, home, sync } = yield* setup;
    yield* fs.writeFileString(`${home}/.claude/skills`, "not a folder");
    const status = yield* sync.run;
    assert.include(status.error, `${home}/.claude/skills/one`);
    assert.isNotNull(status.syncedAt);
    assert.deepStrictEqual(
      status.agents.map(({ linked }) => linked),
      [["AGENTS.md"], ["one", "AGENTS.md"]],
    );
  }).pipe(Effect.scoped, provide),
);

it.effect("keeps a link whose target ends in a slash, as Windows junctions do", () =>
  Effect.gen(function* () {
    const { fs, home, sync } = yield* setup;
    yield* sync.run;
    const skill = `${home}/.claude/skills/one`;
    const target = `${yield* fs.readLink(skill)}/`;
    yield* fs.remove(skill);
    yield* fs.symlink(target, skill);
    yield* sync.run;
    assert.strictEqual(yield* fs.readLink(skill), target);
  }).pipe(Effect.scoped, provide),
);

it.effect("removes only its own links when switched off", () =>
  Effect.gen(function* () {
    const { fs, home, settings, sync } = yield* setup;
    yield* write(`${home}/.claude/skills/own/SKILL.md`, "mine");
    yield* sync.run;
    yield* settings.updateSettings({ skillSync: { enabled: false } });
    yield* sync.run;
    assert.deepStrictEqual(yield* fs.readDirectory(`${home}/.claude/skills`), ["own"]);
    assert.isFalse(yield* fs.exists(`${home}/.claude/CLAUDE.md`));
  }).pipe(Effect.scoped, provide),
);

it.effect("keeps working links when the repo can't be reached or pulled", () =>
  Effect.gen(function* () {
    const { fs, home, repo, settings, sync } = yield* setup;
    yield* sync.run;
    const skill = `${home}/.claude/skills/one/SKILL.md`;

    yield* fs.writeFileString(skill, "edited here");
    yield* write(`${repo}/skills/one/SKILL.md`, "v2");
    yield* commit(repo);
    assert.isNotNull((yield* sync.run).error);
    assert.strictEqual(yield* fs.readFileString(skill), "edited here");

    yield* settings.updateSettings({ skillSync: { repoUrl: `${repo}-missing` } });
    const status = yield* sync.run;
    assert.isNotNull(status.error);
    assert.strictEqual(yield* fs.readFileString(skill), "edited here");
  }).pipe(Effect.scoped, provide),
);

it.effect("skips repo skills that point outside the repo", () =>
  Effect.gen(function* () {
    const { fs, home, repo, sync } = yield* setup;
    yield* write(`${home}/private/SKILL.md`, "private");
    yield* fs.symlink(`${home}/private`, `${repo}/skills/leak`);
    yield* commit(repo);
    yield* sync.run;
    assert.deepStrictEqual(yield* fs.readDirectory(`${home}/.claude/skills`), ["one"]);
  }).pipe(Effect.scoped, provide),
);

it.effect("adds, overrides and deletes custom files", () =>
  Effect.gen(function* () {
    const { fs, home, sync } = yield* setup;
    const skills = `${home}/.claude/skills`;
    yield* sync.saveFile({ path: "skills/mine/SKILL.md", content: "custom" });
    const saved = yield* sync.saveFile({ path: "skills/one/SKILL.md", content: "override" });
    assert.deepStrictEqual(saved.files, [
      { path: "skills/mine/SKILL.md", content: "custom" },
      { path: "skills/one/SKILL.md", content: "override" },
    ]);
    assert.strictEqual(yield* fs.readFileString(`${skills}/mine/SKILL.md`), "custom");
    assert.strictEqual(yield* fs.readFileString(`${skills}/one/SKILL.md`), "override");

    yield* sync.deleteFile("skills/mine/SKILL.md");
    const deleted = yield* sync.deleteFile("skills/one/SKILL.md");
    assert.deepStrictEqual(deleted.files, []);
    assert.deepStrictEqual(yield* fs.readDirectory(skills), ["one"]);
    assert.strictEqual(yield* fs.readFileString(`${skills}/one/SKILL.md`), "v1");
  }).pipe(Effect.scoped, provide),
);

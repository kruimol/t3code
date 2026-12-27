import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { chatExportEntries, chatToHtml, chatToMarkdown } from "./threadExport";

const at = DateTime.makeUnsafe("2026-12-27T19:30:00Z");
const row = (item: object) =>
  ({
    item: { startedAt: at, updatedAt: at, attachments: [], ...item },
  }) as unknown as OrchestrationV2ProjectedTurnItem;

const CHAT = [
  row({ type: "user_message", text: "Fix the bug", attachments: [{ name: "error.png" }] }),
  row({ type: "reasoning", text: "Let me think" }),
  row({ type: "command_execution", input: "pnpm test", output: "1 failed", exitCode: 1 }),
  row({ type: "checkpoint", files: [] }),
  row({
    type: "user_input_request",
    questions: [{ id: "q", header: "Way", question: "Which way?", options: [] }],
    questionAnswer: { answers: { q: ["Left", "Up"] } },
  }),
  row({ type: "assistant_message", text: "Fixed:\n\n```ts\nconst a = 1;\n```" }),
];
const PLAIN = { tools: false, thinking: false, formatTime: null };
const headings = (options: Partial<typeof PLAIN>) =>
  chatExportEntries(CHAT, { ...PLAIN, ...options }).map((entry) => entry.heading);

describe("chatExportEntries", () => {
  it("keeps messages and answered questions in order, and leaves the rest out", () => {
    const entries = chatExportEntries(CHAT, PLAIN);
    expect(entries.map((entry) => entry.heading)).toEqual(["User", "Question", "Agent"]);
    expect(entries[0]!.body).toBe("Fix the bug\n\nAttachments: error.png");
    expect(entries[1]!.body).toBe("Which way?\n\nAnswer: Left, Up");
    expect(entries[2]!.body).toContain("```ts\nconst a = 1;\n```");
  });

  it("adds tool calls and thinking only when chosen", () => {
    expect(headings({ tools: true })).toEqual(["User", "Command", "Question", "Agent"]);
    expect(headings({ thinking: true })).toEqual(["User", "Thinking", "Question", "Agent"]);
  });

  it("cuts long tool results and says so", () => {
    const [entry] = chatExportEntries(
      [row({ type: "command_execution", input: "cat log", output: "x".repeat(2_500) })],
      { ...PLAIN, tools: true },
    );
    expect(entry!.body).toContain(`${"x".repeat(2_000)}\n… 500 more characters`);
    expect(entry!.body).not.toContain("x".repeat(2_001));
  });

  it("keeps a result that contains code fences in one block", () => {
    const [entry] = chatExportEntries(
      [row({ type: "command_execution", input: "cat a.md", output: "```\nhi\n```" })],
      { ...PLAIN, tools: true },
    );
    expect(entry!.body).toContain("````\n```\nhi\n```\n````");
  });
});

describe("chatToMarkdown", () => {
  it("writes the title and each entry with its time", () => {
    const entries = chatExportEntries(CHAT, { ...PLAIN, formatTime: () => "19:30" });
    expect(chatToMarkdown("My\nchat", entries)).toMatch(
      /^# My chat\n\n## User · 19:30\n\nFix the bug\n\nAttachments: error\.png\n\n## Question · 19:30\n/,
    );
  });

  it("writes an empty chat", () => {
    expect(chatToMarkdown("Empty", [])).toBe("# Empty\n");
  });
});

describe("chatToHtml", () => {
  const html = (item: object, title = "Chat") =>
    chatToHtml(title, chatExportEntries([row(item)], PLAIN));

  it("renders Markdown and escapes the title", () => {
    const page = html({ type: "assistant_message", text: "**bold**" }, "<b>a & b</b>");
    expect(page).toContain("<strong>bold</strong>");
    expect(page).toContain("<title>&#x3C;b>a &#x26; b&#x3C;/b></title>");
  });

  it("drops script code, and loads nothing when opened", () => {
    const page = html({
      type: "assistant_message",
      text: '<script>alert(1)</script><img src="x" onerror="alert(1)">\n\n![cat](https://a.test/c.png)\n\n[x](javascript:alert(1)) [y](https://a.test)',
    });
    expect(page).not.toMatch(/<script|onerror|javascript:|<img/);
    expect(page).toContain("[image: cat]");
    expect(page).toContain('href="https://a.test"');
    expect(page).toContain("default-src &#x27;none&#x27;");
  });

  it("styles only the sender line, not headings in the message", () => {
    const page = html({ type: "assistant_message", text: "## Plan" });
    expect(page).toContain('<h2 class="sender">Agent</h2>');
    expect(page).toMatch(/<h2(?! class="sender")[^>]*>Plan<\/h2>/);
    expect(page).not.toContain("section > h2");
  });

  it("shows HTML that the user typed as text", () => {
    expect(html({ type: "user_message", text: "use <b>bold</b>" })).toContain("&#x3C;b>bold");
  });
});

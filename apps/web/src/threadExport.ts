import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import type { ElementContent, Root } from "hast";
import { toHtml } from "hast-util-to-html";

import { wordsHast } from "./markdown/wordsHast";

const MAX_TOOL_TEXT_CHARS = 2_000;

export interface ChatExportOptions {
  readonly tools: boolean;
  readonly thinking: boolean;
  /** Null leaves times out. */
  readonly formatTime: ((isoDate: string) => string) | null;
}

export interface ChatExportEntry {
  readonly heading: string;
  readonly time: string | null;
  /** Markdown. */
  readonly body: string;
  /** Typed by the user, so HTML in it is text. */
  readonly typed: boolean;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "");
}

function codeBlock(text: string, language = ""): string {
  const cut = text.length - MAX_TOOL_TEXT_CHARS;
  const shown =
    cut > 0 ? `${text.slice(0, MAX_TOOL_TEXT_CHARS)}\n… ${cut} more characters` : text.trimEnd();
  const longestRun = Math.max(2, ...Array.from(shown.matchAll(/`+/g), ([run]) => run.length));
  const fence = "`".repeat(longestRun + 1);
  return `${fence}${language}\n${shown}\n${fence}`;
}

const paragraphs = (parts: ReadonlyArray<string | null | undefined | false>) =>
  parts.filter(Boolean).join("\n\n");

const withAttachments = (
  text: string,
  attachments: ReadonlyArray<{ readonly name: string }> | undefined,
) =>
  paragraphs([
    text.trim(),
    attachments?.length ? `Attachments: ${attachments.map(({ name }) => name).join(", ")}` : null,
  ]);

type Section = readonly [heading: string, body: string];

function toolSection(item: OrchestrationV2TurnItem): Section | null {
  switch (item.type) {
    case "command_execution":
      return [
        "Command",
        paragraphs([codeBlock(item.input, "sh"), item.output?.trim() && codeBlock(item.output)]),
      ];
    case "file_change":
      return [
        "File change",
        paragraphs([codeBlock(item.fileName), item.diffStr && codeBlock(item.diffStr, "diff")]),
      ];
    case "file_search":
      return [
        "File search",
        paragraphs([
          item.pattern && codeBlock(item.pattern),
          item.results?.length
            ? codeBlock(item.results.map(({ fileName }) => fileName).join("\n"))
            : null,
        ]),
      ];
    case "web_search":
      return [
        "Web search",
        paragraphs([
          item.patterns?.length ? codeBlock(item.patterns.join("\n")) : null,
          item.results?.length
            ? codeBlock(
                item.results
                  .map(({ title, url }) => `${title ?? ""} ${url ?? ""}`.trim())
                  .join("\n"),
              )
            : null,
        ]),
      ];
    case "dynamic_tool":
      return [
        item.toolName ?? "Tool",
        paragraphs([
          item.input != null && codeBlock(asText(item.input)),
          item.output != null && codeBlock(asText(item.output)),
        ]),
      ];
    case "subagent":
      return [
        "Subagent",
        paragraphs([codeBlock(item.prompt), item.result && codeBlock(item.result)]),
      ];
    default:
      return null;
  }
}

function section(item: OrchestrationV2TurnItem, options: ChatExportOptions): Section | null {
  switch (item.type) {
    case "user_message":
      return ["User", withAttachments(item.text, item.attachments)];
    case "assistant_message":
      return ["Agent", withAttachments(item.text, item.attachments)];
    case "proposed_plan":
      return ["Plan", item.markdown.trim()];
    case "user_input_request":
      return [
        "Question",
        paragraphs(
          item.questions.flatMap(({ id, question }) => {
            const answer = item.questionAnswer?.answers[id];
            const text = Array.isArray(answer) ? answer.map(asText).join(", ") : asText(answer);
            return [question, `Answer: ${text || "none"}`];
          }),
        ),
      ];
    case "reasoning":
      return options.thinking ? ["Thinking", item.text.trim()] : null;
    default:
      return options.tools ? toolSection(item) : null;
  }
}

export function chatExportEntries(
  rows: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  options: ChatExportOptions,
): ChatExportEntry[] {
  return rows.flatMap(({ item }) => {
    const found = section(item, options);
    if (!found || !found[1]) return [];
    return {
      heading: found[0],
      time: options.formatTime?.(DateTime.formatIso(item.startedAt ?? item.updatedAt)) ?? null,
      body: found[1],
      typed: item.type === "user_message",
    };
  });
}

const headingText = ({ heading, time }: ChatExportEntry) =>
  time ? `${heading} · ${time}` : heading;

export function chatToMarkdown(title: string, entries: ReadonlyArray<ChatExportEntry>): string {
  const heading = `# ${title.replace(/\s+/g, " ").trim()}`;
  return `${[heading, ...entries.map((entry) => `## ${headingText(entry)}\n\n${entry.body}`)].join("\n\n")}\n`;
}

/** Links that only work inside T3 Code become text, and images their description. */
function detach(node: Root | ElementContent) {
  if (!("children" in node)) return;
  node.children = (node.children as ElementContent[]).map((child) => {
    if (child.type !== "element") return child;
    if (child.tagName === "img") {
      const { alt } = child.properties;
      return { type: "text", value: alt ? `[image: ${String(alt)}]` : "[image]" };
    }
    if (child.tagName === "a" && !/^(?:https?:|mailto:|#)/i.test(String(child.properties.href))) {
      delete child.properties.href;
    }
    detach(child);
    return child;
  });
}

function entryBody(entry: ChatExportEntry): ElementContent[] {
  const tree = wordsHast(entry.body, {
    math: false,
    breaks: entry.typed,
    escapeHtml: entry.typed,
    insights: false,
    questions: !entry.typed,
    extensions: entry.typed ? { userMessage: true } : {},
  });
  detach(tree);
  return tree.children as ElementContent[];
}

const STYLE = `
:root { color-scheme: light dark; }
body { font: 16px/1.6 system-ui, sans-serif; max-width: 50rem; margin: 0 auto; padding: 2rem 1rem; overflow-wrap: anywhere; }
section { border-top: 1px solid #8884; padding: 0.5rem 0; }
.sender { font-size: 0.875rem; opacity: 0.75; }
pre { background: #8882; border-radius: 0.5rem; padding: 0.75rem; white-space: pre-wrap; }
code { font: 0.875em ui-monospace, monospace; }
table { border-collapse: collapse; }
th, td { border: 1px solid #8886; padding: 0.25rem 0.5rem; }
blockquote { border-left: 3px solid #8886; margin-left: 0; padding-left: 1rem; }
@media print { :root { color-scheme: light; } body { max-width: none; padding: 0; font-size: 11pt; } .sender { break-after: avoid; } }
`;

const element = (
  tagName: string,
  children: ElementContent[] | string,
  properties: Record<string, string> = {},
): ElementContent => ({
  type: "element",
  tagName,
  properties,
  children: typeof children === "string" ? [{ type: "text", value: children }] : children,
});

/** One page that needs no other file. Its policy blocks scripts and loading, should any get in. */
export function chatToHtml(title: string, entries: ReadonlyArray<ChatExportEntry>): string {
  return toHtml({
    type: "root",
    children: [
      { type: "doctype" },
      element("html", [
        element("head", [
          element("meta", [], { charSet: "utf-8" }),
          element("meta", [], {
            httpEquiv: "Content-Security-Policy",
            content: "default-src 'none'; style-src 'unsafe-inline'",
          }),
          element("meta", [], { name: "viewport", content: "width=device-width" }),
          element("title", title),
          element("style", STYLE),
        ]),
        element("body", [
          element("h1", title),
          ...entries.map((entry) =>
            element("section", [
              element("h2", headingText(entry), { className: "sender" }),
              ...entryBody(entry),
            ]),
          ),
        ]),
      ]),
    ],
  });
}

/** Opens the print window, where the user saves the page as PDF. */
export async function printHtml(html: string, ownerDocument: Document): Promise<void> {
  // oxlint-disable-next-line react/iframe-missing-sandbox -- set below; the rule only reads JSX attributes
  const frame = ownerDocument.createElement("iframe");
  // No scripts. Printing needs same-origin to be called, and modals to show the window.
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
  frame.srcdoc = html;
  await new Promise<void>((resolve) => {
    frame.addEventListener("load", () => resolve(), { once: true });
    ownerDocument.body.append(frame);
  });
  const page = frame.contentWindow;
  if (!page) {
    frame.remove();
    throw new Error("The print page could not be opened.");
  }
  page.addEventListener("afterprint", () => frame.remove(), { once: true });
  page.focus();
  page.print();
}

import { parseFragment, type DefaultTreeAdapterMap } from "parse5";
import { z } from "zod";

const blocks = new Set([
  "p",
  "div",
  "li",
  "tr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "section",
  "ul",
  "ol",
  "table",
  "pre",
]);
const ignored = new Set(["script", "style", "template", "iframe", "noscript"]);
const voidTags = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
function withinLimits(html: string) {
  if (Buffer.byteLength(html) > 64 * 1024) return false;
  const open: string[] = [];
  let count = 0;
  for (const [, close, name] of html.matchAll(/<(\/?)([a-z][^\s/>]*)/gi)) {
    const tag = name.toLowerCase();
    if (close) {
      if (open.at(-1) === tag) open.pop();
    } else {
      if (++count > 2048) return false;
      if (!voidTags.has(tag) && open.push(tag) > 128) return false;
    }
  }
  return true;
}
function htmlText(html: string) {
  if (!withinLimits(html)) return "[HTML omitted: message too large or deeply nested.]";
  return render(parseFragment(html));
}
function operand(text: string) {
  const part = text.trim();
  return !part || /^(?:\p{L}+|\d+(?:\.\d+)?)$/u.test(part) ? part : `(${part})`;
}
function render(root: DefaultTreeAdapterMap["node"]): string {
  const stack: (DefaultTreeAdapterMap["node"] | string | (() => void))[] = [root];
  const parts: string[] = [];
  let pre = 0;
  let scriptEnd = -1;
  while (stack.length) {
    const node = stack.pop()!;
    if (typeof node === "function") {
      node();
      continue;
    }
    if (typeof node === "string") {
      parts.push(node);
      continue;
    }
    if ("value" in node) {
      if (parts.length === scriptEnd && /^\d/.test(node.value)) parts.push(" ");
      parts.push(pre ? node.value : node.value.replace(/\s+/g, " "));
      continue;
    }
    const tag = node.nodeName;
    if (!("childNodes" in node) || ignored.has(tag)) continue;
    if (tag === "br" || blocks.has(tag)) parts.push("\n");
    if (blocks.has(tag)) stack.push("\n");
    if (tag === "pre") {
      pre++;
      stack.push(() => {
        pre--;
      });
    }
    if ("attrs" in node) {
      const attr = (key: string) => node.attrs.find((a) => a.name === key)?.value;
      const align = /(?:^|;)\s*vertical-align\s*:\s*(super|sub)\b/i
        .exec(attr("style") ?? "")?.[1]
        .toLowerCase();
      const script =
        tag === "sup" || align === "super" ? "^" : tag === "sub" || align === "sub" ? "_" : "";
      if (script) {
        const start = parts.length;
        stack.push(() => {
          const value = operand(parts.splice(start).join(""));
          if (value) {
            parts.push(script + value);
            scriptEnd = parts.length;
          }
        });
      }
      if (tag === "img" || (tag === "emoji" && !node.childNodes.length)) {
        const label = attr("alt")?.trim() || (tag === "emoji" ? "[emoji]" : "");
        if (label) parts.push(label);
      }
      const href = tag === "a" && attr("href");
      if (href && /^https?:\/\/[^\s]+$/i.test(href)) {
        const start = parts.length;
        stack.push(() => {
          if (parts.slice(start).join("").trim() !== href) parts.push(` (${href})`);
        });
      }
    }
    const children = node.childNodes;
    if (["mfrac", "msup", "msub", "msubsup"].includes(tag)) {
      const fields = children
        .filter((c) => !("value" in c) || c.value.trim())
        .map((c) => operand(render(c)));
      const operators = tag === "mfrac" ? ["/"] : tag === "msup" ? ["^"] : ["_", "^"];
      const equation = fields
        .map((field, i) => (i && field ? (operators[i - 1] ?? " ") + field : field))
        .join("");
      if (equation) {
        if (/\d$/.test(parts.at(-1) ?? "")) parts.push(" ");
        parts.push(equation);
        scriptEnd = parts.length;
      }
      continue;
    }
    let cell = false;
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i];
      if (child.nodeName === "td" || child.nodeName === "th") {
        if (cell) stack.push("\t");
        cell = true;
      }
      stack.push(child);
    }
  }
  return parts
    .join("")
    .replace(/ +/g, " ")
    .replace(/ *\n[ \n]*/g, "\n")
    .replace(/^[ \n]+|[ \n]+$/g, "");
}
export const plainBody = z
  .object({ contentType: z.enum(["text", "html"]), content: z.string() })
  .transform(({ contentType, content }) => (contentType === "text" ? content : htmlText(content)));

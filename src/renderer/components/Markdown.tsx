// Claude's replies as safe Markdown: headings, lists, tables, quotes, code blocks with Copy, links that
// open in the browser (through the main process's window-open handler), and timecodes that seek.
// Raw HTML in a reply is shown as text, remote images are shown as links, and everything passes
// through DOMPurify before it reaches the DOM.
import { memo, useMemo } from "react";
import { Marked, type Tokens } from "marked";
import DOMPurify from "dompurify";
import { getState, seek, toast } from "../store";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    // Raw HTML from the model is text, never markup.
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return esc(text);
    },
    code({ text, lang }: Tokens.Code) {
      const l = (lang || "").trim().split(/\s+/)[0] || "";
      return `<div class="md-code"><div class="md-code-bar"><span>${esc(l || "code")}</span><button type="button" class="md-copy" data-copy="1">Copy</button></div><pre><code${l ? ` class="language-${esc(l)}"` : ""}>${esc(text)}</code></pre></div>`;
    },
    image({ href, text }: Tokens.Image) {
      // No remote loads from a reply: show the address as a link.
      return `<a href="${esc(href || "")}">${esc(text || href || "image")}</a>`;
    },
  },
});

const PURIFY = {
  FORBID_TAGS: ["style", "img", "iframe", "form", "input", "textarea", "select", "video", "audio", "object", "embed", "svg", "math"],
  FORBID_ATTR: ["style", "srcset"],
  ALLOW_DATA_ATTR: true,
};

/** m:ss(.d), h:mm:ss, and the editor's mm:ss:ff / hh:mm:ss:ff. */
const TC_RE = /(?<![\w:.])(\d{1,2}):([0-5]\d)(?::(\d{2}))?(?::(\d{2}))?(?:\.(\d{1,3}))?(?![\w:])/g;

function tcSeconds(m: RegExpExecArray, fps: number): number | null {
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = m[3] !== undefined ? Number(m[3]) : null;
  const d = m[4] !== undefined ? Number(m[4]) : null;
  const frac = m[5] ? Number(`0.${m[5]}`) : 0;
  if (c === null) return a * 60 + b + frac; // m:ss
  if (d !== null) return a * 3600 + b * 60 + c + d / fps; // hh:mm:ss:ff
  // Three parts: the editor's mm:ss:ff when the last part fits in a second, else h:mm:ss.
  if (c < fps && m[1].length === 2) return a * 60 + b + c / fps;
  return a * 3600 + b * 60 + c + frac;
}

/** Turn timecodes in text (outside code and links) into seek buttons; wrap tables for scrolling. */
function enhance(root: DocumentFragment, fps: number, streaming: boolean) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text);
  for (const t of texts) {
    if (t.parentElement?.closest("code, pre, a, button")) continue;
    const s = t.data;
    TC_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    let last = 0;
    const frag = document.createDocumentFragment();
    while ((m = TC_RE.exec(s))) {
      // Aspect ratios and clock times are not timecodes.
      if (m[0] === "9:16" || /^\s?(am|pm)(?![a-z])/i.test(s.slice(m.index + m[0].length)) || /(ratio|aspect)\s*$/i.test(s.slice(0, m.index))) continue;
      const sec = tcSeconds(m, fps);
      if (sec === null || !isFinite(sec)) continue;
      frag.append(s.slice(last, m.index));
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tc";
      b.dataset.t = String(Number(sec.toFixed(3)));
      b.title = "Go to this moment";
      b.textContent = m[0];
      frag.append(b);
      last = m.index + m[0].length;
    }
    if (!last) continue;
    frag.append(s.slice(last));
    t.replaceWith(frag);
  }
  for (const table of Array.from(root.querySelectorAll("table"))) {
    const wrap = document.createElement("div");
    wrap.className = "md-table";
    table.replaceWith(wrap);
    wrap.append(table);
  }
  for (const a of Array.from(root.querySelectorAll("a"))) {
    const href = a.getAttribute("href") || "";
    if (/^https?:\/\//i.test(href)) a.setAttribute("title", href);
    else a.replaceWith(...Array.from(a.childNodes)); // unsafe or local links stay plain text
  }
  if (streaming) {
    // The caret sits at the end of the last line being written.
    let el: Element | null = root.lastElementChild;
    while (el && el.lastElementChild && !/^(PRE|TABLE|DIV)$/.test(el.tagName)) el = el.lastElementChild;
    const caret = document.createElement("span");
    caret.className = "caret";
    if (el && !/^(PRE|TABLE|HR|BR)$/.test(el.tagName)) el.append(caret);
    else root.append(caret);
  }
}

export function renderMarkdown(text: string, streaming = false): string {
  const raw = md.parse(text || "", { async: false }) as string;
  const frag = DOMPurify.sanitize(raw, { ...PURIFY, RETURN_DOM_FRAGMENT: true }) as unknown as DocumentFragment;
  enhance(frag, getState().project?.fps || 30, streaming);
  const div = document.createElement("div");
  div.append(frag);
  return div.innerHTML;
}

function onClick(e: React.MouseEvent<HTMLDivElement>) {
  const el = e.target as HTMLElement;
  const a = el.closest("a");
  if (a) {
    e.preventDefault();
    const href = a.getAttribute("href") || "";
    if (/^https?:\/\//i.test(href)) window.open(href, "_blank", "noopener"); // opened by the system browser
    else if (href) toast(`Not opened: ${href.slice(0, 80)}`, "error");
    return;
  }
  const tc = el.closest<HTMLElement>("button.tc");
  if (tc) {
    const t = Number(tc.dataset.t);
    if (isFinite(t)) seek(t);
    return;
  }
  const copy = el.closest<HTMLElement>("button.md-copy");
  if (copy) {
    const code = copy.closest(".md-code")?.querySelector("code")?.textContent || "";
    navigator.clipboard.writeText(code).then(
      () => {
        copy.textContent = "Copied";
        setTimeout(() => (copy.textContent = "Copy"), 1200);
      },
      () => toast("Could not copy", "error"),
    );
  }
}

function MarkdownImpl({ text, streaming = false, className = "" }: { text: string; streaming?: boolean; className?: string }) {
  const html = useMemo(() => renderMarkdown(text, streaming), [text, streaming]);
  return <div className={`md prose-md ${className}`} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

const Markdown = memo(MarkdownImpl);
export default Markdown;

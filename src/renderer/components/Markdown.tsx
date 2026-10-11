// Claude's replies as safe Markdown (DESIGN §4.11): headings, lists with lilac bullets, tables,
// quotes, code blocks with Copy (blocks longer than 6 lines start collapsed), links that open in the
// browser (through the main process's window-open handler), and timecodes that seek.
// Raw HTML in a reply is shown as text, remote images are shown as links, and everything passes
// through DOMPurify before it reaches the DOM. Styles: ws/brain.css (.gb-md).
import { memo, useMemo } from "react";
import { Marked, type Tokens } from "marked";
import DOMPurify from "dompurify";
import { toast, useLang } from "../../renderer-next";
import { getState, seek } from "../store";
import { bm } from "../ws/brain.messages";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Code blocks longer than this start collapsed. */
const CODE_FOLD_LINES = 6;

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
      const n = text.split("\n").length;
      const fold = n > CODE_FOLD_LINES;
      const toggle = fold ? `<button type="button" class="gb-code-toggle" data-toggle="1" aria-expanded="false">${esc(bm.t("md.showCode", { n }))}</button>` : "";
      return `<div class="gb-code"${fold ? ' data-collapsed="1"' : ""} data-lines="${n}"><div class="gb-code-bar"><span>${esc(l || bm.t("md.code"))}</span>${toggle}<button type="button" class="gb-copy" data-copy="1">${esc(bm.t("md.copy"))}</button></div><pre><code${l ? ` class="language-${esc(l)}"` : ""}>${esc(text)}</code></pre></div>`;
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
const TC_RE = /(?<![\w:.])(\d{1,2}):([0-5]\d)(?::(\d{2}))?(?::(\d{2}))?(?:[.,](\d{1,3}))?(?![\w:])/g;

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
      // Aspect ratios and clock times are not timecodes; «0:12,3» keeps its comma only as a decimal.
      if (m[0] === "9:16" || /^\s?(am|pm)(?![a-z])/i.test(s.slice(m.index + m[0].length)) || /(ratio|aspect|формат|соотношени)\s*$/i.test(s.slice(0, m.index))) continue;
      if (m[5] && /,/.test(m[0]) && /^\d/.test(s.slice(m.index + m[0].length))) continue;
      const sec = tcSeconds(m, fps);
      if (sec === null || !isFinite(sec)) continue;
      frag.append(s.slice(last, m.index));
      const b = document.createElement("button");
      b.type = "button";
      b.className = "gb-tc";
      b.dataset.t = String(Number(sec.toFixed(3)));
      b.title = bm.t("md.seek");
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
    wrap.className = "gb-table";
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
    caret.className = "gb-caret";
    caret.setAttribute("aria-hidden", "true");
    if (el && !/^(PRE|TABLE|HR|BR|DIV)$/.test(el.tagName)) el.append(caret);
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
    else if (href) toast({ text: bm.t("md.notOpened", { url: href.slice(0, 80) }), tone: "error" });
    return;
  }
  const tc = el.closest<HTMLElement>("button.gb-tc");
  if (tc) {
    const t = Number(tc.dataset.t);
    if (isFinite(t)) seek(t);
    return;
  }
  const toggle = el.closest<HTMLElement>("button.gb-code-toggle");
  if (toggle) {
    const box = toggle.closest<HTMLElement>(".gb-code");
    if (!box) return;
    const open = box.dataset.collapsed === "1";
    if (open) delete box.dataset.collapsed;
    else box.dataset.collapsed = "1";
    toggle.setAttribute("aria-expanded", String(open));
    toggle.textContent = open ? bm.t("md.hideCode") : bm.t("md.showCode", { n: Number(box.dataset.lines) || 0 });
    return;
  }
  const copy = el.closest<HTMLElement>("button.gb-copy");
  if (copy) {
    const code = copy.closest(".gb-code")?.querySelector("code")?.textContent || "";
    navigator.clipboard.writeText(code).then(
      () => {
        copy.textContent = bm.t("md.copied");
        setTimeout(() => (copy.textContent = bm.t("md.copy")), 1200);
      },
      () => toast({ text: bm.t("md.copyFail"), tone: "error" }),
    );
  }
}

function MarkdownImpl({ text, streaming = false, className = "" }: { text: string; streaming?: boolean; className?: string }) {
  const lang = useLang();
  const html = useMemo(() => renderMarkdown(text, streaming), [text, streaming, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className={`gb-md ${className}`} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

const Markdown = memo(MarkdownImpl);
export default Markdown;

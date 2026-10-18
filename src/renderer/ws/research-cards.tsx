// Board › Референсы (DESIGN §5.7, §5.4, S6): one card per reference. Plain references (pictures,
// clips, links, text) show what they are and their role; the research head's results get designed
// cards: the Style Dossier (collapsed, «Открыть» shows the full <StyleDossier>), research findings
// with their sources and confidence, product facts and saved ideas.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Reference } from "../../shared/types";
import { Button, Dialog, Icon, IconButton, MenuButton, Pill, fmt, toast as gToast, translate, useLang, type IconName, type MenuEntry } from "../../renderer-next";
import { StyleDossier, type DossierApproach } from "../../renderer-next/home";
import "../../renderer-next/home/home.css";
import { rpc, useStore } from "../store";
import { dnaToDossier, handleOf, loadDna, type StyleDna } from "./research-dna";
import { askClaudeNow } from "./voices-shared";
import { vm, type VoicesT } from "./voices.messages";
import { YouTubeIcon } from "./youtube-brand";

export const ROLES = ["style", "pacing", "music", "brand", "character", "product", "layout", "script", "reference", "style-dna", "research", "idea"] as const;
export type Role = (typeof ROLES)[number];

export function roleLabel(t: VoicesT, role?: string): string | null {
  if (!role) return null;
  return (ROLES as readonly string[]).includes(role) ? t(`role.${role as Role}`) : role;
}

/** What a link points at, for the right glyph and the right study tool. */
export function linkKind(url?: string): "youtube-video" | "youtube-channel" | "telegram" | "web" | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\.|^m\./, "");
    if (host === "t.me" || host === "telegram.me") return "telegram";
    if (host === "youtu.be" || (host.endsWith("youtube.com") && (u.searchParams.has("v") || u.pathname.startsWith("/shorts/") || u.pathname.startsWith("/live/")))) return "youtube-video";
    if (host.endsWith("youtube.com")) return "youtube-channel";
    return "web";
  } catch {
    return null;
  }
}

/** The engine prefixes stored titles in English («Web · …», «Research · …»); the card says what it is. */
export function cleanTitle(title?: string | null): string {
  return String(title || "").replace(/^(Web|Research|Idea|Style DNA|YouTube|Telegram) · /, "").trim();
}

/** A reference as a person reads it: its title, file name, site and path, the start of a note. */
export function refName(r: Reference): string {
  const title = cleanTitle(r.title);
  if (title) return title;
  if (r.path) return r.path.split(/[\\/]/).pop() || r.path;
  if (r.url) {
    try {
      const u = new URL(r.url);
      const rest = (u.pathname + u.search).replace(/\/$/, "");
      return `${u.hostname.replace(/^www\./, "")}${rest.length > 1 ? rest.slice(0, 28) + (rest.length > 28 ? "…" : "") : ""}`;
    } catch {
      return r.url;
    }
  }
  return (r.text || "").slice(0, 60);
}

function hostOf(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url.slice(0, 40);
  }
}

function glyphFor(r: Reference): IconName {
  const lk = linkKind(r.url);
  if (r.role === "style-dna") return r.platform === "telegram" || lk === "telegram" ? "telegram" : "youtube";
  if (r.role === "research" || r.research) return "research";
  if (r.role === "idea" || r.idea) return "star";
  if (lk === "telegram") return "telegram";
  if (lk === "youtube-video" || lk === "youtube-channel") return "youtube";
  switch (r.kind) {
    case "image":
      return "image";
    case "video":
      return "film";
    case "audio":
      return "music";
    case "model":
      return "cube";
    case "text":
      return "quote";
    case "link":
      return "globe";
    default:
      return "file";
  }
}

/**
 * Ask Claude about a reference link (research head): a Telegram channel is studied; a YouTube video
 * becomes a link marker and a YouTube channel a list of its videos (metadata only: Gargona never
 * downloads YouTube videos, note 22).
 */
export function studyPrompt(t: VoicesT, url: string): string | null {
  const k = linkKind(url);
  if (k === "youtube-video") return t("p.studyVideo", { url });
  if (k === "youtube-channel") return t("p.studyYtChannel", { url });
  if (k === "telegram") return t("p.studyChannel", { url });
  return null;
}

// ───────────────────────────── role picker ─────────────────────────────

function RoleMenu({ r }: { r: Reference }) {
  const t = vm.useT();
  const current = roleLabel(t, r.role);
  const items: MenuEntry[] = [
    ...ROLES.map((x) => ({ id: x, label: t(`role.${x}`), checked: r.role === x, onSelect: () => void rpc("refs.update", { refId: r.id, role: x }) })),
    { type: "separator" as const, id: "sep" },
    // "" clears the role: refs.update keeps every value that is not undefined (audit CB-24).
    { id: "none", label: t("ref.role.none"), checked: !r.role, onSelect: () => void rpc("refs.update", { refId: r.id, role: "" }) },
  ];
  return (
    <MenuButton items={items} label={t("ref.role")} align="end">
      <button type="button" className="vo-role" data-empty={current ? undefined : ""} aria-label={t("ref.role")} title={t("ref.role")}>
        <span>{current || t("ref.role.pick")}</span>
        <Icon name="chevronDown" size={14} />
      </button>
    </MenuButton>
  );
}

/** A reference's glyph; YouTube data carries YouTube's official icon (attribution, III.F.2.a). */
function Glyph({ name }: { name: IconName }) {
  return name === "youtube" ? <YouTubeIcon width={28} /> : <Icon name={name} size={16} />;
}

function CardHead({ r, glyph, title, hint, meta, children }: { r: Reference; glyph: IconName; title: ReactNode; hint?: string; meta?: ReactNode; children?: ReactNode }) {
  const t = vm.useT();
  return (
    <div className="vo-ref-head">
      <span className="vo-ref-glyph" aria-hidden="true">
        <Glyph name={glyph} />
      </span>
      <div className="vo-ref-titles">
        <span className="vo-ref-name" title={hint ?? (typeof title === "string" ? title : undefined)}>
          {title}
        </span>
        <span className="vo-ref-sub">
          <RoleMenu r={r} />
          {meta && (
            <span className="vo-ref-meta" title={typeof meta === "string" ? meta : undefined}>
              {meta}
            </span>
          )}
        </span>
      </div>
      <div className="vo-ref-actions">
        {children}
        <IconButton icon="close" size="s" label={t("ref.remove")} onClick={() => void rpc("refs.remove", { refId: r.id })} />
      </div>
    </div>
  );
}

function byLine(t: VoicesT, r: Reference): string | null {
  return r.addedBy === "claude" ? t("ref.byClaude") : null;
}

// ───────────────────────────── plain reference ─────────────────────────────

function PlainRef({ r }: { r: Reference }) {
  const t = vm.useT();
  const isImg = r.kind === "image" && !!r.path;
  const lk = linkKind(r.url);
  const study = r.url ? studyPrompt(t, r.url) : null;
  const meta = [r.note, r.url && !r.title ? null : r.url ? hostOf(r.url) : null, byLine(t, r)].filter(Boolean).join(" · ");
  return (
    <article className="vo-ref" data-kind={r.kind} data-ref-id={r.id}>
      <div className="vo-ref-head">
        {isImg ? (
          <img className="vo-ref-thumb" src={window.gargona.mediaUrl(r.path!)} alt="" draggable={false} />
        ) : (
          <span className="vo-ref-glyph" aria-hidden="true">
            <Icon name={glyphFor(r)} size={16} />
          </span>
        )}
        <div className="vo-ref-titles">
          <span className="vo-ref-name" title={r.path || r.url || r.text || ""}>
            {refName(r)}
          </span>
          <span className="vo-ref-sub">
            <RoleMenu r={r} />
            {meta && (
              <span className="vo-ref-meta" title={meta}>
                {meta}
              </span>
            )}
          </span>
        </div>
        <div className="vo-ref-actions">
          {study && <IconButton icon="gaze" size="s" tone="agent" label={t("ref.study")} onClick={() => void askClaudeNow(study, t("ref.studying", { name: refName(r) }))} />}
          {r.url && lk && <IconButton icon="external" size="s" label={t("ref.openLink")} onClick={() => window.open(r.url!, "_blank", "noopener")} />}
          <IconButton icon="close" size="s" label={t("ref.remove")} onClick={() => void rpc("refs.remove", { refId: r.id })} />
        </div>
      </div>
      {r.kind === "text" && r.text && r.text.length > 60 && <p className="vo-ref-text">{r.text}</p>}
    </article>
  );
}

// ───────────────────────────── Style Dossier ─────────────────────────────

/** A Style DNA reference (or brand.styleDna entry) as the collapsed dossier card. */
export function DossierCard({ r, path, version, fallbackTitle }: { r?: Reference; path: string; version?: number; fallbackTitle?: string }) {
  const t = vm.useT();
  const lang = useLang();
  const [dna, setDna] = useState<StyleDna | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    setDna(undefined);
    loadDna(path, version).then((d) => live && setDna(d));
    return () => {
      live = false;
    };
  }, [path, version]);
  const data = useMemo(() => (dna ? dnaToDossier(dna, lang, t) : null), [dna, lang, t]);
  const handle = dna ? handleOf(dna) : r?.externalId ? `@${r.externalId.replace(/^@/, "")}` : fallbackTitle || "";
  const counts = data ? [data.videos ? fmtCount(lang, "videos", data.videos) : null, data.posts ? fmtCount(lang, "posts", data.posts) : null].filter(Boolean).join(" · ") : "";
  const studied = dna?.source?.analyzedAt ? t("dossier.studied", { date: fmt.formatDate(lang, new Date(dna.source.analyzedAt), "short") }) : null;
  const summary = dna?.summary || r?.note;
  const dnaId = dna?.id || r?.styleDnaId || handle;
  const glyph: IconName = (dna?.source?.platform || r?.platform) === "telegram" ? "telegram" : "youtube";
  const use = (a: DossierApproach) => {
    setOpen(false);
    void askClaudeNow(t("p.dossierUse", { id: dnaId, letter: a.id, title: a.title, text: a.text }), t("dossier.used", { title: a.title }));
  };
  const channel = dna?.source?.title || null;
  /** A brand.styleDna profile no reference carries: «Сохранить в референсы» makes it a reference. */
  const saveLoose = async () => {
    const platform = dna?.source?.platform || "youtube";
    const h = dna?.source?.handle || handle.replace(/^@/, "");
    const added = await rpc<Reference[]>("research.attach", {
      refs: [{ key: `${platform}:${h}:style-dna`.toLowerCase(), kind: "link", url: dna?.source?.url || (platform === "telegram" ? `https://t.me/${h.replace(/^@/, "")}` : undefined), role: "style-dna", title: channel || handle, note: dna?.summary, path, analysisPath: path, styleDnaId: dna?.id || dnaId, platform, externalId: h }],
    });
    if (added?.length) {
      setOpen(false);
      gToast({ text: t("dossier.savedNow"), tone: "ok" });
    }
  };
  const head = channel && channel !== handle ? (
    <>
      {channel} <span className="vo-ref-handle">{handle}</span>
    </>
  ) : (
    <>{handle || t("dossier.title")}</>
  );
  const meta = [counts, studied].filter(Boolean).join(" · ");
  const openBtn = (
    <Button size="s" variant="secondary" disabled={!data} loading={dna === undefined} iconEnd="arrowUpRight" onClick={() => setOpen(true)}>
      {t("common.open")}
    </Button>
  );
  const body = (
    <>
      {summary && <p className="vo-dossier-summary">{summary}</p>}
      <div className="vo-dossier-foot">
        <div className="vo-dossier-glance" aria-hidden="true">
          {data?.rhythm && (
            <span className="vo-spark">
              {data.rhythm.bars.slice(0, 16).map((b, i, a) => (
                <i key={i} style={{ height: `${Math.max(14, (b / Math.max(...a, 1)) * 100)}%` }} />
              ))}
            </span>
          )}
          {data?.palette && (
            <span className="vo-swatches">
              {data.palette.colors.map((c, i) => (
                <i key={i} style={{ background: c }} />
              ))}
            </span>
          )}
        </div>
        <span className="vo-spacer" />
        {openBtn}
      </div>
      {dna === null && <p className="vo-ref-meta">{t("dossier.missing")}</p>}
    </>
  );
  return (
    <article className="vo-ref vo-ref-card" data-role="style-dna" data-ref-id={r?.id}>
      {r ? (
        <CardHead r={r} glyph={glyph} title={head} hint={channel ? `${channel} ${handle}` : handle || undefined} meta={meta} />
      ) : (
        <div className="vo-ref-head">
          <span className="vo-ref-glyph" aria-hidden="true">
            <Glyph name={glyph} />
          </span>
          <div className="vo-ref-titles">
            <span className="vo-ref-name" title={channel ? `${channel} ${handle}` : handle || undefined}>
              {head}
            </span>
            {meta && (
              <span className="vo-ref-meta" title={meta}>
                {meta}
              </span>
            )}
          </div>
        </div>
      )}
      {body}
      {data && (
        <Dialog
          open={open}
          onClose={() => setOpen(false)}
          size="xl"
          className="vo-dossier-dialog"
          title={
            <>
              {t("dossier.title")} <span className="vo-dossier-handle">· {handle}</span>
            </>
          }
          subtitle={meta || undefined}
          closeLabel={t("common.close")}
        >
          <StyleDossier
            data={data}
            hideHeader
            onUse={use}
            onRhythmOnly={() => {
              setOpen(false);
              void askClaudeNow(t("p.rhythmOnly", { id: dnaId }), t("dossier.rhythm"));
            }}
            // already a project reference: no «Сохранить в референсы» at all; a loose dossier saves itself
            onSave={r ? undefined : () => void saveLoose()}
          />
        </Dialog>
      )}
    </article>
  );
}

/** «6 роликов» / «50 постов» from the core dictionary, so the counts read the same as on Home. */
function fmtCount(lang: ReturnType<typeof useLang>, what: "videos" | "posts", n: number): string {
  return what === "videos" ? translate(lang, "count.videos", { n }) : translate(lang, "count.posts", { n });
}

// ───────────────────────────── research findings ─────────────────────────────

function confidenceOf(t: VoicesT, lang: ReturnType<typeof useLang>, c: unknown): { text: string; tone: "ok" | "neutral" | "warn" } | null {
  if (typeof c === "number" && isFinite(c)) {
    const p = c > 1 ? c / 100 : c;
    return { text: t("research.conf.pct", { p: fmt.formatPercent(lang, Math.round(p * 100)) }), tone: p >= 0.75 ? "ok" : p >= 0.45 ? "neutral" : "warn" };
  }
  const s = String(c || "").toLowerCase();
  if (!s) return null;
  if (/high|выс|strong|yuqori/.test(s)) return { text: t("research.conf.high"), tone: "ok" };
  if (/low|низ|weak|past/.test(s)) return { text: t("research.conf.low"), tone: "warn" };
  return { text: t("research.conf.med"), tone: "neutral" };
}

function ResearchCard({ r }: { r: Reference }) {
  const t = vm.useT();
  const lang = useLang();
  const res = r.research || {};
  const [all, setAll] = useState(false);
  const findings = (res.findings || []).filter((f) => f && f.claim);
  const shown = all ? findings : findings.slice(0, 3);
  // The topic is Claude's words; the stored title carries an English prefix («Research · …»).
  const title = res.topic || cleanTitle(r.title) || refName(r);
  const web = res.kind === "web";
  const rawFacts = res.facts && typeof res.facts === "object" ? (res.facts as Record<string, unknown>) : {};
  // A page Claude read: its own description is the summary (the stored note is an engine line).
  const webText = web ? (r.text || "").split("\n").find((l) => l.trim() && !l.trim().startsWith("•")) : undefined;
  const pageDesc = web ? (typeof rawFacts.description === "string" && rawFacts.description.trim()) || webText || undefined : undefined;
  const summary = res.summary || pageDesc || (web ? undefined : r.note);
  const rows = factRows(t, lang, rawFacts, web, pageDesc && rawFacts.description === pageDesc ? new Set(["description"]) : new Set());
  const faq = Array.isArray(rawFacts.faq) ? (rawFacts.faq as { q?: unknown; a?: unknown }[]).filter((x) => x && typeof x.q === "string" && x.q.trim()) : [];
  return (
    <article className="vo-ref vo-ref-card" data-role={r.role || "research"} data-ref-id={r.id}>
      <CardHead r={r} glyph={r.role === "product" ? "dossier" : "research"} title={title} meta={[web ? hostOf(r.url) : null, byLine(t, r)].filter(Boolean).join(" · ") || undefined} />
      {summary && <p className="vo-research-summary">{summary}</p>}
      {findings.length > 0 && (
        <div className="vo-findings">
          <h4 className="vo-sub">{t("research.findings")}</h4>
          <ol>
            {shown.map((f, i) => {
              const conf = confidenceOf(t, lang, f.confidence);
              return (
                <li key={i} className="vo-finding">
                  <span className="vo-finding-n g-num" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div className="vo-finding-body">
                    <p className="vo-claim">{f.claim}</p>
                    {(f.evidence || f.url || conf) && (
                      <p className="vo-evidence">
                        {f.evidence && <span>{f.evidence}</span>}
                        {f.url && (
                          <a className="vo-src" href={f.url} target="_blank" rel="noreferrer" title={f.url}>
                            {hostOf(f.url)}
                            <Icon name="arrowUpRight" size={12} />
                          </a>
                        )}
                        {conf && <Pill tone={conf.tone === "neutral" ? "neutral" : conf.tone}>{conf.text}</Pill>}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          {findings.length > 3 && (
            <Button size="s" variant="ghost" iconEnd={all ? "chevronUp" : "chevronDown"} onClick={() => setAll(!all)}>
              {all ? t("common.less") : t("common.moreN", { n: findings.length - 3 })}
            </Button>
          )}
        </div>
      )}
      {rows.length > 0 && <Facts rows={rows} />}
      {faq.length > 0 && <Faq items={faq.map((x) => ({ q: String(x.q), a: typeof x.a === "string" ? x.a : "" }))} />}
      <div className="vo-ref-foot">
        <Button size="s" variant="ghost" icon="coil" className="vo-ask" onClick={() => void askClaudeNow(t("p.research", { title }))}>
          {t("research.ask")}
        </Button>
      </div>
    </article>
  );
}

// ───────────────────────────── facts ─────────────────────────────

type FactRow = { key: string; label: string; value: ReactNode; title?: string };
type Lang = ReturnType<typeof useLang>;
/** Keys the web reader (research.webRead) writes, in the order a person reads them. */
const FACT_KEYS = ["name", "brand", "price", "availability", "rating", "category", "os", "organization"] as const;
/** Bookkeeping of the web reader: never shown, or folded into another row. */
const FACT_HIDDEN = new Set(["type", "sku", "gtin", "gtin13", "mpn", "highPrice", "currency", "faq", "sameAs"]);
const AVAIL = new Set(["InStock", "OutOfStock", "PreOrder", "OnlineOnly", "LimitedAvailability", "Discontinued", "SoldOut"]);
const APPCAT = new Set(["Video", "Multimedia", "Design", "Business", "Developer", "Educational", "Entertainment", "Game", "Finance", "Communication", "Utilities", "SocialNetworking"]);

/** «price_per_5s» → «Price per 5s» (Claude's own fact names keep its words). */
const humanizeKey = (k: string) =>
  k
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim()
    .replace(/^\p{L}/u, (c) => c.toUpperCase());
/** «VideoApplication» → «video application». */
const humanizeValue = (v: string) =>
  v
    .replace(/^https?:\/\/schema\.org\//, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();

function numOf(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\s*-?\d+([.,]\d+)?\s*$/.test(v) ? Number(v.replace(",", ".")) : NaN;
  return isFinite(n) ? n : null;
}

function money(lang: Lang, v: unknown, currency: unknown): string | null {
  const n = numOf(v);
  if (n === null) return v === null || v === undefined || v === "" ? null : String(v);
  if (typeof currency === "string" && /^[A-Z]{3}$/.test(currency)) {
    try {
      const digits = n % 1 ? 2 : 0;
      return fmt.formatNumber(lang, n, { style: "currency", currency, currencyDisplay: "narrowSymbol", minimumFractionDigits: digits, maximumFractionDigits: digits });
    } catch {
      return `${fmt.formatNumber(lang, n)} ${currency}`;
    }
  }
  return fmt.formatNumber(lang, n);
}

/** A value Claude saved (any shape) as one readable line; empty parts are left out. */
function plainValue(t: VoicesT, lang: Lang, v: unknown): string {
  if (v === true) return t("fact.yes");
  if (v === false) return t("fact.no");
  if (typeof v === "number") return fmt.formatNumber(lang, v);
  if (Array.isArray(v))
    return v
      .map((x) => plainValue(t, lang, x))
      .filter(Boolean)
      .join(", ");
  if (v && typeof v === "object")
    return Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== null && x !== undefined && x !== "")
      .map(([k, x]) => `${humanizeKey(k)}: ${plainValue(t, lang, x)}`)
      .join(" · ");
  return v === null || v === undefined ? "" : String(v);
}

/**
 * Facts as rows a person reads: the web reader's schema keys get translated labels and formatted
 * values (price with its currency, availability in words, «4,6 из 5 · 1 234 оценки», the company as
 * a link); its bookkeeping keys are hidden. Facts Claude saved itself keep its own words as labels.
 */
function factRows(t: VoicesT, lang: Lang, facts: Record<string, unknown>, web: boolean, skip: Set<string>): FactRow[] {
  const rows: FactRow[] = [];
  const has = (k: string) => facts[k] !== null && facts[k] !== undefined && facts[k] !== "" && !skip.has(k);
  for (const k of FACT_KEYS) {
    if (!has(k)) continue;
    const v = facts[k];
    let value: ReactNode = null;
    let title: string | undefined;
    switch (k) {
      case "price": {
        const lo = money(lang, v, facts.currency);
        const hi = facts.highPrice !== null && facts.highPrice !== undefined && facts.highPrice !== "" ? money(lang, facts.highPrice, facts.currency) : null;
        value = lo && hi && hi !== lo ? `${lo} – ${hi}` : lo;
        break;
      }
      case "availability": {
        const a = String(v).replace(/^https?:\/\/schema\.org\//, "");
        value = AVAIL.has(a) ? t(`avail.${a as "InStock"}`) : humanizeValue(a);
        break;
      }
      case "rating": {
        const o = (v && typeof v === "object" ? v : { value: v }) as { value?: unknown; count?: unknown; best?: unknown };
        const val = numOf(o.value);
        if (val === null) break;
        const best = numOf(o.best);
        const count = numOf(o.count);
        const score = fmt.formatNumber(lang, val, { maximumFractionDigits: 1 });
        value = [best ? t("fact.of", { v: score, best: fmt.formatNumber(lang, best) }) : score, count ? t("fact.votes", { n: count }) : null].filter(Boolean).join(" · ");
        break;
      }
      case "category": {
        const c = String(v);
        const app = /^(\w+?)Application$/.exec(c)?.[1];
        value = app && APPCAT.has(app) ? t(`appcat.${app as "Video"}`) : humanizeValue(c);
        break;
      }
      case "organization": {
        const o = (v && typeof v === "object" ? v : { name: v }) as { name?: unknown; url?: unknown };
        const name = typeof o.name === "string" && o.name.trim() ? o.name.trim() : null;
        const url = typeof o.url === "string" && /^https?:\/\//i.test(o.url) ? o.url : null;
        if (!name && !url) break;
        title = url || undefined;
        value = url ? (
          <a className="vo-src" href={url} target="_blank" rel="noreferrer">
            {name || hostOf(url)}
            <Icon name="arrowUpRight" size={12} />
          </a>
        ) : (
          name
        );
        break;
      }
      default:
        value = plainValue(t, lang, v);
    }
    if (value !== null && value !== "") rows.push({ key: k, label: t(`fact.${k}`), value, title });
  }
  // The web reader's other keys are its schema, not words for the creator; Claude's own facts stay.
  if (!web)
    for (const [k, v] of Object.entries(facts)) {
      if ((FACT_KEYS as readonly string[]).includes(k) || FACT_HIDDEN.has(k) || skip.has(k)) continue;
      const value = plainValue(t, lang, v);
      if (value) rows.push({ key: k, label: humanizeKey(k), value });
    }
  return rows;
}

function Facts({ rows }: { rows: FactRow[] }) {
  const t = vm.useT();
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, 6);
  return (
    <div className="vo-facts">
      <h4 className="vo-sub">{t("research.facts")}</h4>
      <dl>
        {shown.map((f) => (
          <div key={f.key} className="vo-fact" data-fact={f.key}>
            <dt>{f.label}</dt>
            <dd title={f.title}>{f.value}</dd>
          </div>
        ))}
      </dl>
      {rows.length > 6 && (
        <Button size="s" variant="ghost" iconEnd={all ? "chevronUp" : "chevronDown"} onClick={() => setAll(!all)}>
          {all ? t("common.less") : t("common.moreN", { n: rows.length - 6 })}
        </Button>
      )}
    </div>
  );
}

/** Questions and answers from the page (FAQ markup), the first three until asked for more. */
function Faq({ items }: { items: { q: string; a: string }[] }) {
  const t = vm.useT();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 3);
  return (
    <div className="vo-faq">
      <h4 className="vo-sub">{t("fact.faq")}</h4>
      <dl>
        {shown.map((x, i) => (
          <div key={i} className="vo-faq-item">
            <dt>{x.q}</dt>
            {x.a && <dd>{x.a}</dd>}
          </div>
        ))}
      </dl>
      {items.length > 3 && (
        <Button size="s" variant="ghost" iconEnd={all ? "chevronUp" : "chevronDown"} onClick={() => setAll(!all)}>
          {all ? t("common.less") : t("common.moreN", { n: items.length - 3 })}
        </Button>
      )}
    </div>
  );
}

// ───────────────────────────── idea ─────────────────────────────

function IdeaCard({ r }: { r: Reference }) {
  const t = vm.useT();
  const idea = (r.idea || {}) as Record<string, unknown>;
  const s = (k: string) => (typeof idea[k] === "string" && (idea[k] as string).trim() ? (idea[k] as string).trim() : undefined);
  const [script, setScript] = useState(false);
  const title = s("title") || cleanTitle(r.title) || refName(r);
  const chips = [s("angle"), s("format")].filter(Boolean) as string[];
  return (
    <article className="vo-ref vo-ref-card" data-role="idea" data-ref-id={r.id}>
      <CardHead r={r} glyph="star" title={title} meta={byLine(t, r) || undefined} />
      {chips.length > 0 && (
        <div className="vo-idea-chips">
          {chips.map((c) => (
            <Pill key={c} tone="solid">
              {c}
            </Pill>
          ))}
        </div>
      )}
      {(s("promise") || s("audience")) && (
        <dl className="vo-idea-rows">
          {s("promise") && (
            <div className="vo-fact">
              <dt>{t("idea.promise")}</dt>
              <dd>{s("promise")}</dd>
            </div>
          )}
          {s("audience") && (
            <div className="vo-fact">
              <dt>{t("idea.audience")}</dt>
              <dd>{s("audience")}</dd>
            </div>
          )}
        </dl>
      )}
      {!s("promise") && r.note && <p className="vo-research-summary">{r.note}</p>}
      {script && s("script") && <p className="vo-idea-script">{s("script")}</p>}
      <div className="vo-ref-foot">
        <Button size="s" variant="secondary" icon="coil" className="vo-ask" onClick={() => void askClaudeNow(t("p.idea", { title, promise: s("promise") || "" }))}>
          {t("idea.make")}
        </Button>
        {s("script") && (
          <Button size="s" variant="ghost" iconEnd={script ? "chevronUp" : "chevronDown"} onClick={() => setScript(!script)}>
            {script ? t("idea.hideScript") : t("idea.script")}
          </Button>
        )}
      </div>
    </article>
  );
}

// ───────────────────────────── dispatcher ─────────────────────────────

export function ReferenceCard({ r }: { r: Reference }) {
  const analysis = r.analysisPath || (r.role === "style-dna" && r.path && /\.json$/i.test(r.path) ? r.path : undefined);
  if ((r.role === "style-dna" || r.styleDnaId) && analysis) return <DossierCard r={r} path={analysis} version={r.updatedAt || r.addedAt} />;
  if (r.role === "idea" || r.idea) return <IdeaCard r={r} />;
  if (r.role === "research" || r.role === "product" || r.research) return <ResearchCard r={r} />;
  return <PlainRef r={r} />;
}

/** brand.styleDna profiles that no reference carries (studied before the Board kept them). */
export function useLooseDossiers(): { id: string; path: string; source: string; updatedAt: number }[] {
  const brand = useStore((s) => s.project?.brand);
  const refs = useStore((s) => s.project?.references);
  return useMemo(() => {
    const have = new Set((refs || []).flatMap((r) => [r.styleDnaId, r.analysisPath].filter(Boolean) as string[]));
    return (brand?.styleDna || []).filter((d) => d && d.path && !have.has(d.id) && !have.has(d.path));
  }, [brand, refs]);
}

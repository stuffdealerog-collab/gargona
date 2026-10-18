// Member card (DESIGN §5.2, §5.13; ВЗ.12): ONE card for onboarding («Вы в студии»), activation success,
// Settings › Подписка and the share pictures (9:16 and 1:1, member-poster.ts). 360×220, --r-2xl,
// obsidian with a 1 px --gaze-gradient edge; the member number written by the snake's line in the
// gaze gradient, ending in its head (snake-digits.ts); the plan with an ouroboros ring. A «dark room»
// object (.on-stage) in both themes.
//
// The first show on a profile is the card's moment (note 27 Х5, М13; 13 №345 — once per profile,
// `gargona.memberCard.flipped`; the playground repeats with `flipEvery`), ≤ 1.1 s and cut by any input:
//   1. it flips in (rotateY 180° → 0, 360 ms) with a short rise;
//   2. the face is stone (окаменение: grey, as a frame Claude holds) while the snake writes the number
//      (one line, 400 ms);
//   3. the card comes alive (оживление: stone → colour, 320 ms) — the number is now the member's.
// Later shows: the card stands in place, in colour. Reduced motion: one fade of opacity (120 ms).
// No pointer tilt and no glare, at rest or in the moment (note 27 «наклон и блик» rejected, Х1).
// motion-id (file): member-card
//
//   <MemberCard name="Ислам" memberNo={427} memberSince={iso} planLabel="Pro · помесячно"
//               planDetail="до 3 ноября" share={.76} flipIn faceRef={shareRef} onNameChange={…} />
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { defineMessages, fmt, useI18n, type Lang } from "../i18n";
import { animateCapped, onPeakSkip } from "../motion";
import { isReducedMotion } from "../theme";
import { Button } from "../ui/Button";
import { Mark } from "./Mark";
import { renderMemberPoster, saveMemberPoster, POSTER_SIZE, type PosterAspect, type PosterCard } from "./member-poster";
import { Ouroboros, type OuroborosTone } from "./Ouroboros";
import { SNAKE_HEAD, SNAKE_STROKE, headTransform, snakeNumber } from "./snake-digits";
import { Wordmark } from "./Wordmark";
import "./member-card.css";

export interface MemberCardData {
  name: string;
  /** 427 or «0427» */
  memberNo: number | string;
  /** ISO / epoch / Date of joining */
  memberSince: string | number | Date;
  /** «Pro · годовая», «Пробный» */
  planLabel: string;
  /** «до 12 ноября» · «ещё 7 дней»: may wrap to two lines, never cut (§7.2) */
  planDetail?: string;
  /** ouroboros: share of the period left, 0…1 */
  share: number;
  tone?: OuroborosTone;
}

export interface MemberCardProps extends MemberCardData {
  /** play the card's moment once on mount (flip, stone + the snake writing the number, revival) */
  flipIn?: boolean;
  /** the design playground replays the moment on every mount (the product plays it once per profile) */
  flipEvery?: boolean;
  /** delay before the moment, ms (default 0: it starts at mount) */
  flipDelay?: number;
  /** makes the name editable inline (click, Enter commits, Esc reverts) */
  onNameChange?: (name: string) => void;
  /** the front face */
  faceRef?: Ref<HTMLDivElement>;
  className?: string;
  style?: CSSProperties;
}

const mc = defineMessages(
  "member-card",
  {
    label: "Карта участника",
    rename: "Изменить имя",
    "name.ph": "Ваше имя",
    "export.story": "Сторис 9:16",
    "export.post": "Пост 1:1",
    "export.label": "Сохранить карту картинкой",
    "export.failed": "Не удалось сохранить картинку",
  },
  {
    label: "Aʼzolik kartasi",
    rename: "Ismni oʻzgartirish",
    "name.ph": "Ismingiz",
    "export.story": "Storis 9:16",
    "export.post": "Post 1:1",
    "export.label": "Kartani rasm qilib saqlash",
    "export.failed": "Rasmni saqlab boʻlmadi",
  },
  {
    label: "Member card",
    rename: "Edit name",
    "name.ph": "Your name",
    "export.story": "Story 9:16",
    "export.post": "Post 1:1",
    "export.label": "Save the card as a picture",
    "export.failed": "The picture could not be saved",
  },
);

/** The stored flag: the card has had its moment on this profile (М13, №345: once per profile, not per screen). */
const FLIPPED_KEY = "gargona.memberCard.flipped";
/**
 * May this mount play the moment? True once per profile: Onboarding, Activation and the subscription
 * summary each ask, only the first one plays. A blocked storage lets it play (a peak never breaks).
 */
export function claimFlipIn(): boolean {
  try {
    if (localStorage.getItem(FLIPPED_KEY) === "1") return false;
    localStorage.setItem(FLIPPED_KEY, "1");
  } catch {
    /* no storage: the moment plays */
  }
  return true;
}

/** Member number with leading zeros: 427 → «0427». */
export function formatMemberNo(n: number | string): string {
  const v = typeof n === "number" ? n : Number.parseInt(n, 10);
  return Number.isFinite(v) ? String(Math.max(0, Math.floor(v))).padStart(4, "0") : String(n);
}

/** Month and year for «с октября 2026» (RU genitive) · «2026-yil oktabr» · «October 2026». */
export function memberSinceDate(lang: Lang, at: Date | number | string): string {
  const d = new Date(at);
  if (lang === "ru") {
    const parts = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" }).formatToParts(d);
    const month = parts.find((p) => p.type === "month")?.value ?? "";
    const year = parts.find((p) => p.type === "year")?.value ?? "";
    return `${month} ${year}`.trim();
  }
  return fmt.formatDate(lang, d, "monthYear");
}

const FLIP_MS = 360;
const WRITE_AT = 360;
const WRITE_MS = 400;
const REVIVE_AT = 780;
const REVIVE_MS = 320;
const EASE_OUT = "cubic-bezier(.16,1,.3,1)";
const STONE = "grayscale(1) contrast(1.1)";

/** The number as the snake's line: one stroked path in the gaze gradient and the head at its end. */
function SnakeNo({ number, lineRef, headRef }: { number: string; lineRef?: Ref<SVGPathElement>; headRef?: Ref<SVGPathElement> }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const n = snakeNumber(number);
  if (!n.digits) return null;
  const h = 27;
  const w = (n.width / n.height) * h;
  const grad = `g-mcard-gaze-${uid}`;
  return (
    <svg className="g-mcard-snake" width={w} height={h} viewBox={`0 0 ${n.width} ${n.height}`} overflow="visible" data-number={n.digits}>
      <defs>
        {/* the gaze gradient (tokens.css --gaze-gradient, 115°) */}
        <linearGradient id={grad} gradientUnits="objectBoundingBox" x1="0" y1="0.1" x2="1" y2="0.9">
          <stop offset="0" stopColor="#4B3BB0" />
          <stop offset=".38" stopColor="#8E74FF" />
          <stop offset=".68" stopColor="#B6A8FF" />
          <stop offset="1" stopColor="#EDEDF0" />
        </linearGradient>
      </defs>
      <path ref={lineRef} className="g-mcard-snake-line" d={n.d} pathLength={1} fill="none" stroke={`url(#${grad})`} strokeWidth={SNAKE_STROKE} strokeLinecap="round" strokeLinejoin="round" />
      <path ref={headRef} className="g-mcard-snake-head" d={SNAKE_HEAD} transform={headTransform(n)} />
    </svg>
  );
}

export function MemberCard({ name, memberNo, memberSince, planLabel, planDetail, share, tone = "primary", flipIn = false, flipEvery = false, flipDelay = 0, onNameChange, faceRef, className, style }: MemberCardProps) {
  const { t, lang } = useI18n();
  const tm = mc.useT();
  const root = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement | null>(null);
  const line = useRef<SVGPathElement>(null);
  const head = useRef<SVGPathElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const number = formatMemberNo(memberNo);
  // no member number yet (no licence on this device): the «№» line is not drawn at all
  const hasNumber = number !== "" && !/^[—–-]+$/.test(number);
  const since = t("member.since", { date: memberSinceDate(lang, memberSince) });
  // asked once per mount: a card that had its moment on this profile appears in place (М13, №345)
  const [flip] = useState(() => flipIn && (flipEvery || claimFlipIn()));

  const setFace = (el: HTMLDivElement | null) => {
    face.current = el;
    if (typeof faceRef === "function") faceRef(el);
    else if (faceRef && typeof faceRef === "object") (faceRef as { current: HTMLDivElement | null }).current = el;
  };

  // the moment at mount (motion-id: member-card): flip → stone while the snake writes → revival
  useLayoutEffect(() => {
    const card = root.current;
    const el = inner.current;
    if (!flip || !el || !card) return;
    if (isReducedMotion()) {
      const f = card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, delay: flipDelay, fill: "backwards" });
      return () => f.cancel();
    }
    const d = flipDelay;
    const all: Animation[] = [];
    // opacity lives on the outer card: on the preserve-3d element it would flatten the back face away
    all.push(animateCapped(card, [{ opacity: 0, transform: "translateY(12px) scale(.96)" }, { opacity: 1, transform: "none" }], { duration: 240, delay: d, easing: EASE_OUT, fill: "backwards" }));
    all.push(animateCapped(el, [{ transform: "rotateY(-180deg)" }, { transform: "rotateY(0deg)" }], { duration: FLIP_MS, delay: d, easing: EASE_OUT, fill: "backwards" }));
    // stone from the first frame until the revival (its delay holds the first keyframe)
    if (face.current) all.push(animateCapped(face.current, [{ filter: STONE }, { filter: "none" }], { duration: REVIVE_MS, delay: d + REVIVE_AT, easing: "linear", fill: "backwards" }));
    if (line.current) all.push(animateCapped(line.current, [{ strokeDasharray: "1 1", strokeDashoffset: 1 }, { strokeDasharray: "1 1", strokeDashoffset: 0 }], { duration: WRITE_MS, delay: d + WRITE_AT, easing: "cubic-bezier(.45,0,.55,1)", fill: "backwards" }));
    if (head.current) all.push(animateCapped(head.current, [{ opacity: 0 }, { opacity: 1 }], { duration: 80, delay: d + WRITE_AT + WRITE_MS - 80, fill: "backwards" }));
    card.dataset.peak = "";
    // Х4: any input ends the moment within a frame (a lone modifier too, through skipPeaks)
    const finish = () => {
      for (const a of all) {
        try {
          a.finish();
        } catch {
          /* already gone */
        }
      }
    };
    const offSkip = onPeakSkip(finish);
    const opts = { capture: true } as const;
    window.addEventListener("pointerdown", finish, opts);
    window.addEventListener("keydown", finish, opts);
    window.addEventListener("wheel", finish, opts);
    let left = all.length;
    const done = () => {
      if (--left > 0) return;
      delete card.dataset.peak;
      window.removeEventListener("pointerdown", finish, opts);
      window.removeEventListener("keydown", finish, opts);
      window.removeEventListener("wheel", finish, opts);
      offSkip();
    };
    for (const a of all) a.finished.then(done, done);
    return () => {
      for (const a of all) a.cancel();
      delete card.dataset.peak;
      window.removeEventListener("pointerdown", finish, opts);
      window.removeEventListener("keydown", finish, opts);
      window.removeEventListener("wheel", finish, opts);
      offSkip();
    };
  }, [flip, flipDelay]);

  useLayoutEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const commit = () => {
    const v = draft.trim();
    setEditing(false);
    if (v && v !== name) onNameChange?.(v);
    else setDraft(name);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === "Enter") commit();
    else if (e.key === "Escape") {
      setDraft(name);
      setEditing(false);
    }
  };

  return (
    <div
      ref={root}
      className={["g-mcard", className].filter(Boolean).join(" ")}
      style={{ ["--flip-delay" as string]: `${flipDelay}ms`, ...style }}
      role="group"
      aria-label={`${tm("label")}: ${name}, ${hasNumber ? `${t("member.no", { n: number })}, ` : ""}${planLabel}${planDetail ? `, ${planDetail}` : ""}`}
    >
      <div ref={inner} className="g-mcard-inner">
        <div ref={setFace} className="g-mcard-face on-stage" data-face="front">
          <div className="g-mcard-top">
            <span className="g-mcard-brand" aria-hidden="true">
              <Mark size={20} tone="primary" eye={false} />
              <Wordmark size={14} tone="primary" />
            </span>
            <span className="g-mcard-issuer">{t("brand.publisher")}</span>
          </div>
          <div className="g-mcard-who">
            {editing ? (
              <input
                ref={inputRef}
                className="g-mcard-name g-mcard-input"
                value={draft}
                maxLength={40}
                placeholder={tm("name.ph")}
                aria-label={tm("rename")}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={onKey}
              />
            ) : onNameChange ? (
              <button type="button" className="g-mcard-name g-mcard-namebtn" title={tm("rename")} aria-label={`${name}. ${tm("rename")}`} onClick={() => setEditing(true)}>
                {name}
              </button>
            ) : (
              <div className="g-mcard-name" title={name}>
                {name}
              </div>
            )}
            <div className="g-mcard-since">{since}</div>
          </div>
          <div className="g-mcard-bottom">
            <span className="g-mcard-plan">
              <Ouroboros value={share} size={30} tone={tone} thickness={2} aria-hidden="true" />
              <span>
                <span className="g-mcard-plan-name">{planLabel}</span>
                {planDetail && <span className="g-mcard-plan-detail">{planDetail}</span>}
              </span>
            </span>
            {hasNumber && (
              <span className="g-mcard-no" aria-hidden="true">
                <small>№</small>
                <SnakeNo number={number} lineRef={line} headRef={head} />
              </span>
            )}
          </div>
        </div>
        <div className="g-mcard-face" data-face="back" aria-hidden="true">
          <Mark size={64} tone="inherit" eye />
          <Wordmark size={18} tone="inherit" />
        </div>
      </div>
    </div>
  );
}

/** The share picture's data for a card (the same strings the card shows). */
export function posterCard(d: MemberCardData, lang: Lang, tr: (k: "member.since" | "brand.publisher", p?: { date: string }) => string): PosterCard {
  return {
    name: d.name,
    number: formatMemberNo(d.memberNo),
    since: tr("member.since", { date: memberSinceDate(lang, d.memberSince) }),
    planLabel: d.planLabel,
    planDetail: d.planDetail,
    share: d.share,
    issuer: tr("brand.publisher"),
  };
}

/** «Сторис 9:16 · Пост 1:1» under a card: saves the card as a picture (a save dialog asks where). */
export function MemberCardExport({ card, className }: { card: MemberCardData; className?: string }) {
  const { t, lang } = useI18n();
  const tm = mc.useT();
  const [busy, setBusy] = useState<PosterAspect | null>(null);
  const [failed, setFailed] = useState(false);
  const save = async (aspect: PosterAspect) => {
    setBusy(aspect);
    setFailed(false);
    try {
      await saveMemberPoster(posterCard(card, lang, (k, p) => (k === "member.since" ? t(k, p as { date: string }) : t(k))), aspect);
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className={["g-mcard-export", className].filter(Boolean).join(" ")} role="group" aria-label={tm("export.label")}>
      {(["9:16", "1:1"] as const).map((a) => (
        <Button key={a} size="s" variant="ghost" data-aspect={a} loading={busy === a} disabled={busy !== null} onClick={() => void save(a)}>
          {a === "9:16" ? tm("export.story") : tm("export.post")}
        </Button>
      ))}
      {failed && (
        <span className="g-mcard-export-err" role="alert">
          {tm("export.failed")}
        </span>
      )}
    </div>
  );
}

// Tests (unpacked builds only, 13 №346): mount a card in the live app to watch its moment, and render the
// share pictures without saving them. A packaged build never installs the hook.
let testRoot: { root: Root; host: HTMLElement } | null = null;
function unmountTestCard(): void {
  if (!testRoot) return;
  testRoot.root.unmount();
  testRoot.host.remove();
  testRoot = null;
}
if (typeof window !== "undefined" && !(window as unknown as { gargona?: { app?: { packaged?: boolean } } }).gargona?.app?.packaged) {
  (window as unknown as Record<string, unknown>).__gargonaMemberCard = {
    flippedKey: FLIPPED_KEY,
    mount(props: MemberCardProps): boolean {
      unmountTestCard();
      const host = document.createElement("div");
      host.setAttribute("data-test-member-card", "");
      host.style.cssText = "position:fixed;left:40px;top:40px;z-index:2147483000";
      document.body.appendChild(host);
      const root = createRoot(host);
      flushSync(() => root.render(<MemberCard {...props} />));
      testRoot = { root, host };
      return true;
    },
    /** «Сторис 9:16 · Пост 1:1» for a card, as Settings › Подписка shows them (the real save path). */
    mountExport(card: MemberCardData): boolean {
      unmountTestCard();
      const host = document.createElement("div");
      host.setAttribute("data-test-member-card", "");
      host.style.cssText = "position:fixed;left:40px;top:40px;z-index:2147483000";
      document.body.appendChild(host);
      const root = createRoot(host);
      flushSync(() => root.render(<MemberCardExport card={card} />));
      testRoot = { root, host };
      return true;
    },
    unmount: unmountTestCard,
    /** Renders a picture and reports its size and a few pixel facts (and the PNG as a data URL). */
    async poster(card: PosterCard, aspect: PosterAspect) {
      const c = await renderMemberPoster(card, aspect);
      const ctx = c.getContext("2d")!;
      const px = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)];
      const k = (c.width * 0.84) / 360;
      const cw = 360 * k;
      const ch = 220 * k;
      const cx = (c.width - cw) / 2;
      const cy = aspect === "9:16" ? c.height * 0.42 - ch / 2 : (c.height - ch) / 2 - c.height * 0.03;
      // the number's corner of the card: lilac pixels of the snake's line
      const nb = ctx.getImageData(Math.round(cx + cw * 0.62), Math.round(cy + ch * 0.74), Math.round(cw * 0.32), Math.round(ch * 0.2)).data;
      let lilac = 0;
      for (let i = 0; i < nb.length; i += 4) if (nb[i + 2] > 150 && nb[i + 2] > nb[i + 1] + 50 && nb[i] > 60) lilac++;
      return { width: c.width, height: c.height, expected: POSTER_SIZE[aspect], corner: px(4, 4), cardCentre: px(Math.round(cx + cw / 2), Math.round(cy + ch / 2)), lilac, png: c.toDataURL("image/png") };
    },
  };
}

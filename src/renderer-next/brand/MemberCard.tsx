// Member card (DESIGN §5.2, §5.13): ONE card for onboarding («Вы в студии»), activation success,
// Settings › Подписка and the Telegram share PNG. 360×220, --r-2xl, obsidian with a 1 px
// --gaze-gradient edge; the member number in large lilac numerals; the plan with an ouroboros ring.
// It flips in once (rotateY 180° → 0, 360 ms --ease-out, from mount; М13: only at the first show) and the
// name is editable inline when `onNameChange` is given. The pointer tilt and the following sheen are off
// (note 27: «наклон и блик» are rejected, Х1); `tilt` stays for the design playground only. It is a
// «dark room» object in both themes (.on-stage).
// motion-id (file): member-card
//
//   <MemberCard name="Ислам" memberNo={427} memberSince={iso} planLabel="Pro · помесячно"
//               planDetail="до 3 ноября" share={.76} flipIn faceRef={shareRef} onNameChange={…} />
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type Ref } from "react";
import { defineMessages, fmt, useI18n, type Lang } from "../i18n";
import { isReducedMotion } from "../theme";
import { Mark } from "./Mark";
import { Ouroboros, type OuroborosTone } from "./Ouroboros";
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
  /** play the flip-in once on mount (rotateY 180° → 0 in 360 ms) */
  flipIn?: boolean;
  /** the design playground replays the flip on every mount (the product flips once per profile) */
  flipEvery?: boolean;
  /** delay before the flip, ms (default 0: it starts at mount) */
  flipDelay?: number;
  /** pointer tilt and sheen: the design playground only (note 27 rejects them in the product; default false) */
  tilt?: boolean;
  /** makes the name editable inline (click, Enter commits, Esc reverts) */
  onNameChange?: (name: string) => void;
  /** the front face: what a share PNG should capture */
  faceRef?: Ref<HTMLDivElement>;
  className?: string;
  style?: CSSProperties;
}

const mc = defineMessages(
  "member-card",
  { label: "Карта участника", rename: "Изменить имя", "name.ph": "Ваше имя" },
  { label: "Aʼzolik kartasi", rename: "Ismni oʻzgartirish", "name.ph": "Ismingiz" },
  { label: "Member card", rename: "Edit name", "name.ph": "Your name" },
);

/** The stored flag: the card has flipped in on this profile (М13: once per account, not per screen). */
const FLIPPED_KEY = "gargona.memberCard.flipped";
/**
 * May this mount play the flip-in? True once per profile: Onboarding, Activation and the subscription
 * summary each ask, only the first one flips. A blocked storage lets it flip (a peak never breaks).
 */
export function claimFlipIn(): boolean {
  try {
    if (localStorage.getItem(FLIPPED_KEY) === "1") return false;
    localStorage.setItem(FLIPPED_KEY, "1");
  } catch {
    /* no storage: the flip plays */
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

const MAX_TILT = 6;
const FLIP_MS = 360;
const EASE_OUT = "cubic-bezier(.16,1,.3,1)";

export function MemberCard({
  name,
  memberNo,
  memberSince,
  planLabel,
  planDetail,
  share,
  tone = "primary",
  flipIn = false,
  flipEvery = false,
  flipDelay = 0,
  tilt = false,
  onNameChange,
  faceRef,
  className,
  style,
}: MemberCardProps) {
  const { t, lang } = useI18n();
  const tm = mc.useT();
  const root = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const number = formatMemberNo(memberNo);
  // no member number yet (no licence on this device): the «№» line is not drawn at all
  const hasNumber = number !== "" && !/^[—–-]+$/.test(number);
  const since = t("member.since", { date: memberSinceDate(lang, memberSince) });
  // asked once per mount: a card already flipped on this profile appears in place (М13)
  const [flip] = useState(() => flipIn && (flipEvery || claimFlipIn()));

  // flip in at mount: the turn (360 ms, --ease-out) and a short rise run together (motion-id: member-card,
  // М13 — once per account; the light sweep was rejected in redaction 2)
  useLayoutEffect(() => {
    const card = root.current;
    const el = inner.current;
    if (!flip || !el || !card) return;
    if (isReducedMotion()) {
      const f = card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, delay: flipDelay, fill: "backwards" });
      return () => f.cancel();
    }
    // opacity lives on the outer card: on the preserve-3d element it would flatten the back face away
    const rise = card.animate(
      [
        { opacity: 0, transform: "translateY(12px) scale(.96)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 240, delay: flipDelay, easing: EASE_OUT, fill: "backwards" },
    );
    const turn = el.animate([{ transform: "rotateY(-180deg)" }, { transform: "rotateY(0deg)" }], { duration: FLIP_MS, delay: flipDelay, easing: EASE_OUT, fill: "backwards" });
    card.dataset.flipping = "";
    const sweep = window.setTimeout(() => delete card.dataset.flipping, flipDelay + FLIP_MS + 900);
    return () => {
      rise.cancel();
      turn.cancel();
      window.clearTimeout(sweep);
      delete card.dataset.flipping;
    };
  }, [flip, flipDelay]);

  useLayoutEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = root.current;
    if (!tilt || !el || isReducedMotion()) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    el.style.setProperty("--rx", `${((0.5 - py) * 2 * MAX_TILT).toFixed(2)}deg`);
    el.style.setProperty("--ry", `${((px - 0.5) * 2 * MAX_TILT).toFixed(2)}deg`);
    el.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
    el.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
    el.dataset.hover = "";
  };
  const onLeave = () => {
    const el = root.current;
    if (!el) return;
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
    delete el.dataset.hover;
  };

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
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      role="group"
      aria-label={`${tm("label")}: ${name}, ${hasNumber ? `${t("member.no", { n: number })}, ` : ""}${planLabel}${planDetail ? `, ${planDetail}` : ""}`}
    >
      <div ref={inner} className="g-mcard-inner">
        <div ref={faceRef} className="g-mcard-face on-stage" data-face="front">
          <div className="g-mcard-sheen" aria-hidden="true" />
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
                {number}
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

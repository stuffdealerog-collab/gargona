/**
 * Member card (DESIGN.md §5.2, §8.3): obsidian --bg-1, --r-2xl, a 1px --gaze-gradient edge, pointer
 * tilt up to 6° with a sheen that follows the pointer (static in reduced motion), the coil mark,
 * the name, «Участник № 0427», the join date and the plan with a small ouroboros.
 * `flip` plays the one-time flip-in (after a payment or a device link).
 */
import { useRef, type PointerEvent } from "react";
import { useI18n } from "../../i18n/index.tsx";
import { entKind, kindTone, planName, prefersReducedMotion, ringFraction } from "../../pages/app/model.ts";
import type { MeResponse, PublicConfig } from "../../shared/api-types.ts";
import { Mark } from "../Mark.tsx";
import { Ouroboros } from "./Ouroboros.tsx";
import "./MemberCard.css";
import { okina } from "../Okina.tsx";

const MAX_TILT = 6; // degrees

export function memberNumber(n: number): string {
  return String(n).padStart(4, "0");
}

export function MemberCard({ me, config, flip = false }: { me: MeResponse; config: PublicConfig | null; flip?: boolean }) {
  const { t, fmt } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const ent = me.entitlement;
  const kind = entKind(ent);
  const no = memberNumber(me.user.memberNo);
  const handle = me.user.identities.find((i) => i.provider === "telegram")?.label ?? me.user.identities[0]?.label ?? "";

  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch" || prefersReducedMotion()) return;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      el.style.setProperty("--ry", `${((x - 0.5) * 2 * MAX_TILT).toFixed(2)}deg`);
      el.style.setProperty("--rx", `${((0.5 - y) * 2 * MAX_TILT).toFixed(2)}deg`);
      el.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
      el.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
      el.dataset.lit = "true";
    });
  };
  const leave = () => {
    const el = ref.current;
    if (!el) return;
    cancelAnimationFrame(frame.current);
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
    el.dataset.lit = "false";
  };

  return (
    <div className="mcard-wrap">
      <div
        ref={ref}
        className={`mcard${flip ? " mcard--flip" : ""}`}
        onPointerMove={move}
        onPointerLeave={leave}
        role="group"
        aria-label={t("member.card.label")}
      >
        <svg className="mcard__watermark" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M18.894 6.215A9 9 0 1 0 20.955 12.9H16.4V11.1H19.194A7.2 7.2 0 1 1 17.515 6.771A.745 .745 0 0 0 18.894 6.215Z" />
        </svg>
        <div className="mcard__top">
          <span className="mcard__brand">
            <Mark size={32} className="mcard__mark" />
            <span className="mcard__word">gargona</span>
          </span>
          <span className="mcard__publisher">{t("brand.publisher")}</span>
        </div>
        <div className="mcard__who">
          <p className="mcard__name" title={me.user.displayName}>
            {okina(me.user.displayName)}
          </p>
          {handle && <p className="mcard__handle">{handle}</p>}
        </div>
        <dl className="mcard__facts">
          <div>
            <dt>{t("member.card.no")}</dt>
            <dd className="mcard__no" aria-label={t("app.member", { n: no })}>
              {t("member.card.number", { n: no })}
            </dd>
          </div>
          <div>
            <dt>{t("member.card.since")}</dt>
            <dd>{fmt.monthYear(me.user.createdAt)}</dd>
          </div>
          <div className="mcard__plan">
            <dt>{t("member.card.plan")}</dt>
            <dd>
              <Ouroboros size={18} stroke={1.75} fraction={ringFraction(ent, config)} tone={kindTone(kind)} animate={false} />
              <span>{kind === "none" ? t("ent.none") : planName(t, ent)}</span>
            </dd>
          </div>
        </dl>
        <span className="mcard__sheen" aria-hidden="true" />
      </div>
    </div>
  );
}

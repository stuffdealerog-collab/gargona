// «Ввести ключ» (DESIGN §5.13): GRG-XXXX-XXXX-XXXX. The prefix is fixed, the body is upper-cased,
// dashed as you type, RU-layout letters map to the Latin key under the same finger, paste works
// with or without the prefix. A ghost mask shows what is left to type.
import { useEffect, useId, useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { Button } from "../ui";
import { am } from "./messages";
import { formatKeyBody, fullKey, isKeyComplete, KEY_BODY_LEN, KEY_PREFIX, reformatKeyInput } from "./model";
import { useKeyRedeem } from "./useLicense";
import type { LicenseClient, LicenseErrorShape, LicenseStatus } from "./types";
import "./activation.css";

export interface KeyPanelProps {
  client: LicenseClient;
  onRedeemed(status: LicenseStatus): void;
  /** device limit while redeeming: the host shows the notice */
  onDeviceLimit?(e: LicenseErrorShape | LicenseStatus): void;
  /** «Ключ добавит дни к текущей подписке» under the field (Settings, licensed) */
  extendHint?: boolean;
  compact?: boolean;
  /** render without the panel chrome (inline row in Settings) */
  bare?: boolean;
  autoFocus?: boolean;
  /** a block at the bottom of the panel: «Нет подписки? Купить на сайте» or «Уже оплатили?» (see ActivationAside) */
  aside?: ReactNode;
}

/** The small card at the bottom of the key panel. */
export function ActivationAside({ title, text, action }: { title: ReactNode; text: ReactNode; action: ReactNode }) {
  return (
    <div className="act-buy">
      <div className="act-buy-title">{title}</div>
      <p className="act-buy-text">{text}</p>
      {action}
    </div>
  );
}

const MASK = formatKeyBody("X".repeat(KEY_BODY_LEN));

export function KeyPanel({ client, onRedeemed, onDeviceLimit, extendHint, compact, bare, autoFocus, aside }: KeyPanelProps) {
  const { t } = useI18n();
  const tm = am.useT();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState("");
  const body = value.replace(/-/g, "");
  const complete = isKeyComplete(body);
  const kr = useKeyRedeem(client, {
    onRedeemed: (s) => {
      if (s.kind === "device_limit") onDeviceLimit?.(s);
      else if (s.kind === "trial" || s.kind === "active") onRedeemed(s);
    },
  });

  // shake once per failed attempt
  useEffect(() => {
    if (!kr.attempt || !field.current) return;
    if (kr.error?.code === "device_limit") onDeviceLimit?.(kr.error);
    field.current.animate(
      [{ transform: "translateX(0)" }, { transform: "translateX(-5px)" }, { transform: "translateX(4px)" }, { transform: "translateX(-2px)" }, { transform: "translateX(0)" }],
      { duration: 260, easing: "ease-out" },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kr.attempt]);

  const apply = (raw: string, caret: number) => {
    const next = reformatKeyInput(raw, caret);
    setValue(next.value);
    if (kr.error) kr.reset();
    requestAnimationFrame(() => input.current?.setSelectionRange(next.caret, next.caret));
  };

  const onChange = (e: ChangeEvent<HTMLInputElement>) => apply(e.target.value, e.target.selectionStart ?? e.target.value.length);
  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text");
    if (!text) return;
    e.preventDefault();
    const el = e.currentTarget;
    const s = el.selectionStart ?? value.length, en = el.selectionEnd ?? value.length;
    const raw = value.slice(0, s) + text + value.slice(en);
    apply(raw, s + text.length);
  };
  const submit = () => {
    if (complete && !kr.busy) void kr.submit(fullKey(body));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  };

  const err = kr.error;
  const errText = !err
    ? ""
    : err.code === "bad_key"
      ? t("act.badkey")
      : err.code === "key_used"
        ? tm("key.used")
        : err.code === "network"
          ? tm("err.network")
          : err.code === "rate_limited"
            ? tm("err.rate")
            : err.code === "device_limit"
              ? t("act.devices")
              : tm("err.server");

  const left = KEY_BODY_LEN - body.length;
  const fieldEl = (
    <div className="act-key-field-wrap">
      <div ref={field} className="act-key-field" data-invalid={err ? "" : undefined} data-complete={complete || undefined} onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          input.current?.focus();
        }
      }}>
        <span className="act-key-prefix" aria-hidden="true">
          {KEY_PREFIX}-
        </span>
        <span className="act-key-input">
          <span className="act-key-mask" aria-hidden="true">
            <span className="act-key-mask-typed">{value}</span>
            {MASK.slice(value.length)}
          </span>
          <input
            ref={input}
            id={id}
            value={value}
            onChange={onChange}
            onPaste={onPaste}
            onKeyDown={onKeyDown}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="characters"
            inputMode="text"
            maxLength={MASK.length + 4}
            aria-invalid={err ? true : undefined}
            aria-describedby={`${id}-help`}
            aria-label={`${tm("key.label")}: ${KEY_PREFIX}-${MASK}`}
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus={autoFocus}
          />
        </span>
        {complete && !err && <Icon name="checkCircle" size={16} className="act-key-ok" label={tm("key.ready")} />}
      </div>
      <div id={`${id}-help`} className="act-key-help" data-tone={err ? "danger" : undefined} role={err ? "alert" : undefined}>
        {err ? (
          <>
            <Icon name="error" size={14} />
            <span>{errText}</span>
          </>
        ) : (
          <span className="g-num">{complete ? tm("key.ready") : body.length ? tm("key.left", { n: left }) : extendHint ? tm("key.extends") : " "}</span>
        )}
      </div>
    </div>
  );

  if (bare) {
    return (
      <div className="act-key-bare">
        {fieldEl}
        <Button variant="secondary" size="l" disabled={!complete} loading={kr.busy} onClick={submit} kbd={complete ? "Enter" : undefined}>
          {t("act.activate")}
        </Button>
      </div>
    );
  }

  return (
    <section className="act-panel" data-kind="key" data-compact={compact || undefined} aria-labelledby={`${id}-h`}>
      <header className="act-panel-head">
        <span className="act-panel-glyph" aria-hidden="true">
          <Icon name="key" size={18} />
        </span>
        <div className="act-panel-headtext">
          <h2 id={`${id}-h`} className="act-panel-title">
            {t("act.key")}
          </h2>
          <p className="act-panel-sub">{tm("key.sub")}</p>
        </div>
      </header>
      <div className="act-key-body">
        {fieldEl}
        <Button variant="secondary" size="l" block disabled={!complete} loading={kr.busy} onClick={submit} kbd={complete ? "Enter" : undefined}>
          {t("act.activate")}
        </Button>
        {!compact && aside}
      </div>
      <footer className="act-panel-foot" data-quiet="">
        <span className="act-status" data-tone="muted">
          <Icon name="lock" size={14} />
          {tm("pay.note")}
        </span>
      </footer>
    </section>
  );
}

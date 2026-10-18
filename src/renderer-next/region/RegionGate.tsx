// The first launch's country question and the «Сторонние сервисы и ваш регион» acknowledgement (note 23
// R1.1, §2.4 «Первый запуск», §2.5 (а), §3.2; R0.6 in src/main/license.ts):
//   1. «Где вы сейчас находитесь?» — every country, nothing preselected; the first launch waits for the answer
//      (no «Пропустить»). The answer goes to the app (declare: region.declare) and decides with the licence's
//      region and the server's /api/region whether the acknowledgement is needed.
//   2. The acknowledgement (when the answer, the licence or the server says Russia or Belarus): the text, its
//      version and date from docs/legal/legal.json (license.ackStatus), a tick, and the button; the version is
//      written through license.acknowledge. Without it the first launch does not continue. A build that
//      cannot read the text says so and does not let the creator through (license.ts: ack null while needed).
// Nothing is switched off by the region: every brain path, Claude included, stays (owner's decision 18.10).
// Side effects go through props, so the app wires real RPCs and the playground mocks.
// Motion (27 Х1–Х5): none of its own; the step change is a plain swap, the button's slit is the registered one.
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Mark } from "../brand";
import { useLang } from "../i18n";
import { Button, Checkbox, Select } from "../ui";
import { countries, countryCode, RU_BY } from "./countries";
import { regionMessages } from "./messages";
import "./region.css";

export type RegionProfile = "std" | "ru_by";

/** One acknowledgement of docs/legal/legal.json as license.ackStatus gives it. */
export interface AckText {
  id?: string;
  version: string;
  locale: string;
  title: string;
  body: Array<string | { list: string[] }>;
  checkbox: string;
  button: string;
  sha256: string;
}
export interface AckStatus {
  needed: boolean;
  region: RegionProfile | null;
  ack: AckText | null;
  accepted: { version: string; at: string } | null;
}
export interface RegionResult {
  country: string | null;
  region: RegionProfile;
  /** the version confirmed now (null: nothing to confirm) */
  acknowledged: string | null;
}

export interface RegionGateProps {
  /** "country": the first-launch question (then the acknowledgement when needed); "ack": only the acknowledgement */
  start: "country" | "ack";
  /** the country said before (the "ack" start) */
  country?: string | null;
  /** /api/region's answer (region.status): "ru_by" needs the acknowledgement too */
  serverRegion?: RegionProfile | null;
  /** the acknowledgement status when the gate opens on "ack" (else it is asked after the country) */
  initialAck?: AckStatus | null;
  /** remember the creator's answer (the app: region.declare and a local flag) */
  declare: (country: string) => unknown | Promise<unknown>;
  ackStatus: (country: string | null) => Promise<AckStatus | null>;
  acknowledge: (a: { version: string; sha256: string; locale: string; country: string | null }) => Promise<{ ok: boolean; error?: string }>;
  onDone: (r: RegionResult) => void;
}

/** The profile from what is known: the licence, then the server, then the creator's answer. */
export function profileOf(licence: RegionProfile | null | undefined, server: RegionProfile | null | undefined, country: string | null | undefined): RegionProfile {
  if (licence === "ru_by" || server === "ru_by") return "ru_by";
  const c = countryCode(country);
  return c && RU_BY.has(c) ? "ru_by" : "std";
}

/** The date of an acknowledgement version ("regions-ack/ru/2026-10-18" → 18.10.2026 in the creator's language). */
function versionDate(version: string, lang: string): string {
  const m = /(\d{4})-(\d{2})-(\d{2})$/.exec(version);
  if (!m) return version;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  try {
    return new Intl.DateTimeFormat(lang === "uz" ? "uz-Latn-UZ" : lang === "en" ? "en-GB" : "ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d);
  } catch {
    return `${m[3]}.${m[2]}.${m[1]}`;
  }
}

export function RegionGate(props: RegionGateProps) {
  const tm = regionMessages.useT();
  const lang = useLang();
  const [phase, setPhase] = useState<"country" | "ack">(props.start);
  const [country, setCountry] = useState<string | null>(countryCode(props.country));
  const [ack, setAck] = useState<AckStatus | null>(props.initialAck ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ticked, setTicked] = useState(false);
  const title = useRef<HTMLHeadingElement | null>(null);
  const list = useMemo(() => countries(lang), [lang]);

  // the acknowledgement start without a status yet: ask for it
  useEffect(() => {
    if (phase !== "ack" || ack) return;
    let live = true;
    void props.ackStatus(country).then((s) => live && setAck(s));
    return () => {
      live = false;
    };
    // only on entering the step
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);
  // focus the step's title for screen readers (no motion)
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, [phase]);

  const finish = (s: AckStatus | null, acknowledged: string | null) => props.onDone({ country, region: profileOf(s?.region, props.serverRegion, country), acknowledged });

  const submitCountry = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!country || busy) return;
    setBusy(true);
    setError("");
    try {
      await props.declare(country);
      const s = await props.ackStatus(country);
      if (!s) {
        // the app could not say whether the acknowledgement is needed: a country that never needs it goes
        // on (nothing to confirm); Russia, Belarus or the server's ru_by wait, with a reason in words
        if (!RU_BY.has(country) && props.serverRegion !== "ru_by") return finish(null, null);
        setError(tm("country.failed", { reason: tm("country.noText") }));
        return;
      }
      const needed = s.needed || (props.serverRegion === "ru_by" && !s.accepted);
      if (!needed) return finish(s, null);
      setAck(s);
      setTicked(false);
      setPhase("ack");
    } catch (x: any) {
      // the words on screen stay human (27 §6.3: no method names); the cause goes to the log
      console.warn("[region]", x);
      setError(tm("country.failed", { reason: tm("country.noText") }));
    } finally {
      setBusy(false);
    }
  };

  const submitAck = async (e?: FormEvent) => {
    e?.preventDefault();
    const a = ack?.ack;
    if (!a || !ticked || busy) return;
    setBusy(true);
    setError("");
    try {
      const r = await props.acknowledge({ version: a.version, sha256: a.sha256, locale: a.locale, country });
      if (!r.ok) {
        setError(tm("ack.failed", { reason: String(r.error || "—").replace(/\.$/, "") }));
        return;
      }
      finish(ack, a.version);
    } finally {
      setBusy(false);
    }
  };

  const brand = (
    <div className="rg-brand" aria-hidden="true">
      <Mark size={28} tone="muted" />
    </div>
  );

  if (phase === "country")
    return (
      <div className="rg" data-region-gate="country">
        <form className="rg-col" onSubmit={(e) => void submitCountry(e)}>
          {brand}
          <h1 className="rg-title" tabIndex={-1} ref={title}>
            {tm("country.title")}
          </h1>
          <p className="rg-lede">{tm("country.lede")}</p>
          <div className="rg-field" data-region-country={country || ""}>
            <Select label={tm("country.label")} placeholder={tm("country.ph")} value={country} onChange={(c) => setCountry(c)} options={list.map((c) => ({ value: c.code, label: c.name }))} />
          </div>
          <p className="rg-note">{tm("country.ip")}</p>
          {error && (
            <p className="rg-error" role="alert">
              {error}
            </p>
          )}
          <div className="rg-actions">
            <Button type="submit" variant="primary" size="xl" disabled={!country || busy} loading={busy} data-region-continue="">
              {tm("continue")}
            </Button>
          </div>
        </form>
      </div>
    );

  const a = ack?.ack ?? null;
  return (
    <div className="rg" data-region-gate="ack" data-ack-version={a?.version || undefined}>
      <form className="rg-col rg-col-ack" onSubmit={(e) => void submitAck(e)}>
        {brand}
        {!ack ? (
          <p className="rg-note" aria-busy="true">
            …
          </p>
        ) : !a ? (
          <>
            <p className="rg-error" role="alert" data-ack-unavailable="">
              {tm("ack.unavailable")}
            </p>
            {props.start === "country" && (
              <div className="rg-actions">
                <Button variant="ghost" onClick={() => setPhase("country")}>
                  {tm("back")}
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            <h1 className="rg-title" tabIndex={-1} ref={title}>
              {a.title}
            </h1>
            <p className="rg-version g-num">{tm("ack.date", { date: versionDate(a.version, lang) })}</p>
            <div className="rg-text" data-ack-text="">
              {a.body.map((b, i) =>
                typeof b === "string" ? (
                  <p key={i}>{b}</p>
                ) : (
                  <ul key={i}>
                    {(b?.list || []).map((li, k) => (
                      <li key={k}>{li}</li>
                    ))}
                  </ul>
                ),
              )}
            </div>
            <Checkbox label={a.checkbox} checked={ticked} onChange={(e) => setTicked(e.currentTarget.checked)} data-ack-check="" />
            {!ticked && <p className="rg-note">{tm("ack.tick")}</p>}
            {error && (
              <p className="rg-error" role="alert">
                {error}
              </p>
            )}
            <div className="rg-actions">
              {props.start === "country" && (
                <Button variant="ghost" size="xl" disabled={busy} onClick={() => setPhase("country")}>
                  {tm("back")}
                </Button>
              )}
              <Button type="submit" variant="primary" size="xl" disabled={!ticked || busy} loading={busy} data-ack-continue="">
                {a.button}
              </Button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}

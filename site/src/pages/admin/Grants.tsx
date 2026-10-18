/**
 * «Выдача» (Obsidian «24 Кабинет» §4.3–4.8, К0a): the owner fills in a batch, checks it (cost, reserve,
 * caps — nothing written), signs it with a passkey, and gets the codes once: copy, CSV built in the browser,
 * or straight to recipients who wrote /start to the bot. Below: batches with their reserve and actions
 * (approve a CLI batch, pause, resume, revoke unused codes, end access) and the codes of a batch (masked; revoke,
 * rebind an anonymous computer). К0b: every one of these is an operation — the request returns its record and the
 * passkey sheet signs exactly that record.
 * Testers from Russia and Belarus: a beta batch with region ru_by, «анонимно», a pseudonymous label, no
 * bonus credits until R1.4 (23 §3.10) — the form sets these when the region is switched.
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { CopyButton, ErrorNote, Notice, Slit } from "../../components/Feedback.tsx";
import { ConfirmSheet } from "../../components/member/ConfirmSheet.tsx";
import { IconRefresh } from "../../components/member/icons.tsx";
import { PAID_PLAN_IDS, type PaidPlanId } from "../../config/plans.ts";
import { useI18n } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import type {
  AdminBatchDetail,
  AdminBatchRow,
  AdminBotContact,
  AdminKeyRow,
  AdminOpCreated,
  AdminOpResult,
  GrantKind,
  GrantParams,
  GrantPreview,
  GrantPurpose,
  GrantRecipient,
  GrantRegion,
  IssuedCode,
} from "../../shared/api-types.ts";
import { Card } from "../app/parts.tsx";
import { PasskeySheet } from "./PasskeySheet.tsx";
import "./admin.css";

const PURPOSES: GrantPurpose[] = ["tester", "friend", "partner", "blogger", "compensation", "giveaway", "other"];
const KINDS: GrantKind[] = ["beta", "licence", "credits"];

/** One recipient per line: «123456789 @label», «mail@example.com label», or just «RU-07» (a label, no binding). */
export function parseRecipients(text: string): GrantRecipient[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [first, ...rest] = line.split(/\s+/);
      const label = rest.join(" ") || null;
      if (/^\d{4,15}$/.test(first)) return { tgId: first, label };
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(first)) return { email: first, label };
      return { label: line };
    });
}

function csvOf(codes: IssuedCode[], redeemBy: string): string {
  const esc = (s: string | null) => `"${(s ?? "").replace(/"/g, '""')}"`;
  return ["code,recipient,telegram_id,email,redeem_by", ...codes.map((c) => [esc(c.code), esc(c.label), esc(c.tgId), esc(c.email), esc(redeemBy)].join(","))].join("\r\n");
}

function downloadCsv(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([`﻿${text}`], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface FormState {
  kind: GrantKind;
  region: GrantRegion;
  plan: PaidPlanId;
  accessDays: number;
  credits: number;
  creditsTtlDays: number;
  count: number;
  maxRedemptions: number;
  redeemWithinDays: number;
  anonymous: boolean;
  series: string;
  purpose: GrantPurpose;
  note: string;
  recipients: string;
  overrideReason: string;
  deliverTelegram: boolean;
  /** «Тестеры, волна 2» (E19.3): the cloud-brain group. */
  wave2: boolean;
}

const INITIAL: FormState = {
  kind: "beta",
  region: "std",
  plan: "pro_quarter",
  accessDays: 90,
  credits: 200,
  creditsTtlDays: 90,
  count: 15,
  maxRedemptions: 1,
  redeemWithinDays: 30,
  anonymous: false,
  series: "Тестеры, волна 1",
  purpose: "tester",
  note: "",
  recipients: "",
  overrideReason: "",
  deliverTelegram: true,
  wave2: false,
};

/** «Тестеры, волна 2» (23.11): 15 beta codes for the cloud-brain group, recipients by Telegram id, sign-in required. */
const WAVE2: Partial<FormState> = {
  kind: "beta",
  region: "std",
  plan: "pro_quarter",
  accessDays: 90,
  credits: 200,
  creditsTtlDays: 90,
  count: 15,
  maxRedemptions: 1,
  redeemWithinDays: 30,
  anonymous: false,
  series: "Тестеры, волна 2",
  purpose: "tester",
  deliverTelegram: true,
  wave2: true,
};

function toParams(f: FormState): GrantParams {
  const credits = f.kind === "licence" || f.region === "ru_by" ? 0 : f.credits;
  return {
    kind: f.kind,
    plan: f.kind === "credits" ? null : f.plan,
    accessDays: f.kind === "credits" ? 0 : f.accessDays,
    credits,
    creditsTtlDays: credits > 0 ? f.creditsTtlDays : null,
    count: f.count,
    maxRedemptions: f.kind === "beta" ? 1 : f.maxRedemptions,
    redeemWithinDays: f.redeemWithinDays,
    identityRequired: !f.anonymous,
    region: f.kind === "credits" ? "std" : f.region,
    series: f.series,
    purpose: f.purpose,
    note: f.note || null,
    recipients: parseRecipients(f.recipients),
    overrideReason: f.overrideReason || null,
    deliverTelegram: f.deliverTelegram,
    cohort: f.wave2 && f.kind === "beta" && f.region === "std" && !f.anonymous ? "wave2" : null,
  };
}

export function Grants() {
  const { t } = useI18n();
  const [issued, setIssued] = useState<{ codes: IssuedCode[]; batch: AdminBatchRow } | null>(null);
  const [version, setVersion] = useState(0);
  return (
    <div className="m-stack">
      <IssueForm
        onIssued={(r) => {
          setIssued(r);
          setVersion((v) => v + 1);
        }}
      />
      {issued && <IssuedCodes codes={issued.codes} batch={issued.batch} onHide={() => setIssued(null)} />}
      <Batches key={version} onCodes={(r) => setIssued(r)} />
      <p className="m-meta">{t("grant.footer")}</p>
    </div>
  );
}

function IssueForm({ onIssued }: { onIssued: (r: { codes: IssuedCode[]; batch: AdminBatchRow }) => void }) {
  const { t, tDynamic, fmt } = useI18n();
  const [f, setF] = useState<FormState>(INITIAL);
  const [preview, setPreview] = useState<GrantPreview | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [op, setOp] = useState<AdminOpCreated | null>(null);
  const [contacts, setContacts] = useState<AdminBotContact[] | null>(null);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setF((prev) => {
      const next = { ...prev, [k]: v };
      // 23 §3.10: testers from Russia and Belarus — anonymous, no bonus credits until R1.4; never in wave 2 (R0.5)
      if (k === "region" && v === "ru_by") Object.assign(next, { anonymous: true, credits: 0, wave2: false });
      if (k === "kind" && v === "beta") Object.assign(next, { plan: "pro_quarter", accessDays: 90, credits: prev.region === "ru_by" ? 0 : 200, maxRedemptions: 1 });
      if (k === "kind" && v === "licence") Object.assign(next, { plan: "pro_month", accessDays: 30, credits: 0 });
      if (k === "kind" && v === "credits") Object.assign(next, { region: "std", credits: 200 });
      return next;
    });
    setPreview(null);
  };
  const params = useMemo(() => toParams(f), [f]);
  const recipients = params.recipients;
  const withTg = recipients.filter((r) => r.tgId).length;

  useEffect(() => {
    api<AdminBotContact[]>("/api/admin/bot-contacts").then(setContacts, () => setContacts([]));
  }, []);

  const check = async () => {
    setError(null);
    try {
      setPreview(await api<GrantPreview>("/api/admin/grants/preview", { json: params }));
    } catch (err) {
      setError(err);
    }
  };

  const issue = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setOp(await api<AdminOpCreated>("/api/admin/grants", { json: params }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const num = (k: keyof FormState, min: number, max: number) => (
    <input
      id={`g-${k}`}
      className="input"
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={Number(f[k])}
      onChange={(e) => set(k, Number(e.target.value) as never)}
    />
  );

  return (
    <Card title={t("grant.title")}>
      <div className="m-actions">
        <button type="button" className="btn btn--ghost btn--s" onClick={() => setF({ ...INITIAL })}>
          {t("adminx.preset.wave1")}
        </button>
        <button type="button" className="btn btn--ghost btn--s" onClick={() => setF({ ...INITIAL, ...WAVE2 })}>
          {t("adminx.preset.wave2")}
        </button>
      </div>
      {f.wave2 && <p className="m-meta">{t("adminx.preset.wave2.note")}</p>}
      <form className="m-stack" onSubmit={(e) => void issue(e)}>
        <fieldset className="a-fieldset">
          <legend className="field__label">{t("grant.kind")}</legend>
          <div className="m-segmented" role="radiogroup">
            {KINDS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={f.kind === k} onClick={() => set("kind", k)}>
                {t(`grant.kind.${k}`)}
              </button>
            ))}
          </div>
          <p className="m-meta">{t(`grant.kind.${f.kind}.hint`)}</p>
        </fieldset>

        <div className="a-grantform">
          {f.kind !== "credits" && (
            <>
              <label className="field">
                <span className="field__label">{t("grant.region")}</span>
                <select className="input" value={f.region} onChange={(e) => set("region", e.target.value as GrantRegion)}>
                  <option value="std">{t("grant.region.std")}</option>
                  <option value="ru_by">{t("grant.region.ru_by")}</option>
                </select>
              </label>
              <label className="field">
                <span className="field__label">{t("admin.keys.plan")}</span>
                <select className="input" value={f.plan} onChange={(e) => set("plan", e.target.value as PaidPlanId)}>
                  {PAID_PLAN_IDS.map((p) => (
                    <option key={p} value={p}>
                      {t(`plan.${p}`)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="field">
                <label className="field__label" htmlFor="g-accessDays">
                  {t("grant.days")}
                </label>
                {num("accessDays", 1, 365)}
              </div>
            </>
          )}
          {f.kind !== "licence" && (
            <>
              <div className="field">
                <label className="field__label" htmlFor="g-credits">
                  {t("grant.credits")}
                </label>
                {f.region === "ru_by" ? <p className="m-meta">{t("grant.credits.ruby")}</p> : num("credits", 0, 2000)}
              </div>
              {f.region !== "ru_by" && f.credits > 0 && (
                <div className="field">
                  <label className="field__label" htmlFor="g-creditsTtlDays">
                    {t("grant.creditsTtl")}
                  </label>
                  {num("creditsTtlDays", 1, 365)}
                </div>
              )}
            </>
          )}
          <div className="field">
            <label className="field__label" htmlFor="g-count">
              {t("admin.keys.count")}
            </label>
            {num("count", 1, 50)}
          </div>
          {f.kind !== "beta" && (
            <div className="field">
              <label className="field__label" htmlFor="g-maxRedemptions">
                {t("grant.activations")}
              </label>
              {num("maxRedemptions", 1, 100)}
            </div>
          )}
          <div className="field">
            <label className="field__label" htmlFor="g-redeemWithinDays">
              {t("grant.redeemWithin")}
            </label>
            {num("redeemWithinDays", 1, 90)}
          </div>
          <label className="field a-span-2">
            <span className="field__label">{t("console.batches.series")}</span>
            <input className="input" required maxLength={80} value={f.series} onChange={(e) => set("series", e.target.value)} />
          </label>
          <label className="field">
            <span className="field__label">{t("console.batches.purpose")}</span>
            <select className="input" value={f.purpose} onChange={(e) => set("purpose", e.target.value as GrantPurpose)}>
              {PURPOSES.map((p) => (
                <option key={p} value={p}>
                  {t(`console.purpose.${p}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="field a-span-2">
            <span className="field__label">{t("grant.note")}</span>
            <input className="input" maxLength={200} value={f.note} onChange={(e) => set("note", e.target.value)} />
          </label>
        </div>

        <label className="a-check">
          <input type="checkbox" checked={f.anonymous} onChange={(e) => set("anonymous", e.target.checked)} />
          <span>{t("grant.anonymous")}</span>
        </label>

        <div className="field">
          <label className="field__label" htmlFor="g-recipients">
            {t("grant.recipients")}
          </label>
          <textarea id="g-recipients" className="input a-textarea" rows={4} value={f.recipients} placeholder={t("grant.recipients.placeholder")} onChange={(e) => set("recipients", e.target.value)} />
          <p className="m-meta">{t(f.region === "ru_by" ? "grant.recipients.ruby" : "grant.recipients.hint")}</p>
          {contacts && contacts.length > 0 && (
            <div className="a-contacts">
              <span className="m-meta">{t("grant.contacts")}</span>
              {contacts.slice(0, 30).map((c) => (
                <button
                  key={c.tgId}
                  type="button"
                  className="btn btn--ghost btn--s"
                  onClick={() => set("recipients", `${f.recipients.trim() ? `${f.recipients.trim()}\n` : ""}${c.tgId} ${c.username ? `@${c.username}` : ""}`.trim())}
                >
                  {c.username ? `@${c.username}` : c.tgId}
                </button>
              ))}
            </div>
          )}
        </div>
        {withTg > 0 && (
          <label className="a-check">
            <input type="checkbox" checked={f.deliverTelegram} onChange={(e) => set("deliverTelegram", e.target.checked)} />
            <span>{t("grant.deliver", { n: withTg })}</span>
          </label>
        )}
        {(preview?.needsReason.length ?? 0) > 0 || f.overrideReason ? (
          <label className="field">
            <span className="field__label">{t("grant.reason")}</span>
            <input className="input" maxLength={300} value={f.overrideReason} onChange={(e) => set("overrideReason", e.target.value)} />
          </label>
        ) : null}

        {preview && (
          <div className="m-stack-s" aria-live="polite">
            <p>
              {t("grant.preview.summary", {
                cost: fmt.money(preview.costCents, "USD"),
                date: fmt.date(preview.redeemBy),
                activations: fmt.number(preview.reserve.activations),
                credits: fmt.number(preview.reserve.credits),
                days: fmt.number(preview.reserve.days),
              })}
            </p>
            <div className="m-table-wrap">
              <table className="m-table">
                <thead>
                  <tr>
                    <th scope="col">{t("limits.col.cap")}</th>
                    <th scope="col" className="num">
                      {t("limits.col.used")}
                    </th>
                    <th scope="col" className="num">
                      {t("limits.col.adding")}
                    </th>
                    <th scope="col" className="num">
                      {t("limits.col.limit")}
                    </th>
                    <th scope="col">{t("admin.col.status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.caps.map((c) => (
                    <tr key={c.name}>
                      <td>{tDynamic(`limit.${c.name}`, "limit.codes_day")}</td>
                      <td className="num">{fmt.number(c.used)}</td>
                      <td className="num">+{fmt.number(c.adding)}</td>
                      <td className="num">{fmt.number(c.limit)}</td>
                      <td>
                        <span className={`pill ${c.ok ? "pill--ok" : c.hard ? "pill--danger" : "pill--warn"}`}>{c.ok ? t("limits.ok") : c.hard ? t("limits.over") : t("limits.reason")}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!preview.ok && <Notice tone="warn">{preview.needsReason.length && preview.caps.every((c) => !c.hard || c.ok) ? t("grant.preview.needsReason") : t("grant.preview.blocked")}</Notice>}
          </div>
        )}
        <ErrorNote error={error} />
        <div className="m-actions">
          <button type="button" className="btn btn--secondary btn--m" onClick={() => void check()}>
            {t("grant.check")}
          </button>
          <button type="submit" className="btn btn--primary btn--m" disabled={busy} aria-busy={busy}>
            {t("grant.issue")}
          </button>
        </div>
        <p className="m-meta">{t("grant.passkeyNote")}</p>
      </form>
      <PasskeySheet
        created={op}
        onClose={() => setOp(null)}
        onDone={(r: AdminOpResult) => {
          setOp(null);
          setPreview(null);
          if (r.codes && r.batch) onIssued({ codes: r.codes, batch: r.batch });
        }}
      />
    </Card>
  );
}

function IssuedCodes({ codes, batch, onHide }: { codes: IssuedCode[]; batch: AdminBatchRow; onHide: () => void }) {
  const { t, fmt } = useI18n();
  const text = codes.map((c) => (c.label ? `${c.code}  ${c.label}` : c.code)).join("\n");
  return (
    <Card title={t("grant.codes.title", { id: batch.id, series: batch.series })}>
      <Notice tone="warn">{t("grant.codes.once")}</Notice>
      <pre className="a-keys">{text}</pre>
      {codes.some((c) => c.delivered !== null) && (
        <p className="m-meta">
          {t("grant.codes.delivered", { sent: codes.filter((c) => c.delivered === true).length, total: codes.filter((c) => c.delivered !== null).length })}
        </p>
      )}
      <div className="m-actions">
        <CopyButton text={codes.map((c) => c.code).join("\n")} className="btn btn--secondary btn--m" />
        <button type="button" className="btn btn--secondary btn--m" onClick={() => downloadCsv(`gargona-batch-${batch.id}.csv`, csvOf(codes, batch.redeemBy))}>
          {t("grant.codes.csv")}
        </button>
        <button type="button" className="btn btn--ghost btn--m" onClick={onHide}>
          {t("grant.codes.hide")}
        </button>
      </div>
      <p className="m-meta">{t("grant.codes.csvNote", { date: fmt.date(batch.redeemBy) })}</p>
    </Card>
  );
}

export function BatchStatusPill({ status }: { status: AdminBatchRow["status"] }) {
  const { t } = useI18n();
  const tone = status === "active" ? "pill--ok" : status === "pending_approval" ? "pill--warn" : status === "revoked" ? "pill--danger" : "";
  return <span className={`pill ${tone}`}>{t(`console.batch.status.${status}`)}</span>;
}

type BatchAction = { batch: AdminBatchRow; action: "revoke" | "pause" | "resume" };

function Batches({ onCodes }: { onCodes: (r: { codes: IssuedCode[]; batch: AdminBatchRow }) => void }) {
  const { t, fmt, tDynamic } = useI18n();
  const [rows, setRows] = useState<AdminBatchRow[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [acting, setActing] = useState<BatchAction | null>(null);
  const [op, setOp] = useState<AdminOpCreated | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const reload = useCallback(() => api<AdminBatchRow[]>("/api/admin/grants").then(setRows, setError), []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const start = async (path: string, json?: unknown) => {
    setError(null);
    try {
      setOp(await api<AdminOpCreated>(path, { json: json ?? {} }));
    } catch (err) {
      setError(err);
    }
  };

  const what = (b: AdminBatchRow) =>
    b.kind === "credits"
      ? t("grant.what.credits", { credits: fmt.number(b.credits), ttl: b.creditsTtlDays ?? 90 })
      : `${b.plan ? t(`plan.${b.plan}`) : ""} · ${t("grant.what.days", { days: b.days })}${b.credits ? ` + ${t("grant.what.credits", { credits: fmt.number(b.credits), ttl: b.creditsTtlDays ?? 90 })}` : ""}`;

  return (
    <Card
      title={t("console.batches")}
      aside={
        <button type="button" className="btn btn--ghost btn--m" onClick={() => void reload()}>
          <IconRefresh size={14} />
          {t("console.refresh")}
        </button>
      }
    >
      <p className="m-meta">{t("grant.batches.lead")}</p>
      {!rows && !error && <Slit label={t("common.loading")} />}
      {rows && rows.length === 0 && <p className="m-muted">{t("console.empty")}</p>}
      {rows && rows.length > 0 && (
        <div className="m-table-wrap">
          <table className="m-table">
            <thead>
              <tr>
                <th scope="col">№</th>
                <th scope="col">{t("console.batches.series")}</th>
                <th scope="col">{t("grant.col.what")}</th>
                <th scope="col" className="num">
                  {t("console.batches.codes")}
                </th>
                <th scope="col">{t("console.batches.deadline")}</th>
                <th scope="col" className="num">
                  {t("grant.col.cost")}
                </th>
                <th scope="col">{t("admin.col.status")}</th>
                <th scope="col">
                  <span className="sr-only">{t("grant.col.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id}>
                  <td className="num">{b.id}</td>
                  <td>
                    <button type="button" className="a-linkbtn" aria-expanded={open === b.id} onClick={() => setOpen(open === b.id ? null : b.id)}>
                      {b.series}
                    </button>
                    <span className="m-meta">
                      {" "}
                      · {tDynamic(`console.purpose.${b.purpose}`, "console.purpose.other")}
                      {b.region === "ru_by" ? ` · ${t("grant.region.ru_by.short")}` : ""}
                      {!b.identityRequired ? ` · ${t("grant.anon.short")}` : ""}
                      {b.createdBy === "cli" ? ` · ${t("grant.cli.short")}` : ""}
                    </span>
                  </td>
                  <td>{what(b)}</td>
                  <td className="num">
                    {b.redeemed}/{b.count * b.maxRedemptions}
                  </td>
                  <td className="num">{fmt.dateShort(b.redeemBy)}</td>
                  <td className="num">{fmt.money(b.costCents, "USD")}</td>
                  <td className="a-nowrap">
                    <BatchStatusPill status={b.status} />
                  </td>
                  <td>
                    <div className="a-row-actions">
                      {b.status === "pending_approval" && (
                        <button type="button" className="btn btn--primary btn--s" onClick={() => void start(`/api/admin/grants/${b.id}/approve`)}>
                          {t("console.batches.approve")}
                        </button>
                      )}
                      {b.status === "active" && (
                        <button type="button" className="btn btn--ghost btn--s" onClick={() => setActing({ batch: b, action: "pause" })}>
                          {t("grant.pause")}
                        </button>
                      )}
                      {b.status === "paused" && (
                        <button type="button" className="btn btn--ghost btn--s" onClick={() => setActing({ batch: b, action: "resume" })}>
                          {t("grant.resume")}
                        </button>
                      )}
                      {(b.status === "pending_approval" || b.status === "active" || b.status === "paused") && (
                        <button type="button" className="btn btn--danger btn--s" onClick={() => setActing({ batch: b, action: "revoke" })}>
                          {b.status === "pending_approval" ? t("console.batches.reject") : t("grant.revokeUnused")}
                        </button>
                      )}
                      {b.redeemed > 0 && b.status !== "pending_approval" && (
                        <button type="button" className="btn btn--danger btn--s" onClick={() => void start(`/api/admin/grants/${b.id}/revoke`, { mode: "end_access", reason: null })}>
                          {t("grant.endAccess")}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open != null && <BatchCodes id={open} onChanged={() => void reload()} />}
      <ErrorNote error={error} />
      <ConfirmSheet
        open={acting != null}
        title={acting ? t(`grant.confirm.${acting.action}`, { series: acting.batch.series }) : ""}
        body={acting ? t(`grant.confirm.${acting.action}.body`) : ""}
        confirmLabel={acting ? (acting.action === "revoke" ? (acting.batch.status === "pending_approval" ? t("console.batches.reject") : t("grant.revokeUnused")) : t(`grant.${acting.action}`)) : ""}
        danger={acting?.action === "revoke"}
        onClose={() => setActing(null)}
        onConfirm={async () => {
          if (!acting) return;
          const path = `/api/admin/grants/${acting.batch.id}/${acting.action}`;
          setOp(await api<AdminOpCreated>(path, { json: acting.action === "revoke" ? { mode: "unredeemed" } : {} }));
        }}
      />
      <PasskeySheet
        created={op}
        onClose={() => setOp(null)}
        onDone={(r) => {
          setOp(null);
          void reload();
          if (r.codes && r.codes.length && r.batch) onCodes({ codes: r.codes, batch: r.batch });
        }}
      />
    </Card>
  );
}

function BatchCodes({ id, onChanged }: { id: number; onChanged: () => void }) {
  const { t, fmt } = useI18n();
  const [data, setData] = useState<AdminBatchDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [op, setOp] = useState<AdminOpCreated | null>(null);
  const [acting, setActing] = useState<{ code: AdminKeyRow; action: "revoke" | "rebind" } | null>(null);
  const reload = useCallback(() => api<AdminBatchDetail>(`/api/admin/grants/${id}`).then(setData, setError), [id]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return (
    <div className="m-stack-s a-batchcodes">
      <h3 className="a-subtitle">{data ? t("grant.codesOf", { id, series: data.batch.series }) : t("common.loading")}</h3>
      {data && data.codes.length === 0 && <p className="m-muted">{t("grant.noCodesYet")}</p>}
      {data && data.codes.length > 0 && <CodesTable codes={data.codes} onRevoke={(code) => setActing({ code, action: "revoke" })} onEnd={(code) => void api<AdminOpCreated>(`/api/admin/codes/${code.id}/revoke`, { json: { mode: "end_access", reason: null } }).then(setOp, setError)} onRebind={(code) => setActing({ code, action: "rebind" })} fmtDate={fmt.dateShort} />}
      <ErrorNote error={error} />
      <ConfirmSheet
        open={acting != null}
        title={acting ? t(acting.action === "revoke" ? "console.keys.revokeTitle" : "grant.rebindTitle", { key: acting.code.masked }) : ""}
        body={acting ? t(acting.action === "revoke" ? "console.keys.revokeBody" : "grant.rebindBody") : ""}
        confirmLabel={acting?.action === "rebind" ? t("grant.rebind") : t("admin.keys.revoke")}
        danger={acting?.action === "revoke"}
        onClose={() => setActing(null)}
        onConfirm={async () => {
          if (!acting) return;
          const path = `/api/admin/codes/${acting.code.id}/${acting.action}`;
          setOp(await api<AdminOpCreated>(path, { json: acting.action === "revoke" ? { mode: "unredeemed" } : {} }));
        }}
      />
      <PasskeySheet
        created={op}
        onClose={() => setOp(null)}
        onDone={() => {
          setOp(null);
          void reload();
          onChanged();
        }}
      />
    </div>
  );
}

export function CodesTable({
  codes,
  onRevoke,
  onEnd,
  onRebind,
  fmtDate,
}: {
  codes: AdminKeyRow[];
  onRevoke: (c: AdminKeyRow) => void;
  onEnd: (c: AdminKeyRow) => void;
  onRebind: (c: AdminKeyRow) => void;
  fmtDate: (d: string) => string;
}) {
  const { t } = useI18n();
  return (
    <div className="m-table-wrap">
      <table className="m-table">
        <thead>
          <tr>
            <th scope="col">{t("admin.col.key")}</th>
            <th scope="col">{t("grant.col.recipient")}</th>
            <th scope="col" className="num">
              {t("grant.col.redemptions")}
            </th>
            <th scope="col">{t("admin.col.created")}</th>
            <th scope="col">{t("admin.col.status")}</th>
            <th scope="col">
              <span className="sr-only">{t("grant.col.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {codes.map((k) => (
            <tr key={k.id}>
              <td className="m-mono">{k.masked}</td>
              <td>
                {k.recipientLabel ?? "—"}
                {k.hasRecipient ? <span className="m-meta"> · {t("grant.bound")}</span> : null}
              </td>
              <td className="num">{k.redemptions}</td>
              <td className="num">{fmtDate(k.createdAt)}</td>
              <td>
                {k.revokedAt ? (
                  <span className="pill pill--danger">{k.revokeMode === "end_access" ? t("grant.status.ended") : t("console.status.revoked")}</span>
                ) : k.redemptions > 0 ? (
                  <span className="pill pill--ok">
                    {t("console.status.used")}
                    {k.redeemedBy ? ` · № ${k.redeemedBy}` : ""}
                  </span>
                ) : k.batchStatus && k.batchStatus !== "active" ? (
                  <BatchStatusPill status={k.batchStatus} />
                ) : (
                  <span className="pill">{t("console.status.free")}</span>
                )}
              </td>
              <td>
                <div className="a-row-actions">
                  {!k.revokedAt && (
                    <button type="button" className="btn btn--ghost btn--s" onClick={() => onRevoke(k)}>
                      {t("admin.keys.revoke")}
                    </button>
                  )}
                  {k.redemptions > 0 && k.revokeMode !== "end_access" && (
                    <button type="button" className="btn btn--danger btn--s" onClick={() => onEnd(k)}>
                      {t("grant.endAccess")}
                    </button>
                  )}
                  {k.redemptions > 0 && !k.hasRecipient && !k.revokedAt && (
                    <button type="button" className="btn btn--ghost btn--s" onClick={() => onRebind(k)}>
                      {t("grant.rebind")}
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

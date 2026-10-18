/**
 * «Ключи владельца» (Obsidian «24 Кабинет» §4.10): the owner's passkeys, recovery codes, «support» helpers and
 * admin sessions. Every change is an operation an existing passkey signs (the first setup runs from the server
 * link: Session.tsx). A second bootstrap revokes every key and code and puts the admin into quarantine for 72 hours.
 */
import { useCallback, useEffect, useState } from "react";
import { ErrorNote, Notice, Slit } from "../../components/Feedback.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import { createPasskey, isPasskeyCancel, passkeysSupported } from "../../lib/webauthn.ts";
import type { AdminOpCreated, AdminOpResult, AdminOwnerView, AdminStaffRow, PasskeyCreationOptions } from "../../shared/api-types.ts";
import { Card } from "../app/parts.tsx";
import { PasskeySheet } from "./PasskeySheet.tsx";
import { RecoveryCodes } from "./Session.tsx";
import "./admin.css";

export function OwnerKeys({ onChange }: { onChange?: (v: AdminOwnerView) => void }) {
  const { t, fmt } = useI18n();
  const [view, setView] = useState<AdminOwnerView | null>(null);
  const [staff, setStaff] = useState<AdminStaffRow[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [label, setLabel] = useState("");
  const [helperId, setHelperId] = useState("");
  const [busy, setBusy] = useState(false);
  const [op, setOp] = useState<AdminOpCreated | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const reload = useCallback(() => {
    api<AdminOwnerView>("/api/admin/owner").then((v) => {
      setView(v);
      onChange?.(v);
      if (v.isOwner) api<AdminStaffRow[]>("/api/admin/staff").then(setStaff, () => undefined);
    }, setError);
  }, [onChange]);
  useEffect(() => {
    reload();
  }, [reload]);

  const start = async (path: string, json?: unknown, method?: "DELETE") => {
    setError(null);
    setInfo(null);
    try {
      setOp(await api<AdminOpCreated>(path, method ? { method } : { json: json ?? {} }));
    } catch (err) {
      setError(err);
    }
  };

  const register = async (opId: number, options: PasskeyCreationOptions) => {
    setBusy(true);
    try {
      const credential = await createPasskey(options);
      await api<AdminOwnerView>("/api/admin/passkeys/register", { json: { opId, credential, label: label || null } });
      setLabel("");
      reload();
    } catch (err) {
      if (!isPasskeyCancel(err)) setError(err);
    } finally {
      setBusy(false);
    }
  };

  const afterOp = (r: AdminOpResult) => {
    setOp(null);
    if (r.creation) void register(r.op.id, r.creation);
    if (r.recoveryCodes) setCodes(r.recoveryCodes);
    if (r.inviteUrl) setInviteUrl(r.inviteUrl);
    if (r.op.kind === "sessions.revoke") setInfo(t("adminx.sessions.done", { n: r.count ?? 0 }));
    reload();
  };

  if (!view && !error) return <Slit label={t("common.loading")} />;
  return (
    <div className="m-stack">
      {view?.quarantineUntil && <Notice tone="warn">{t("owner.quarantine", { date: fmt.dateTime(view.quarantineUntil) })}</Notice>}
      {view?.lockedUntil && <Notice tone="danger">{t("owner.locked", { time: fmt.time(view.lockedUntil) })}</Notice>}
      {!passkeysSupported() && <Notice tone="warn">{t("owner.sheet.unsupported")}</Notice>}
      {codes && <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />}

      {view && (
        <Card title={t("owner.keys.title")}>
          <p className="m-muted">{view.isOwner ? t("owner.keys.lead") : view.ownerExists ? t("owner.keys.notYou") : t("owner.keys.none")}</p>
          {view.passkeys.length > 0 && (
            <ul className="a-passkeys">
              {view.passkeys.map((p) => (
                <li key={p.id}>
                  <div>
                    <strong>{p.label ?? `#${p.id}`}</strong>
                    <span className="m-meta">
                      {" "}
                      · {p.backedUp ? t("owner.synced") : t("owner.deviceBound")} · {t("owner.added", { date: fmt.dateShort(p.createdAt) })}
                      {p.lastUsedAt ? ` · ${t("owner.used", { date: fmt.dateShort(p.lastUsedAt) })}` : ""}
                    </span>
                  </div>
                  {view.passkeys.length > 1 && (
                    <button type="button" className="btn btn--ghost btn--s" onClick={() => void start(`/api/admin/passkeys/${p.id}`, undefined, "DELETE")}>
                      {t("owner.remove")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {view.isOwner && (
            <div className="m-inline-form__row">
              <input className="input" maxLength={40} value={label} placeholder={t("owner.label.spare")} aria-label={t("owner.label")} onChange={(e) => setLabel(e.target.value)} />
              <button type="button" className="btn btn--secondary btn--xl" disabled={busy} onClick={() => void start("/api/admin/passkeys", { label: label || null })}>
                {t("owner.add")}
              </button>
            </div>
          )}
          <p className="m-meta">{t("owner.keys.footer", { rp: view.rp.id })}</p>
        </Card>
      )}

      {view?.isOwner && (
        <Card title={t("adminx.codes.manage")}>
          <p className="m-muted">{t("adminx.codes.left", { n: view.recoveryCodesLeft })}</p>
          <button type="button" className="btn btn--ghost btn--m" onClick={() => void start("/api/admin/recovery-codes")}>
            {t("adminx.codes.regenerate")}
          </button>
        </Card>
      )}

      {view?.isOwner && staff && (
        <Card title={t("adminx.staff.title")}>
          <p className="m-muted">{t("adminx.staff.lead")}</p>
          <ul className="a-passkeys">
            {staff.map((s) => (
              <li key={s.userId}>
                <div>
                  <strong>{s.displayName || `#${s.userId}`}</strong>
                  <span className="m-meta">
                    {" "}
                    · {t(s.role === "owner" ? "adminx.role.owner" : "adminx.role.support")} · {t("adminx.staff.keys", { n: s.passkeys })}
                  </span>
                </div>
                {s.role === "support" && (
                  <button type="button" className="btn btn--ghost btn--s" onClick={() => void start(`/api/admin/staff/${s.userId}`, undefined, "DELETE")}>
                    {t("adminx.staff.revoke")}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="m-inline-form__row">
            <input className="input m-mono" inputMode="numeric" value={helperId} placeholder={t("adminx.staff.userId")} aria-label={t("adminx.staff.userId")} onChange={(e) => setHelperId(e.target.value.replace(/\D/g, ""))} />
            <button type="button" className="btn btn--secondary btn--xl" disabled={!helperId} onClick={() => void start("/api/admin/staff/support", { userId: Number(helperId) })}>
              {t("adminx.staff.invite")}
            </button>
          </div>
          {inviteUrl && (
            <Notice tone="ok">
              {t("adminx.staff.inviteReady")} <span className="m-mono a-wrap">{inviteUrl}</span>
            </Notice>
          )}
          <div className="m-actions">
            <button type="button" className="btn btn--ghost btn--m" onClick={() => void start("/api/admin/sessions/revoke")}>
              {t("adminx.sessions.revoke")}
            </button>
          </div>
          {info && <Notice tone="ok">{info}</Notice>}
        </Card>
      )}
      <ErrorNote error={error} />
      <PasskeySheet created={op} onClose={() => setOp(null)} onDone={afterOp} />
    </div>
  );
}

/**
 * «Ключи владельца» (Obsidian «24 Кабинет» §4.10): the owner's passkeys. The first setup comes from the server
 * (`npm run owner:bootstrap` prints /admin#bootstrap=…, one browser session, 10 minutes): register the main
 * passkey (phone) and a spare hardware key. Later keys are added and removed by operations that an existing
 * passkey signs. A second bootstrap revokes every key and puts the admin into quarantine for 72 hours.
 */
import { useCallback, useEffect, useState } from "react";
import { ErrorNote, Notice, Slit } from "../../components/Feedback.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import { createPasskey, isPasskeyCancel, passkeysSupported } from "../../lib/webauthn.ts";
import type { AdminOpCreated, AdminOpResult, AdminOwnerView, PasskeyCreationOptions } from "../../shared/api-types.ts";
import { Card } from "../app/parts.tsx";
import { PasskeySheet } from "./PasskeySheet.tsx";
import "./admin.css";

let bootstrapTokenRead: string | null | undefined;

/**
 * The bootstrap token from the URL fragment (never sent to the server by the browser). Read once and kept in
 * memory: the fragment is stripped from the address bar at once, so it does not stay in the history, in a
 * bookmark or in a shared screenshot of the address bar.
 */
export function bootstrapToken(): string | null {
  if (typeof window === "undefined") return null;
  if (bootstrapTokenRead === undefined) {
    const m = /(?:^#|&)bootstrap=([A-Za-z0-9_-]{20,100})/.exec(window.location.hash);
    bootstrapTokenRead = m ? m[1] : null;
    if (m) {
      try {
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      } catch {
        /* the token still works from memory */
      }
    }
  }
  return bootstrapTokenRead;
}

export function OwnerKeys({ onChange }: { onChange?: (v: AdminOwnerView) => void }) {
  const { t, tp, fmt } = useI18n();
  const [view, setView] = useState<AdminOwnerView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [op, setOp] = useState<AdminOpCreated | null>(null);
  const [token] = useState(bootstrapToken);
  const [registered, setRegistered] = useState(0);

  const reload = useCallback(
    () =>
      api<AdminOwnerView>("/api/admin/owner").then((v) => {
        setView(v);
        onChange?.(v);
      }, setError),
    [onChange],
  );
  useEffect(() => {
    void reload();
  }, [reload]);

  const register = async (options: PasskeyCreationOptions, done: (credential: unknown) => Promise<AdminOwnerView>) => {
    setBusy(true);
    setError(null);
    setCancelled(false);
    try {
      const credential = await createPasskey(options);
      const v = await done(credential);
      setView(v);
      onChange?.(v);
      setLabel("");
      setRegistered((n) => n + 1);
    } catch (err) {
      if (isPasskeyCancel(err)) setCancelled(true);
      else setError(err);
    } finally {
      setBusy(false);
    }
  };

  const bootstrap = async () => {
    if (!token) return;
    try {
      const options = await api<PasskeyCreationOptions>("/api/admin/owner/bootstrap/options", { json: { token } });
      await register(options, (credential) => api<AdminOwnerView>("/api/admin/owner/bootstrap/register", { json: { token, credential, label: label || null } }));
    } catch (err) {
      setError(err);
    }
  };

  const startAdd = async () => {
    setError(null);
    try {
      setOp(await api<AdminOpCreated>("/api/admin/passkeys", { json: { label: label || null } }));
    } catch (err) {
      setError(err);
    }
  };

  const afterOp = (r: AdminOpResult) => {
    setOp(null);
    if (r.creation) {
      const opId = r.op.id;
      void register(r.creation, (credential) => api<AdminOwnerView>("/api/admin/passkeys/register", { json: { opId, credential, label: label || null } }));
    } else void reload();
  };

  if (!view && !error) return <Slit label={t("common.loading")} />;
  return (
    <div className="m-stack">
      {view?.quarantineUntil && <Notice tone="warn">{t("owner.quarantine", { date: fmt.dateTime(view.quarantineUntil) })}</Notice>}
      {view?.lockedUntil && <Notice tone="danger">{t("owner.locked", { time: fmt.time(view.lockedUntil) })}</Notice>}
      {!passkeysSupported() && <Notice tone="warn">{t("owner.sheet.unsupported")}</Notice>}

      {token && (
        <Card title={t("owner.bootstrap.title")}>
          <p className="m-muted">{t("owner.bootstrap.lead")}</p>
          <label className="field">
            <span className="field__label">{t("owner.label")}</span>
            <input className="input" maxLength={40} value={label} placeholder={registered ? t("owner.label.spare") : t("owner.label.main")} onChange={(e) => setLabel(e.target.value)} />
          </label>
          {registered > 0 && <Notice tone="ok">{tp("owner.bootstrap.done", registered)}</Notice>}
          {cancelled && <Notice tone="info">{t("owner.sheet.cancelled")}</Notice>}
          <div className="m-actions">
            <button type="button" className="btn btn--primary btn--m" disabled={busy || registered >= (view?.quarantineUntil ? 1 : 3)} aria-busy={busy} onClick={() => void bootstrap()}>
              {registered ? t("owner.bootstrap.again") : t("owner.bootstrap.go")}
            </button>
          </div>
        </Card>
      )}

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
                    <button type="button" className="btn btn--ghost btn--s" onClick={() => void api<AdminOpCreated>(`/api/admin/passkeys/${p.id}`, { method: "DELETE" }).then(setOp, setError)}>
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
              <button type="button" className="btn btn--secondary btn--xl" disabled={busy} onClick={() => void startAdd()}>
                {t("owner.add")}
              </button>
            </div>
          )}
          <p className="m-meta">{t("owner.keys.footer", { rp: view.rp.id })}</p>
        </Card>
      )}
      <ErrorNote error={error} />
      <PasskeySheet created={op} onClose={() => setOp(null)} onDone={afterOp} />
    </div>
  );
}

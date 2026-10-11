/**
 * /app/devices — linked computers (limit, last seen, unlink with confirmation) and how to link a new
 * one: the code from the app goes to /activate; the personal key works without a code.
 */
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { IconArrowRight } from "../../components/member/icons.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { useConfig } from "../../lib/config.tsx";
import { useSession } from "../../lib/session.tsx";
import { formatUserCode, normalizeUserCode } from "../../shared/codes.ts";
import { Card, DevicesCard } from "./parts.tsx";

export default function Devices() {
  const { t, tp } = useI18n();
  const { me, refresh } = useSession();
  const config = useConfig();
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  if (!me) return null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const c = normalizeUserCode(code);
    if (c) navigate(`/activate?code=${c}`);
  };

  return (
    <div className="m-stack">
      <p className="m-lead">
        {t("member.devicesPage.lead", { count: tp("plural.devices", me.devices.limit) })}{" "}
        {t("member.devicesPage.offline", { days: tp("plural.days", config?.licenceOfflineDays ?? 7) })}
      </p>
      <div className="m-grid m-grid--top">
        <DevicesCard me={me} detailed className="m-span-7" onChanged={() => void refresh()} />
        <Card title={t("member.link.title")} className="m-span-5">
          <ol className="m-steps">
            <li>{t("member.link.step1")}</li>
            <li>{t("member.link.step2")}</li>
            <li>{t("member.link.step3")}</li>
          </ol>
          <form className="m-code-form" onSubmit={submit}>
            <label className="field__label" htmlFor="link-code">
              {t("activate.codeLabel")}
            </label>
            <div className="m-inline-form__row">
              <input
                id="link-code"
                className="input input--code"
                value={code}
                onChange={(e) => setCode(formatUserCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 7)))}
                placeholder="K7Q-2MX"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
              />
              <button type="submit" className="btn btn--secondary btn--xl" disabled={!normalizeUserCode(code)}>
                {t("member.link.continue")}
              </button>
            </div>
          </form>
          <p className="m-meta">{t("member.link.orKey")}</p>
          <Link className="m-link" to="/app#key">
            {t("app.key.title")}
            <IconArrowRight size={14} />
          </Link>
        </Card>
      </div>
    </div>
  );
}

// The passport of a medium in the media panel (E2.2 UI; note 26 §8.5, note 17 §9.5): where the file comes
// from, the licence it was made under, and the creator's own statements — «Моя съёмка» and a licence
// correction. «Моя съёмка» goes through stream 3's media.markOwn (src/engine/provenance.ts): only the
// creator makes it, never on a composition (canMarkOwn), and taking it back restores the origin it
// replaced (a generation stays "generated" for the judge's checks, note 17 §4.3). media.setPassport
// carries only the licence fields. Facts the engine recorded (who, when, the content id, the address a
// file came from) are shown, not edited.
import { useEffect, useState } from "react";
import type { GenPassport, MediaOrigin, PassportLicense } from "../../shared/types";
import { Button, Dialog, Field, Select, Switch, TextField } from "../../renderer-next";
import { rpc, toast, useStore } from "../store";
import { pm } from "../ws/passport.messages";

type Commercial = "yes" | "no" | "unknown";

const ORIGINS: MediaOrigin[] = ["live", "generated", "tts", "imported", "motion", "derived"];

/** Open the passport of a medium (the media panel's menu; tests). */
export const PASSPORT_EVENT = "gargona:passport-open";
export function openPassport(mediaId: string) {
  window.dispatchEvent(new CustomEvent(PASSPORT_EVENT, { detail: { mediaId } }));
}

function commercialOf(l?: PassportLicense): Commercial {
  return l?.commercial === true ? "yes" : l?.commercial === false ? "no" : "unknown";
}

/** Mounted once in the media panel: listens for openPassport(). */
export function PassportHost() {
  const [mediaId, setMediaId] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setMediaId((e as CustomEvent<{ mediaId: string }>).detail?.mediaId ?? null);
    window.addEventListener(PASSPORT_EVENT, on);
    return () => window.removeEventListener(PASSPORT_EVENT, on);
  }, []);
  return mediaId ? <PassportDialog mediaId={mediaId} onClose={() => setMediaId(null)} /> : null;
}

/** What media.passport says about «Моя съёмка» for one medium (the engine's view, stream 3). */
interface OwnView {
  own: boolean;
  canMarkOwn: boolean;
}

export default function PassportDialog({ mediaId, onClose }: { mediaId: string; onClose: () => void }) {
  const t = pm.useT();
  const media = useStore((s) => s.project?.media.find((m) => m.id === mediaId));
  const gen: GenPassport | undefined = media?.gen;
  const [own, setOwn] = useState(gen?.origin === "live");
  // the engine decides whether the mark is possible (a composition is never «my shooting»); until it
  // answers, a composition is known to be refused and anything else is offered
  const [view, setView] = useState<OwnView | null>(null);
  useEffect(() => {
    let live = true;
    void rpc<OwnView>("media.passport", { mediaId }, { silent: true }).then((v) => {
      if (live && v && typeof v.canMarkOwn === "boolean") setView({ own: !!v.own, canMarkOwn: v.canMarkOwn });
    });
    return () => {
      live = false;
    };
  }, [mediaId]);
  const [commercial, setCommercial] = useState<Commercial>(commercialOf(gen?.license));
  const [name, setName] = useState(gen?.license?.name || gen?.license?.id || "");
  const [attribution, setAttribution] = useState(gen?.license?.attribution || "");
  const [busy, setBusy] = useState(false);
  if (!media) return null;
  const origin = gen?.origin ?? (media.kind === "motion" ? "motion" : "imported");
  const canMarkOwn = view ? view.canMarkOwn : media.kind !== "motion";
  const dirty = (canMarkOwn && own !== (origin === "live")) || commercial !== commercialOf(gen?.license) || name !== (gen?.license?.name || gen?.license?.id || "") || attribution !== (gen?.license?.attribution || "");

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // «Моя съёмка» on or off: the engine's own command (the origin it replaces comes back when taken back)
      if (canMarkOwn && own !== (origin === "live")) {
        const r = await rpc<{ changed: string[]; skipped: string[] }>("media.markOwn", { mediaId, own });
        if (!r) return;
        if (r.skipped?.includes(mediaId)) {
          toast(t("own.refused"), "error");
          setOwn(origin === "live");
          return;
        }
      }
      const patch: Record<string, unknown> = {};
      const lic: PassportLicense = { ...(gen?.license || {}) };
      if (commercial === "yes") lic.commercial = true;
      else if (commercial === "no") lic.commercial = false;
      else delete lic.commercial;
      if (name.trim()) lic.name = name.trim();
      else delete lic.name;
      if (attribution.trim()) lic.attribution = attribution.trim();
      else delete lic.attribution;
      if (JSON.stringify(lic) !== JSON.stringify(gen?.license || {})) patch.license = lic;
      if (Object.keys(patch).length) {
        const r = await rpc("media.setPassport", { mediaId, gen: patch });
        if (!r) return;
      }
      toast(t("saved"));
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const facts: [string, string][] = [];
  const add = (k: string, v: unknown) => {
    if (v === undefined || v === null || v === "") return;
    facts.push([k, String(v)]);
  };
  if (gen) {
    add(t("fact.by"), t(`fact.by.${gen.by}` as "fact.by.user"));
    if (gen.at) add(t("fact.at"), new Date(gen.at).toLocaleString());
    add(t("fact.head"), gen.head);
    add(t("fact.provider"), gen.provider);
    add(t("fact.model"), [gen.model, gen.modelVersion].filter(Boolean).join(" "));
    add(t("fact.prompt"), gen.prompt);
    if (gen.cost) add(t("fact.cost"), [gen.cost.credits !== undefined ? `${gen.cost.credits} кр.` : "", gen.cost.usd !== undefined ? `$${gen.cost.usd}` : "", gen.cost.native || ""].filter(Boolean).join(" · "));
    add(t("fact.source"), gen.sourceUrl);
    add(t("fact.file"), gen.file);
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${t("title")} · ${media.name}`}
      subtitle={t("sub")}
      size="np"
      dirty={dirty}
      onSubmit={() => void save()}
      className="pp"
      footer={
        <>
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button variant="primary" loading={busy} disabled={!dirty || busy} onClick={() => void save()} data-passport-save="">
            {t("save")}
          </Button>
        </>
      }
    >
      <div className="pp-body" data-passport={mediaId}>
        <div className="pp-row">
          <span className="pp-k">{t("origin")}</span>
          <span className="pp-v" data-origin={origin}>{t(`origin.${ORIGINS.includes(origin) ? origin : "imported"}` as "origin.live")}</span>
        </div>
        {canMarkOwn ? (
          <>
            <Switch label={t("own")} checked={own} onChange={(e) => setOwn(e.currentTarget.checked)} data-passport-own="" />
            <p className="pp-hint">{t("own.hint")}</p>
          </>
        ) : (
          <p className="pp-hint" data-passport-own-off="">{t("own.notHere")}</p>
        )}
        <h4 className="pp-h">{t("license")}</h4>
        <Field label={t("license")} htmlFor="pp-commercial">
          <Select
            id="pp-commercial"
            label={t("license")}
            value={commercial}
            onChange={(v) => setCommercial(v as Commercial)}
            options={[
              { value: "unknown", label: t("license.unknown") },
              { value: "yes", label: t("license.commercial") },
              { value: "no", label: t("license.nc") },
            ]}
          />
        </Field>
        <Field label={t("license.name")} htmlFor="pp-name">
          <TextField id="pp-name" value={name} onChange={(e) => setName(e.currentTarget.value)} />
        </Field>
        <Field label={t("license.attribution")} htmlFor="pp-attr">
          <TextField id="pp-attr" value={attribution} placeholder={t("license.attribution.ph")} onChange={(e) => setAttribution(e.currentTarget.value)} />
        </Field>
        {gen?.license && <p className="pp-hint">{t("license.fixed")}</p>}
        <h4 className="pp-h">{t("facts")}</h4>
        {facts.length ? (
          <dl className="pp-facts">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="pp-hint">{t("none")}</p>
        )}
      </div>
    </Dialog>
  );
}

import { useState } from "react";
import { AppIcon, Lockup, Mark, Ouroboros, SlitEye, Wordmark, useCoil, type CrownState, type Pt } from "../../brand";
import { useT } from "../../i18n";
import { Button, Pill, Switch } from "../../ui";
import { Sec, Sub } from "./parts";

const SIZES = [16, 18, 20, 24, 32, 48, 64, 128, 200];
const CROWN_IDLE: CrownState[] = ["idle", "idle", "idle", "idle", "idle", "idle"];
const CROWN_WORK: CrownState[] = ["idle", "idle", "working", "idle", "signin", "idle", "idle"];

export function BrandSection() {
  const t = useT();
  const coil = useCoil();
  const [dots, setDots] = useState<Pt[]>([]);
  const [busy, setBusy] = useState(false);
  const [breathing, setBreathing] = useState(true);
  const [working, setWorking] = useState(false);

  return (
    <Sec id="brand" title="Brand · The Coil" note="One tapered stroke coiled into a G; the crossbar ends in the head with a vertical slit pupil. Optical size «s» (≤24 px) is heavier; the eye appears from 32 px.">
      <Sub>Optical sizes</Sub>
      <div className="kit-specimen" data-pad="l">
        <div className="kit-marks">
          {SIZES.map((s) => (
            <div className="kit-cell" key={s}>
              <Mark size={s} tone="primary" />
              <span>{s}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="kit-grid" data-cols="3" style={{ marginTop: 12 }}>
        <div className="kit-specimen">
          <Sub>Tones</Sub>
          <div className="kit-row" data-gap="l">
            <div className="kit-cell"><Mark size={32} tone="muted" /><span>muted</span></div>
            <div className="kit-cell"><Mark size={32} tone="primary" /><span>primary</span></div>
            <div className="kit-cell"><Mark size={32} tone="agent" /><span>agent</span></div>
            <div className="kit-cell"><Mark size={32} tone="primary" eyeColor="var(--agent)" /><span>eye --agent</span></div>
          </div>
        </div>
        <div className="kit-specimen">
          <Sub>Crown · titlebar nest (18 px)</Sub>
          <div className="kit-row" data-gap="l">
            <div className="kit-cell"><Mark size={18} tone="muted" crown={CROWN_IDLE} /><span>6 idle</span></div>
            <div className="kit-cell"><Mark size={18} tone="agent" crown={CROWN_WORK} /><span>working · sign-in</span></div>
            <div className="kit-cell"><Mark size={36} tone="primary" crown={CROWN_WORK} /><span>×2</span></div>
          </div>
        </div>
        <div className="kit-specimen">
          <Sub>App icon</Sub>
          <div className="kit-row" data-end="" data-gap="l">
            {[96, 48, 32, 16].map((s) => (
              <div className="kit-cell" key={s}><AppIcon size={s} /><span>{s}</span></div>
            ))}
          </div>
        </div>
      </div>

      <Sub>Wordmark and lock-up</Sub>
      <div className="kit-specimen" data-pad="l">
        <div className="kit-row" data-end="" style={{ gap: 48 }}>
          <Lockup size={48} tone="primary" />
          <Lockup size={28} tone="primary" />
          <Lockup size={18} tone="muted" />
          <Wordmark size={24} tone="agent" />
        </div>
      </div>

      <div className="kit-grid" data-cols="2" style={{ marginTop: 12 }}>
        <div className="kit-specimen">
          <Sub>Ouroboros · days left</Sub>
          <div className="kit-row" data-gap="l">
            <div className="kit-cell"><Ouroboros value={23 / 30} label={t("plan.left", { n: 23 })} /><span>{t("plan.left", { n: 23 })}</span></div>
            <div className="kit-cell"><Ouroboros value={2 / 30} tone="warn" label={t("plan.expiring", { n: 2 })} /><span>warn</span></div>
            <div className="kit-cell"><Ouroboros value={0} tone="danger" label={t("plan.expired")} /><span>danger</span></div>
            <div className="kit-cell"><Ouroboros value={5 / 7} size={56} thickness={3} tone="agent" /><span>56 · agent</span></div>
          </div>
        </div>
        <div className="kit-specimen">
          <Sub>Head status · slit eye</Sub>
          <div className="kit-row" data-gap="l">
            <div className="kit-cell"><SlitEye state="open" size={20} label={t("heads.state.connected")} /><span>{t("heads.state.connected")}</span></div>
            <div className="kit-cell"><SlitEye state="half" size={20} label={t("heads.state.signin")} /><span>{t("heads.state.signin")}</span></div>
            <div className="kit-cell"><SlitEye state="closed" size={20} label={t("heads.state.off")} /><span>{t("heads.state.off")}</span></div>
            <div className="kit-cell"><SlitEye state="working" size={20} label="working" /><span>working</span></div>
          </div>
        </div>
      </div>

      <Sub>The nest · uncoil and coil (§6.2)</Sub>
      <div className="kit-specimen kit-nest" data-pad="l">
        <Mark ref={coil.ref} size={96} coilable tone={working ? "agent" : "primary"} breathing={breathing && !working} eye />
        <div style={{ display: "grid", gap: 12 }}>
          <p className="g-body g-text-2" style={{ margin: 0, maxWidth: "56ch" }}>
            While Claude is idle the mark is the snake. On the first activity the body unwinds head first while the canvas snake is born on these points; when the queue empties it coils back tail first and blinks.
          </p>
          <div className="kit-row">
            <Button
              variant="agent"
              icon="coil"
              disabled={busy || working}
              onClick={async () => {
                setBusy(true);
                setWorking(true);
                setDots(coil.points(28));
                await coil.uncoil();
                setBusy(false);
              }}
            >
              Uncoil
            </Button>
            <Button
              disabled={busy || !working}
              onClick={async () => {
                setBusy(true);
                setDots([]);
                await coil.coil();
                setWorking(false);
                setBusy(false);
              }}
            >
              Coil
            </Button>
            <Switch label="Breathing" checked={breathing} onChange={(e) => setBreathing(e.target.checked)} />
            {working && <Pill tone="agent" icon="coil">{t("status.editing", { i: 3, n: 7 })}</Pill>}
          </div>
        </div>
        {dots.length > 0 && (
          <div className="kit-dots" aria-hidden="true">
            {dots.map((p, i) => (
              <i key={i} style={{ left: p.x, top: p.y, opacity: 1 - i / 36 }} />
            ))}
          </div>
        )}
      </div>
    </Sec>
  );
}

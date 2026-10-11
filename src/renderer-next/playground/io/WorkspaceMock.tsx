// A static stand-in for the project workspace («Создание» layout, §5.5) so the coach tour has real
// targets: data-region / data-tour attributes exactly as the workspace must render them.
import { Lockup } from "../../brand";
import { Icon } from "../../icons";
import { useT } from "../../i18n";
import { Button, IconButton, Pill, Segmented, Tabs } from "../../ui";
import { poster } from "../mock-media";
import { pgIo } from "./messages";

const TILES = [2, 5, 8, 11, 14, 17].map((s, i) => ({ id: `m${i}`, src: poster(s, { w: 240, h: 135 }), dur: ["0:12", "0:48", "0:07", "1:02", "0:21", "0:05"][i] }));

export function WorkspaceMock({ onHelp }: { onHelp?: () => void }) {
  const t = useT();
  const tp = pgIo.useT();
  return (
    <div className="iows">
      <header className="iows-bar">
        <Lockup size={18} tone="muted" />
        <span className="iows-sep" />
        <span className="iows-name">{tp("project")}</span>
        <Pill tone="ok">{t("save.saved")}</Pill>
        <span className="iows-flex" />
        <Segmented
          size="m"
          label={t("layout.create")}
          value="create"
          onChange={() => undefined}
          options={[
            { value: "edit", label: t("layout.edit") },
            { value: "create", label: t("layout.create") },
            { value: "review", label: t("layout.review") },
            { value: "motion", label: t("layout.motion") },
          ]}
        />
        <span className="iows-flex" />
        <IconButton icon="help" label={t("common.help")} onClick={onHelp} />
        <Button variant="primary" size="l" icon="export" data-region="export">
          {t("export.title")}
        </Button>
        <span className="iows-wco" />
      </header>
      <div className="iows-grid">
        <section className="g-island iows-side" data-region="media">
          <div className="iows-head">
            <Tabs
              label={t("tab.media")}
              value="media"
              onChange={() => undefined}
              items={[
                { value: "media", label: t("tab.media") },
                { value: "create", label: <span data-tour="create">{t("tab.create")}</span> },
              ]}
            />
          </div>
          <div className="iows-tiles">
            {TILES.map((m) => (
              <div key={m.id} className="g-tile" data-media-id={m.id}>
                <img src={m.src} alt="" />
                <span className="g-tile-badge">{m.dur}</span>
              </div>
            ))}
          </div>
        </section>
        <section className="g-island iows-viewer" data-region="viewer">
          <div className="iows-head">
            <span className="g-label">{tp("viewer")}</span>
          </div>
          <div className="iows-stage">
            <img src={poster(3, { w: 360, h: 640, subject: "portrait" })} alt="" />
          </div>
          <div className="iows-transport on-stage">
            <Icon name="skipStart" size={16} />
            <span className="iows-play">
              <Icon name="play" size={16} />
            </span>
            <Icon name="skipEnd" size={16} />
            <span className="g-tc-l">0:12,3</span>
            <span className="g-tc g-text-3">/ 0:28,0</span>
          </div>
        </section>
        <section className="g-island iows-brain" data-region="brain">
          <div className="iows-head">
            <Tabs
              label={t("tab.brain")}
              value="brain"
              onChange={() => undefined}
              items={[
                { value: "brain", label: t("tab.brain") },
                { value: "board", label: <span data-tour="board">{t("tab.board")}</span> },
                { value: "text", label: t("tab.transcript") },
                { value: "heads", label: t("tab.heads") },
              ]}
            />
          </div>
          <div className="iows-chat">
            <p className="iows-user">{tp("chat.user")}</p>
            <div className="iows-claude">
              <span className="iows-who">
                <Icon name="coil" size={16} /> Claude
              </span>
              <div className="iows-steps">
                <p className="iows-steps-h">{tp("chat.steps")}</p>
                <p>
                  <Icon name="strike" size={14} /> {tp("chat.step1")}
                </p>
                <p>
                  <Icon name="scissors" size={14} /> {tp("chat.step2")}
                </p>
                <p>
                  <Icon name="ink" size={14} /> {tp("chat.step3")}
                </p>
              </div>
              <p className="g-read">{tp("chat.claude")}</p>
              <p className="iows-check">
                <Icon name="checkCircle" size={14} /> {tp("chat.checked")}
              </p>
            </div>
          </div>
          <div className="iows-composer">
            <span>{t("brain.ph")}</span>
            <span className="iows-flex" />
            <span className="g-send" aria-hidden="true">
              <Icon name="arrowUp" size={16} strokeWidth={2} />
            </span>
          </div>
        </section>
        <section className="g-island iows-tl" data-region="timeline">
          <div className="iows-ruler">
            {Array.from({ length: 15 }, (_, i) => (
              <span key={i}>0:{String(i * 2).padStart(2, "0")}</span>
            ))}
          </div>
          <div className="iows-tracks">
            <div className="iows-track" data-kind="text">
              <span className="iows-clip" style={{ left: "2%", width: "22%" }}>
                {tp("clip.c")}
              </span>
            </div>
            <div className="iows-track" data-kind="video">
              <span className="iows-clip" style={{ left: "0%", width: "38%" }}>
                {tp("clip.a")}
              </span>
              <span className="iows-clip" style={{ left: "38.4%", width: "24%" }}>
                {tp("clip.b")}
              </span>
              <span className="iows-clip" style={{ left: "62.8%", width: "30%" }}>
                {tp("clip.a")}
              </span>
            </div>
            <div className="iows-track" data-kind="audio">
              <span className="iows-clip" style={{ left: "0%", width: "93%" }}>
                {tp("clip.d")}
              </span>
            </div>
            <span className="iows-playhead" style={{ left: "44%" }} />
          </div>
        </section>
      </div>
    </div>
  );
}

// The keyboard map («?», DESIGN §5.5): grouped, searchable. Lists only shortcuts the workspace
// really handles: App.tsx owns the global keys, Timeline.tsx V / C / Shift+S / Ctrl+D / Esc (blade),
// ws/viewer-ink.tsx Alt + drag on the frame.
import { useMemo, useState } from "react";
import { Dialog, EmptyState, Shortcut, TextField, useT } from "../../renderer-next";
import { setState, useStore } from "../store";
import { m } from "./shell.messages";
import { dm } from "./defects.messages";

export type ShortcutRow = { label: string; keys: string[] };
export type ShortcutGroup = { title: string; rows: ShortcutRow[] };
type Group = ShortcutGroup;

/** The workspace keyboard map, grouped and translated (Settings › Горячие клавиши can render it too). */
export function useShortcutGroups(): ShortcutGroup[] {
  const tm = m.useT();
  const t = useT();
  return useMemo(
    () => [
      {
        title: tm("gPlayback"),
        rows: [
          { label: tm("kPlay"), keys: ["Space"] },
          { label: tm("kBack5"), keys: ["J"] },
          { label: tm("kPause"), keys: ["K"] },
          { label: tm("kPlayOnly"), keys: ["L"] },
          { label: tm("kFrame"), keys: ["Left", "Right"] },
          { label: tm("kSecond"), keys: ["Shift+Left", "Shift+Right"] },
          { label: tm("kEnds"), keys: ["Home", "End"] },
        ],
      },
      {
        title: tm("gEditing"),
        rows: [
          { label: tm("kSelectTool"), keys: ["V"] },
          { label: tm("kBlade"), keys: ["C"] },
          { label: tm("kBladeExit"), keys: ["Esc"] },
          { label: tm("kSplit"), keys: ["S"] },
          { label: tm("kDelete"), keys: ["Del"] },
          { label: tm("kRipple"), keys: ["Shift+Del"] },
          { label: tm("kDuplicate"), keys: ["Ctrl+D"] },
          { label: tm("kSelectAll"), keys: ["Ctrl+A"] },
          { label: tm("kUndo"), keys: ["Ctrl+Z"] },
          { label: tm("kRedo"), keys: ["Ctrl+Shift+Z", "Ctrl+Y"] },
          { label: tm("kTitleAdd"), keys: ["T"] },
          { label: tm("kMarker"), keys: ["M"] },
        ],
      },
      {
        title: tm("gTimeline"),
        rows: [
          { label: tm("kZoom"), keys: ["+", "−"] },
          { label: tm("kFit"), keys: ["Shift+Z"] },
          { label: tm("kSnap"), keys: ["Shift+S"] },
        ],
      },
      {
        title: tm("gNotes"),
        rows: [
          { label: tm("kNote"), keys: ["N"] },
          { label: tm("kInk"), keys: ["Alt"] },
          { label: dm.t("keys.next"), keys: ["F8"] },
          { label: dm.t("keys.prev"), keys: ["Shift+F8"] },
        ],
      },
      {
        title: tm("gClaude"),
        rows: [
          { label: tm("kAsk"), keys: ["Ctrl+Enter"] },
          { label: tm("kComposer"), keys: ["Ctrl+Shift+J"] },
          { label: tm("kStop"), keys: ["Esc"] },
        ],
      },
      {
        title: tm("gView"),
        rows: [
          { label: tm("kLayout", { name: t("layout.edit") }), keys: ["Ctrl+1"] },
          { label: tm("kLayout", { name: t("layout.create") }), keys: ["Ctrl+2"] },
          { label: tm("kLayout", { name: t("layout.review") }), keys: ["Ctrl+3"] },
          { label: tm("kLayout", { name: t("layout.motion") }), keys: ["Ctrl+4"] },
          { label: tm("kClaude"), keys: ["Ctrl+J"] },
          { label: tm("kSide"), keys: ["Ctrl+\\"] },
          { label: tm("kTranscript"), keys: ["Ctrl+Shift+T"] },
          { label: tm("kStage"), keys: ["F", "Ctrl+."] },
          { label: tm("kPeek"), keys: ["T"] },
        ],
      },
      {
        title: tm("gNav"),
        rows: [
          { label: tm("kPalette"), keys: ["Ctrl+K"] },
          { label: tm("kExport"), keys: ["Ctrl+E"] },
          { label: tm("kSave"), keys: ["Ctrl+S"] },
          { label: tm("kSaveAs"), keys: ["Ctrl+Shift+S"] },
          { label: tm("kOpen"), keys: ["Ctrl+O"] },
          { label: tm("kImport"), keys: ["Ctrl+I"] },
          { label: tm("kHome"), keys: ["Ctrl+Shift+H"] },
          { label: tm("kSettings"), keys: ["Ctrl+,"] },
          { label: tm("kShortcuts"), keys: ["?"] },
        ],
      },
    ],
    [tm, t],
  );
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е").replace(/[ʻʼ‘’'`]/g, "");

export default function ShortcutSheet() {
  const open = useStore((s) => s.showShortcuts);
  const tm = m.useT();
  const groups = useShortcutGroups();
  const [q, setQ] = useState("");
  const query = norm(q.trim());
  const shown = query
    ? groups.map((g) => ({ ...g, rows: g.rows.filter((r) => norm(`${g.title} ${r.label} ${r.keys.join(" ")}`).includes(query)) })).filter((g) => g.rows.length)
    : groups;
  const close = () => {
    setState({ showShortcuts: false });
    setQ("");
  };
  return (
    <Dialog open={open} onClose={close} title={tm("kTitle")} subtitle={tm("kSub")} size="xl" closeLabel={tm("close")} className="ws-keys">
      <div className="ws-keys-search">
        <TextField
          icon="search"
          value={q}
          placeholder={tm("kSearch")}
          aria-label={tm("kSearch")}
          onChange={(e) => setQ(e.target.value)}
          onClear={q ? () => setQ("") : undefined}
          clearLabel={tm("close")}
          onKeyDown={(e) => {
            // the first Esc clears the query, the next one closes the sheet
            if (e.key === "Escape" && q) {
              e.preventDefault();
              e.stopPropagation();
              setQ("");
            }
          }}
        />
      </div>
      {shown.length ? (
        <div className="ws-keys-groups">
          {shown.map((g) => (
            <section key={g.title} className="ws-keys-group" aria-label={g.title}>
              <h3 className="ws-keys-title">{g.title}</h3>
              <dl>
                {g.rows.map((r) => (
                  <div key={r.label} className="ws-keys-row">
                    <dt>{r.label}</dt>
                    <dd>
                      {r.keys.map((k, i) => (
                        <span key={k} className="ws-keys-alt">
                          {i > 0 && <span className="ws-keys-or">{tm("kOr")}</span>}
                          <Shortcut combo={k} />
                        </span>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      ) : (
        <EmptyState icon="keyboard" title={tm("kEmpty")} />
      )}
    </Dialog>
  );
}

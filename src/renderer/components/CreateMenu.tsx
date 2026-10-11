// "Create" menu: one-click motion templates and captions, and generation requests routed to Claude
// (which picks the right head: GPT image, ElevenLabs, Higgsfield, Tripo, Blender...).
// Templates show real previews: a poster frame at rest and a short loop on hover, rendered once by
// the motion head with the template's defaults and cached (gargona://lib/thumbs/<id>.jpg|.mp4).
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Ic } from "./Icons";
import { draftToBrain, getState, rpc, toast } from "../store";

interface Tpl {
  id: string;
  name: string;
  description: string;
  duration: number;
  transparent: boolean;
  tags: string[];
}

const ASK: { icon: keyof typeof Ic; label: string; hint: string; prompt: string }[] = [
  { icon: "image", label: "Image", hint: "GPT Image", prompt: "Generate an image for this project (GPT image bridge), import it and place it at the playhead: " },
  { icon: "film", label: "Video shot", hint: "Higgsfield / video heads", prompt: "Generate a short video shot (use a connected video head, or animate a generated still) and place it at the playhead: " },
  { icon: "mic", label: "Voice-over", hint: "ElevenLabs", prompt: "Write and generate a voice-over with ElevenLabs, import it on a Voice track at the playhead. Script/tone: " },
  { icon: "music", label: "Music", hint: "ElevenLabs / FL Studio", prompt: "Make background music for the whole timeline (ElevenLabs music or FL Studio), put it on a ducked Music track and cut the edit to its beats. Mood: " },
  { icon: "waveform", label: "Sound effects", hint: "ElevenLabs SFX", prompt: "Add sound design: whooshes on transitions, hits on title landings, risers before reveals (ElevenLabs sound effects). Notes: " },
  { icon: "cube", label: "3D", hint: "Tripo / Blender", prompt: "Create a 3D object with Tripo (or Blender), then show it as a 3D orbit motion graphic at the playhead: " },
  { icon: "motion", label: "Custom motion graphic", hint: "describe it", prompt: "Design a custom motion graphic (motion_create) and place it at the playhead: " },
  { icon: "music", label: "Beat-synced montage", hint: "cuts on the beat", prompt: "Make a beat-synced montage from my clips and photos with the music in the project. Energy / length: " },
];

const thumbUrl = (id: string, kind: "jpg" | "mp4") => `gargona://lib/thumbs/${encodeURIComponent(id)}.${kind}`;

const S: Record<string, CSSProperties> = {
  grid: { display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6, padding: "0 4px 4px", maxHeight: "min(64vh, 520px)", overflowY: "auto" },
  card: { display: "flex", flexDirection: "column", gap: 4, minWidth: 0, padding: 4, border: 0, borderRadius: "var(--r-2)", color: "var(--fg)", textAlign: "left", cursor: "pointer" },
  frame: { position: "relative", display: "block", aspectRatio: "16 / 9", borderRadius: 4, overflow: "hidden", background: "var(--ink-3)" },
  media: { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", transition: "opacity 160ms ease" },
  wait: { position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "var(--fg-3)" },
  badge: { position: "absolute", right: 4, top: 4, padding: "0 4px", borderRadius: 3, fontSize: 9, lineHeight: "14px", letterSpacing: "0.04em", background: "rgba(0,0,0,0.5)", color: "rgba(255,255,255,0.85)" },
  meta: { display: "flex", alignItems: "baseline", gap: 6, minWidth: 0, padding: "0 2px" },
};

function TemplateCard({ t, label, hint, onPick }: { t: Tpl; label?: string; hint?: string; onPick: () => void }) {
  const [hover, setHover] = useState(false);
  const [poster, setPoster] = useState<"loading" | "ok" | "error">("loading");
  const [loop, setLoop] = useState(false);
  const enter = () => setHover(true);
  const leave = () => {
    setHover(false);
    setLoop(false);
  };
  return (
    <button className="cp-card" style={{ ...S.card, background: hover ? "var(--ink-3)" : "transparent" }} onClick={onPick} onMouseEnter={enter} onMouseLeave={leave} onFocus={enter} onBlur={leave} title={t.description}>
      <span style={S.frame}>
        <img src={thumbUrl(t.id, "jpg")} alt="" draggable={false} onLoad={() => setPoster("ok")} onError={() => setPoster("error")} style={{ ...S.media, opacity: poster === "ok" ? 1 : 0 }} />
        {poster !== "ok" && <span style={S.wait}>{poster === "loading" ? <span className="cp-hint">preparing preview…</span> : <Ic.motion size={16} />}</span>}
        {hover && <video src={thumbUrl(t.id, "mp4")} autoPlay muted loop playsInline onCanPlay={() => setLoop(true)} style={{ ...S.media, opacity: loop ? 1 : 0 }} />}
        {t.transparent && <span style={S.badge} title="Transparent: plays over your footage">overlay</span>}
      </span>
      <span style={S.meta}>
        <span className="cp-l">{label || t.name}</span>
        {hint !== "" && <span className="cp-hint">{hint ?? `${t.duration}s`}</span>}
      </span>
    </button>
  );
}

export default function CreateMenu() {
  const [open, setOpen] = useState(false);
  const [tpls, setTpls] = useState<Tpl[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    if (!tpls.length) rpc<Tpl[]>("motion.templates", {}, { silent: true }).then((t) => t && setTpls(t));
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  const addTemplate = async (t: Tpl) => {
    setOpen(false);
    const r = await rpc<any>("motion.fromTemplate", { template: t.id, start: getState().playhead, preview: false });
    if (r) toast(`${t.name} added at the playhead · ask Claude to change its text, colors or timing`, "claude");
  };
  const captions = async () => {
    setOpen(false);
    const r = await rpc<any>("captions.generate", { style: "motion" });
    if (r) toast(`Animated captions: ${r.phrases} phrases`, "claude");
  };
  const captionTpl = tpls.find((t) => t.id === "captions");

  return (
    <div className="create" ref={ref}>
      <button className={`btn-text create-btn ${open ? "on" : ""}`} onClick={() => setOpen(!open)} title="Create: motion graphics, captions, images, voice, music, video, 3D">
        <Ic.sparkle size={14} /> Create
      </button>
      {open && (
        <div className="create-pop" style={{ gridTemplateColumns: "480px 250px" }}>
          <div className="cp-col">
            <div className="cp-h">Motion · one click</div>
            <div style={S.grid}>
              {tpls
                .filter((t) => t.id !== "captions")
                .map((t) => (
                  <TemplateCard key={t.id} t={t} onPick={() => addTemplate(t)} />
                ))}
              {captionTpl && <TemplateCard key="captions" t={{ ...captionTpl, description: "Word-timed animated captions from the transcribed speech" }} label="Animated captions" hint="" onPick={captions} />}
            </div>
            {!captionTpl && (
              <button className="cp-item" onClick={captions} title="Word-timed animated captions from the transcribed speech">
                <Ic.type size={14} />
                <span className="cp-l">Animated captions</span>
                <span className="cp-hint">from speech</span>
              </button>
            )}
          </div>
          <div className="cp-col">
            <div className="cp-h">Ask Claude to make</div>
            {ASK.map((a) => {
              const I = Ic[a.icon];
              return (
                <button
                  key={a.label}
                  className="cp-item"
                  onClick={() => {
                    setOpen(false);
                    draftToBrain(a.prompt);
                  }}
                >
                  <I size={14} />
                  <span className="cp-l">{a.label}</span>
                  <span className="cp-hint">{a.hint}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// "Create" menu: one-click motion templates and captions, and generation requests routed to Claude
// (which picks the right head: GPT image, ElevenLabs, Higgsfield, Tripo, Blender...).
import { useEffect, useRef, useState } from "react";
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
  { icon: "motion", label: "Custom motion graphic", hint: "HTML · GSAP · three.js", prompt: "Design a custom motion graphic (motion_create) and place it at the playhead: " },
  { icon: "music", label: "Beat-synced montage", hint: "cuts on the beat", prompt: "Make a beat-synced montage from my clips and photos with the music in the project. Energy / length: " },
];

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

  return (
    <div className="create" ref={ref}>
      <button className={`btn-text create-btn ${open ? "on" : ""}`} onClick={() => setOpen(!open)} title="Create: motion graphics, captions, images, voice, music, video, 3D">
        <Ic.sparkle size={14} /> Create
      </button>
      {open && (
        <div className="create-pop">
          <div className="cp-col">
            <div className="cp-h">Motion · one click</div>
            {tpls.filter((t) => t.id !== "captions").map((t) => (
              <button key={t.id} className="cp-item" onClick={() => addTemplate(t)} title={t.description}>
                <Ic.motion size={14} />
                <span className="cp-l">{t.name}</span>
                <span className="cp-hint">{t.duration}s{t.transparent ? " · alpha" : ""}</span>
              </button>
            ))}
            <button className="cp-item" onClick={captions} title="Word-timed animated captions from the transcribed speech">
              <Ic.type size={14} />
              <span className="cp-l">Animated captions</span>
              <span className="cp-hint">from speech</span>
            </button>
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

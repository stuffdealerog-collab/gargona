// The project name in the toolbar (DESIGN §5.5): «Интро канала ▾» opens the project menu —
// Настройки проекта, Переименовать, Сохранить, Сохранить как…, Дублировать, Новый проект, Открыть…, Импорт медиа,
// Показать в папке, На главную — followed by the save state «● Сохранено / Сохраняю… / Не сохранено».
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Icon, Menu, Tooltip, useT, type MenuEntry } from "../../renderer-next";
import { importMedia, saveProject, saveProjectAs } from "../App";
import { openSettings } from "../components/SettingsDialog";
import { goHome } from "../shell/nav";
import { getState, rpc, seek, select, toast, useStore } from "../store";
import { defaultSpeechLanguage } from "./local-prefs";
import { projectTitle } from "../../renderer-next/home/formats";
import { m } from "./shell.messages";

/** «Сохранено» · «Сохраняю…» · «Не сохранено» (autosave writes the file 2,5 s after an edit). */
export function useSaveState(): "saved" | "saving" | "unsaved" | null {
  const project = useStore((s) => s.project);
  const savedAt = useStore((s) => s.savedAt);
  const saving = useStore((s) => s.saving);
  const [, tick] = useState(0);
  const modifiedAt = project?.modifiedAt || 0;
  const dirty = !!project && modifiedAt > savedAt;
  const fresh = dirty && Date.now() - modifiedAt < 4500;
  useEffect(() => {
    if (!fresh) return;
    const t = window.setTimeout(() => tick((n) => n + 1), 4600 - (Date.now() - modifiedAt));
    return () => window.clearTimeout(t);
  }, [fresh, modifiedAt]);
  if (!project) return null;
  const empty = !project.media.length && !project.tracks.some((t) => t.clips.length);
  if (saving) return "saving";
  if (!project.path) return empty ? null : "unsaved";
  if (!dirty) return "saved";
  return fresh ? "saving" : "unsaved";
}

export function SaveState({ compact }: { compact?: boolean }) {
  const t = useT();
  const tm = m.useT();
  const st = useSaveState();
  if (!st) return null;
  const text = st === "saved" ? t("save.saved") : st === "saving" ? t("save.saving") : t("save.unsaved");
  const tip = st === "saved" ? tm("savedTip") : st === "saving" ? tm("savingTip") : tm("unsavedTip");
  return (
    <Tooltip label={compact ? `${text} · ${tip}` : tip}>
      <span className="ws-save" data-state={st} role="status" aria-label={text} tabIndex={-1}>
        <i aria-hidden="true" />
        {!compact && <span>{text}</span>}
      </span>
    </Tooltip>
  );
}

/**
 * Start a new project in place (the old toolbar's «New»), the way Home creates one: in the projects
 * library, autosaved from the first edit, in the current project's format. projects.create flushes the
 * open project first; only work that never got a file asks before it is left behind.
 */
export async function newProjectInPlace(confirmed = false): Promise<"asked" | "done"> {
  const s = getState();
  const p = s.project;
  const unsaved = !!p && !p.path && p.tracks.some((t) => t.clips.length);
  if (unsaved && !confirmed) return "asked";
  await rpc("projects.saveNow", {}, { silent: true });
  // Settings › Монтаж › «Язык речи по умолчанию» rides along (an engine that knows it stores it; the
  // transcription falls back to it anyway while the project has none).
  const speech = defaultSpeechLanguage();
  const made = await rpc("projects.create", { name: m.t("untitled"), ...(p ? { width: p.width, height: p.height, fps: p.fps } : {}), ...(speech ? { speechLanguage: speech } : {}) });
  if (!made) return "done";
  select([]);
  seek(0);
  return "done";
}

/** Settings on its «Проект» section (§5.12). */
export function openProjectSettings() {
  openSettings("project");
}

/**
 * «Дублировать»: a true copy in the library (engine project.duplicate: assets copied, the creator's
 * own footage shared), opened right away; the original stays on disk as it was. Unsaved edits of the
 * original are written first, so the copy and the original start equal.
 */
export async function duplicateProject(): Promise<boolean> {
  if (!getState().project) return false;
  await rpc("projects.saveNow", {}, { silent: true });
  const p = await rpc<{ name: string }>("project.duplicate", {}, { silent: true });
  if (!p) {
    toast(m.t("duplicateFail"), "error");
    return false;
  }
  select([]);
  seek(0);
  toast(m.t("duplicated", { name: projectTitle(p.name, m.t("untitled")) }));
  return true;
}

export async function openProjectDialog() {
  const p = await window.gargona.dialog.openProject();
  if (!p) return;
  await rpc("projects.saveNow", {}, { silent: true });
  await rpc("project.open", { path: p });
  select([]);
  seek(0);
}

export async function showProjectInFolder() {
  let path = getState().project?.path;
  if (!path) {
    const r = await rpc<{ saved: boolean; path?: string }>("projects.saveNow", {}, { silent: true });
    path = r?.path;
  }
  if (path) void window.gargona.showItem(path);
  else toast(m.t("saveFirst"), "info");
}

export default function ProjectMenu({ compact }: { compact?: boolean }) {
  const tm = m.useT();
  const name = projectTitle(useStore((s) => s.project?.name), tm("untitled"));
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const btn = useRef<HTMLButtonElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState(name);

  useEffect(() => {
    if (!renaming) return;
    setDraft(name);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renaming]);

  const commit = async () => {
    const v = draft.trim();
    setRenaming(false);
    if (v && v !== name) await rpc("project.settings", { name: v });
    requestAnimationFrame(() => btn.current?.focus());
  };

  const items: MenuEntry[] = [
    { id: "settings", label: tm("projectSettings"), icon: "settings", onSelect: openProjectSettings },
    { id: "rename", label: tm("rename"), icon: "type", kbd: "F2", onSelect: () => setRenaming(true) },
    { type: "separator" },
    { id: "save", label: tm("save"), icon: "download", kbd: "Ctrl+S", onSelect: () => void saveProject() },
    { id: "saveas", label: tm("saveAs"), icon: "file", kbd: "Ctrl+Shift+S", onSelect: () => void saveProjectAs() },
    { id: "duplicate", label: tm("duplicate"), icon: "duplicate", onSelect: () => void duplicateProject() },
    { id: "new", label: tm("newProject"), icon: "filePlus", onSelect: () => void newProjectInPlace().then((r) => r === "asked" && setConfirmNew(true)) },
    { id: "open", label: tm("openProject"), icon: "folder", kbd: "Ctrl+O", onSelect: () => void openProjectDialog() },
    { id: "import", label: tm("importMedia"), icon: "upload", kbd: "Ctrl+I", onSelect: () => void importMedia() },
    { id: "folder", label: tm("showInFolder"), icon: "external", onSelect: () => void showProjectInFolder() },
    { type: "separator" },
    { id: "home", label: tm("goHome"), icon: "home", kbd: "Ctrl+Shift+H", onSelect: () => void goHome() },
  ];

  return (
    <div className="ws-project-wrap">
      {renaming ? (
        <input
          ref={input}
          className="g-input ws-project-input"
          aria-label={tm("renameLabel")}
          value={draft}
          maxLength={80}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void commit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setRenaming(false);
              requestAnimationFrame(() => btn.current?.focus());
            }
          }}
        />
      ) : (
        <button
          ref={btn}
          type="button"
          className="ws-project"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`${tm("projectMenu")}: ${name}`}
          title={name}
          onClick={() => setOpen((o) => !o)}
          onDoubleClick={() => {
            setOpen(false);
            setRenaming(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "F2") {
              e.preventDefault();
              setRenaming(true);
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
            }
          }}
        >
          <span className="ws-project-name">{name}</span>
          <Icon name="chevronDown" size={14} />
        </button>
      )}
      <SaveState compact={compact} />
      <Menu open={open} onClose={() => setOpen(false)} items={items} anchor={btn.current} label={tm("projectMenu")} returnFocus={btn.current} minWidth={272} />
      <Dialog
        open={confirmNew}
        onClose={() => setConfirmNew(false)}
        title={tm("newConfirmTitle")}
        closeLabel={tm("close")}
        footer={
          <>
            <Button onClick={() => setConfirmNew(false)}>{tm("cancel")}</Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmNew(false);
                void newProjectInPlace(true);
              }}
            >
              {tm("newConfirmOk")}
            </Button>
          </>
        }
      >
        <p className="ws-dialog-text">{tm("newConfirmBody")}</p>
      </Dialog>
    </div>
  );
}

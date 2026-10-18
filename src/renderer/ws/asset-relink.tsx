// «Файлы не найдены» (E2.1, spec 14 §4.4): files of the open project that Gargona cannot find, with the
// way back — show the folder they moved to (assets.relink { folder }: every missing file is searched by
// name, size and content), or point at one file (assets.relink { assetId, path }; a file with other
// content needs the creator's confirmation, force: true). Compositions that still name files by absolute
// path are listed too (Claude rewrites them with motion_update). Re-checked when the project or its
// media change (assets.check).
import { useCallback, useEffect, useState } from "react";
import { Button, Icon, defineMessages, useLang } from "../../renderer-next";
import { rpc, toast, useStore } from "../store";

interface Issues {
  missing: { id: string; name: string; path?: string }[];
  compositions: { mediaId: string; name: string; paths: string[]; reason?: string }[];
}

export const am = defineMessages(
  "assetRelink",
  {
    "missing": { one: "{n} файл проекта не найден", few: "{n} файла проекта не найдены", many: "{n} файлов проекта не найдены", other: "{n} файла проекта не найдены" },
    "missing.hint": "Покажите, куда переехала папка: Gargona найдёт файлы по имени, размеру и содержимому.",
    "folder": "Указать папку…",
    "find": "Найти…",
    "check": "Проверить снова",
    "more": { one: "и ещё {n}", few: "и ещё {n}", many: "и ещё {n}", other: "и ещё {n}" },
    "relinked": { one: "Найден {n} файл", few: "Найдено {n} файла", many: "Найдено {n} файлов", other: "Найдено {n} файла" },
    "none": "В этой папке нужных файлов нет",
    "force": "«{name}»: в выбранном файле другое содержимое. Всё равно использовать его?",
    "compositions": { one: "{n} композиция ссылается на файлы по абсолютному пути", few: "{n} композиции ссылаются на файлы по абсолютному пути", many: "{n} композиций ссылаются на файлы по абсолютному пути", other: "{n} композиции ссылаются на файлы по абсолютному пути" },
    "compositions.hint": "Попросите Claude переписать их на адреса gargona://asset (assets_check, motion_update).",
  },
  {
    "missing": { one: "Loyihaning {n} ta fayli topilmadi", other: "Loyihaning {n} ta fayli topilmadi" },
    "missing.hint": "Papka qayerga koʻchganini koʻrsating: Gargona fayllarni nomi, hajmi va mazmuni boʻyicha topadi.",
    "folder": "Papkani koʻrsatish…",
    "find": "Topish…",
    "check": "Qayta tekshirish",
    "more": { one: "va yana {n}", other: "va yana {n}" },
    "relinked": { one: "{n} ta fayl topildi", other: "{n} ta fayl topildi" },
    "none": "Bu papkada kerakli fayllar yoʻq",
    "force": "«{name}»: tanlangan faylning mazmuni boshqa. Baribir undan foydalanilsinmi?",
    "compositions": { one: "{n} ta kompozitsiya fayllarga absolyut yoʻl bilan murojaat qiladi", other: "{n} ta kompozitsiya fayllarga absolyut yoʻl bilan murojaat qiladi" },
    "compositions.hint": "Claude dan ularni gargona://asset manzillariga oʻtkazishni soʻrang (assets_check, motion_update).",
  },
  {
    "missing": { one: "{n} project file is missing", other: "{n} project files are missing" },
    "missing.hint": "Show where the folder moved: Gargona finds the files by name, size and content.",
    "folder": "Choose folder…",
    "find": "Find…",
    "check": "Check again",
    "more": { one: "and {n} more", other: "and {n} more" },
    "relinked": { one: "Found {n} file", other: "Found {n} files" },
    "none": "The files are not in this folder",
    "force": "“{name}”: the chosen file has other content. Use it anyway?",
    "compositions": { one: "{n} composition names files by absolute path", other: "{n} compositions name files by absolute path" },
    "compositions.hint": "Ask Claude to rewrite them as gargona://asset addresses (assets_check, motion_update).",
  },
);

const SHOWN = 4;

export function AssetRelinkBanner() {
  useLang();
  const projectId = useStore((s) => s.project?.id);
  const mediaCount = useStore((s) => s.project?.media.length || 0);
  const [issues, setIssues] = useState<Issues | null>(null);
  const [busy, setBusy] = useState(false);
  const check = useCallback(async () => {
    const r = await rpc<Issues>("assets.check", {}, { silent: true });
    setIssues(r && Array.isArray(r.missing) ? { missing: r.missing, compositions: Array.isArray(r.compositions) ? r.compositions : [] } : null);
  }, []);
  useEffect(() => {
    if (projectId) void check();
    else setIssues(null);
  }, [projectId, mediaCount, check]);
  if (!issues || (!issues.missing.length && !issues.compositions.length)) return null;

  const fromFolder = async () => {
    const dir = await window.gargona.dialog.openFolder?.().catch(() => null);
    if (!dir) return;
    setBusy(true);
    try {
      const r = await rpc<{ relinked: unknown[] }>("assets.relink", { folder: dir });
      if (r) toast(r.relinked.length ? am.t("relinked", { n: r.relinked.length }) : am.t("none"), "info");
    } finally {
      setBusy(false);
      await check();
    }
  };
  const findOne = async (a: Issues["missing"][number]) => {
    const picked = await window.gargona.dialog.openMedia().catch(() => [] as string[]);
    const file = picked?.[0];
    if (!file) return;
    setBusy(true);
    try {
      let r = await window.gargona.rpc("assets.relink", { assetId: a.id, path: file });
      if (r.error && /not the same file/i.test(r.error) && window.confirm(am.t("force", { name: a.name }))) r = await window.gargona.rpc("assets.relink", { assetId: a.id, path: file, force: true });
      if (r.error && !/not the same file/i.test(r.error)) toast(r.error, "error");
      else if (!r.error) toast(am.t("relinked", { n: 1 }), "info");
    } finally {
      setBusy(false);
      await check();
    }
  };

  return (
    <div className="sd-relink" role="status" data-relink="">
      {issues.missing.length > 0 && (
        <>
          <p className="sd-relink-title">
            <Icon name="warning" size={14} />
            {am.t("missing", { n: issues.missing.length })}
          </p>
          <p className="sd-relink-hint">{am.t("missing.hint")}</p>
          <ul className="sd-relink-list">
            {issues.missing.slice(0, SHOWN).map((a) => (
              <li key={a.id} title={a.path}>
                <span className="sd-relink-name">{a.name}</span>
                <Button size="s" variant="ghost" disabled={busy} onClick={() => void findOne(a)}>
                  {am.t("find")}
                </Button>
              </li>
            ))}
            {issues.missing.length > SHOWN && <li className="sd-relink-more">{am.t("more", { n: issues.missing.length - SHOWN })}</li>}
          </ul>
          <div className="sd-relink-actions">
            <Button size="s" icon="folder" disabled={busy} loading={busy} onClick={() => void fromFolder()}>
              {am.t("folder")}
            </Button>
            <Button size="s" variant="ghost" icon="refresh" disabled={busy} onClick={() => void check()}>
              {am.t("check")}
            </Button>
          </div>
        </>
      )}
      {issues.compositions.length > 0 && (
        <p className="sd-relink-hint" title={issues.compositions.map((c) => `${c.name}: ${c.paths.join(", ")}`).join("\n")}>
          {am.t("compositions", { n: issues.compositions.length })}. {am.t("compositions.hint")}
        </p>
      )}
    </div>
  );
}

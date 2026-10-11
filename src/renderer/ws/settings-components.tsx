// Settings › Компоненты (a compact list of the app's own tools: state, version, install, cancel,
// remove, retry; «Подготовка студии» and the folder) and the update rows of «О программе» (version,
// «Проверить обновления», state, «Перезапустить и обновить», release notes).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Icon, fmt, toast as uiToast, useLang, useT } from "../../renderer-next";
import {
  CATALOG,
  appInfo,
  cancelComponent,
  checkUpdates,
  componentBenefit,
  componentName,
  componentsFolder,
  errorText,
  installComponent,
  installMany,
  isUsable,
  progressOf,
  removeComponent,
  restartToUpdate,
  setupMessages,
  sizeText,
  stageText,
  useComponents,
  useUpdate,
  type ComponentId,
  type ComponentInfo,
} from "../../renderer-next/setup";
import { openSetup } from "../shell/nav";
import { Group, Head, Row, StatusPill } from "./settings-kit";
import "./setup.css";

const FALLBACK_FOLDER = "~\\.gargona\\components";

/** The app version: window.gargona.app (packaged builds), else system.user (older preloads). */
export function useAppVersion(): string | null {
  const [v, setV] = useState<string | null>(() => appInfo()?.version || null);
  useEffect(() => {
    if (v) return;
    let live = true;
    void window.gargona.systemUser?.().then((u) => live && setV(u?.version || null)).catch(() => {});
    return () => {
      live = false;
    };
  }, [v]);
  return v;
}

function Glyph({ id }: { id: ComponentId }) {
  const meta = CATALOG.find((m) => m.id === id)!;
  return (
    <span className="set-head-glyph" aria-hidden="true">
      {typeof meta.glyph === "string" ? <Icon name={meta.glyph} size={16} /> : <b className="set-comp-letters">{meta.glyph.letters}</b>}
    </span>
  );
}

function ComponentRow({ c, queued }: { c: ComponentInfo; queued: boolean }) {
  const t = useT();
  const tm = setupMessages.useT();
  const lang = useLang();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = componentName(tm, c.id);
  const installing = c.state === "installing";
  const failed = c.state === "error" && c.errorCode !== "cancelled";
  const p = progressOf(c);
  const stage = installing ? stageText(tm, lang, c) : "";

  let hint: ReactNode;
  if (installing) hint = <span className="set-comp-stage">{stage}</span>;
  else if (queued) hint = tm("st.queued");
  else if (failed) hint = <span className="set-comp-err">{errorText(tm, lang, c)}</span>;
  else if (c.state === "ready") hint = [tm("st.ready"), c.version ? tm("version", { v: c.version }) : null].filter(Boolean).join(" · ");
  else if (c.state === "external") hint = [c.source === "dev" ? tm("st.dev") : tm("st.external"), c.version ? tm("version", { v: c.version }) : null, c.path ? c.path : null].filter(Boolean).join(" · ");
  else hint = `${componentBenefit(tm, c.id)} ${tm("size", { size: sizeText(lang, c.sizeHint) })}`;

  let control: ReactNode;
  if (confirm) {
    control = (
      <>
        <Button size="s" variant="ghost" onClick={() => setConfirm(false)}>
          {t("common.cancel")}
        </Button>
        <Button
          size="s"
          variant="danger"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            const r = await removeComponent(c.id);
            setBusy(false);
            setConfirm(false);
            if (r.ok) uiToast({ tone: "info", text: tm("set.removed", { name }) });
            else if (r.error) uiToast({ tone: "error", text: tm("err.failed", { reason: r.error }) });
          }}
        >
          {tm("remove")}
        </Button>
      </>
    );
  } else if (installing || queued) {
    control = (
      <>
        {installing && p !== undefined && <span className="set-comp-pct g-num">{fmt.formatPercent(lang, Math.floor(p * 100))}</span>}
        <Button size="s" variant="ghost" onClick={() => void cancelComponent(c.id)} aria-label={tm("cancelOf", { name })}>
          {tm("cancel")}
        </Button>
      </>
    );
  } else if (c.state === "ready") {
    control = (
      <>
        <StatusPill tone="ok">{tm("st.ready")}</StatusPill>
        {c.source === "components" && (
          <Button size="s" variant="ghost" onClick={() => setConfirm(true)} aria-label={`${tm("remove")}: ${name}`}>
            {tm("remove")}
          </Button>
        )}
      </>
    );
  } else if (c.state === "external") {
    control = <StatusPill tone="neutral">{tm("set.inSystem")}</StatusPill>;
  } else if (failed) {
    control = (
      <Button size="s" icon="refresh" onClick={() => void installComponent(c.id)}>
        {tm("retry")}
      </Button>
    );
  } else {
    control = (
      <Button size="s" onClick={() => void (c.required || CATALOG.find((m) => m.id === c.id)?.group === "need" ? installMany([c.id]) : installComponent(c.id))} aria-label={`${tm("install")}: ${name}`}>
        {tm("install")}
      </Button>
    );
  }

  return (
    <div className="set-comp-row" data-state={queued && !installing ? "queued" : c.state} data-component={c.id} aria-busy={installing || undefined}>
      <Glyph id={c.id} />
      <div className="set-row-text">
        <div className="set-row-label">
          {name}
          {c.required && <span className="set-tag">{tm("required")}</span>}
        </div>
        <div className="set-row-hint">{confirm ? tm("set.confirmRemove", { name }) : hint}</div>
        {installing && (
          <div
            className="gs-track set-comp-track"
            role="progressbar"
            aria-label={tm("progressOf", { name, stage })}
            aria-valuemin={p === undefined ? undefined : 0}
            aria-valuemax={p === undefined ? undefined : 100}
            aria-valuenow={p === undefined ? undefined : Math.round(p * 100)}
            aria-valuetext={stage}
            data-indeterminate={p === undefined ? "" : undefined}
          >
            <i style={{ transform: `scaleX(${p ?? 0})` }} />
          </div>
        )}
      </div>
      <div className="set-inline">{control}</div>
    </div>
  );
}

export function ComponentsSection({ onLeave }: { onLeave: () => void }) {
  const tm = setupMessages.useT();
  const snap = useComponents();
  const folder = componentsFolder(snap.items);
  const where = folder || FALLBACK_FOLDER;
  const need = CATALOG.filter((m) => m.group === "need").map((m) => snap.byId[m.id]);
  const optional = CATALOG.filter((m) => m.group === "optional").map((m) => snap.byId[m.id]);
  const row = (c: ComponentInfo) => <ComponentRow key={c.id} c={c} queued={snap.queued.includes(c.id)} />;
  const ready = need.filter(isUsable).length;

  if (snap.loaded && !snap.available) {
    return (
      <>
        <Head title={tm("set.nav")} />
        <p className="set-empty">{tm("set.unavailable")}</p>
      </>
    );
  }

  return (
    <>
      <Head title={tm("set.nav")} sub={tm("set.sub", { path: where })} />
      <Group label={`${tm("group.need")} · ${tm("overall", { done: ready, n: need.length })}`}>{need.map(row)}</Group>
      <Group label={tm("group.optional")}>{optional.map(row)}</Group>
      <Group>
        <Row label={tm("set.open")} hint={tm("set.open.hint")}>
          <Button
            size="s"
            icon="download"
            onClick={() => {
              onLeave();
              window.setTimeout(() => openSetup(), 80);
            }}
          >
            {tm("set.open.do")}
          </Button>
        </Row>
        <Row label={tm("set.folder")} hint={<span className="set-path">{where}</span>}>
          {folder && (
            <Button size="s" variant="ghost" icon="folder" onClick={() => void window.gargona.showItem(folder)}>
              {tm("set.folder.do")}
            </Button>
          )}
        </Row>
      </Group>
    </>
  );
}

/** «О программе» › Обновления: version, state, check, restart, release notes. */
export function UpdatesGroup({ version }: { version: string | null }) {
  const tm = setupMessages.useT();
  const lang = useLang();
  const { available, info, restarting } = useUpdate();
  const v = info.version ?? "";
  const pct = fmt.formatPercent(lang, Math.floor((info.progress ?? 0) * 100));
  const hint =
    !available || info.state === "disabled"
      ? tm("about.st.disabled")
      : info.state === "checking"
        ? tm("about.st.checking")
        : info.state === "none"
          ? tm("about.st.none")
          : info.state === "available"
            ? tm("about.st.available", { v })
            : info.state === "downloading"
              ? tm("about.st.downloading", { v, p: pct })
              : info.state === "ready"
                ? tm("about.st.ready", { v })
                : info.state === "error"
                  ? tm("about.st.error", { reason: (info.error || "").slice(0, 160) })
                  : tm("about.st.idle");
  const canCheck = available && info.state !== "disabled" && info.state !== "downloading" && info.state !== "ready";
  return (
    <Group label={tm("about.updates")}>
      <Row label={version ? tm("about.version", { v: version }) : tm("about.updates")} hint={<span data-update-state={info.state}>{hint}</span>}>
        {info.state === "ready" ? (
          <Button size="s" variant="primary" icon="refresh" loading={restarting} onClick={() => void restartToUpdate()}>
            {tm("about.restart")}
          </Button>
        ) : canCheck ? (
          <Button size="s" icon="refresh" loading={info.state === "checking"} onClick={() => void checkUpdates()}>
            {tm("about.check")}
          </Button>
        ) : info.state === "downloading" ? (
          <div
            className="gs-track set-upd-track"
            role="progressbar"
            aria-label={tm("about.st.downloading", { v, p: pct })}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((info.progress ?? 0) * 100)}
          >
            <i style={{ transform: `scaleX(${info.progress ?? 0})` }} />
          </div>
        ) : undefined}
      </Row>
      {info.notes && (info.state === "ready" || info.state === "downloading" || info.state === "available") && (
        <Row label={tm("about.notes", { v })} stack>
          <div className="set-notes">{info.notes}</div>
        </Row>
      )}
    </Group>
  );
}

/** Settings › Claude: «Установить» for a missing Claude Code (components.install("claude")), then its stage. */
export function ClaudeInstallInline({ onDone }: { onDone: () => void }) {
  const tm = setupMessages.useT();
  const lang = useLang();
  const snap = useComponents();
  const c = snap.byId.claude;
  const prev = useRef(c.state);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const was = prev.current;
    prev.current = c.state;
    if (was === "installing" && c.state !== "installing") done.current();
  }, [c.state]);
  if (!snap.available) return null;
  if (c.state === "installing") {
    const p = progressOf(c);
    return (
      <>
        <span className="set-comp-stage" role="status">
          {stageText(tm, lang, c)}
          {p !== undefined ? ` · ${fmt.formatPercent(lang, Math.floor(p * 100))}` : ""}
        </span>
        <Button size="s" variant="ghost" onClick={() => void cancelComponent("claude")}>
          {tm("cancel")}
        </Button>
      </>
    );
  }
  const failed = c.state === "error" && c.errorCode !== "cancelled";
  return (
    <Button size="s" variant="primary" icon={failed ? "refresh" : "download"} title={failed ? errorText(tm, lang, c) : undefined} onClick={() => void installComponent("claude")}>
      {failed ? tm("retry") : tm("install")}
    </Button>
  );
}

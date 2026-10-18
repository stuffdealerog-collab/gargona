/**
 * /hub — the minimal Hub page for the YouTube API audit (E15.1, part of E9.2; Obsidian «22 Импорт с YouTube»
 * §4.12–4.13, «16 Понимание трендов» §3.1: III.A.1, III.A.2.c, III.A.2.h, III.F.2.a). A signed-in creator
 * connects their OWN channel with Google sign-in (read-only scope) and sees the channel and its latest videos
 * exactly as the API returns them, with YouTube named as the source. The page states what Gargona does with
 * YouTube API data, what it never does (variant C: no downloads, no scraping), what is kept and for how long,
 * how to revoke access (here and in the Google account), and links the YouTube Terms of Service and the
 * Google Privacy Policy. Prerendered for ru/uz/en; the connection card loads in the browser.
 */
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ErrorNote, Notice, Slit } from "../components/Feedback.tsx";
import { IconArrowUpRight } from "../components/Icons.tsx";
import { ConfirmSheet } from "../components/member/ConfirmSheet.tsx";
import { useReveal } from "../components/marketing/useReveal.ts";
import { okina } from "../components/Okina.tsx";
import { useI18n } from "../i18n/index.tsx";
import type { TextKey } from "../i18n/types.ts";
import { api } from "../lib/api.ts";
import { useConfig } from "../lib/config.tsx";
import { useSession } from "../lib/session.tsx";
import type { HubYoutubeView } from "../shared/api-types.ts";
import "../components/marketing/marketing.css";
import "./Hub.css";

export const YOUTUBE_TERMS_URL = "https://www.youtube.com/t/terms";
export const GOOGLE_PRIVACY_URL = "https://policies.google.com/privacy";
export const GOOGLE_PERMISSIONS_URL = "https://security.google.com/settings/security/permissions";

/** ISO 8601 duration (PT1H2M3S) → 1:02:03. */
export function formatDuration(iso: string | null): string {
  const m = iso ? /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso) : null;
  if (!m) return "—";
  const [h, min, s] = [Number(m[1] ?? 0), Number(m[2] ?? 0), Number(m[3] ?? 0)];
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(min)}:${pad(s)}` : `${min}:${pad(s)}`;
}

function External({ href, children }: { href: string; children: string }) {
  const { t } = useI18n();
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <IconArrowUpRight size={14} />
      <span className="sr-only">({t("common.newTab")})</span>
    </a>
  );
}

const DATA_BLOCKS: Array<{ title: TextKey; items: TextKey[] }> = [
  { title: "hub.data.what.title", items: ["hub.data.what.1", "hub.data.what.2", "hub.data.what.3"] },
  { title: "hub.data.why.title", items: ["hub.data.why.1", "hub.data.why.2", "hub.data.why.3"] },
  { title: "hub.data.not.title", items: ["hub.data.not.1", "hub.data.not.2", "hub.data.not.3", "hub.data.not.4", "hub.data.not.5"] },
  { title: "hub.data.keep.title", items: ["hub.data.keep.1", "hub.data.keep.2", "hub.data.keep.3", "hub.data.keep.4"] },
];

export default function Hub() {
  const { t } = useI18n();
  const config = useConfig();
  const root = useRef<HTMLDivElement>(null);
  useReveal(root);
  const support = config?.supportEmail ? `mailto:${config.supportEmail}?subject=YouTube` : config?.supportTelegram ? `https://t.me/${config.supportTelegram}` : null;

  return (
    <div className="mk mk-page mk-hub" ref={root}>
      <section className="mk-page__hero" aria-labelledby="hub-h1">
        <div className="mk-container mk-hub__hero">
          <span className="mk-eyebrow">{t("hub.eyebrow")}</span>
          <h1 id="hub-h1" className="mk-page__title">
            {okina(t("hub.title"))}
          </h1>
          <p className="mk-lead mk-page__lead">{t("hub.lead")}</p>
        </div>
      </section>

      <section className="mk-container mk-page__block" aria-labelledby="hub-connect">
        <ConnectCard />
      </section>

      <section id="youtube-data" className="mk-container mk-page__block" aria-labelledby="hub-data">
        <h2 id="hub-data" className="mk-h2 mk-page__h2">
          {okina(t("hub.data.title"))}
        </h2>
        <p className="mk-body mk-hub__lead">{t("hub.data.lead")}</p>
        <div className="mk-hub__grid">
          {DATA_BLOCKS.map((b) => (
            <article key={b.title} className="mk-card mk-hub__block">
              <h3 className="mk-h3">{t(b.title)}</h3>
              <ul className="mk-hub__list">
                {b.items.map((k) => (
                  <li key={k} className="mk-body">
                    {t(k)}
                  </li>
                ))}
              </ul>
            </article>
          ))}
          <article className="mk-card mk-hub__block" id="revoke">
            <h3 className="mk-h3">{t("hub.data.revoke.title")}</h3>
            <ul className="mk-hub__list">
              <li className="mk-body">{t("hub.data.revoke.1")}</li>
              <li className="mk-body">
                {t("hub.data.revoke.2")} <External href={GOOGLE_PERMISSIONS_URL}>security.google.com</External>
              </li>
            </ul>
          </article>
          <article className="mk-card mk-hub__block">
            <h3 className="mk-h3">{t("hub.others.title")}</h3>
            <p className="mk-body">{t("hub.others.text")}</p>
          </article>
        </div>
      </section>

      <section className="mk-container mk-page__block mk-hub__docs" aria-labelledby="hub-docs">
        <div>
          <h2 id="hub-docs" className="mk-h3">
            {t("hub.links.title")}
          </h2>
          <ul className="mk-hub__links">
            <li>
              <Link to="/legal/privacy#youtube">{t("hub.links.privacy")}</Link>
            </li>
            <li>
              <External href={YOUTUBE_TERMS_URL}>{t("hub.links.youtubeTerms")}</External>
            </li>
            <li>
              <External href={GOOGLE_PRIVACY_URL}>{t("hub.links.googlePrivacy")}</External>
            </li>
            <li>
              <External href={GOOGLE_PERMISSIONS_URL}>{t("hub.links.googlePermissions")}</External>
            </li>
          </ul>
        </div>
        <div>
          <h2 className="mk-h3">{t("hub.contact.title")}</h2>
          <p className="mk-body">{t("hub.contact.text")}</p>
          {support ? (
            <p className="mk-body">
              <External href={support}>{config?.supportEmail ?? `@${config?.supportTelegram}`}</External>
            </p>
          ) : (
            <p className="mk-meta">{t("hub.contact.none")}</p>
          )}
          <p className="mk-meta">{t("hub.contact.publisher")}</p>
        </div>
      </section>
    </div>
  );
}

function ConnectCard() {
  const { t, fmt } = useI18n();
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<HubYoutubeView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const signedIn = Boolean(me);
  const result = params.get("youtube");

  useEffect(() => {
    let alive = true;
    api<HubYoutubeView>("/api/hub/youtube").then(
      (v) => alive && setView(v),
      (e) => alive && setError(e),
    );
    return () => {
      alive = false;
    };
  }, [signedIn]);

  const resultText: Record<string, TextKey> = {
    connected: "hub.result.connected",
    denied: "hub.result.denied",
    error: "hub.result.error",
    region: "hub.result.region",
  };

  return (
    <div className="mk-card mk-hub__connect">
      <h2 id="hub-connect" className="mk-h3">
        {t("hub.connect.title")}
      </h2>
      <p className="mk-body">{t("hub.connect.lead")}</p>
      {result && resultText[result] && (
        <Notice tone={result === "connected" ? "ok" : "warn"}>
          <span>{t(resultText[result])}</span>{" "}
          <button type="button" className="mk-hub__dismiss" onClick={() => setParams({}, { replace: true })}>
            {t("common.close")}
          </button>
        </Notice>
      )}
      {done && <Notice tone="ok">{done}</Notice>}
      {!view && !error && <Slit label={t("common.loading")} />}
      <ErrorNote error={error} />
      {view && !view.available && <Notice tone="info">{t("hub.connect.unavailable")}</Notice>}
      {view && view.available && !view.enabled && <Notice tone="warn">{t("hub.connect.off")}</Notice>}
      {view && view.blockedReason && <Notice tone="info">{t("hub.connect.region")}</Notice>}
      {view && view.available && view.enabled && !view.blockedReason && !view.connected && (
        <div className="mk-btn-row">
          {signedIn ? (
            <a className="btn btn--primary btn--xl" href="/api/hub/youtube/start">
              {t("hub.connect.google")}
            </a>
          ) : (
            <Link className="btn btn--primary btn--xl" to="/login?next=/hub">
              {t("hub.connect.signin")}
            </Link>
          )}
        </div>
      )}
      {view?.connected && view.channel && (
        <div className="mk-hub__channel">
          <div className="mk-hub__channel-head">
            <p className="mk-h3">
              <a href={`https://www.youtube.com/channel/${encodeURIComponent(view.channel.id)}`} target="_blank" rel="noopener noreferrer">
                {view.channel.title}
              </a>
            </p>
            <p className="mk-meta">{t("hub.channel.connected", { date: fmt.date(view.channel.connectedAt) })}</p>
          </div>
          <dl className="mk-hub__stats">
            <div>
              <dt>{t("hub.channel.subscribers")}</dt>
              <dd>{view.channel.subscribers == null ? t("hub.channel.hidden") : fmt.number(view.channel.subscribers)}</dd>
            </div>
            <div>
              <dt>{t("hub.channel.videos")}</dt>
              <dd>{view.channel.videos == null ? "—" : fmt.number(view.channel.videos)}</dd>
            </div>
            <div>
              <dt>{t("hub.channel.views")}</dt>
              <dd>{view.channel.views == null ? "—" : fmt.number(view.channel.views)}</dd>
            </div>
          </dl>
          <h3 className="mk-h3">{t("hub.videos.title")}</h3>
          {view.videos.length === 0 ? (
            <p className="mk-meta">{t("hub.videos.empty")}</p>
          ) : (
            <div className="mk-hub__table">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t("hub.videos.col.title")}</th>
                    <th scope="col">{t("hub.videos.col.published")}</th>
                    <th scope="col" className="num">
                      {t("hub.videos.col.duration")}
                    </th>
                    <th scope="col" className="num">
                      {t("hub.videos.col.views")}
                    </th>
                    <th scope="col" className="num">
                      {t("hub.videos.col.likes")}
                    </th>
                    <th scope="col" className="num">
                      {t("hub.videos.col.comments")}
                    </th>
                    <th scope="col">
                      <span className="sr-only">{t("hub.videos.studio")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {view.videos.map((v) => (
                    <tr key={v.id}>
                      <td>
                        <a href={`https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`} target="_blank" rel="noopener noreferrer">
                          {v.title}
                        </a>
                      </td>
                      <td className="num">{v.publishedAt ? fmt.dateShort(v.publishedAt) : "—"}</td>
                      <td className="num">{formatDuration(v.duration)}</td>
                      <td className="num">{v.views == null ? "—" : fmt.number(v.views)}</td>
                      <td className="num">{v.likes == null ? "—" : fmt.number(v.likes)}</td>
                      <td className="num">{v.comments == null ? "—" : fmt.number(v.comments)}</td>
                      <td>
                        <a href={`https://studio.youtube.com/video/${encodeURIComponent(v.id)}/edit`} target="_blank" rel="noopener noreferrer">
                          YouTube Studio
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mk-meta mk-hub__attribution">
            {t("hub.attribution")} <External href="https://www.youtube.com">YouTube</External>
          </p>
          <div className="mk-btn-row">
            <button type="button" className="btn btn--secondary btn--m" onClick={() => setConfirm(true)}>
              {t("hub.disconnect")}
            </button>
          </div>
        </div>
      )}
      <p className="mk-meta">
        {t("hub.connect.terms")} <External href={YOUTUBE_TERMS_URL}>YouTube</External> · <External href={GOOGLE_PRIVACY_URL}>Google</External>
      </p>
      <ConfirmSheet
        open={confirm}
        title={t("hub.disconnect.title")}
        body={t("hub.disconnect.body")}
        confirmLabel={t("hub.disconnect")}
        danger
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          await api("/api/hub/youtube/disconnect", { method: "POST" });
          setDone(t("hub.disconnect.done"));
          setView(await api<HubYoutubeView>("/api/hub/youtube"));
        }}
      />
    </div>
  );
}

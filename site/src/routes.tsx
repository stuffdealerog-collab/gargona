/**
 * Route table, shared by the browser router (router.tsx) and the build-time prerender
 * (entry-prerender.tsx). Add a page: create src/pages/<Name>.tsx (default export), add it here, add
 * its head metadata to src/config/seo.ts (title/description keys, index or noindex) and its strings
 * to the dictionaries.
 *
 * Two shells: the public site <Layout/> (header, footer) and the member area <MemberLayout/> (rail +
 * islands, DESIGN.md §8.3) for /app/* and /admin. Both show <RouteError/> instead of crashing.
 *
 * Pages load lazily. A page declares the dictionary parts it needs (member strings load with member
 * pages). Before the first render main.tsx preloads the page of the current URL, so the server's
 * prerendered HTML is replaced by the same page at once, never by a loading placeholder.
 */
import { Suspense, type ComponentType } from "react";
import { matchRoutes, Navigate, type RouteObject } from "react-router";
import { Layout } from "./components/Layout.tsx";
import { RouteError } from "./components/RouteError.tsx";
import { getActiveLocale, loadDict, type DictPart } from "./i18n/dicts.ts";
import { lazyWithPreload, type Preloadable } from "./lib/lazy.tsx";
import Home, { preloadHome } from "./pages/Home.tsx";

type Module = { default: ComponentType };
export type PageComponent = Preloadable;

/** A lazily loaded page (with its dictionary parts) that main.tsx can preload before rendering. */
function page(load: () => Promise<Module>, parts: DictPart[] = []): PageComponent {
  return lazyWithPreload(load, () => Promise.all(parts.map((p) => loadDict(getActiveLocale(), p))));
}

const member: DictPart[] = ["member"];

export const Pricing = page(() => import("./pages/Pricing.tsx"));
export const Download = page(() => import("./pages/Download.tsx"));
export const Hub = page(() => import("./pages/Hub.tsx"));
export const Founders = page(() => import("./pages/Founders.tsx"));
export const Where = page(() => import("./pages/Where.tsx"));
const Handoff = page(() => import("./pages/Handoff.tsx"));
const Login = page(() => import("./pages/Login.tsx"), member);
const LoginEmail = page(() => import("./pages/LoginEmail.tsx"));
const Activate = page(() => import("./pages/Activate.tsx"), member);
const Checkout = page(() => import("./pages/Checkout.tsx"), member);
const MockPay = page(() => import("./pages/MockPay.tsx"), member);
const Legal = page(() => import("./pages/Legal.tsx"));
const Waitlist = page(() => import("./pages/Waitlist.tsx"));
const NotFound = page(() => import("./pages/NotFound.tsx"));

const MemberLayout = page(() => import("./pages/app/MemberLayout.tsx"), member);
const Overview = page(() => import("./pages/app/Overview.tsx"), member);
const AppDownload = page(() => import("./pages/app/AppDownload.tsx"), member);
const Devices = page(() => import("./pages/app/Devices.tsx"), member);
const Billing = page(() => import("./pages/app/Billing.tsx"), member);
const Credits = page(() => import("./pages/app/Credits.tsx"), member);
const Help = page(() => import("./pages/app/Help.tsx"), member);
const Admin = page(() => import("./pages/Admin.tsx"), member);
const AdminShell = page(() => import("./pages/admin/AdminShell.tsx"), member);

/** Pages the production server prerenders per locale (public, the same for every visitor). */
export const PRERENDERED_PATHS = ["/", "/pricing", "/download", "/hub", "/founders", "/where"] as const;

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
      { path: "/", element: <Home /> },
      { path: "/pricing", element: <Pricing /> },
      { path: "/download", element: <Download /> },
      { path: "/hub", element: <Hub /> },
      { path: "/founders", element: <Founders /> },
      { path: "/where", element: <Where /> },
      { path: "/h/:code", element: <Handoff /> },
      { path: "/login", element: <Login /> },
      { path: "/login/email", element: <LoginEmail /> },
      { path: "/activate", element: <Activate /> },
      { path: "/checkout/:plan", element: <Checkout /> },
      { path: "/mock-pay/:checkoutId", element: <MockPay /> },
      { path: "/legal/:doc", element: <Legal /> },
      { path: "/waitlist", element: <Waitlist /> },
      { path: "*", element: <NotFound /> },
    ],
  },
  {
    element: (
      <Suspense fallback={<div className="m-boot" />}>
        <MemberLayout />
      </Suspense>
    ),
    errorElement: <RouteError />,
    children: [
      { path: "/app", element: <Overview /> },
      { path: "/app/download", element: <AppDownload /> },
      { path: "/app/devices", element: <Devices /> },
      { path: "/app/billing", element: <Billing /> },
      { path: "/app/credits", element: <Credits /> },
      { path: "/app/payments", element: <Navigate to="/app/billing" replace /> },
      { path: "/app/help", element: <Help /> },
    ],
  },
  {
    // К0b: the admin has its own frame and session (a passkey sign-in), not the member shell's cabinet session
    element: (
      <Suspense fallback={<div className="m-boot" />}>
        <AdminShell />
      </Suspense>
    ),
    errorElement: <RouteError />,
    children: [{ path: "/admin", element: <Admin /> }],
  },
];

const PAGES_BY_PATH: Array<[RegExp, PageComponent[]]> = [
  [/^\/pricing\/?$/, [Pricing]],
  [/^\/download\/?$/, [Download]],
  [/^\/hub\/?$/, [Hub]],
  [/^\/founders\/?$/, [Founders]],
  [/^\/where\/?$/, [Where]],
  [/^\/h\/[^/]+\/?$/, [Handoff]],
  [/^\/login\/email\/?$/, [LoginEmail]],
  [/^\/login\/?$/, [Login]],
  [/^\/activate\/?$/, [Activate]],
  [/^\/checkout\/[^/]+\/?$/, [Checkout]],
  [/^\/mock-pay\/[^/]+\/?$/, [MockPay]],
  [/^\/legal\/[^/]+\/?$/, [Legal]],
  [/^\/waitlist\/?$/, [Waitlist]],
  [/^\/app\/?$/, [MemberLayout, Overview]],
  [/^\/app\/download\/?$/, [MemberLayout, AppDownload]],
  [/^\/app\/devices\/?$/, [MemberLayout, Devices]],
  [/^\/app\/(billing|payments)\/?$/, [MemberLayout, Billing]],
  [/^\/app\/credits\/?$/, [MemberLayout, Credits]],
  [/^\/app\/help\/?$/, [MemberLayout, Help]],
  [/^\/admin\/?$/, [AdminShell, Admin]],
];

/** Load the code (and dictionary parts) of the page at `pathname` before rendering it. */
export function preloadPath(pathname: string): Promise<unknown> {
  const hit = PAGES_BY_PATH.find(([re]) => re.test(pathname));
  if (hit) return Promise.all(hit[1].map((p) => p.preload()));
  // "/" is in the main bundle (its hero animation is preloaded); anything unknown is the 404 page
  return matchRoutes(routes, pathname)?.some((m) => m.route.path === "/") ? preloadHome() : NotFound.preload();
}

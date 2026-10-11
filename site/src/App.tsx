import { RouterProvider } from "react-router/dom";
import type { Locale } from "./i18n/locales.ts";
import { I18nProvider } from "./i18n/index.tsx";
import { ConfigProvider } from "./lib/config.tsx";
import { SessionProvider } from "./lib/session.tsx";
import { router } from "./router.tsx";
import type { PublicConfig } from "./shared/api-types.ts";

export function App({ locale, config }: { locale: Locale; config: PublicConfig | null }) {
  return (
    <I18nProvider initial={locale}>
      <ConfigProvider initial={config}>
        <SessionProvider>
          <RouterProvider router={router} />
        </SessionProvider>
      </ConfigProvider>
    </I18nProvider>
  );
}

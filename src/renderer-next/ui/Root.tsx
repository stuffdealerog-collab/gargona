// One wrapper for the app root: keeps <html> in sync with prefs + OS (theme.ts) and mounts the
// toast region with translated labels.
//   createRoot(el).render(<UiRoot><App /></UiRoot>)   (after importing "../styles/index.css")
import type { ReactNode } from "react";
import { useT } from "../i18n";
import { useThemeSync } from "../theme";
import { Toaster, type ToastPlacement } from "./Toast";

export function UiRoot({ children, toastPlacement }: { children?: ReactNode; toastPlacement?: ToastPlacement }) {
  useThemeSync();
  const t = useT();
  return (
    <>
      {children}
      <Toaster closeLabel={t("common.close")} placement={toastPlacement} />
    </>
  );
}

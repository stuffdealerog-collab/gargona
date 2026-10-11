/**
 * Language switcher: a menu button listing Русский / Oʻzbekcha / English in their own scripts.
 * Keyboard: Enter/Space/↓ opens, ↑/↓/Home/End move, Enter selects, Esc closes and returns focus.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { LOCALE_INFO, LOCALES, useI18n, type Locale } from "../i18n/index.tsx";
import { IconCheck, IconChevronDown, IconGlobe } from "./Icons.tsx";
import "./LanguageSwitcher.css";

export function LanguageSwitcher({ placement = "down" }: { placement?: "down" | "up" }) {
  const { locale, setLocale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    itemRefs.current[LOCALES.indexOf(locale)]?.focus();
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, locale]);

  const close = (focusButton = true) => {
    setOpen(false);
    if (focusButton) btnRef.current?.focus();
  };

  const choose = (l: Locale) => {
    if (l !== locale) setLocale(l);
    close();
  };

  const onMenuKey = (e: KeyboardEvent) => {
    const items = itemRefs.current.filter(Boolean) as HTMLButtonElement[];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const focusAt = (n: number) => items[(n + items.length) % items.length]?.focus();
    if (e.key === "ArrowDown") (e.preventDefault(), focusAt(i + 1));
    else if (e.key === "ArrowUp") (e.preventDefault(), focusAt(i - 1));
    else if (e.key === "Home") (e.preventDefault(), focusAt(0));
    else if (e.key === "End") (e.preventDefault(), focusAt(items.length - 1));
    else if (e.key === "Escape") (e.preventDefault(), close());
    else if (e.key === "Tab") close(false);
  };

  return (
    <div className="lang" ref={rootRef} data-placement={placement}>
      <button
        ref={btnRef}
        type="button"
        className="btn btn--ghost btn--m lang__button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={t("lang.change", { name: LOCALE_INFO[locale].nativeName })}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <IconGlobe size={16} />
        <span className="lang__code">{LOCALE_INFO[locale].short}</span>
        <IconChevronDown size={14} />
      </button>
      {open && (
        <div className="lang__menu" id={menuId} role="menu" aria-label={t("lang.label")} onKeyDown={onMenuKey}>
          {LOCALES.map((l, i) => (
            <button
              key={l}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={l === locale}
              lang={LOCALE_INFO[l].htmlLang}
              className="lang__item"
              tabIndex={-1}
              onClick={() => choose(l)}
            >
              <span>{LOCALE_INFO[l].nativeName}</span>
              <span className="lang__item-code" aria-hidden="true">
                {l === locale ? <IconCheck size={16} /> : LOCALE_INFO[l].short}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Toolbar «Создать» menu: the Create gallery (DESIGN §5.10) in a popover — motion templates in one
// click, animated captions, and generation through the connected heads. «Открыть в боковой панели»
// keeps it open in the side island's Создать tab (a drawer on narrow windows). Opening moves focus to
// the Claude prompt; Tab stays inside; Esc, a press outside or focus leaving it close it and focus
// returns to the button. While it is open the editor's single-key shortcuts stay quiet (.create-pop is
// one of App's self-closing overlays). Other parts open it with the «gargona:open-create» event.
import { useEffect, useRef, useState } from "react";
import { Button, Icon } from "../../renderer-next";
import CreateGallery from "../ws/CreateGallery";
import { OPEN_CREATE_EVENT, openSideCreate } from "../ws/side-state";
import { m } from "../ws/side.messages";
import "../ws/side.css";

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), a[href]';

export default function CreateMenu() {
  const t = m.useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) btn.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    const onOpen = (e: Event) => {
      if (!ref.current?.offsetParent) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener(OPEN_CREATE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CREATE_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    // focus goes to the prompt: type what you want, or Tab to the cards
    const raf = requestAnimationFrame(() => pop.current?.querySelector<HTMLInputElement>(".sd-cg-prompt input")?.focus({ preventScroll: true }));
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
      // a kit menu or select inside the gallery closes first
      if (document.activeElement?.closest('[role="menu"], [role="listbox"]')) return;
      close(true);
    };
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", esc);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  // Tab and Shift+Tab cycle inside the popover (DESIGN §9.3: dialogs trap and return focus).
  const trap = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !pop.current) return;
    const items = [...pop.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const at = document.activeElement;
    if (e.shiftKey && (at === first || !pop.current.contains(at))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && at === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="create sd-create" ref={ref}>
      <button
        ref={btn}
        type="button"
        className="g-btn create-btn sd-create-btn"
        data-variant="ghost"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-on={open || undefined}
        onClick={() => setOpen(!open)}
        title={t("cg.menuHint")}
      >
        <Icon name="plus" size={16} />
        {t("cg.menuBtn")}
        <Icon name="chevronDown" size={14} className="create-btn-caret" />
      </button>
      {open && (
        <div
          ref={pop}
          className="create-pop g-popover sd-create-pop"
          data-state="open"
          role="dialog"
          aria-modal="false"
          aria-label={t("tab.create")}
          onKeyDown={trap}
          onBlur={(e) => {
            // focus moved to something outside (not a window switch, not a click on nothing)
            const to = e.relatedTarget as Node | null;
            if (to && ref.current && !ref.current.contains(to)) setOpen(false);
          }}
        >
          <CreateGallery variant="popover" onDone={() => setOpen(false)} />
          <div className="sd-create-foot">
            <Button
              size="s"
              variant="ghost"
              icon="panelRight"
              onClick={() => {
                setOpen(false);
                openSideCreate();
              }}
            >
              {t("cg.openSide")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

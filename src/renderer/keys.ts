// Shortcut keys by position (no React, no DOM: test/logic-ui.mjs checks keyOf directly).

/** e.code → the US-layout character, for keys that are not letters (note 27 §2.4: «[» is «х» on Russian). */
const CODE_CHAR: Record<string, string> = { BracketLeft: "[", BracketRight: "]", Comma: ",", Period: ".", Slash: "/", Semicolon: ";", Quote: "'", Backquote: "`", Minus: "-", Equal: "=", Backslash: "\\", IntlBackslash: "\\" };

/**
 * Shortcuts by key position on non-Latin layouts (EN, RU, UZ): Ctrl+K, S, «[» and Ctrl+1 work on the
 * Russian keyboard too. A non-ASCII character takes the key's position from e.code: letters, digits
 * and punctuation (ВЗ.3a).
 */
export function keyOf(e: Pick<KeyboardEvent, "key" | "code">): string {
  const k = e.key.toLowerCase();
  if (k.length === 1 && /[^\x20-\x7e]/.test(k)) {
    if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(e.code)) return e.code.slice(5);
    if (CODE_CHAR[e.code]) return CODE_CHAR[e.code];
  }
  return k;
}

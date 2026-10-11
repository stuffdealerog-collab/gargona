// Building blocks of the Settings sections (DESIGN §5.12): head, group card, row, switch row, status pill.
// Shared by settings-sections.tsx and settings-components.tsx.
import { useId, type ReactNode } from "react";
import { Pill, Switch, type PillTone } from "../../renderer-next";

export function Head({ title, sub }: { title: ReactNode; sub?: ReactNode }) {
  return (
    <header className="set-head">
      <h2 className="set-title">{title}</h2>
      {sub && <p className="set-sub">{sub}</p>}
    </header>
  );
}

export function Group({ label, children }: { label?: ReactNode; children: ReactNode }) {
  return (
    <section className="set-group">
      {label && <h3 className="set-group-label">{label}</h3>}
      <div className="set-card">{children}</div>
    </section>
  );
}

export function Row({ label, hint, children, stack, labelId, field }: { label: ReactNode; hint?: ReactNode; children?: ReactNode; stack?: boolean; labelId?: string; field?: string }) {
  return (
    <div className="set-row" data-stack={stack || undefined} data-inspector-field={field}>
      <div className="set-row-text">
        <div className="set-row-label" id={labelId}>
          {label}
        </div>
        {hint && <div className="set-row-hint">{hint}</div>}
      </div>
      {children !== undefined && <div className="set-row-control">{children}</div>}
    </div>
  );
}

/** A switch row: the whole row is the label, the switch sits on the right. */
export function SwitchRow({ label, hint, checked, onChange, field }: { label: string; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void; field?: string }) {
  const id = useId();
  return (
    <Row label={<label htmlFor={id}>{label}</label>} hint={hint} field={field}>
      <Switch id={id} checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </Row>
  );
}

export function StatusPill({ tone, children }: { tone: PillTone; children: ReactNode }) {
  // ok / warn / danger pills carry their own 6 px dot (§4.5); neutral gets one too
  return (
    <Pill tone={tone} data-dot={tone === "neutral" ? "" : undefined} className="set-status">
      {children}
    </Pill>
  );
}

// Plan chip (DESIGN §5.3): a 28 px ouroboros ring (the arc is the days left, its end carries the
// head) plus «Pro · ещё 23 дня» and the link «Управлять». Trial and Pro: --text-1; ≤ 3 days: --warn,
// «Истекает через 2 дня»; expired: --danger and «Продлить». Click opens Activation (§5.13).
//   variant "rail": the Home rail bottom (232 px rail)
//   variant "pill": the toolbar ⋯ / status area; renders nothing while the licence is fine
import { cx, Tooltip } from "../ui";
import { Ouroboros } from "../brand";
import { Icon } from "../icons";
import { useLicenseLabels } from "./labels";
import type { LicenseView } from "./model";
import "./activation.css";

export interface PlanChipProps {
  view: LicenseView;
  variant?: "rail" | "pill";
  /** open Activation / Settings › Подписка */
  onOpen(): void;
  className?: string;
}

export function PlanChip({ view, variant = "rail", onOpen, className }: PlanChipProps) {
  const labels = useLicenseLabels();
  const text = labels.chip(view);
  const action = labels.chipAction(view);
  const tone = labels.tone(view);
  const detail = labels.detail(view);

  if (variant === "pill") {
    if (view.state === "trial" || view.state === "active") return null;
    const icon = view.state === "expired" ? "lock" : view.state === "offline" ? "globe" : view.state === "none" ? "key" : "clock";
    return (
      <Tooltip label={detail || action}>
        <button type="button" className={cx("act-plan-pill", className)} data-tone={view.tone} onClick={onOpen}>
          <Icon name={icon} size={14} />
          <span>{text}</span>
        </button>
      </Tooltip>
    );
  }

  return (
    <button type="button" className={cx("act-plan-chip", className)} data-tone={view.tone} data-state={view.state} onClick={onOpen} aria-label={`${text}. ${detail ? detail + ". " : ""}${action}`}>
      <Ouroboros value={view.share} size={28} tone={tone} />
      <span className="act-plan-chip-text">
        <span className="act-plan-chip-main">{text}</span>
        <span className="act-plan-chip-link">{action}</span>
      </span>
    </button>
  );
}

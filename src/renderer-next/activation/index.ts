// Activation and subscription UI (DESIGN §5.13, §5.12 › Подписка, §5.3 plan chip).
//   import { Activation, SubscriptionSettings, PlanChip, LicenseNotice, useLicenseStatus,
//            createRpcLicenseClient } from "../renderer-next/activation";
// Styles: ./activation.css is imported by the components (needs ../styles/index.css first).

export { Activation, Welcome, useActivationFlow, defaultOpenExternal, type ActivationProps } from "./Activation";
export { SubscriptionSettings, type SubscriptionSettingsProps } from "./SubscriptionSettings";
export { SubscriptionSummary, type SubscriptionSummaryProps } from "./SubscriptionSummary";
export { TelegramPanel, type TelegramPanelProps } from "./TelegramPanel";
export { KeyPanel, ActivationAside, type KeyPanelProps } from "./KeyPanel";
// the member card is one brand component (onboarding, activation, Settings, share PNG)
export { MemberCard, type MemberCardProps, type MemberCardData } from "../brand";
export { PlanChip, type PlanChipProps } from "./PlanChip";
export { LicenseNotice, type LicenseNoticeProps } from "./LicenseNotice";
export { QrCode, type QrCodeProps } from "./QrCode";
export { encodeQr, type QrMatrix, type QrEcc, type QrOptions } from "./qr";
export { useLicenseStatus, useDeviceLink, useKeyRedeem, type LicenseState, type DeviceLinkState, type LinkPhase, type KeyRedeemState } from "./useLicense";
export { useLicenseLabels, licenseLabels, type LicenseLabels } from "./labels";
export { createRpcLicenseClient, LICENSE_RPC, type LicenseRpcBridge } from "./rpc-client";
export {
  deriveLicenseView,
  emptyStatus,
  isLicensed,
  daysUntil,
  keyChars,
  keyBody,
  formatKeyBody,
  fullKey,
  isKeyComplete,
  reformatKeyInput,
  formatUserCode,
  toLicenseError,
  DAY_MS,
  EXPIRING_DAYS,
  OFFLINE_GRACE_DAYS,
  KEY_PREFIX,
  KEY_BODY_LEN,
  type LicenseView,
  type LicenseViewState,
  type LicenseTone,
  type LicenseAction,
  type ReadOnlyReason,
} from "./model";
export { am as activationMessages, longDate, sinceDate, memberNo } from "./messages";
export type {
  LicenseClient,
  LicenseStatus,
  LicenseKind,
  LicensePlan,
  BillingPeriod,
  LicenseFeature,
  LicenseHolder,
  LicenseDevices,
  LicenseConnectivity,
  DeviceLink,
  LicenseErrorCode,
  LicenseErrorShape,
  ActivationLinks,
} from "./types";

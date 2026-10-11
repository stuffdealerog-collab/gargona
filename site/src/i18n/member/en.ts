/** Member area, English. Brand: Neyrozumer. Same keys as member/ru.ts (enforced by `MemberDict`). */
import type { MemberDict } from "./ru.ts";

export const memberEn: MemberDict = {
  // shell
  "member.nav.label": "Account sections",
  "member.nav.billing": "Payments",
  "member.toSite": "Website",
  "member.account": "Account: {name}",
  "member.chip.active": "{plan} · {days} left",
  "member.chip.expiring": "Expires in {days}",
  "member.chip.grace": "Grace period · {days}",
  "member.chip.expired": "Subscription ended",
  "member.chip.none": "No subscription",
  "member.chip.manage": "Manage",
  "member.offline.title": "Can't reach the server",
  "member.offline.text":
    "Your account didn't load. Check your connection and try again. Gargona on your computer keeps working offline for {days} after the last subscription check.",
  "member.daysUnit": { one: "day", other: "days" },

  // overview: banners
  "member.banner.paid": "Payment received · {plan} until {date}",
  "member.banner.paidSlow":
    "The payment provider hasn't confirmed yet. It usually takes under a minute, so refresh the page shortly. Your money won't get lost.",
  "member.banner.paidFailed": "The payment did not go through and your access has not changed. Try again or choose another payment method.",
  "member.banner.grace": "Your renewal didn't go through. Access continues for {days}; renew manually to keep working.",
  "member.banner.expired": "Your subscription ended on {date}. Renew it to keep working in Gargona.",
  "member.banner.renew": "Renew",

  // member card
  "member.card.label": "Member card",
  "member.card.number": "#{n}",
  "member.card.no": "Member",
  "member.card.since": "Since",
  "member.card.plan": "Plan",
  "member.card.share": "Share to Telegram",
  "member.card.shareText": "I'm member #{n} of Gargona, the studio where Claude edits.",

  // subscription card
  "member.state.active": "Active",
  "member.state.trial": "Trial",
  "member.state.expiring": "Expiring",
  "member.state.grace": "Grace period",
  "member.state.expired": "Ended",
  "member.state.none": "No subscription",
  "member.sub.until": "until {date}",
  "member.sub.renewsVia": "Renews on {date} · {provider}",
  "member.sub.chargeFailed": "Charge failed on {date} · {provider}",
  "member.sub.oneOff": "No auto-renewal · {source}",
  "member.sub.expiredOn": "Ended on {date}",
  "member.sub.none": "The trial is {days} free, no card needed.",
  "member.sub.noneNoTrial": "Pick a plan; you pay on the payment provider's page.",
  "member.sub.upgrade": "Get Pro",
  "member.sub.choose": "Choose a plan",
  "member.ring.label": "{days} left",
  "member.cancel.body": "You won't be charged again. You can subscribe again at any time.",
  "member.cancel.keep": "Keep renewal",
  "member.cancel.manage": "With this payment method, renewal is turned off on the {provider} page.",

  // app card
  "member.app.title": "App",
  "member.app.line": "Gargona {version} for Windows",
  "member.app.download": "Download",

  // devices
  "member.devices.revokeLabel": "Unlink “{name}”",
  "member.devices.revokeTitle": "Unlink “{name}”?",
  "member.devices.revokeBody": "The app on that computer will ask you to sign in again, and the slot frees up for another device.",
  "member.devices.full": "All slots are taken. To link a new computer, unlink an old one.",
  "member.devices.meta": "{platform} · Gargona {version}",
  "member.devices.linked": "linked {date}",
  "member.devices.relinked": "Re-linked {time}: the earlier sign-in on this computer was closed",
  "member.devices.online": "online now",
  "member.devicesPage.lead": "Limit: {count}. Unlink an old one to make room for a new one.",
  "member.devicesPage.offline": "Without internet the app keeps working for {days} after the last subscription check.",
  "member.link.title": "Link a new device",
  "member.link.step1": "Install and open Gargona on the computer.",
  "member.link.step2": "On the Subscription screen, choose “Sign in with Telegram”. The app shows a code.",
  "member.link.step3": "Enter the code here, or open the link from the app.",
  "member.link.continue": "Continue",
  "member.link.orKey": "Or skip the code: type your licence key from Overview into the app.",

  // licence key
  "member.key.hint":
    "Enter this key in Gargona on the Subscription screen to link the computer to your account without signing in with Telegram. Don't share it.",
  "member.key.rotate": "Change key",
  "member.key.rotateTitle": "Change your key?",
  "member.key.rotateBody": "The old key stops working right away. Devices you already linked stay linked.",
  "member.key.rotated": "Key changed. The old one no longer works.",
  "member.key.label": "Your licence key",
  "member.key.redeemLink": "Got an access key from the channel? Redeem it",

  // payments
  "member.payments.all": "All payments",
  "member.billing.title": "Subscription and payments",
  "member.billing.plans": "Plans",
  "member.billing.current": "Your plan",
  "member.billing.choose": "Choose",
  "member.billing.extend": "Extend",
  "member.billing.allPlans": "All plans and comparison",
  "member.redeem.title": "Access key",
  "member.redeem.hint": "Access keys are given out in the channel and for crypto payments. The days are added after your current period.",

  // sign-in methods
  "member.identity.telegram": "Telegram",
  "member.identity.email": "Email",
  "member.identity.verified": "Verified",
  "member.email.why": "Email is used for receipts and for card payments through lava.top.",
  "member.email.send": "Send link",

  // download page
  "member.dl.steps": "Getting started",
  "member.dl.step1": "Download and run the installer.",
  "member.dl.step2": "Open Gargona and choose “Sign in with Telegram”, or enter your licence key.",
  "member.dl.step3": "Confirm the link here on the website. The app activates by itself.",
  "member.dl.released": "Released {date}",
  "member.dl.checksum": "Checksum",

  // help
  "member.help.title": "Help",
  "member.help.lead": "Short answers about your subscription, devices and payments.",
  "member.help.contact": "Contact us",
  "member.help.support": "Support on Telegram",
  "member.help.mail": "Support email",
  "member.faq.activate.q": "How do I activate the app?",
  "member.faq.activate.a":
    "Open Gargona → Subscription → Sign in with Telegram. The app shows a code: confirm it on the linking page or in the bot. Or enter your licence key from Overview.",
  "member.faq.devices.q": "How many computers can I connect?",
  "member.faq.devices.a": "The limit is {count}. Unlink an old device under Devices; the app on it will ask you to sign in again.",
  "member.faq.offline.q": "Does Gargona work offline?",
  "member.faq.offline.a":
    "Yes. The subscription is checked when you're online; without a connection the app keeps working for {days} after the last check.",
  "member.faq.cancel.q": "How do I cancel renewal?",
  "member.faq.cancel.a":
    "Under Payments, choose “Cancel renewal”. Access stays until the end of the paid period. For Tribute and Telegram Stars, cancelling opens on their side.",
  "member.faq.grace.q": "What if a renewal fails?",
  "member.faq.grace.a": "You keep {days} of grace access to renew manually. Your projects live on your computer and stay there.",
  "member.faq.credits.q": "Do I need to buy credits for generations?",
  "member.faq.credits.a": "No. Generations run on your own subscriptions: Claude and the services you connect. We don't sell credits.",
  "member.faq.pay.q": "Where do I enter card details?",
  "member.faq.pay.a":
    "Only on the payment provider's page. We never see or store card details. The available methods are listed on the payment page.",
  "member.faq.refund.q": "How do I get a refund?",
  "member.faq.refund.a": "The terms are in the <refunds>Refunds</refunds> document. Write to support and include the payment date.",

  // sign-in page
  "signin.legal": "By signing in you accept the <offer>terms of service</offer> and the <privacy>privacy policy</privacy>.",
  "signin.dev": "Development mode",
  "signin.devTelegramOff":
    "Telegram sign-in is off: set TELEGRAM_OIDC_CLIENT_ID and TELEGRAM_OIDC_CLIENT_SECRET, or a bot, in .env.",
  "signin.back.checkout": "After signing in you'll return to the payment.",
  "signin.back.activate": "After signing in you'll return to linking your device.",
  "signin.back.app": "After signing in your account opens.",

  // device activation
  "device.k.computer": "Computer",
  "device.k.system": "System",
  "device.k.version": "Version",
  "device.k.code": "Code",
  "device.codeShown": "Code from the app",
  "device.done.title": "Device linked",
  "device.done.ok": "Activated · {plan} until {date}",
  "device.done.trial": "Activated · trial, {days} left",
  "device.done.devices": "My devices",
  "device.done.noAccess": "No subscription yet: get one to start working in the app.",
  "device.denied.hint": "If you didn't start this, there's nothing to do.",
  "device.limit.action": "Open devices",
  "device.toDashboard": "Go to your account",
  "device.again": "Enter another code",

  // checkout
  "pay.redirecting": "Opening the payment page…",
  "pay.active.oneOff": "You have {plan} until {date}. The new period starts after it.",
  "pay.active.recurring":
    "You have {plan} until {date}. If you're switching plans, turn off the old renewal in your account so you don't pay twice.",
  "pay.trial.what": "Everything in Pro for {days}. Then pick a plan, or simply stop using it: nothing is charged.",
  "pay.trial.used": "You've already used the trial. Choose a plan to continue.",
  "pay.allPlans": "All plans",
  "pay.period": "Period",
  "pay.method": "Payment method",
  "pay.secure": "You pay on the provider's page",
  "pay.mock.merchant": "Merchant",
  "pay.mock.order": "Order",

  // admin
  "console.lead": "Keys, users and payments. Visible to admins only.",
  "console.refresh": "Refresh",
  "console.empty": "Nothing here yet.",
  "console.find": "Search",
  "console.keys.list": "Issued keys",
  "console.keys.copyAll": "Copy all",
  "console.keys.revokeTitle": "Revoke key {key}?",
  "console.keys.revokeBody": "The key will no longer activate. Days already added stay with their owner.",
  "console.status.free": "Unused",
  "console.status.used": "Redeemed",
  "console.status.revoked": "Revoked",
  "console.hook.done": "Processed",
  "console.hook.waiting": "Not processed",
};

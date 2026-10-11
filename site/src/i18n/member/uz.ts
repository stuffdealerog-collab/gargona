/**
 * Member area, Uzbek (Latin). oʻ/gʻ use ʻ (U+02BB); the tutuq belgisi (aʼzo, maʼlumot) uses ʼ (U+02BC).
 * Same keys as member/ru.ts (enforced by `MemberDict`).
 */
import type { MemberDict } from "./ru.ts";

export const memberUz: MemberDict = {
  // shell
  "member.nav.label": "Kabinet boʻlimlari",
  "member.nav.billing": "Toʻlovlar",
  "member.toSite": "Saytga",
  "member.account": "Hisob: {name}",
  "member.chip.active": "{plan} · yana {days}",
  "member.chip.expiring": "{days}dan keyin tugaydi",
  "member.chip.grace": "Imtiyozli davr · {days}",
  "member.chip.expired": "Obuna muddati tugadi",
  "member.chip.none": "Obuna yoʻq",
  "member.chip.manage": "Boshqarish",
  "member.offline.title": "Server bilan aloqa yoʻq",
  "member.offline.text":
    "Kabinet yuklanmadi. Internetni tekshirib, qayta urinib koʻring. Kompyuterdagi Gargona obuna oxirgi marta tekshirilganidan keyin {days} davomida internetsiz ishlashda davom etadi.",
  "member.daysUnit": { one: "kun", other: "kun" },

  // overview: banners
  "member.banner.paid": "Toʻlov oʻtdi · {plan}, muddati: {date}",
  "member.banner.paidSlow": "Toʻlov provayderi hali tasdiq yubormadi. Odatda bu bir daqiqadan kam vaqt oladi — sahifani birozdan keyin yangilang, pulingiz yoʻqolmaydi.",
  "member.banner.paidFailed": "Toʻlov oʻtmadi, kirish huquqi oʻzgarmadi. Qayta urinib koʻring yoki boshqa toʻlov usulini tanlang.",
  "member.banner.grace": "Uzaytirish amalga oshmadi. Kirish yana {days} saqlanadi — ish toʻxtamasligi uchun obunani qoʻlda uzaytiring.",
  "member.banner.expired": "Obuna muddati tugadi ({date}). Gargonada ishlashni davom ettirish uchun uni uzaytiring.",
  "member.banner.renew": "Uzaytirish",

  // member card
  "member.card.label": "Aʼzolik kartasi",
  "member.card.number": "№ {n}",
  "member.card.no": "Aʼzo",
  "member.card.since": "Qoʻshilgan",
  "member.card.plan": "Tarif",
  "member.card.share": "Telegramda ulashish",
  "member.card.shareText": "Men Gargonaning № {n} aʼzosiman — bu Claude montaj qiladigan studiya.",

  // subscription card
  "member.state.active": "Faol",
  "member.state.trial": "Sinov muddati",
  "member.state.expiring": "Tugayapti",
  "member.state.grace": "Imtiyozli davr",
  "member.state.expired": "Tugagan",
  "member.state.none": "Obuna yoʻq",
  "member.sub.until": "Amal qilish muddati: {date}",
  "member.sub.renewsVia": "Keyingi toʻlov: {date} · {provider}",
  "member.sub.chargeFailed": "Toʻlov oʻtmadi: {date} · {provider}",
  "member.sub.oneOff": "Avtomatik uzaytirishsiz · {source}",
  "member.sub.expiredOn": "Muddati tugagan: {date}",
  "member.sub.none": "Sinov muddati — {days} bepul, kartasiz.",
  "member.sub.noneNoTrial": "Tarifni tanlang — pul toʻlov provayderining sahifasida oʻtkaziladi.",
  "member.sub.upgrade": "Pro obunasini olish",
  "member.sub.choose": "Tarifni tanlash",
  "member.ring.label": "{days} qoldi",
  "member.cancel.body": "Boshqa pul yechilmaydi. Obunani istalgan vaqtda qayta rasmiylashtirish mumkin.",
  "member.cancel.keep": "Avtomatik uzaytirish qolsin",
  "member.cancel.manage": "Bu toʻlov usulida avtomatik uzaytirish {provider} sahifasida oʻchiriladi.",

  // app card
  "member.app.title": "Ilova",
  "member.app.line": "Windows uchun Gargona {version}",
  "member.app.download": "Yuklab olish",

  // devices
  "member.devices.revokeLabel": "«{name}»ni uzish",
  "member.devices.revokeTitle": "«{name}» uzilsinmi?",
  "member.devices.revokeBody": "Bu kompyuterdagi ilova qayta kirishni soʻraydi, boʻshagan joyga esa boshqa qurilmani ulash mumkin boʻladi.",
  "member.devices.full": "Barcha joylar band. Yangi kompyuterni ulash uchun eskisini uzing.",
  "member.devices.meta": "{platform} · Gargona {version}",
  "member.devices.linked": "ulangan: {date}",
  "member.devices.relinked": "Qayta ulandi ({time}): bu kompyuterdagi avvalgi kirish yopildi",
  "member.devices.online": "hozir onlayn",
  "member.devicesPage.lead": "Cheklov — {count}. Yangisiga joy boʻshatish uchun eskisini uzing.",
  "member.devicesPage.offline": "Internetsiz ilova obuna oxirgi marta tekshirilganidan keyin {days} davomida ishlaydi.",
  "member.link.title": "Yangi qurilmani ulash",
  "member.link.step1": "Kompyuteringizga Gargonani oʻrnating va oching.",
  "member.link.step2": "«Obuna» ekranida «Telegram orqali kirish»ni tanlang — ilova kodni koʻrsatadi.",
  "member.link.step3": "Kodni shu yerga kiriting yoki ilovadagi havolani oching.",
  "member.link.continue": "Davom etish",
  "member.link.orKey": "Kodsiz ham boʻladi: ilovaga «Umumiy» boʻlimidagi litsenziya kalitingizni kiriting.",

  // licence key
  "member.key.hint":
    "Kalitni Gargonadagi «Obuna» ekraniga kiriting — kompyuter Telegram orqali kirmasdan hisobingizga ulanadi. Kalitni boshqalarga bermang.",
  "member.key.rotate": "Kalitni almashtirish",
  "member.key.rotateTitle": "Kalit almashtirilsinmi?",
  "member.key.rotateBody": "Eski kalit darhol ishlamay qoladi. Ulangan qurilmalar ulangan holicha qoladi.",
  "member.key.rotated": "Kalit almashtirildi. Eskisi endi ishlamaydi.",
  "member.key.label": "Litsenziya kalitingiz",
  "member.key.redeemLink": "Kanaldan kirish kaliti oldingizmi? Faollashtirish",

  // payments
  "member.payments.all": "Barcha toʻlovlar",
  "member.billing.title": "Obuna va toʻlovlar",
  "member.billing.plans": "Tariflar",
  "member.billing.current": "Sizning tarifingiz",
  "member.billing.choose": "Tanlash",
  "member.billing.extend": "Uzaytirish",
  "member.billing.allPlans": "Barcha tariflar va taqqoslash",
  "member.redeem.title": "Kirish kaliti",
  "member.redeem.hint": "Kirish kunlari uchun kalitlar kanalda va kriptovalyutada toʻlov uchun beriladi. Kunlar joriy davrdan keyin qoʻshiladi.",

  // sign-in methods
  "member.identity.telegram": "Telegram",
  "member.identity.email": "Email",
  "member.identity.verified": "Tasdiqlangan",
  "member.email.why": "Email cheklar va lava.top orqali karta bilan toʻlash uchun kerak.",
  "member.email.send": "Havola yuborish",

  // download page
  "member.dl.steps": "Qanday boshlash kerak",
  "member.dl.step1": "Oʻrnatuvchini yuklab oling va ishga tushiring.",
  "member.dl.step2": "Gargonani oching va «Telegram orqali kirish»ni tanlang yoki litsenziya kalitini kiriting.",
  "member.dl.step3": "Ulashni shu yerda, saytda tasdiqlang — ilova oʻzi faollashadi.",
  "member.dl.released": "Chiqarilgan sana: {date}",
  "member.dl.checksum": "Nazorat summasi",

  // help
  "member.help.title": "Yordam",
  "member.help.lead": "Obuna, qurilmalar va toʻlov haqida qisqa javoblar.",
  "member.help.contact": "Biz bilan bogʻlanish",
  "member.help.support": "Telegramda qoʻllab-quvvatlash",
  "member.help.mail": "Qoʻllab-quvvatlash pochtasi",
  "member.faq.activate.q": "Ilovani qanday faollashtirish mumkin?",
  "member.faq.activate.a":
    "Gargonani oching → «Obuna» → «Telegram orqali kirish». Ilova kod koʻrsatadi — uni ulash sahifasida yoki botda tasdiqlang. Boshqa usul — «Umumiy» boʻlimidagi litsenziya kalitini kiritish.",
  "member.faq.devices.q": "Nechta kompyuterni ulash mumkin?",
  "member.faq.devices.a": "Cheklov — {count}. Eski qurilma «Qurilmalar» boʻlimida uziladi: undagi ilova qayta kirishni soʻraydi.",
  "member.faq.offline.q": "Gargona internetsiz ishlaydimi?",
  "member.faq.offline.a":
    "Ha. Obuna internetga ulanganda tekshiriladi, internetsiz esa ilova oxirgi tekshiruvdan keyin {days} davomida ishlashda davom etadi.",
  "member.faq.cancel.q": "Avtomatik uzaytirishni qanday bekor qilish mumkin?",
  "member.faq.cancel.a":
    "«Toʻlovlar» boʻlimida «Avtomatik uzaytirishni bekor qilish» tugmasini bosing — kirish toʻlangan davr oxirigacha saqlanadi. Tribute va Telegram Stars uchun bekor qilish ularning tomonida ochiladi.",
  "member.faq.grace.q": "Uzaytirish amalga oshmasa nima boʻladi?",
  "member.faq.grace.a":
    "Qoʻlda uzaytirish uchun yana {days} imtiyozli kirish qoladi. Loyihalar kompyuteringizda saqlanadi va hech qayerga yoʻqolmaydi.",
  "member.faq.credits.q": "Generatsiyalar uchun kredit sotib olish kerakmi?",
  "member.faq.credits.a": "Yoʻq. Generatsiyalar sizning obunalaringiz orqali ishlaydi: Claude va siz ulagan xizmatlar. Biz kredit sotmaymiz.",
  "member.faq.pay.q": "Karta maʼlumotlari qayerga kiritiladi?",
  "member.faq.pay.a": "Faqat toʻlov provayderining sahifasida. Biz karta maʼlumotlarini koʻrmaymiz va saqlamaymiz. Mavjud usullar toʻlov sahifasida koʻrsatilgan.",
  "member.faq.refund.q": "Pulni qanday qaytarish mumkin?",
  "member.faq.refund.a":
    "Shartlar <refunds>«Pulni qaytarish»</refunds> hujjatida yozilgan. Qoʻllab-quvvatlash xizmatiga yozing va toʻlov sanasini koʻrsating.",

  // sign-in page
  "signin.legal": "Kirish orqali siz <offer>oferta</offer> va <privacy>maxfiylik siyosati</privacy> shartlarini qabul qilasiz.",
  "signin.dev": "Ishlab chiqish rejimi",
  "signin.devTelegramOff":
    "Telegram orqali kirish oʻchirilgan: .env faylida TELEGRAM_OIDC_CLIENT_ID va TELEGRAM_OIDC_CLIENT_SECRET yoki botni sozlang.",
  "signin.back.checkout": "Kirganingizdan soʻng toʻlovga qaytasiz.",
  "signin.back.activate": "Kirganingizdan soʻng qurilmani ulashga qaytasiz.",
  "signin.back.app": "Kirganingizdan soʻng kabinet ochiladi.",

  // device activation
  "device.k.computer": "Kompyuter",
  "device.k.system": "Tizim",
  "device.k.version": "Versiya",
  "device.k.code": "Kod",
  "device.codeShown": "Ilovadagi kod",
  "device.done.title": "Qurilma ulandi",
  "device.done.ok": "Faollashtirildi · {plan}, muddati: {date}",
  "device.done.trial": "Faollashtirildi · sinov muddati, yana {days}",
  "device.done.devices": "Mening qurilmalarim",
  "device.done.noAccess": "Hozircha obuna yoʻq: ilovada ishlashni boshlash uchun uni rasmiylashtiring.",
  "device.denied.hint": "Agar ulashni siz boshlamagan boʻlsangiz, hech narsa qilish shart emas.",
  "device.limit.action": "Qurilmalarni ochish",
  "device.toDashboard": "Kabinetga oʻtish",
  "device.again": "Boshqa kod kiritish",

  // checkout
  "pay.redirecting": "Toʻlov sahifasi ochilmoqda…",
  "pay.active.oneOff": "Hozir sizda {plan} bor, muddati: {date}. Yangi davr undan keyin boshlanadi.",
  "pay.active.recurring": "Hozir sizda {plan} bor, muddati: {date}. Tarifni almashtirayotgan boʻlsangiz, ikki marta toʻlamaslik uchun kabinetda eski avtomatik uzaytirishni oʻchiring.",
  "pay.trial.what": "Pro tarifining barcha imkoniyatlari {days} davomida. Keyin tarifni tanlang yoki shunchaki foydalanishni toʻxtating — hech narsa yechilmaydi.",
  "pay.trial.used": "Sinov muddatidan allaqachon foydalanilgan. Davom etish uchun tarifni tanlang.",
  "pay.allPlans": "Barcha tariflar",
  "pay.period": "Davr",
  "pay.method": "Toʻlov usuli",
  "pay.secure": "Pul toʻlov provayderining sahifasida oʻtkaziladi",
  "pay.mock.merchant": "Qabul qiluvchi",
  "pay.mock.order": "Buyurtma",

  // admin
  "console.lead": "Kalitlar, foydalanuvchilar va toʻlovlar. Faqat administratorlarga koʻrinadi.",
  "console.refresh": "Yangilash",
  "console.empty": "Hozircha boʻsh.",
  "console.find": "Topish",
  "console.keys.list": "Chiqarilgan kalitlar",
  "console.keys.copyAll": "Hammasidan nusxa olish",
  "console.keys.revokeTitle": "{key} kaliti bekor qilinsinmi?",
  "console.keys.revokeBody": "Kalit endi faollashmaydi. Qoʻshilgan kunlar egasida qoladi.",
  "console.status.free": "Boʻsh",
  "console.status.used": "Faollashtirilgan",
  "console.status.revoked": "Bekor qilingan",
  "console.hook.done": "Qayta ishlangan",
  "console.hook.waiting": "Qayta ishlanmagan",
};

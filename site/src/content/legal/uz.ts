/**
 * Huquqiy hujjatlar, oʻzbekcha matn. QORALAMA: xizmat egasi yurist bilan tekshiradi va tasdiqlaydi.
 * oʻ / gʻ — ʻ (U+02BB), tutuq belgisi — ʼ (U+02BC).
 */
import type { LegalSet } from "./types.ts";

export const legalUz: LegalSet = {
  offer: {
    title: "Ommaviy oferta",
    summary: "Gargona studiyasiga obuna asosida kirish huquqini beradigan shartlarimiz.",
    sections: [
      {
        id: "terms",
        title: "Atamalar",
        body: [
          {
            list: [
              "Ijrochi — Xizmatdan foydalanish huquqini beruvchi, Gargonaning noshiri va huquq egasi ARTIFICIUM [toʻliq nomi va tashkiliy-huquqiy shakli].",
              "Foydalanuvchi — ushbu oferta shartlarini qabul qilgan muomalaga layoqatli jismoniy shaxs.",
              "Gargona, Xizmat — Windows uchun dastur («studiya») hamda obuna rasmiylashtiriladigan va litsenziya beriladigan shaxsiy kabinetli sayt.",
              "Obuna — toʻlangan davr davomida Xizmatdan foydalanish huquqi: tarifga koʻra bir oy, bir yil yoki boshqa muddat.",
              "Sinov muddati — barcha funksiyalardan 7 kun bepul foydalanish, har bir hisob va har bir kompyuter uchun bir marta.",
              "Litsenziya — sayt ulangan qurilmadagi ilovaga beradigan elektron kirish kaliti.",
            ],
          },
        ],
      },
      {
        id: "subject",
        title: "Oferta predmeti",
        body: [
          "Ijrochi Foydalanuvchiga obuna muddatiga Gargona dasturidan foydalanish uchun oddiy (eksklyuziv boʻlmagan) litsenziya beradi, Foydalanuvchi esa tanlangan tarif boʻyicha obuna uchun toʻlaydi.",
          "Dasturdan bir vaqtning oʻzida koʻpi bilan [2] ta qurilmada foydalanish mumkin. Qurilmalar shaxsiy kabinetda uziladi.",
          "Dastur, uning dizayni va matnlariga boʻlgan mutlaq huquqlar Ijrochiga tegishli. Litsenziya dasturni nusxalash, sotish yoki uchinchi shaxslarga berish huquqini bermaydi.",
        ],
      },
      {
        id: "accept",
        title: "Ofertani qabul qilish",
        body: [
          "Foydalanuvchi sinov muddatini boshlaganda yoki obuna uchun toʻlaganda oferta qabul qilingan hisoblanadi (Rossiya Federatsiyasi Fuqarolik kodeksining 438-moddasi 3-bandi).",
          "Ofertani qabul qilib, Foydalanuvchi uni, Maxfiylik siyosatini va Pulni qaytarish shartlarini oʻqib chiqqanini tasdiqlaydi.",
        ],
      },
      {
        id: "trial",
        title: "Sinov muddati",
        body: [
          "Sinov muddati 7 kun davom etadi va har bir hisob hamda har bir kompyuter uchun bir marta beriladi. Buning uchun bank kartasi kerak emas, undan keyin avtomatik yechib olish boʻlmaydi.",
          "Sinov muddati tugagach, obuna toʻlanmaguncha studiya funksiyalari ishlamaydi.",
        ],
      },
      {
        id: "payment",
        title: "Tariflar va toʻlov",
        body: [
          "Amaldagi tariflar va narxlar saytning «Tariflar» sahifasida koʻrsatilgan. Narx toʻlov paytida qayd etiladi.",
          "Pul toʻlov provayderining sahifasida oʻtkaziladi ([ulangan toʻlov provayderlari roʻyxati]). Ijrochi bank kartalari maʼlumotlarini olmaydi va saqlamaydi.",
          "Toʻlov provayderi toʻlovni tasdiqlashi bilan obuna kuchga kiradi.",
        ],
      },
      {
        id: "renewal",
        title: "Avtomatik uzaytirish",
        body: [
          "Agar tarif avtomatik uzaytirilsa, Foydalanuvchi rasmiylashtirishda muntazam yechib olishga aniq rozilik beradi: har bir yangi davr boshida xuddi shu toʻlov usulidan tarif narxi yechiladi.",
          "Rozilikni istalgan vaqtda qaytarib olish mumkin — shaxsiy kabinetda «Avtomatik uzaytirishni bekor qilish» tugmasi orqali yoki toʻlov provayderining interfeysida. Shundan soʻng yangi yechib olishlar boʻlmaydi, kirish huquqi esa toʻlangan davr oxirigacha saqlanadi.",
          "Navbatdagi yechib olish oʻtmasa, kirish huquqi yana [3] kun saqlanadi, soʻng toʻlovgacha toʻxtatiladi.",
        ],
      },
      {
        id: "third-party",
        title: "Claude va uchinchi tomon xizmatlari",
        body: [
          "Claude funksiyalari Foydalanuvchining Claude Code orqali Claude (Anthropic kompaniyasi) xizmatiga boʻlgan oʻz obunasi asosida ishlaydi. Bu obuna Gargona narxiga kirmaydi va Foydalanuvchi tomonidan alohida rasmiylashtiriladi.",
          "Tasvir, video, ovoz, musiqa va 3D Foydalanuvchi oʻzi ulagan uchinchi tomon xizmatlari orqali — ularning shartlari va narxlari boʻyicha yaratiladi.",
          "Ijrochi uchinchi tomon xizmatlarining ishlashi, sifati va narxi uchun javob bermaydi. Agar xizmat narx va vaqtni bildirsa, Gargona ularni ishga tushirishdan oldin koʻrsatadi.",
        ],
      },
      {
        id: "user",
        title: "Foydalanuvchining majburiyatlari",
        body: [
          "Foydalanuvchi quyidagilarni oʻz zimmasiga oladi:",
          {
            list: [
              "hisob va litsenziyadan foydalanish huquqini uchinchi shaxslarga bermaslik;",
              "dasturning texnik himoya vositalarini chetlab oʻtmaslik va sayt ishiga aralashmaslik;",
              "Xizmatdan qonunni va boshqalarning huquqlarini, jumladan mualliflik huquqlarini buzish uchun foydalanmaslik;",
              "oʻzi yuklagan, yaratgan va eʼlon qilgan materiallar uchun mustaqil javob berish.",
            ],
          },
        ],
      },
      {
        id: "content",
        title: "Foydalanuvchi materiallari",
        body: [
          "Loyihalar va media fayllar Foydalanuvchining qurilmasida saqlanadi. Ijrochi Foydalanuvchi materiallari va uning ishi natijalariga hech qanday huquq olmaydi.",
          "Uchinchi tomon materiallari (begona roliklar, musiqa, tasvirlar) loyihaga faqat Foydalanuvchining qarori bilan tushadi. Ulardan foydalanish uchun Foydalanuvchining oʻzi javob beradi va ularga huquqi borligini kafolatlaydi. Begona YouTube roligi uchun Gargona uning faylini olmaydi, balki rasmiy pleerga havola-belgi qoʻyadi.",
        ],
      },
      {
        id: "liability",
        title: "Javobgarlik",
        body: [
          "Xizmat «boricha» taqdim etiladi. Ijrochi uzluksiz ishlashi uchun oqilona harakat qiladi, lekin xatolar umuman boʻlmasligini kafolatlamaydi.",
          "Agar qonunda boshqacha belgilanmagan boʻlsa, Ijrochining javobgarligi Foydalanuvchi joriy obuna davri uchun toʻlagan summa bilan cheklanadi.",
          "Ijrochi uchinchi tomon xizmatlari, internet-provayderlar va Foydalanuvchi uskunalaridagi nosozliklar sababli yetkazilgan zarar uchun javob bermaydi.",
        ],
      },
      {
        id: "refunds",
        title: "Pulni qaytarish",
        body: ["Pulni qaytarish tartibi ushbu ofertaning bir qismi boʻlgan Pulni qaytarish shartlarida bayon etilgan."],
      },
      {
        id: "changes",
        title: "Shartlarni oʻzgartirish",
        body: [
          "Ijrochi ofertaning yangi tahririni kuchga kirishidan kamida [10] kun oldin saytda eʼlon qilib, uni oʻzgartirishi mumkin. Allaqachon toʻlangan davr narxi oʻzgarmaydi.",
          "Agar Foydalanuvchi yangi tahrirga rozi boʻlmasa, obunani avtomatik uzaytirishni bekor qilishi mumkin.",
        ],
      },
      {
        id: "law",
        title: "Qoʻllaniladigan huquq va nizolar",
        body: [
          "Tomonlar oʻrtasidagi munosabatlarga [Rossiya Federatsiyasi] huquqi qoʻllaniladi. Nizolar muzokaralar yoʻli bilan, kelishib boʻlmasa — qonunda belgilangan sudlovlik qoidalariga koʻra sudda hal qilinadi.",
        ],
      },
      {
        id: "contacts",
        title: "Rekvizitlar va aloqa",
        body: [
          {
            list: [
              "Ijrochi: ARTIFICIUM [toʻliq nomi va tashkiliy-huquqiy shakli]",
              "[STIR yoki boshqa roʻyxatdan oʻtish raqami]",
              "Manzil: [manzil]",
              "Email: [pochta manzili]",
              "Telegram: [@yordam]",
            ],
          },
        ],
      },
    ],
  },

  privacy: {
    title: "Maxfiylik siyosati",
    summary: "Qanday maʼlumotlarni yigʻamiz, nima uchun va siz ularni qanday boshqarishingiz mumkin.",
    sections: [
      {
        id: "operator",
        title: "Maʼlumotlarni kim qayta ishlaydi",
        body: [
          "Shaxsga doir maʼlumotlar operatori — ARTIFICIUM [toʻliq nomi va tashkiliy-huquqiy shakli], aloqa maʼlumotlari hujjat oxirida keltirilgan. Siyosat «Shaxsga doir maʼlumotlar toʻgʻrisida»gi 152-FZ-son Federal qonun talablari hisobga olingan holda tuzilgan.",
        ],
      },
      {
        id: "data",
        title: "Qanday maʼlumotlarni olamiz",
        body: [
          {
            list: [
              "kirishda Telegram maʼlumotlari: identifikator, ism, foydalanuvchi nomi va profil rasmi — Telegram beradigan maʼlumotlar;",
              "agar koʻrsatgan boʻlsangiz, email — havola orqali kirish va cheklar uchun;",
              "obuna va toʻlovlar haqidagi maʼlumotlar: tarif, summa, holat va toʻlov raqami, karta maʼlumotlarisiz;",
              "qurilmalar haqidagi maʼlumotlar: kompyuter nomi, tizim, ilova versiyasi va qurilmaning texnik identifikatori;",
              "agar kabinetda koʻrsatgan boʻlsangiz, yashash mamlakati — toʻlov usuli, valyuta va soliqni taklif qilish uchun; dastur imkoniyatlari unga bogʻliq emas;",
              "kutish roʻyxati maʼlumotlari: mamlakat, til, rol, oʻz Claude obunangiz bor-yoʻqligi, narx haqidagi javob, havoladagi manba belgisi (src) va beta hamda savdo boshlanishi haqidagi xat uchun email. Agar Rossiya yoki Belarusni tanlagan boʻlsangiz, email va boshqa kontaktlarni saqlamaymiz — faqat mamlakat va javoblarni;",
              "narx soʻrovnomasi javoblari (toʻrtta narx) — ism va kontaktlarsiz: kutish roʻyxatidagi yozuv bilan bogʻlanish 24 soatdan keyin oʻchiriladi, javob vaqti kungacha yaxlitlanadi;",
              "texnik maʼlumotlar: IP-manzil, brauzer turi va soʻrovlar vaqti — xavfsizlik jurnallarida;",
              "tanlangan interfeys tili.",
            ],
          },
        ],
      },
      {
        id: "not-collected",
        title: "Nimalarni yigʻmaymiz",
        body: [
          {
            list: [
              "bank kartalari maʼlumotlarini — ular toʻlov provayderining sahifasida kiritiladi;",
              "loyihalaringiz, videolaringiz va boshqa media fayllaringizni — ular kompyuteringizda qoladi;",
              "Claude bilan yozishmalar va uchinchi tomon xizmatlari maʼlumotlarini — ular toʻgʻridan-toʻgʻri sizning obunalaringiz orqali oʻtadi va oʻsha xizmatlar qoidalariga boʻysunadi.",
            ],
          },
        ],
      },
      {
        id: "purpose",
        title: "Maʼlumotlardan nima uchun foydalanamiz",
        body: [
          {
            list: [
              "hisobingizga kirib, obunani boshqara olishingiz uchun;",
              "qurilmalaringizga litsenziya berish va uni tekshirish uchun;",
              "toʻlovni qabul qilish, cheklar yuborish va qonun talablarini bajarish uchun;",
              "xizmatni suiisteʼmollardan himoya qilish uchun;",
              "sizni betaga taklif qilish va qanday narxlar hamda tariflar kerakligini bilish uchun (kutish roʻyxati va narx soʻrovnomasi);",
              "qoʻllab-quvvatlash xizmatiga kelgan murojaatlarga javob berish uchun.",
            ],
          },
        ],
      },
      {
        id: "basis",
        title: "Huquqiy asoslar",
        body: [
          "Maʼlumotlarni shartnomani (ofertani) bajarish uchun, sizning roziligingiz asosida va qonunda nazarda tutilgan hollarda qayta ishlaymiz. Bizga yozib, rozilikni qaytarib olishingiz mumkin; usiz xizmatdan keyingi foydalanish imkonsiz boʻlib qolishi mumkin.",
        ],
      },
      {
        id: "sharing",
        title: "Maʼlumotlarni kimga beramiz",
        body: [
          {
            list: [
              "toʻlov tizimlariga — toʻlovni amalga oshirish uchun zarur hajmda;",
              "Telegramga — kirish va bot ishlashi uchun;",
              "pochta xizmatiga — kirish havolasi yozilgan xatlar uchun;",
              "sayt serverlarida ishlaydigan xosting-provayderga: [nomi, mamlakat].",
            ],
          },
          "Biz maʼlumotlarni sotmaymiz va reklama uchun bermaymiz.",
        ],
      },
      {
        id: "youtube",
        title: "YouTube maʼlumotlari",
        body: [
          "Gargona YouTube API xizmatlaridan foydalanadi. Qanday maʼlumotlar, nima uchun va ruxsatni qanday bekor qilish mumkinligi batafsil Hub sahifasida (/hub) yozilgan.",
          {
            list: [
              "Agar kanalingizni Google orqali kirib (faqat oʻqish) ulagan boʻlsangiz, kanal nomi va id raqamini, obunachilar, roliklar va koʻrishlar sonini hamda statistikasi bilan roliklaringiz roʻyxatini olamiz. Kanal ulangan ekan, faqat kanal id raqami va nomini hamda Google kirish kalitini (shifrlangan) saqlaymiz; statistika va roliklar roʻyxatini koʻrsatishda soʻraymiz va saqlamaymiz.",
              "Siz soʻraganingizda ilova API shlyuzimiz orqali oladigan begona roliklar va kanallarning ochiq maʼlumotlari (nomi, kanali, davomiyligi, joylangan sanasi, koʻrishlar soni, litsenziyasi, tili, joylashtirishga ruxsat bor-yoʻqligi, tavsifdagi boblar; qidiruv natijalari; kanalning ochiq maʼlumotlari va soʻnggi roliklari roʻyxati; yuqori izohlar — matni, layklar, javoblar soni va sanasi, mualliflarning ismlarisiz) kompyuteringizda koʻpi bilan 30 kun saqlanadi.",
              "Siz oʻzingiz soʻraganingizda bu maʼlumotlar (izohlar ham) miyaga uzatiladi: Studio rejimida — siz ulagan miyaga (odatda oʻz Anthropic akkauntingiz); bulutli miyada — bizning Anthropic akkauntimizga (AQSH); Rossiya va Belarusdagi foydalanuvchilarga bulutli miya boshqa yetkazib beruvchi orqali javob beradi.",
              "YouTube audio va videolarini yuklab olmaymiz, keshlamaymiz va saqlamaymiz; turli kanallar maʼlumotlarini birlashtirmaymiz va kanalingiz maʼlumotlarini boshqa odamlarga koʻrsatmaymiz.",
            ],
          },
          "Kanalni Hub sahifasida uzish mumkin: ulanish maʼlumotlari darhol oʻchiriladi. Ruxsatni Google akkauntida ham bekor qilish mumkin (https://security.google.com/settings/security/permissions) — unda maʼlumotlarni keyingi tekshiruvda, koʻpi bilan 30 kun ichida oʻchiramiz. Google maʼlumotlarni qanday qayta ishlashi Google maxfiylik siyosatida yozilgan: https://policies.google.com/privacy.",
          "Gargonaʼdagi YouTube funksiyalaridan foydalanib, siz YouTube foydalanish shartlariga rozilik bildirasiz: https://www.youtube.com/t/terms.",
        ],
      },
      {
        id: "storage",
        title: "Maʼlumotlar qayerda va qancha saqlanadi",
        body: [
          "Maʼlumotlar [provayder, mamlakat] serverida saqlanadi. [Agar operator Rossiya Federatsiyasida boʻlsa: RF fuqarolari maʼlumotlarining dastlabki yozuvi RF hududidagi bazada yuritiladi.]",
          "Hisob maʼlumotlari hisob mavjud ekan saqlanadi. Toʻlovlar haqidagi maʼlumotlar — qonun talab qilgan muddatda ([muddat]). Xavfsizlik jurnallari — [90] kungacha.",
          "Kutish roʻyxati yozuvlari savdo boshlanguncha va undan keyin yana [6 oy] saqlanadi, soʻng oʻchiriladi. Yozuvingizni oldinroq qoʻllab-quvvatlash xizmati orqali oʻchirishingiz mumkin. Narx soʻrovnomasi javoblari kontaktlar bilan bogʻlanmagan va umumiy hisobotda saqlanadi.",
        ],
      },
      {
        id: "cookies",
        title: "Cookie fayllari",
        body: [
          "Sayt faqat zarur cookie fayllaridan foydalanadi: kirish uchun seans cookie fayli va tanlangan til cookie fayli. Saytda reklama va analitika trekerlari yoʻq.",
        ],
      },
      {
        id: "rights",
        title: "Sizning huquqlaringiz",
        body: [
          "Siz haqingizda qanday maʼlumotlar saqlanayotganini bilishingiz, ularni tuzatishingiz, hisobni oʻchirishingiz yoki rozilikni qaytarib olishingiz mumkin. [email] manziliga yoki Telegramdagi qoʻllab-quvvatlash xizmatiga yozing — 10 ish kuni ichida javob beramiz.",
        ],
      },
      {
        id: "security",
        title: "Maʼlumotlarni qanday himoya qilamiz",
        body: [
          "Sayt bilan aloqa shifrlanadi (HTTPS). Kirish tokenlari va litsenziya kalitlari faqat xesh koʻrinishida saqlanadi. Maʼlumotlarga faqat xizmat ishlashi uchun kerak boʻlgan shaxslar kira oladi.",
        ],
      },
      {
        id: "changes",
        title: "Siyosatdagi oʻzgarishlar",
        body: [
          "Yangi tahrirni shu sahifada sanasi bilan eʼlon qilamiz. Muhim oʻzgarishlar haqida Telegram kanalimizda yoki email orqali xabar beramiz.",
        ],
      },
      {
        id: "contacts",
        title: "Aloqa",
        body: [{ list: ["Operator: ARTIFICIUM [toʻliq nomi va tashkiliy-huquqiy shakli]", "Email: [pochta manzili]", "Telegram: [@yordam]"] }],
      },
    ],
  },

  refunds: {
    title: "Pulni qaytarish shartlari",
    summary: "Avtomatik uzaytirishni qanday bekor qilish va pulni qanday qaytarish mumkin.",
    sections: [
      {
        id: "trial",
        title: "Avval — bepul",
        body: ["Har bir hisobda 7 kunlik sinov muddati bor. Studiyani toʻlovdan oldin sinab koʻring: buning uchun karta kerak emas."],
      },
      {
        id: "cancel",
        title: "Avtomatik uzaytirishni bekor qilish",
        body: [
          "Avtomatik uzaytirishni istalgan vaqtda shaxsiy kabinetda «Avtomatik uzaytirishni bekor qilish» tugmasi bilan bekor qilish mumkin. Yangi yechib olishlar boʻlmaydi, kirish huquqi esa toʻlangan davr oxirigacha saqlanadi.",
        ],
      },
      {
        id: "first-payment",
        title: "Birinchi toʻlovni qaytarish",
        body: [
          "Agar birinchi toʻlovdan keyin [14] kun ichida studiya sizga mos kelmasa, qoʻllab-quvvatlash xizmatiga yozing — shu toʻlov uchun pulni toʻliq qaytaramiz. [Muddat va shartlarni xizmat egasi belgilaydi.]",
        ],
      },
      {
        id: "our-fault",
        title: "Xizmat bizning aybimiz bilan ishlamagan boʻlsa",
        body: ["Agar bizdagi nosozlik tufayli studiyadan foydalana olmagan boʻlsangiz, obunani shu vaqtga uzaytiramiz yoki pulni mutanosib ravishda qaytaramiz."],
      },
      {
        id: "errors",
        title: "Ikki marta yoki xato yechilgan toʻlov",
        body: ["Agar pul ikki marta yoki xato bilan yechilgan boʻlsa, ortiqcha summani toʻliq qaytaramiz."],
      },
      {
        id: "how",
        title: "Qaytarishni qanday rasmiylashtirish mumkin",
        body: [
          {
            list: [
              "Qoʻllab-quvvatlash xizmatiga yozing: [email] yoki Telegramda [@yordam].",
              "Hisobingizning Telegram yoki email manzilini, toʻlov sanasi va summasini koʻrsating.",
              "Pul siz toʻlagan usulda qaytariladi. Tushish muddati toʻlov provayderiga bogʻliq, odatda — 10 ish kunigacha.",
            ],
          },
        ],
      },
      {
        id: "special",
        title: "Alohida holatlar",
        body: [
          {
            list: [
              "Telegram Stars bilan qilingan toʻlov Telegram orqali Stars bilan qaytariladi.",
              "Kriptovalyutadagi toʻlov [kelishuvga koʻra: xuddi shu tangada siz koʻrsatgan manzilga] qaytariladi.",
              "Faollashtirilgan GRG kalitlari, agar qonun boshqacha talab qilmasa, qaytarilmaydi. [Xizmat egasi hal qiladi.]",
            ],
          },
        ],
      },
      {
        id: "law",
        title: "Qonun boʻyicha huquqlaringiz",
        body: ["Ushbu shartlar isteʼmolchilar huquqlarini himoya qilish toʻgʻrisidagi qonunchilik sizga beradigan huquqlarni cheklamaydi."],
      },
    ],
  },
};

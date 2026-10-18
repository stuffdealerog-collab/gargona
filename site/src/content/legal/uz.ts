/** Yuridik hujjatlar, oʻzbekcha matn. QORALAMA: xizmat egasi yurist bilan tekshiradi va tasdiqlaydi. */
// Imported by scripts/legal-import.ts from ../docs/legal; edit the Markdown there and import again.
import type { LegalSet } from "./types.ts";

export const legalUz: LegalSet = {
  offer: {
    title: "Ommaviy oferta",
    summary: "Gargonaga — bepul versiya, obunalar, kreditlar va Founders — kirish huquqini beradigan shartlarimiz.",
    sections: [
      {
        id: "terms",
        title: "Atamalar",
        body: [
          {
            list: [
              "Ijrochi («Hududlar va uchinchi tomon xizmatlari» boʻlimida — Kompaniya) — Gargona huquq egasi ARTIFICIUM [toʻliq nomi va tashkiliy-huquqiy shakli]: MChJ roʻyxatdan oʻtgunga qadar — [jismoniy shaxsning F.I.Sh.], keyin — MChJ.",
              "Foydalanuvchi — ushbu ofertani qabul qilgan muomalaga layoqatli shaxs. Kompaniya nomidan harakat qilayotgan Foydalanuvchi ofertani uning nomidan qabul qilishga haqli ekanini tasdiqlaydi.",
              "Gargona, Xizmat — kompyuter uchun dastur («studiya»), shaxsiy kabinetli sayt, Telegram-bot va Mini App hamda Ijrochining bulutli xizmatlari.",
              "Kabinet — Foydalanuvchining Gargona saytidagi shaxsiy kabineti.",
              "Oʻz miya — Foydalanuvchi oʻzi ulaydigan sunʼiy intellekt modeli: oʻz Claude obunasi, oʻz sunʼiy intellekt yetkazib beruvchisi kaliti yoki lokal model.",
              "Bulutli miya — Ijrochi yetkazib beruvchilardagi oʻz hisoblari orqali taqdim etadigan sunʼiy intellekt modeli.",
              "Uchinchi tomon xizmatlari — Foydalanuvchi oʻzi ulaydigan yoki Ijrochining bulutli xizmatlari orqali foydalanadigan uchinchi shaxslarning sunʼiy intellekt modellari va xizmatlari.",
              "Tarif — «Tariflar» sahifasida tavsiflangan funksiyalar va limitlar toʻplami.",
              "Kreditlar — generatsiyalar va bulutli vazifalar uchun ichki hisob birligi. Kreditlar pul emas, pulga almashtirilmaydi va boshqa hisoblarga oʻtkazilmaydi.",
              "Ijodiy vazifa — bulutli miyaning «topshiriq → natija» bitta sikli, «Tariflar» sahifasida koʻrsatilgan byudjet doirasida.",
              "Litsenziya — sayt ulangan qurilmadagi ilovaga beradigan elektron kirish kaliti.",
              "Kalit — tarif, muddat yoki kreditlarni faollashtiradigan kod; kalitlarni faqat Ijrochi beradi.",
            ],
          },
        ],
      },
      {
        id: "subject",
        title: "Oferta predmeti",
        body: [
          "Ijrochi Foydalanuvchiga Gargona dasturidan foydalanish uchun oddiy (eksklyuziv boʻlmagan) litsenziya va tanlangan tarif doirasida bulutli xizmatlardan foydalanish huquqini beradi, Foydalanuvchi esa pullik tariflar, kreditlar va Founders uchun toʻlaydi.",
          "Dasturdan bir vaqtning oʻzida koʻpi bilan [2] ta qurilmada foydalanish mumkin. Qurilmalar Kabinetda uziladi.",
          "Dastur, uning dizayni, matnlari va qoʻllanmalariga boʻlgan mutlaq huquqlar Ijrochiga tegishli. Litsenziya dasturni nusxalash, sotish, ijaraga berish yoki uchinchi shaxslarga berish, shuningdek, qonun bevosita ruxsat bergan hollardan tashqari, uni dekompilyatsiya qilish huquqini bermaydi.",
        ],
      },
      {
        id: "accept",
        title: "Ofertani qabul qilish",
        body: [
          "Foydalanuvchi dasturni birinchi marta ishga tushirganda yoki roʻyxatdan oʻtganda «Qabul qilaman» tugmasini bossa, tarif, kreditlar yoki Founders uchun toʻlasa yoxud kalitni faollashtirsa, oferta qabul qilingan hisoblanadi ([Oʻzbekiston Respublikasi Fuqarolik kodeksining ommaviy oferta va aksept haqidagi moddasi — yurist bilan aniqlashtirish]).",
          "Ofertani qabul qilib, Foydalanuvchi uni, Maxfiylik siyosatini, Pulni qaytarish shartlarini, Kontent qoidalarini va «Sunʼiy intellektdan qanday foydalanamiz» hujjatini oʻqib chiqqanini hamda [16] yoshga toʻlganini tasdiqlaydi.",
        ],
      },
      {
        id: "free",
        title: "Bepul versiya va sinov muddati",
        body: [
          {
            list: [
              "Bepul versiya: Foydalanuvchining kompyuterida oʻz miyasi bilan montaj, motion, nutqni tanib olish va tekshiruvlar; rolik oxirida 2 soniyalik «Gargonada yaratilgan» yakuniy lavhasi bilan 1080p gacha eksport. Kadr ustida suv belgisi yoʻq.",
              "Studio sinov muddati — Studio lokal funksiyalarining 7 kuni, har bir hisob va har bir kompyuter uchun bir marta. Buning uchun bank kartasi kerak emas, undan keyin avtomatik yechib olish boʻlmaydi.",
              "Bulutli miyada sinov roligi va Ijrochi modellari uchun 30 ta sinov krediti Telegram yoki telefon tasdiqlangandan soʻng bir marta beriladi. Sinov roliklarining oylik byudjeti tugasa, sinov roligi navbatda kutadi.",
            ],
          },
        ],
      },
      {
        id: "beta",
        title: "Beta-versiya va uning limitlari",
        body: [
          "Ommaviy ishga tushirilgunga qadar Xizmat beta-versiya sifatida ishlaydi: funksiyalar va interfeys oʻzgarishi, ayrim funksiyalar xatolar bilan ishlashi yoki vaqtincha oʻchirilishi mumkin. Narxlar va limitlar faqat «Narxlar va limitlarni oʻzgartirish» boʻlimi qoidalari boʻyicha oʻzgaradi.",
          "Betada Ijrochi ishtirokchilar, generatsiyalar, bulutli vazifalar soni va bulutli xotira hajmini cheklashi, soʻrovlarni navbatga qoʻyishi hamda botda yoki Kabinetda oldindan ogohlantirib, bulutdagi test maʼlumotlarini tozalashi mumkin. Bu Foydalanuvchining kompyuteridagi loyihalarga taʼsir qilmaydi.",
          "Testerlar kalitlarini faqat Ijrochi beradi. Tester fikr-mulohazani ixtiyoriy beradi; Ijrochi undan Xizmatni yaxshilash uchun haq toʻlamasdan foydalanishi mumkin.",
          "Betada mavjudlik kafolati yoʻq. Pulni qaytarish va nuqsonli generatsiyalar uchun kreditlarni qaytarish qoidalari betada ham amal qiladi.",
        ],
      },
      {
        id: "payment",
        title: "Tariflar va toʻlov",
        body: [
          "Tariflar, narxlar, limitlar va adolatli foydalanish qoidalari «Tariflar» sahifasida koʻrsatilgan. Narx toʻlov paytida qayd etiladi; xaridor mamlakatining soligʻi, agar boʻlsa, toʻlovdan oldin koʻrsatiladi.",
          "Faqat saytdagi Kabinetda toʻlash mumkin. Kompyuter uchun dastur pul qabul qilmaydi: «Sotib olish», «Toʻldirish» va «Obunani boshqarish» tugmalari Kabinetni ochadi. Istisno — Telegram: bot va Mini App ichida kredit paketlari Telegram qoidalari boʻyicha Telegram Stars evaziga sotiladi.",
          "Toʻlovlarni toʻlov tizimlari qabul qiladi ([ulangan kassalar roʻyxati]). Ijrochi bank kartalari maʼlumotlarini olmaydi va saqlamaydi. Kassa va valyuta Foydalanuvchi tanlagan toʻlov usuliga bogʻliq.",
          "Rossiya va Belarusdan toʻlov hozircha mavjud emas. U yerda bepul versiya va kompyuterdagi barcha funksiyalar ishlaydi.",
          "Obuna, kreditlar yoki Founders kassa toʻlovni tasdiqlashi bilan kuchga kiradi.",
        ],
      },
      {
        id: "prices",
        title: "Narxlar va limitlarni oʻzgartirish",
        body: [
          {
            list: [
              "Tarif narxi. Narx oshishi yangi obunachilarga taalluqli. Amaldagi obunachi oʻz narxini oshirilgan sanadan boshlab 12 oy saqlab qoladi, yillik tarif obunachisi esa yana bir uzaytirishda ham avvalgi narxda toʻlaydi. Tarif narxi oʻzgarishi haqida Ijrochi kamida 30 kun oldin xabar beradi; toʻlab boʻlingan davr avvalgi narxda davom etadi.",
              "Bulutli versiyaning dastlabki 3 oydagi limitlari. Bulutli versiya (Cloud) ishga tushirilgandan keyingi dastlabki 3 oyda ijodiy vazifalar va kreditlar paketlari oʻzgarishi mumkin; Ijrochi bu haqda kamida 14 kun oldin xabar beradi.",
              "Undan keyingi limitlar. Amaldagi obunachilarning limitlari kamida 30 kun oldin xabar berilmasdan kamaytirilmaydi. Agar limitlar kamaytirilsa, amaldagi obunachilar avvalgi limitlarni 6 oy saqlab qoladi.",
              "Modelning kreditlardagi narxi. Narx oshishi haqida Ijrochi kamida 30 kun oldin xabar beradi. Agar model yetkazib beruvchisi narxni ogohlantirmasdan oshirsa, kreditlardagi yangi narx 7 kundan keyin kuchga kiradi, bu kunlardagi farqni esa Ijrochi oʻz zimmasiga oladi. Narx pasayishi darhol amal qiladi.",
              "Xabarnomalar Kabinetda eʼlon qilinadi va hisob kontaktlariga (bot yoki pochta) yuboriladi.",
            ],
          },
        ],
      },
      {
        id: "renewal",
        title: "Avtomatik uzaytirish",
        body: [
          "Obuna faqat Foydalanuvchi bunga alohida rozilik bergan boʻlsa (belgi oldindan qoʻyilmagan) va faqat bekor qilish yechib olishni haqiqatan toʻxtatadigan kassalar orqali avtomatik uzaytiriladi. Boshqa hollarda avtomatik yechib olishsiz bir martalik davrlar sotiladi.",
          "Uzaytirish istalgan vaqtda Kabinetda yoki botda bitta «Uzaytirishni bekor qilish» tugmasi bilan bekor qilinadi; kirish huquqi toʻlangan davr oxirigacha saqlanadi. Yillik obuna uzaytirilishidan 7 kun oldin eslatma keladi.",
          "Navbatdagi yechib olish oʻtmasa, 7 kun davomida kirish huquqi toʻliq saqlanadi. 8-kundan obunaning bulutli funksiyalari pauzaga qoʻyiladi, lokal funksiyalar esa litsenziya muddati tugaguncha ishlaydi; obuna kreditlari 30 kun muzlatilgan holda saqlanadi, shundan soʻng obuna yopiladi.",
        ],
      },
      {
        id: "credits",
        title: "Kreditlar va ijodiy vazifalar",
        body: [
          {
            list: [
              "Generatsiyaning kreditlardagi narxi va Ijrochining ustamasi ishga tushirishdan oldin koʻrinadi. Yetkazib beruvchi narx va vaqtni bildirsa, Gargona ularni ishga tushirishdan oldin koʻrsatadi.",
              "Obuna kreditlari keyingi oyga oʻtadi, lekin qoldiq ikki oylik meʼyordan oshmaydi; obuna bekor qilingandan keyin ular toʻlangan davr oxirigacha amal qiladi. Paket kreditlari kuyib ketmaydi va obuna bekor qilingandan keyin ham qoladi. Bonus kreditlar berilganda koʻrsatilgan muddat davomida amal qiladi.",
              "Kreditlar amal qilish muddati boʻyicha yechiladi; muddat bir xil boʻlsa — avval bonus, keyin obuna, keyin paket kreditlari.",
              "Bulutli miyaning ijodiy vazifalari — tarifning oylik paketi, keyingi oyga oʻtmaydi. Ish vazifa byudjetiga yetsa, bulutli miya eng yaqin xavfsiz qadamda toʻxtaydi va yana bitta vazifani yechish kerakmi, deb soʻraydi.",
            ],
          },
        ],
      },
      {
        id: "defects",
        title: "Nuqsonli generatsiyalar",
        body: [
          {
            list: [
              "Generatsiya yetkazib beruvchi yoki tizim aybi bilan amalga oshmasa, kreditlar arizasiz qaytariladi: xato, taym-aut, boʻsh yoki buzilgan fayl, notoʻgʻri davomiylik yoki format, shuningdek, Gargona obyektiv tekshiruvlari eʼlon qilingan aniqlik bilan topadigan nuqsonlar (miltillash, buzilgan matn va shu kabilar).",
              "Premium modellarda nuqsondan keyin bitta bepul qayta generatsiya beriladi; u ham nuqsonli boʻlsa, kreditlar qaytariladi.",
              "Premium modellarda «Nuqson» tugmasi bor. Arizalarni inson 2 ish kuni ichida koʻrib chiqadi.",
              "Shunchaki yoqmagan natija nuqson hisoblanmaydi: didga koʻra qayta generatsiya pullik.",
            ],
          },
        ],
      },
      {
        id: "founders",
        title: "Founders",
        body: [
          "Founders faqat Kabinetda, oldindan sotish davrida — 07.03.2027, Toshkent vaqti bilan 23:59 gacha — «Tariflar» sahifasida koʻrsatilgan adad doirasida sotiladi.",
          "«Umrbod» degani: kompyuterda ishlaydigan hamma narsa, Xizmat ishlagan davrda chiqarilgan Gargonaning eng soʻnggi versiyasida. Server bilan aloqasiz lokal funksiyalar ketma-ket [60] kungacha ishlaydi.",
          "Agar Ijrochi Xizmat faoliyatini toʻxtatsa, Founders ishtirokchilari muddatsiz oflayn litsenziya yoki litsenziya tekshiruvisiz yigʻma hamda loyihalarini eksport qilish imkoniyatini oladi.",
          "Founders bulutli qismi kirish boshlanganidan 24 oy amal qiladi; shundan soʻng — bepul versiya darajasi yoki «Tariflar» sahifasi shartlari boʻyicha ishtirokchilar uchun alohida bulutli obuna.",
          "Anthropic va boshqa yetkazib beruvchilarning qoidalari Claude va boshqa modellarni ulash usulini oʻzgartirishi mumkin. Bunday oʻzgarishlar lokal funksiyalar ishini toʻxtatmaydi.",
        ],
      },
      {
        id: "keys",
        title: "Kalitlar",
        body: [
          {
            list: [
              "Kalitlarni faqat Ijrochi beradi. Faollashtirishdan oldin Kabinet kalit nima berishini va qaysi hisobga tushishini koʻrsatadi; kalit faqat tugma bosilgandan keyin faollashadi.",
              "Kalit bir marta faollashtiriladi va hisobga bogʻlanadi. Kalitlarni sotish, almashtirish va eʼlon qilish mumkin emas.",
              "Ushbu qoidalarni buzgan holda olingan yoki ishlatilgan kalitni Ijrochi bekor qilishi mumkin; u orqali kirish huquqi tugaydi.",
            ],
          },
        ],
      },
      {
        id: "third-party",
        title: "Claude va uchinchi tomon xizmatlari",
        body: [
          "Foydalanuvchi miyani tanlaydi: oʻz miyasi (Claude Desktop yoki Claude Code orqali oʻz Claude obunasi, oʻz sunʼiy intellekt yetkazib beruvchisi kaliti, lokal model) yoki tarif boʻyicha Ijrochining bulutli miyasi. Oʻz miya Gargona narxiga kirmaydi va uning yetkazib beruvchisiga alohida toʻlanadi.",
          "Tasvir, video, ovoz, musiqa va 3D Gargona shlyuzi orqali Ijrochi va uchinchi tomon yetkazib beruvchilarining modellari bilan — kreditlar evaziga — yoki Foydalanuvchi oʻz hisoblari bilan ulaydigan xizmatlar (MCP boshlari) orqali, ushbu xizmatlarning shartlari va narxlari boʻyicha yaratiladi. Foydalanuvchi hisoblaridagi xizmatlarga murojaatlar uchun Ijrochi pul olmaydi.",
          "Ijrochi uchinchi tomon xizmatlarining mavjudligi, sifati va narxlari uchun javob bermaydi. Uchinchi tomon xizmatlari turli mamlakatlarda qanday ishlashi «Hududlar va uchinchi tomon xizmatlari» boʻlimida bayon etilgan.",
        ],
      },
      {
        id: "regions",
        title: "Hududlar va uchinchi tomon xizmatlari",
        body: [
          "1. Gargona uchinchi shaxslarning sunʼiy intellekt modellari va xizmatlari (bundan buyon — uchinchi tomon xizmatlari) bilan ishlaydi, masalan, Anthropic (Claude), OpenAI, Google, ElevenLabs, Tripo. Foydalanuvchi ularni oʻzi — oʻz hisoblari, obunalari yoki kalitlari bilan — ulaydi yoxud Kompaniyaning bulutli xizmatlari orqali foydalanadi.",
          "2. Uchinchi tomon xizmatlari oʻz shartlari asosida ishlaydi. Ularning bir qismi muayyan mamlakat va hududlarda boʻlgan foydalanuvchilarga xizmat koʻrsatmaydi. Masalan, Anthropic kompaniyasining 12.11.2026 dan amal qiladigan qoʻllab-quvvatlanadigan mamlakatlar haqidagi qoidalariga koʻra, Rossiya yoki Belarusda boʻlib turib, Claude xizmatidan, jumladan, boshqa kompaniyalar xizmatlari orqali foydalanish mumkin emas.",
          "3. Kompaniya foydalanuvchi oʻz hisoblari, obunalari va kalitlari bilan qaysi uchinchi tomon xizmatlarini ulashini cheklamaydi. Bunday xizmatni ulab, foydalanuvchi:",
          {
            list: [
              "a) ushbu xizmat shartlarini, oʻz mamlakati va turgan mamlakati qonunlarini oʻzi tekshiradi va ularga rioya qiladi;",
              "b) yetkazib beruvchi uning hisobini bloklashi yoki yopishi, undagi maʼlumotlarni oʻchirishi va pulni qaytarmasligi mumkinligini tushunadi;",
              "v) bu xavfni oʻzi zimmasiga oladi. Kompaniya foydalanuvchining uchinchi shaxslardagi hisoblari bloklanishi, yopilishi yoki cheklanishi, ulardagi maʼlumotlar va uchinchi shaxslarga toʻlangan pullarning yoʻqolishi uchun, agar bu Kompaniya tomonidan ushbu ofertaning buzilishi oqibati boʻlmasa, javob bermaydi.",
            ],
          },
          "4. Kompaniya uchinchi tomon xizmatlari cheklovlarini chetlab oʻtishga yordam bermaydi, koʻrsatma bermaydi va chetlab oʻtish usullari — hududni oʻzgartirish, bloklarni chetlab oʻtish vositalari, begona yoki xorijiy toʻlov vositalari, begona hisoblar — haqida maslahat bermaydi.",
          "5. Kompaniya yetkazib beruvchilardagi oʻz hisoblari orqali koʻrsatadigan bulutli xizmatlarni (bulutli miya, Gargona shlyuzi orqali generatsiya, bulutli render, YouTube API funksiyalari va boshqalar) ushbu yetkazib beruvchilar shartlari va sanksiya qoidalari doirasida koʻrsatadi. Agar foydalanuvchi yetkazib beruvchi ishlamaydigan joyda boʻlsa, Kompaniya soʻrovni boshqa yetkazib beruvchi yoki model orqali — natijada belgi bilan — bajaradi yoki xizmat u yerda hozircha mavjud emasligini maʼlum qiladi. Kompaniya joylashuvni foydalanuvchi koʻrsatgan mamlakat, toʻlov usuli mamlakati va soʻrov paytidagi IP-manzil mamlakati boʻyicha aniqlaydi. IP-manzilning oʻzi saqlanmaydi.",
          "6. Foydalanuvchi 5-banddagi xizmatlarni oʻz mamlakatida ishlamaydigan yetkazib beruvchi orqali olish uchun Kompaniyaga joylashuv mamlakatini notoʻgʻri koʻrsatmaydi. Qoidabuzarlik holatida Kompaniya bunday soʻrovlarni boshqa yetkazib beruvchilar orqali bajaradi, takroriy qoidabuzarlikda esa bulutli xizmatlarni toʻxtatib turishi yoki shartnomani bekor qilishi mumkin (pulni qaytarish — «Pulni qaytarish» boʻlimi boʻyicha).",
          "7. Kompaniyaning bulutli miyasidan Anthropic qoʻllab-quvvatlamaydigan mamlakatda roʻyxatdan oʻtgan yoki u yerdagi shaxslar nazorat qiladigan kompaniya topshirigʻi bilan foydalanish mumkin emas.",
          "8. Gargonadan keng qamrovli sanksiyalar ostidagi hududlarda foydalanish mumkin emas (roʻyxat — ofertaga ilovada). U yerda Kompaniya kirish huquqini sotmaydi, hisob ochmaydi va bulutli xizmatlar koʻrsatmaydi.",
          "9. «Nima qayerda ishlaydi» jadvali: Kompaniyaning qaysi bulutli xizmatlari qaysi hududlarda qaysi yetkazib beruvchilar orqali ishlaydi; yetkazib beruvchilar qoidalariga havolalar; tekshiruv sanasi.",
        ],
      },
      {
        id: "youtube",
        title: "YouTube",
        body: [
          "Gargonaning YouTube API Services orqali ishlaydigan funksiyalari (oʻz kanalingiz uchun Google orqali kirish, oʻz roliklaringiz analitikasi, ommaviy roliklar haqidagi maʼlumotlar, tayyor rolikni oʻz kanalingizga yuklash) YouTube foydalanish shartlariga boʻysunadi: https://www.youtube.com/t/terms. Ulardan foydalanib, Foydalanuvchi ushbu shartlarga rozilik bildiradi.",
          "Gargona YouTube audio va videosini yuklab olmaydi va saqlamaydi. Begona rolik loyihaga vaqt kodlari bilan havola-belgi sifatida qoʻshiladi va rasmiy oʻrnatilgan pleerda koʻriladi; belgilar eksport va yuklashlarga tushmaydi.",
          "Rolik YouTube kanaliga faqat Foydalanuvchi aynan shu rolikni — nomi, tavsifi, koʻrinishi va eʼlon vaqtini — tasdiqlagandan keyin yuklanadi.",
          "Google maʼlumotlarni qanday qayta ishlashi Google maxfiylik siyosatida: http://www.google.com/policies/privacy. Gargonaning Google hisobiga kirish huquqini https://security.google.com/settings/security/permissions sahifasida bekor qilish mumkin.",
        ],
      },
      {
        id: "user",
        title: "Foydalanuvchining majburiyatlari",
        body: [
          "Foydalanuvchi quyidagilarni oʻz zimmasiga oladi:",
          {
            list: [
              "Kontent qoidalariga rioya qilish;",
              "hisob va litsenziyadan foydalanish huquqini uchinchi shaxslarga bermaslik;",
              "dasturning texnik himoya vositalari, limitlar va litsenziya tekshiruvini chetlab oʻtmaslik, sayt va bulutli xizmatlar ishiga aralashmaslik;",
              "joylashuv mamlakatini notoʻgʻri koʻrsatmaslik va oʻzini boshqa shaxs qilib koʻrsatmaslik;",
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
          "Foydalanuvchi bulutli generatsiya va renderga yuboradigan fayllar Ijrochining bulutida cheklangan muddat (Maxfiylik siyosati, «Maʼlumotlar qayerda va qancha saqlanadi» boʻlimi) saqlanadi va faqat ushbu xizmatlar uchun ishlatiladi.",
          "Uchinchi tomon materiallari loyihaga faqat Foydalanuvchining qarori bilan tushadi. Fayl manbai va asosini (litsenziya, ruxsat, iqtibos) Foydalanuvchi koʻrsatadi va ularga huquqi borligini kafolatlaydi. Generatsiya natijalaridan model yetkazib beruvchisining shartlari boʻyicha ham foydalaniladi.",
        ],
      },
      {
        id: "complaints",
        title: "Huquq egalarining shikoyatlari",
        body: [
          "Huquqlar buzilishi haqidagi shikoyatlar [huquq egalari shikoyatlari uchun manzil] manzilida qabul qilinadi; tartib Kontent qoidalarida bayon etilgan. Ijrochi 2 ish kuni ichida javob beradi.",
          "Asosli shikoyat boʻyicha Ijrochi bahsli materiallarni oʻz bulutli xizmatlaridan (Hub havolalari, bulutdagi fayllar, fayl uzatish sahifasidagi yuklashlar) oʻchiradi. Takroriy qoidabuzarning bulutli xizmatlari va Hub sahifalarini Ijrochi bloklaydi va shartnomani bekor qilishi mumkin («Toʻxtatib turish va bekor qilish» boʻlimi).",
        ],
      },
      {
        id: "liability",
        title: "Javobgarlik",
        body: [
          "Xizmat «boricha» taqdim etiladi. Ijrochi uning uzluksiz ishlashi uchun oqilona harakat qiladi, lekin xatolar umuman boʻlmasligini kafolatlamaydi.",
          "Agar qonunda boshqacha belgilanmagan boʻlsa, Ijrochining javobgarligi Foydalanuvchi soʻnggi [12] oy davomida Ijrochiga toʻlagan summa bilan cheklanadi.",
          "Ijrochi uchinchi tomon xizmatlari, internet-provayderlar va Foydalanuvchi uskunalaridagi nosozliklar sababli yetkazilgan zarar uchun, shuningdek, uchinchi tomon yetkazib beruvchilarining Foydalanuvchi hisoblari haqidagi qarorlari uchun javob bermaydi («Hududlar va uchinchi tomon xizmatlari» boʻlimi).",
          "Foydalanuvchi mamlakati qonuni bu cheklovlarga yoʻl qoʻymagan joyda ular qoʻllanilmaydi.",
        ],
      },
      {
        id: "termination",
        title: "Toʻxtatib turish va bekor qilish",
        body: [
          "Foydalanuvchi istalgan vaqtda Xizmatdan foydalanishni toʻxtatishi va Kabinetda hisobini oʻchirishi mumkin. Oʻchirish 7 kundan keyin kuchga kiradi; shu vaqtgacha uni bekor qilish mumkin.",
          "Oferta yoki Kontent qoidalari jiddiy yoki takroran buzilganda Ijrochi bulutli xizmatlarni toʻxtatib turishi yoki shartnomani bekor qilishi mumkin, qoidabuzarlikni bartaraf etish mumkin boʻlsa, Foydalanuvchini oldindan ogohlantirib. Takroriy huquqbuzar — unga nisbatan [12 oy] ichida huquq egalaridan [3] ta asosli shikoyat kelib tushgan Foydalanuvchi; Ijrochi uning bulutli xizmatlari va Hub sahifalarini bloklaydi va shartnomani bekor qilishi mumkin.",
          "Shartnoma bekor qilinganda foydalanilmagan davr uchun pul, agar qonun boshqacha talab qilmasa, Pulni qaytarish shartlari boʻyicha qaytariladi. Bunda kompyuterdagi bepul versiya oʻchirilmaydi.",
        ],
      },
      {
        id: "refunds",
        title: "Pulni qaytarish",
        body: [
          "Pulni qaytarish tartibi ushbu ofertaning bir qismi boʻlgan Pulni qaytarish shartlarida bayon etilgan.",
        ],
      },
      {
        id: "changes",
        title: "Shartlarni oʻzgartirish",
        body: [
          "Ijrochi ofertani yangi tahririni kuchga kirishidan kamida [10] kun oldin saytda eʼlon qilib, oʻzgartirishi mumkin. Narxlar va limitlar «Narxlar va limitlarni oʻzgartirish» boʻlimi qoidalari boʻyicha oʻzgaradi: tarif narxi yoki modelning kreditlardagi narxi oshishi haqida Ijrochi kamida 30 kun oldin xabar beradi. Toʻlab boʻlingan davr narxi oʻzgarmaydi.",
          "Yangi tahrirga rozi boʻlmagan Foydalanuvchi uzaytirishni bekor qilishi va Pulni qaytarish shartlari boʻyicha pulni qaytarishni soʻrashi mumkin.",
        ],
      },
      {
        id: "law",
        title: "Qoʻllaniladigan huquq va nizolar",
        body: [
          "Taraflarning munosabatlariga [Oʻzbekiston Respublikasi — yurist bilan aniqlashtirish] huquqi qoʻllaniladi. Nizolar muzokaralar yoʻli bilan, kelishilmasa — agar qonunda boshqa sudlovlilik belgilanmagan boʻlsa, Ijrochi joylashgan joydagi sudda hal qilinadi.",
          "Isteʼmolchi boʻlgan Foydalanuvchi oʻzi yashaydigan mamlakatning majburiy qonunlari bergan huquqlarini saqlab qoladi.",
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
              "Huquq egalarining shikoyatlari: [huquq egalari shikoyatlari uchun manzil]",
              "Telegram: [@yordam]",
            ],
          },
        ],
      },
      {
        id: "sanctions",
        title: "1-ilova. Keng qamrovli sanksiyalar ostidagi hududlar",
        body: [
          "Gargonadan keng qamrovli sanksiyalar ostidagi hududlarda foydalanish mumkin emas («Hududlar va uchinchi tomon xizmatlari» boʻlimining 8-bandi): Kuba, Eron, KXDR, Qrim va Sevastopol, oʻzini DXR va LXR deb ataganlar, shuningdek, [Ukrainaning Xerson va Zaporojye viloyatlarining bosib olingan qismlari — yurist bilan tekshirish].",
          "Bundan tashqari, Ijrochi infratuzilma yetkazib beruvchilari ruxsat bermaydigan joylarda kirish huquqini sotmaydi va bulutli xizmatlar koʻrsatmaydi; hozir bularga Suriya ham kiradi. Roʻyxat Ijrochining yetkazib beruvchilar reyestri bilan solishtiriladi, tekshiruv sanasi: [tekshiruv sanasi].",
        ],
      },
      {
        id: "where",
        title: "2-ilova. Nima qayerda ishlaydi",
        body: [
          "«Hududlar va uchinchi tomon xizmatlari» boʻlimining 9-bandiga jadval. Tekshiruv sanasi: [tekshiruv sanasi].",
          {
            list: [
              "Bulutli miya — Anthropic (Claude). Anthropic ishlamaydigan joylarda, jumladan, Rossiya va Belarusda — ochiq modellardagi bulutli miya, u paydo boʻlganda; shu vaqtgacha u yerda bulutli vazifalar mavjud emas. Qoidalar: [Anthropic qoʻllab-quvvatlanadigan mamlakatlar qoidalariga havola].",
              "Gargona shlyuzi orqali tasvir, video, ovoz va musiqa generatsiyasi — Ijrochining oʻz serverlaridagi modellari va uchinchi tomon yetkazib beruvchilari (OpenAI, Google, ElevenLabs, BytePlus va boshqalar). Yetkazib beruvchi ishlamaydigan joyda — klip pasportida belgi bilan Ijrochining oʻxshash modeli. Qoidalar: [yetkazib beruvchilar qoidalariga havolalar].",
              "Bulutli render — [bulutli hisoblash yetkazib beruvchisi]; uning shartlari istisno qiladigan joyda ishga tushirilmaydi.",
              "YouTube API funksiyalari — Google; 1-ilovadagi hududlarda ishlamaydi; Rossiya va Belarus uchun — [yurist javobidan keyin].",
              "Toʻlov — [ulangan kassalar roʻyxati]; Rossiya va Belarusdan hozircha mavjud emas.",
            ],
          },
        ],
      },
    ],
  },
  privacy: {
    title: "Maxfiylik siyosati",
    summary: "Qanday maʼlumotlarni olamiz, nima uchun, kimga beramiz va siz ularni qanday boshqarishingiz mumkin.",
    sections: [
      {
        id: "operator",
        title: "Maʼlumotlarni kim qayta ishlaydi",
        body: [
          "Shaxsga doir maʼlumotlar operatori — ARTIFICIUM [toʻliq nomi va tashkiliy-huquqiy shakli], aloqa maʼlumotlari hujjat oxirida. Siyosat Oʻzbekiston Respublikasining «Shaxsga doir maʼlumotlar toʻgʻrisida»gi Qonuni va foydalanuvchilar joylashgan mamlakatlarning shaxsga doir maʼlumotlar haqidagi qonunlari asosida tuzilgan ([qoʻllaniladigan qonunlar roʻyxati — yurist bilan aniqlashtirish]).",
        ],
      },
      {
        id: "data",
        title: "Qanday maʼlumotlarni olamiz",
        body: [
          {
            list: [
              "hisob: kirishda Telegram maʼlumotlari (identifikator, ism, foydalanuvchi nomi, profil surati) yoki email;",
              "toʻlovlar: tarif, summa, holat va toʻlov raqami, toʻlov usuli mamlakati — karta maʼlumotlarisiz;",
              "qurilmalar: kompyuter nomi, tizim, dastur versiyasi va litsenziyani bogʻlash uchun qurilmaning texnik identifikatori;",
              "mamlakat: siz koʻrsatgan mamlakat, toʻlov usuli mamlakati va bulutli vazifa, toʻlov, kirish va litsenziya tekshiruvi paytidagi IP-manzil mamlakati. IP-manzil mamlakatini sayt uchinchi tomon xizmatlariga murojaat qilmasdan, oʻzining mahalliy bazasi orqali aniqlaydi (IP geolocation by DB-IP, https://db-ip.com). Buning uchun IP-manzilning oʻzi saqlanmaydi; IP-manzil mamlakati faqat «Men Rossiyada emasman — tekshirish» arizasida saqlanadi;",
              "«Hududlar va uchinchi tomon xizmatlari» boʻlimini tasdiqlash: matn versiyasi, sana, hisob yoki oʻrnatishning tasodifiy identifikatori — IP-manzilsiz;",
              "kutish roʻyxati va narx soʻrovi: mamlakat, til, rol, oʻz Claude obunangiz bormi, narx boʻyicha javob, manba belgisi va beta haqidagi xat uchun email. Agar siz Rossiya yoki Belarusni koʻrsatgan boʻlsangiz, email va boshqa kontaktlar saqlanmaydi;",
              "bulutli xizmatlar: promptlar, siz bulutli generatsiya, render yoki bulutli vazifaga yuborgan fayllar va ularning natijalari — faqat siz bu xizmatlardan foydalanganingizda;",
              "kreditlar va bulutli vazifalar jurnali: nima ishga tushirilgan, qaysi modelda, qancha turgan va qanday yakunlangan;",
              "qoʻllab-quvvatlashga murojaatlar: qoʻllab-quvvatlash botidagi va pochtadagi yozishmalar;",
              "beta telemetriyasi: loyihalar mazmunisiz nosozliklar va funksiyalardan foydalanish haqidagi maʼlumotlar — faqat u yoqilgan boʻlsa; Rossiya va Belarusdagi foydalanuvchilar uchun sukut boʻyicha oʻchirilgan;",
              "YouTube API Services maʼlumotlari — «YouTube maʼlumotlari» boʻlimiga qarang;",
              "texnik maʼlumotlar: xavfsizlik jurnallaridagi IP-manzil, brauzer turi va soʻrovlar vaqti;",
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
              "bank kartalari maʼlumotlari: toʻlov toʻlov tizimi sahifasida oʻtadi;",
              "kompyuteringizdagi loyihalar va media fayllar: siz faylni oʻzingiz bulutli xizmatga yubormaguningizcha ular sizda qoladi;",
              "oʻz miyangiz bilan yozishmalar: oʻz Claude obunangiz, oʻz kalitingiz yoki lokal modelni ulaganingizda soʻrovlar hisobingiz va uning qoidalari boʻyicha toʻgʻridan-toʻgʻri yetkazib beruvchiga boradi, sarf jurnali esa kompyuteringizda saqlanadi;",
              "YouTube audio va videosi: Gargona ularni yuklab olmaydi va saqlamaydi.",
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
              "hisobingizga kirishingiz va tarifni boshqarishingiz uchun;",
              "qurilmalaringizda litsenziyani berish va tekshirish uchun;",
              "toʻlovlarni qabul qilish, cheklarni yuborish va qonun talablarini bajarish uchun;",
              "bulutli vazifalar va generatsiyalarni bajarish va ular uchun hududingizda ishlaydigan yetkazib beruvchini tanlash uchun;",
              "xizmatni suiisteʼmollardan himoya qilish uchun;",
              "sizni betaga taklif qilish va qanday narxlar hamda tariflar kerakligini tushunish uchun;",
              "murojaatlarga javob berish, pulni qaytarish, nuqsonlar va huquq egalarining shikoyatlarini koʻrib chiqish uchun;",
              "agar yoqilgan boʻlsa, loyihalar mazmunisiz telemetriya asosida xizmatni yaxshilash uchun.",
            ],
          },
        ],
      },
      {
        id: "basis",
        title: "Huquqiy asoslar",
        body: [
          "Biz maʼlumotlarni shartnomani (ofertani) bajarish uchun, sizning roziligingiz asosida (telemetriya, kutish roʻyxati, maʼlumotlarni chet elga uzatish) va qonunda nazarda tutilgan hollarda qayta ishlaymiz. Rozilikni sozlamalarda yoki bizga yozib qaytarib olishingiz mumkin; baʼzi maʼlumotlarsiz xizmatdan keyingi foydalanish imkonsiz boʻlishi mumkin.",
        ],
      },
      {
        id: "sharing",
        title: "Maʼlumotlarni kimga beramiz",
        body: [
          {
            list: [
              "toʻlov tizimlariga — toʻlov uchun zarur hajmda: [ulangan kassalar roʻyxati];",
              "Telegram — kirish, bot va Mini App uchun;",
              "pochta xizmatiga — kirish havolasi va bildirishnomalar uchun: [nomi];",
              "saytning xosting-provayderiga: [nomi, mamlakati];",
              "bulutli miya yetkazib beruvchisi Anthropic (AQSH) — bulutli vazifaning soʻrovi va loyiha konteksti; Anthropic ishlamaydigan joylarda — boshqa bulutli miya yetkazib beruvchisiga, u paydo boʻlganda: [nomi, mamlakati];",
              "generatsiya yetkazib beruvchilariga — muayyan generatsiyaning prompti va kiruvchi fayllari: Ijrochining oʻz serverlaridagi modellar ([GPU yetkazib beruvchisi, mamlakati]) va uchinchi tomon yetkazib beruvchilari (OpenAI, Google, ElevenLabs, BytePlus va boshqalar, roʻyxat — oferta 2-ilovasida);",
              "bulutli fayl xotirasiga: [nomi, mamlakati].",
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
          "Kanalni Hub sahifasida uzish mumkin: ulanish maʼlumotlari darhol oʻchiriladi. Ruxsatni Google akkauntida ham bekor qilish mumkin (https://security.google.com/settings/security/permissions) — unda maʼlumotlarni keyingi tekshiruvda, koʻpi bilan 30 kun ichida oʻchiramiz. Google maʼlumotlarni qanday qayta ishlashi Google maxfiylik siyosatida yozilgan: http://www.google.com/policies/privacy.",
          "Gargonaʼdagi YouTube funksiyalaridan foydalanib, siz YouTube foydalanish shartlariga rozilik bildirasiz: https://www.youtube.com/t/terms.",
        ],
      },
      {
        id: "give",
        title: "Fayl uzatish sahifasidagi mualliflar maʼlumotlari",
        body: [
          "Rolik muallifi asl faylni yuboradigan va ruxsat beradigan fayl uzatish sahifasi (/give) ishga tushganda, biz muallifning ismi, emaili, vaqt va ruxsat yozuvini saqlaymiz. Bu foydalanish asosini tasdiqlash uchun kerak. Yozuv rolik foydalanuvchi loyihasida turgan muddatda va undan keyin [muddat] davomida saqlanadi; agar daʼvolardan himoyalanish uchun kerak boʻlmasa, uni [pochta manzili] manziliga soʻrov yuborib oʻchirish mumkin.",
        ],
      },
      {
        id: "storage",
        title: "Maʼlumotlar qayerda va qancha saqlanadi",
        body: [
          {
            list: [
              "Maʼlumotlar [provayder, mamlakat] serverlarida saqlanadi. [«Shaxsga doir maʼlumotlar toʻgʻrisida»gi Qonunning 27¹-moddasidagi Oʻzbekiston fuqarolari maʼlumotlarini saqlash talabi — Oʻzbekistondagi serverni yoki asosni koʻrsatish; yurist bilan tekshirish.]",
              "Hisob maʼlumotlari hisob mavjud ekan saqlanadi va hisob oʻchirilgandan keyin [30] kun ichida oʻchiriladi; toʻlovlar haqidagi maʼlumotlar — qonun talab qilgan muddat davomida.",
              "Bulutli generatsiya va render fayllari 30 kun saqlanadi (bepul onlayn versiyaning asl fayllari — 7 kun); obuna tugagandan keyin bulutli fayllar 30 kun faqat oʻqish va yuklab olish uchun ochiq boʻladi, keyin oʻchiriladi.",
              "Xavfsizlik jurnallari — [90] kungacha. «Hududlar va uchinchi tomon xizmatlari» boʻlimi tasdiqlari — hisob mavjud ekan va undan keyin [3 yil].",
              "Kutish roʻyxati yozuvlari — sotuvlar boshlanguncha va undan keyin [6 oy]; narx soʻrovi javoblari kontaktlar bilan bogʻlanmagan.",
            ],
          },
        ],
      },
      {
        id: "transfer",
        title: "Maʼlumotlarni chet elga uzatish",
        body: [
          "«Maʼlumotlarni kimga beramiz» boʻlimidagi oluvchilarning bir qismi Oʻzbekiston va foydalanuvchi mamlakatidan tashqarida, jumladan, AQSHda joylashgan. Maʼlumotlar shartnomani bajarish uchun va siz ushbu siyosatni qabul qilib bergan roziligingiz bilan uzatiladi [qonun talab qilgan tartibda, jumladan, Oʻzbekiston Respublikasining «Shaxsga doir maʼlumotlar toʻgʻrisida»gi Qonunining 27¹-moddasi boʻyicha — yurist bilan aniqlashtirish].",
        ],
      },
      {
        id: "cookies",
        title: "Cookies",
        body: [
          "Sayt faqat zarur cookie-fayllardan foydalanadi: kirish uchun sessiya cookie va tanlangan til cookie. Saytda reklama va analitika trekerlari yoʻq. Tashriflarni sayt cookie-fayllarsiz oʻz hisoblagichi bilan sanaydi: faqat kun, sahifa va oʻtish manbai umumiy koʻrinishda — IP-manzil va tashrifchi identifikatorlarisiz; brauzer «Do Not Track» yoki «Global Privacy Control» signalini yuborsa, tashrif sanalmaydi.",
        ],
      },
      {
        id: "rights",
        title: "Huquqlaringiz",
        body: [
          "Siz haqingizda qanday maʼlumotlar saqlanayotganini bilishingiz, ularni tuzatishingiz, yuklab olishingiz, hisobni oʻchirishingiz yoki rozilikni qaytarib olishingiz mumkin. [pochta manzili] manziliga yoki Telegramdagi qoʻllab-quvvatlashga yozing — 10 ish kuni ichida javob beramiz.",
        ],
      },
      {
        id: "children",
        title: "Bolalar",
        body: [
          "Gargona [16] yoshdan kichik shaxslar uchun moʻljallanmagan. Agar hisobni shu yoshdan kichik bola yaratganini bilsak, uning maʼlumotlarini oʻchiramiz.",
        ],
      },
      {
        id: "security",
        title: "Maʼlumotlarni qanday himoya qilamiz",
        body: [
          "Sayt bilan aloqa shifrlanadi (HTTPS). Kirish tokenlari va litsenziya kalitlari faqat xesh koʻrinishida saqlanadi. Maʼlumotlardan faqat xizmat ishlashi uchun zarur boʻlganlar foydalana oladi.",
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
        body: [
          {
            list: [
              "Operator: ARTIFICIUM [toʻliq nomi va tashkiliy-huquqiy shakli]",
              "Email: [pochta manzili]",
              "Telegram: [@yordam]",
            ],
          },
        ],
      },
    ],
  },
  refunds: {
    title: "Pulni qaytarish shartlari",
    summary: "Uzaytirishni qanday bekor qilish va pulni qachon qaytarishimiz.",
    sections: [
      {
        id: "trial",
        title: "Avval — bepul",
        body: [
          "Bepul versiya muddatsiz ishlaydi, har bir hisobda esa Studio sinov muddatining 7 kuni bor. Toʻlashdan oldin studiyani sinab koʻring: buning uchun karta kerak emas.",
        ],
      },
      {
        id: "cancel",
        title: "Uzaytirishni bekor qilish",
        body: [
          "Uzaytirish istalgan vaqtda Kabinetda yoki botda bitta «Uzaytirishni bekor qilish» tugmasi bilan bekor qilinadi. Yangi yechib olishlar boʻlmaydi, kirish huquqi esa toʻlangan davr oxirigacha saqlanadi. Agar uzaytirishni toʻlov tizimi interfeysida bekor qilgan boʻlsangiz, xuddi shunday tasdiqni yuboramiz va qoidalarga mos kelsangiz, pulni qaytarishni taklif qilamiz.",
        ],
      },
      {
        id: "rules",
        title: "Pulni qachon qaytaramiz",
        body: [
          {
            list: [
              "hech narsa sarflanmagan kredit paketi — 14 kun ichida toʻliq;",
              "oylik obunaning birinchi toʻlovi — eng koʻp sarflangan limit (vazifalar, kreditlar, render) 20 % dan kam ishlatilgan boʻlsa, 7 kun ichida toʻliq;",
              "yillik obuna — kassa qisman qaytarishga ruxsat bersa, 14 kun ichida oylik narx boʻyicha sarflangani chegirilib; ruxsat bermasa — 20 % dan kam sarflangan boʻlsa, 14 kun ichida toʻliq;",
              "Founders («Umrbod» va «Yil») — bonus kreditlarning 20 % dan kami sarflangan boʻlsa, 14 kun ichida toʻliq; aks holda sarflangani kredit paketi narxi boʻyicha chegiriladi; 14 kundan keyin qaytarilmaydi;",
              "Telegram Stars evaziga sotib olingan paket — faqat undan hech narsa sarflanmagan boʻlsa, Telegram orqali yulduzlarda.",
            ],
          },
        ],
      },
      {
        id: "shown",
        title: "Qaytarish huquqi oldindan koʻrinadi",
        body: [
          "Qaytarish huquqi xariddan oldin «Tarif» sahifasida, aniq summa esa qaytarish tugmasini bosishdan oldin koʻrsatiladi. Summani ushbu qoidalar boʻyicha server hisoblaydi.",
        ],
      },
      {
        id: "limits",
        title: "Cheklovlar",
        body: [
          "Pul bir hisob, Telegram ID va tasdiqlangan email uchun koʻpi bilan bir marta qaytariladi. Qaytarishdan keyin ushbu xariddagi kirish huquqi va kreditlar darhol tugaydi.",
        ],
      },
      {
        id: "our-fault",
        title: "Agar xizmat bizning aybimiz bilan ishlamagan boʻlsa",
        body: [
          "Agar biz tomondagi nosozlik sababli studiyadan foydalana olmagan boʻlsangiz, kirish huquqini shu vaqtga uzaytiramiz yoki pulni mutanosib ravishda qaytaramiz.",
        ],
      },
      {
        id: "errors",
        title: "Ikki marta yoki xato yechib olish",
        body: [
          "Agar pul ikki marta yoki xato bilan yechib olingan boʻlsa, ortiqcha summani toʻliq qaytaramiz.",
        ],
      },
      {
        id: "defects",
        title: "Nuqsonli generatsiyalar",
        body: [
          "Nuqsonli generatsiyalar uchun pul emas, kreditlar qaytariladi — ofertaning «Nuqsonli generatsiyalar» boʻlimi boʻyicha. Yoqmagan natija nuqson hisoblanmaydi.",
        ],
      },
      {
        id: "how",
        title: "Pulni qaytarishni qanday rasmiylashtirish",
        body: [
          {
            list: [
              "Kabinetda: «Uzaytirishni bekor qilish» → «Pulni qaytarish», agar summa koʻrsatilgan boʻlsa.",
              "Yoki qoʻllab-quvvatlashga yozing: [pochta manzili] yoki Telegramda [@yordam]. Hisobning Telegram yoki emailini, toʻlov sanasi va summasini koʻrsating.",
              "Pul siz toʻlagan usulda qaytariladi. Tushish muddati toʻlov tizimiga bogʻliq, odatda — 10 ish kunigacha.",
            ],
          },
        ],
      },
      {
        id: "law",
        title: "Qonun boʻyicha huquqlaringiz",
        body: [
          "Ushbu shartlar mamlakatingizning isteʼmolchilar huquqlarini himoya qilish toʻgʻrisidagi qonunchiligi sizga bergan huquqlarni cheklamaydi.",
        ],
      },
    ],
  },
  content: {
    title: "Kontent qoidalari",
    summary: "Gargona yordamida nimani yaratish va eʼlon qilish mumkin emas va qoidabuzarlik haqida qanday shikoyat qilish mumkin.",
    sections: [
      {
        id: "scope",
        title: "Qoidalar nimaga tegishli",
        body: [
          "Qoidalar Foydalanuvchi Gargona yordamida yaratadigan, yuklaydigan va eʼlon qiladigan hamma narsaga tegishli: bulutli generatsiyalar va vazifalar, bulutdagi fayllar, Hub sahifalari, bot va platformalarga yuklashlar. Ijrochi Foydalanuvchining kompyuteridagi loyihalarni koʻrib chiqmaydi.",
        ],
      },
      {
        id: "prohibited",
        title: "Nimalar taqiqlangan",
        body: [
          {
            list: [
              "voyaga yetmaganlar ishtirokidagi har qanday jinsiy xarakterdagi materiallar, jumladan, generatsiya qilinganlari;",
              "real odamlar ishtirokidagi ularning roziligisiz jinsiy materiallar va aldash yoki zarar yetkazish uchun real odamlarning tashqi koʻrinishi yoki ovozini soxtalashtirish;",
              "zoʻravonlikka chaqiriqlar, terrorizm, ekstremizm va nafratni qoʻzgʻatish;",
              "firibgarlik, fishing, haqiqiy deb koʻrsatiladigan soxta hujjatlar va sharhlar;",
              "mualliflik va turdosh huquqlar, tovar belgilari va inson tasviriga boʻlgan huquqlarni buzish;",
              "taʼqib qilish va boshqalarning shaxsiy maʼlumotlarini oshkor qilish;",
              "ommaviy zarar yetkazishga qodir qurol yasash boʻyicha koʻrsatmalar;",
              "Foydalanuvchi mamlakati yoki eʼlon qilish mamlakati qonuni bilan taqiqlangan materiallar.",
            ],
          },
        ],
      },
      {
        id: "providers",
        title: "Yetkazib beruvchilar qoidalari",
        body: [
          "Gargona shlyuzi orqali generatsiyalar model yetkazib beruvchilarining foydalanish qoidalari va moderatsiyasiga ham boʻysunadi. Yetkazib beruvchi soʻrovni rad etishi mumkin; bunda Gargona rad javobini koʻrsatadi, kreditlar esa yetkazib beruvchi xatosidagi kabi qaytariladi.",
        ],
      },
      {
        id: "ai-label",
        title: "Sunʼiy intellekt belgisi",
        body: [
          "Gargona har bir generatsiya qilingan klipning kelib chiqishini klip pasportiga yozadi. Sunʼiy intellekt yaratgan yoki oʻzgartirgan realistik materiallarni Foydalanuvchi platforma qoidalari yoki qonun talab qilgan joyda belgilaydi.",
        ],
      },
      {
        id: "sources",
        title: "Begona materiallar",
        body: [
          "Begona roliklar, musiqa va tasvirlardan faqat ularga huquq boʻlganda foydalanish mumkin. YouTube roligi fayl sifatida emas, rasmiy pleerga havola-belgi sifatida qoʻshiladi. Fayl manbai va asosini (litsenziya, ruxsat, iqtibos) Foydalanuvchining oʻzi koʻrsatadi.",
        ],
      },
      {
        id: "complaints",
        title: "Huquq egalarining shikoyatlari",
        body: [
          {
            list: [
              "Shikoyat [huquq egalari shikoyatlari uchun manzil] manziliga yuboriladi.",
              "Shikoyatda koʻrsating: kimsiz va kimning nomidan harakat qilyapsiz; qaysi asar buzilgan; bahsli material qayerda (havola yoki identifikator); undan foydalanish nima uchun huquqlarni buzadi; aloqa maʼlumotlaringiz; maʼlumotlar toʻgʻri va vijdonan harakat qilayotganingiz haqida bayonot.",
              "Biz 2 ish kuni ichida javob beramiz. Asosli shikoyat boʻyicha Hub havolalari, bulutdagi fayllar va fayl uzatish sahifasidagi yuklashlarni oʻchiramiz va Foydalanuvchiga xabar beramiz, u asoslangan eʼtiroz yuborishi mumkin.",
            ],
          },
        ],
      },
      {
        id: "repeat",
        title: "Takroriy qoidabuzarlar",
        body: [
          "Agar Foydalanuvchiga nisbatan [12 oy] ichida huquq egalaridan [3] ta asosli shikoyat kelib tushsa, Ijrochi uning bulutli xizmatlari va Hub sahifalarini bloklaydi va shartnomani bekor qilishi mumkin (oferta, «Toʻxtatib turish va bekor qilish» boʻlimi).",
        ],
      },
      {
        id: "moderation",
        title: "Qanday tekshiramiz",
        body: [
          "Generatsiya modellariga soʻrovlarni yetkazib beruvchilar moderatsiyasi tekshiradi. Shikoyat kelib tushgan materiallarni inson tekshiradi. Foydalanuvchining kompyuteridagi loyihalarni koʻrib chiqmaymiz.",
        ],
      },
      {
        id: "report",
        title: "Qoidabuzarlik haqida qanday xabar berish",
        body: [
          "Ushbu qoidalar buzilishi haqida [pochta manzili] manziliga yoki qoʻllab-quvvatlash botiga [@yordam] yozish mumkin.",
        ],
      },
    ],
  },
  ai: {
    title: "Sunʼiy intellektdan qanday foydalanamiz",
    summary: "Gargonada qaysi modellar ishlaydi, ular nimani koʻradi va qarorlarni kim qabul qiladi.",
    sections: [
      {
        id: "brain",
        title: "Gargona miyasi",
        body: [
          "Gargonada montaj, motion va ovoz boʻyicha qarorlarni sunʼiy intellekt miyasi — Claude (Anthropic) yoki Foydalanuvchi ulagan boshqa model qabul qiladi. Miya Gargona vositalari orqali ishlaydi: uning har bir oʻzgarishi loyihada koʻrinadi va bekor qilinadi.",
        ],
      },
      {
        id: "modes",
        title: "Oʻz miya va bulutli miya",
        body: [
          {
            list: [
              "Oʻz miya — Foydalanuvchining Claude obunasi, sunʼiy intellekt yetkazib beruvchisi kaliti yoki lokal modeli. Soʻrovlar Foydalanuvchi hisobi boʻyicha toʻgʻridan-toʻgʻri yetkazib beruvchiga boradi, Ijrochi ularni koʻrmaydi.",
              "Bulutli miya — Ijrochi oʻz hisoblari orqali taqdim etadigan model: Anthropic orqali Claude, Anthropic ishlamaydigan joylarda esa — u paydo boʻlganda, belgi bilan boshqa model.",
            ],
          },
        ],
      },
      {
        id: "what-sees",
        title: "Miya nimani koʻradi",
        body: [
          "Miya vazifa uchun keraklisini oladi: taymlayn, transkripsiyalar, oʻzi soʻragan kadrlar, media haqidagi maʼlumotlar va loyiha eslatmalari. U faqat loyiha papkasida yoza oladi; undan tashqaridagi fayllarni oʻzgartirish, pul sarflash yoki internetga murojaat qiladigan kodni ishga tushirish uchun Foydalanuvchidan soʻraydi.",
        ],
      },
      {
        id: "generation",
        title: "Generatsiyalar",
        body: [
          "Tasvir, video, ovoz, musiqa va 3D ni Gargonada yetkazib beruvchisi va narxi bilan birga koʻrsatilgan modellar yaratadi. Har bir generatsiyaning modeli, yetkazib beruvchisi va prompti klip pasportiga yoziladi.",
        ],
      },
      {
        id: "judge",
        title: "«Usta nigohi»",
        body: [
          "Gargona roliklarni nuqsonlarga tekshiradi: kadr chetidan chiqqan matn, ovozdagi chertishlar va haddan tashqari yuklanish, qora va qotib qolgan kadrlar va boshqalar. Oddiy tekshiruvlar kompyuterda ishlaydi, batafsil tahlilni miya qiladi. Hisobotlar avtomatik deb belgilanadi, har qanday izohni esa «Bu ataylab» deb belgilash mumkin.",
        ],
      },
      {
        id: "training",
        title: "Modellarni oʻqitish",
        body: [
          "Ijrochi Foydalanuvchi loyihalaridan modellarni oʻqitish uchun foydalanmaydi va ularni bu maqsadda bermaydi. Bulutli miya va generatsiya yetkazib beruvchilarining API shartlariga koʻra, soʻrovlar maʼlumotlari ularning modellarini oʻqitish uchun ishlatilmaydi ([eʼlon qilishdan oldin har bir yetkazib beruvchida tekshirish]).",
        ],
      },
      {
        id: "limits",
        title: "Cheklovlar",
        body: [
          "Sunʼiy intellekt xato qiladi. Natijani eʼlon qilishdan oldin tekshiring: eʼlon qilingan narsa uchun Foydalanuvchi javob beradi. Gargona shablon va presetlarni faqat soʻrov boʻyicha yoki «Tezkor» rejimida taklif qiladi.",
        ],
      },
      {
        id: "human",
        title: "Qarorlar inson qoʻlida qoladi",
        body: [
          "Rolikni faqat inson eʼlon qiladi: platformaga har bir yuklashni Foydalanuvchi tasdiqlaydi. Begona materialning manbai va asosini ham inson koʻrsatadi — miya ularni taklif qilishi mumkin, lekin yozib qoʻya olmaydi.",
        ],
      },
    ],
  },
};

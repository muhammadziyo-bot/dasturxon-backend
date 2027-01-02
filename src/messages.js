// Everything the bot and the shared picture say. The mini app's own text lives in frontend/i18n.js.
export const t = {
  start: 'Do‘stlaringiz sizni qanchalik biladi? 10 ta savolli quiz tuzing, havolani ulashing. Eng yaxshi bilgan do‘stingiz dasturxoningiz to‘riga o‘tiradi!',
  news: '📣 Yangiliklar kanali', open: 'Boshlash', see: 'Ko‘rish',
  bellOn: '🔔 Tayyor! Dasturxondagi yangiliklarni shu yerga yozib turamiz.', back: 'Dasturxonga qaytish',
  reply: {
    before: '✍️ ', ask: (note) => ` yozuviga javob:\n«${note}»\n\nJavobingizni shu yerga yozing.`, hint: 'Javobingiz…',
    sent: (n) => `✅ Javobingiz yuborildi. Kimga: ${n}`, got: (host, text) => `💌 ${host} yozuvingizga javob berdi:\n\n${text}`,
    notStarted: (n) => `${n} hali botni boshlamagan, shuning uchun javobingiz yetib bormaydi. Avval botni boshlashini so‘rang, keyin qayta urinib ko‘ring.`,
    tell: 'Botni boshlashni so‘rash', tellText: 'Yozuvingizga javobim bor! O‘qish uchun botni boshlang 💌',
    gone: 'Bu yozuv topilmadi. Uni dasturxoningizdan qayta oching.', textOnly: 'Hozircha faqat matn yubora olasiz. Javobingizni yozib yuboring.',
    tooMany: 'Bu mehmonga bugun yetarlicha javob yozdingiz. Ertaga davom ettiring.', failed: 'Javob yuborilmadi. Birozdan keyin qayta urinib ko‘ring.',
  },
  announce: {
    ranking: '🏆 Reytingni ko‘rish', table: '🍽️ Mening dasturxonim', make: '🍽️ Dasturxon tuzish', confirm: (n) => `☝️ Xabar shunday ko‘rinadi. ${n} kishiga yuboriladi.\n\nYuborish: /yubor\nBekor qilish: /bekor`,
    confirmChannel: (channel) => `☝️ Post shunday ko‘rinadi. ${channel} kanaliga chiqadi.\n\nYuborish: /yubor\nBekor qilish: /bekor`,
    howChannel: 'Matnni buyruqdan keyin yozing:\n/kanal Dasturxonda nima gap?', noChannel: 'Kanal hali ulanmagan. Render’da CHANNEL o‘zgaruvchisiga kanal nomini yozing, masalan: @kanal_nomi',
    posted: '✅ Post kanalga chiqdi.', notPosted: (why) => `Post chiqmadi. Bot kanalda admin ekanini va post yoza olishini tekshiring.\n\n${why}`,
    how: 'Matnni buyruqdan keyin yozing:\n/elon Salom, do‘stlar!', none: 'Yuboriladigan xabar yo‘q. Avval /elon buyrug‘i bilan matn yozing.',
    cancelled: 'Bekor qilindi.', started: 'Yuborilyapti…', done: (sent, lost) => `✅ Yuborildi: ${sent}\nYetib bormadi: ${lost}`,
  },
  played: (n, s, total) => `${n} quizingizni yechdi: ${s}/10. Dasturxonda ${total} mehmon`,
  beaten: (n, host) => `${n} sizdan o‘zib ketdi va to‘rga o‘tirdi! Dasturxon egasi: ${host}`,
  invite: (n) => `${n} dasturxonga chaqiryapti! 🍽️ Savollarimga javob ber: meni eng yaxshi bilsang, to‘r seniki!`,
  brag: (s, host) => `Natijam: ${s}/10. Quiz egasi: ${host}. Mendan o‘za olasizmi?`,
  title: 'Quizga taklif',
  sitDown: '🍽️ Dasturxonga o‘tirish', layOwn: '✨ O‘z dasturxonimni yozish',
  card: {
    whose: (n) => (n ? `${n} dasturxoni` : 'Dasturxon'), ask: 'Meni qanchalik bilasiz?', tor: 'To‘r',
    dare: (n) => (n ? `${n} natijasidan o‘za olasizmi?` : 'Mendan o‘za olasizmi?'), free: 'To‘r sizni kutyapti!', link: 'Havola shu yerda',
  },
  stats: (s) => `Foydalanuvchilar: ${s.users}\nBot yoza oladiganlar: ${s.reachable}\nDasturxonlar: ${s.hosts} (24 soatda +${s.hosts_today})\n` +
    `Tugatilgan quizlar: ${s.finished}, boshlangani: ${s.started}\nBugun kirganlar: ${s.today}, shundan qaytib kelganlar: ${s.returned}\n` +
    `Kecha qo‘shilgan ${s.joined_yesterday} kishidan bugun qaytgani: ${s.back_next_day}\nO‘sish koeffitsiyenti: ${s.k ?? 'bir necha kunlik ma’lumot kerak'}`,
};

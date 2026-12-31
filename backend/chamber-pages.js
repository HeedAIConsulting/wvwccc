/* ============================================================
   The Chamber's own pages, for Wendy and Explore (Dec 31 2026).

   Diana asked Wendy "how to donate to the Chamber of Commerce and where is
   the donation page" and was sent to the West Valley Food Pantry, the
   Salvation Army store and other member nonprofits. Wendy only knew the
   member directory and the guides; nothing told her the Chamber has a Donate
   page. Diana, the same day: "It shouldn't direct them to the food pantry or
   other organizations right away before us."

   So a question about the Chamber itself (donate, join, pay dues, sponsor,
   contact, events, Grateful Hearts, the Foundation) is answered with the
   Chamber's page FIRST, before any member business. For these questions
   Wendy recommends no members at all: the visitor asked about the Chamber.

   The patterns are deliberately narrow. "gift basket", "join a gym" or
   "breakfast spot" are member searches and must stay member searches, which
   is why "gift", "join" and "breakfast" alone never match. A pattern added
   here needs a test that an ordinary member search still finds members.
   ============================================================ */

export const CHAMBER_PAGES = [
  {
    key: 'donate', url: '/donate.html', emoji: '♥',
    title: 'Donate', title_es: 'Donar',
    match: /\bdonat|\bdonar\b|\bdonaci|\bdonativo|\bcontribut|tax[- ]?deductible|deducible|\bgive (to|back|money)\b|\bgiving\b|\bsupport the (chamber|foundation)\b|\bmake a gift\b|\bapoyar a la c[aá]mara/,
    answer: 'You can give on the Chamber\'s Donate page: choose what your gift supports (Grateful Hearts, Education, the Valley Asian Cultural Festival or the Community Benefit Foundation) and an amount, then pay by card.',
    answer_es: 'Puede donar en la página Donar de la Cámara: elija a qué apoya su donación (Grateful Hearts, Educación, el Valley Asian Cultural Festival o la Community Benefit Foundation) y la cantidad, y pague con tarjeta.',
  },
  {
    key: 'foundation', url: '/community/community-benefit-foundation.html', emoji: '🤝',
    title: 'Community Benefit Foundation', title_es: 'Fundación de Beneficio Comunitario',
    match: /community benefit foundation|\bcbf\b|501\s?\(?c\)?\s?\(?3\)?/,
    answer: 'The Community Benefit Foundation is the Chamber\'s 501(c)(3). It runs the community programs and receives gifts made on the Donate page.',
    answer_es: 'La Community Benefit Foundation es la organización 501(c)(3) de la Cámara. Dirige los programas comunitarios y recibe las donaciones de la página Donar.',
  },
  {
    key: 'grateful-hearts', url: '/community/grateful-hearts.html', emoji: '🚒',
    title: 'Grateful Hearts', title_es: 'Grateful Hearts',
    match: /grateful hearts/,
    answer: 'Grateful Hearts is the Chamber\'s fundraiser and family fair honoring our local LAPD and LAFD. The page has the next date, and you can donate to it on the Donate page.',
    answer_es: 'Grateful Hearts es la recaudación de fondos y feria familiar de la Cámara en honor a LAPD y LAFD. La página tiene la próxima fecha, y puede donar en la página Donar.',
  },
  {
    key: 'pay', url: '/pay.html', emoji: '💳',
    title: 'Make a Payment', title_es: 'Hacer un pago',
    match: /\bpay (my |our )?(dues|membership|invoice|bill)|\brenew (my |our )?membership|\bmembership renewal|\bpagar (mi |la )?(cuota|membres)/,
    answer: 'You can pay dues or a Chamber invoice online on the Make a Payment page.',
    answer_es: 'Puede pagar su cuota o una factura de la Cámara en línea en la página Hacer un pago.',
  },
  {
    key: 'join', url: '/join.html', url_es: '/es/join.html', emoji: '⭐',
    title: 'Become a Member', title_es: 'Hágase miembro',
    match: /\bjoin (the |your )?chamber|\bbecome a (chamber )?member|\bmembership (cost|price|fee|level|tier|option)s?|\bhow much (is|does) (a )?membership|\bhacerse miembro|\bunirse a la c[aá]mara|\bmembres[ií]a/,
    answer: 'Membership starts on the Become a Member page, where you pick a level and join online.',
    answer_es: 'La membresía empieza en la página Hágase miembro, donde elige un nivel y se une en línea.',
  },
  {
    key: 'sponsor', url: '/inquire.html?type=sponsorship', emoji: '🏅',
    title: 'Become a Sponsor', title_es: 'Patrocinar',
    match: /\bsponsor(ship|ing)?\b(?! a child)|\bpatrocin/,
    answer: 'Tell the Chamber you would like to sponsor on the sponsorship page and the office will be in touch about the options.',
    answer_es: 'Dígale a la Cámara que quiere patrocinar en la página de patrocinio y la oficina le contactará con las opciones.',
  },
  {
    key: 'contact', url: '/contact.html', url_es: '/es/contact.html', emoji: '📞',
    title: 'Contact the Chamber', title_es: 'Contactar a la Cámara',
    match: /\b(contact|call|email|reach|visit) the (chamber|office)\b|\bchamber('s)? (phone|number|address|email|office|hours)\b|\bwhere is the chamber\b|\bcontactar a la c[aá]mara/,
    answer: 'The Chamber\'s phone, address and a message form are on the Contact page, or call (818) 347-4737.',
    answer_es: 'El teléfono, la dirección y un formulario de la Cámara están en la página de Contacto, o llame al (818) 347-4737.',
  },
  {
    key: 'events', url: '/events/index.html', url_es: '/es/events/index.html', emoji: '📅',
    title: 'Events calendar', title_es: 'Calendario de eventos',
    match: /\bchamber('s)? (events|calendar|mixers?|breakfasts?)\b|\b(events|event) calendar\b|\bupcoming (chamber )?events\b|\bnetworking (events?|mixers?)\b|\beventos de la c[aá]mara/,
    answer: 'Every Chamber event, mixer and breakfast is on the Events calendar, with RSVP and tickets.',
    answer_es: 'Todos los eventos, mixers y desayunos de la Cámara están en el Calendario de eventos, con RSVP y boletos.',
  },
];

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// The Chamber pages a question is about, most important first (the order of
// CHAMBER_PAGES). Donate always leads when it matches.
export function chamberPages(q) {
  const t = fold(q).replace(/\(responde en espanol\)/g, ' ');
  return CHAMBER_PAGES.filter((p) => p.match.test(t))
    .map(({ key, url, url_es, emoji, title, title_es, answer, answer_es }) => ({ key, url, url_es: url_es || null, emoji, title, title_es, answer, answer_es }));
}

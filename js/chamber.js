/* ============================================================
   WVWCCC — front-end app logic (vanilla)
   Renders directory + events from /data, geo banner, concierge stub.
   ============================================================ */
window.Chamber = (function () {
  /* Money as Diana wants it read (Dec 28 2026: "I never like ... .00 dollar
     amounts"): $1,500, and cents only when there are some ($12.50). Display
     only: form values and checkout links keep the exact number. Same rule as
     backend/display-format.js, held to the same cases by its test. */
  const money = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v)) return '$0';
    const cents = Math.round(v * 100) % 100 !== 0;
    return '$' + v.toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 });
  };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* Every member-supplied address lands in an href, so decide here what is
     allowed to be one. Addresses saved before Sep 22 2026 can be bare hosts
     (the profile form used to store whatever survived the browser), so give
     those the https:// they are missing rather than emitting a link that
     resolves against woodlandhillscc.net. Anything that is not http(s),
     mailto/tel or one of our own rooted paths renders as no link at all. */
  /* "Member since March 2024". Felicia, Sep 18 2026: where one company holds
     more than one listing — Edward Jones for Savannah and Vahan, two
     McDonald's, two U-Frame-It Gallery — "We would like those as individual
     entries on the directory with their respective join dates." They already
     were separate entries; what was missing was the date that tells them
     apart, so it goes on the card and on the profile.

     Month and year, not the day: a directory reads as a directory, and the
     five pairs that share a name all joined in different years anyway. Parsed
     as plain numbers rather than through Date(), which would read a bare
     "2024-05-28" as UTC midnight and show the month before it in California. */
  const JOIN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  function memberSince(joinDate) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(joinDate || ''));
    if (!m) return '';
    const month = JOIN_MONTHS[Number(m[2]) - 1];
    return month ? `${month} ${m[1]}` : m[1];
  }

  function safeHref(u) {
    const raw = String(u == null ? '' : u).trim();
    if (!raw) return '';
    if (/^\/\//.test(raw)) return 'https:' + raw;
    if (/^\//.test(raw)) return raw;
    if (/^https?:\/\//i.test(raw)) return raw;
    if (/^(mailto|tel):/i.test(raw)) return raw;
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return '';
    if (/^[^\s/]+\.[^\s/]+/.test(raw)) return 'https://' + raw;
    return '';
  }

  async function getJSON(path) {
    const res = await fetch(path, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`${path} → ${res.status}`);
    return res.json();
  }
  // Signed-in reads/writes (member photo uploads). `credentials: include` is
  // explicit because RENDER_API_BASE can put the API on another origin, where
  // fetch's same-origin default would silently drop the session cookie.
  async function getAuthed(path) {
    const res = await fetch(path, { cache: 'no-cache', credentials: 'include' });
    if (!res.ok) throw new Error(`${path} → ${res.status}`);
    return res.json();
  }
  async function postJSON(path, body) {
    const res = await fetch(path, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `${path} → ${res.status}`);
    return data;
  }
  /* Shrink a phone photo before upload. Straight off a camera these are 4-12MB
     and bounce off the /api/me/asset cap — the same trap that made Felicia's
     Canva flyers "not replace" in July. Longest edge 1800px, JPEG q0.85. */
  function downscaleImage(file, maxDim = 1800, quality = 0.85) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read that file.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('That file is not an image.'));
        img.onload = () => {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * scale);
          c.height = Math.round(img.height * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', quality));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // ── i18n ───────────────────────────────────────────────────
  // App pages under /es/ render the same data with Spanish UI microcopy.
  // tr(en) returns the Spanish string when the page is Spanish, else the
  // English key unchanged (so anything unlisted degrades gracefully).
  const LANG = (typeof document !== 'undefined' && document.documentElement.lang === 'es') ? 'es' : 'en';
  const ES = {
    'View profile →': 'Ver perfil →', 'View profile': 'Ver perfil', 'View details →': 'Ver detalles →',
    'Member since': 'Miembro desde',
    'Website': 'Sitio web', 'Directions': 'Cómo llegar', 'Call': 'Llamar', 'Email': 'Correo',
    'Search': 'Buscar', 'All categories': 'Todas las categorías', 'All areas': 'Todas las áreas',
    'Type to filter…': 'Escriba para filtrar…', 'Filter the list': 'Filtrar la lista',
    'All': 'Todos', 'Clear ✕': 'Limpiar ✕', 'Clear filters': 'Limpiar filtros',
    'No members match those filters.': 'Ningún miembro coincide con esos filtros.',
    'Chamber members attend free — use RSVP. Guests:': 'Los miembros de la Cámara asisten gratis — use RSVP. Invitados:',
    'Play as a slideshow': 'Ver como presentación', 'Previous photo': 'Foto anterior', 'Next photo': 'Foto siguiente',
    'Pause': 'Pausar', 'Play': 'Reproducir', 'Speed': 'Velocidad', 'Mute music': 'Silenciar música',
    'Full screen': 'Pantalla completa', 'Close': 'Cerrar',
    'Loading…': 'Cargando…', 'Loading member restaurants…': 'Cargando restaurantes miembros…',
    'Could not load right now.': 'No se pudo cargar ahora.',
    'member': 'miembro', 'members': 'miembros',
    'Featured Member': 'Miembro Destacado', 'Featured this week': 'Destacado esta semana',
    'Offer': 'Oferta', 'Redeem': 'Canjear', 'Learn more': 'Más información', 'Read more': 'Leer más',
    'Read full post': 'Leer publicación completa', 'Full story': 'Historia completa',
    'Apply': 'Postular', 'Apply by email': 'Postular por correo', 'Post a job →': 'Publicar empleo →',
    'open position': 'puesto disponible', 'open positions': 'puestos disponibles',
    'All listings': 'Todos los anuncios', 'Commercial': 'Comercial', 'Residential': 'Residencial',
    'active listing': 'anuncio activo', 'active listings': 'anuncios activos',
    'Member Realtors & Brokers': 'Agentes y Corredores Miembros', 'member professionals': 'profesionales miembros',
    'Listed by': 'Publicado por', 'Details': 'Detalles',
    'Become a member': 'Hágase miembro', 'Share the join link': '🔗 Compartir el enlace para unirse',
    'View group →': 'Ver grupo →', 'Open guide →': 'Abrir guía →', 'All community guides': 'Todas las guías comunitarias',
    'Share': 'Compartir', 'Copy': 'Copiar', '✓ Copied': '✓ Copiado',
    'Asking Wendy…': 'Preguntando a Wendy…',
    'Could not reach Wendy right now — use the filter below.': 'No se pudo contactar a Wendy ahora — use el filtro abajo.',
    'Filter this guide…': 'Filtrar esta guía…',
    'business': 'negocio', 'businesses': 'negocios',
    'Officers & Leadership': 'Directiva y Liderazgo', 'Board of Directors': 'Junta Directiva',
    'Past Presidents': 'Ex Presidentes', 'Ambassadors': 'Embajadores',
    'Upcoming': 'Próximos', 'Next 30 days': 'Próximos 30 días', 'Next 90 days': 'Próximos 90 días',
    'This month': 'Este mes', 'All dates': 'Todas las fechas',
    'Get tickets': 'Comprar boletos', 'RSVP': 'Confirmar asistencia', 'Add to calendar': 'Agregar al calendario',
    'No upcoming events — check back soon.': 'No hay eventos próximos — vuelva pronto.',
    'No member offers yet — check back soon, or members can post one from their portal.': 'Aún no hay ofertas de miembros — vuelva pronto, o los miembros pueden publicar desde su portal.',
    'No news yet — check back soon.': 'Aún no hay noticias — vuelva pronto.',
    'No community posts yet. Members can post the first one from their portal.': 'Aún no hay publicaciones comunitarias. Los miembros pueden publicar la primera desde su portal.',
  };
  const tr = (s) => (LANG === 'es' && ES[s] != null) ? ES[s] : s;

  // Smart map link from a member's address (Google Maps universal URL).
  function mapUrl(m) {
    const q = [m.address, m.city, m.state, m.zip].filter(Boolean).join(' ') || m.name || '';
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
  }

  // Member video → responsive embed. Accepts YouTube/Vimeo URLs or a direct file.
  function videoEmbed(url) {
    const u = String(url || '').trim(); if (!u) return '';
    // Accept watch, embed, live, shorts, /v/, and youtu.be short links.
    const yt = u.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|live\/|shorts\/|v\/)|youtu\.be\/)([\w-]{6,})/i);
    const vm = u.match(/vimeo\.com\/(?:video\/)?(\d+)/i);
    const wrap = (inner) => `<div class="video-embed mt-5">${inner}</div>`;
    // referrerpolicy makes the player receive our origin. The site's
    // Referrer-Policy is `no-referrer`, and with no referrer YouTube refuses
    // embedded playback with "Error 153" even for videos that allow embedding
    // (Diana Rain / UrBrand Studio, Jul 2026). The attribute overrides the
    // document policy for just this request, so the strict default stands elsewhere.
    if (yt) return wrap(`<iframe src="https://www.youtube.com/embed/${yt[1]}" title="Member video" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture" allowfullscreen loading="lazy"></iframe>`);
    if (vm) return wrap(`<iframe src="https://player.vimeo.com/video/${vm[1]}" title="Member video" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay;fullscreen;picture-in-picture" allowfullscreen loading="lazy"></iframe>`);
    if (/\.(mp4|webm|ogg)(\?|$)/i.test(u)) return wrap(`<video src="${esc(u)}" controls preload="metadata" style="width:100%;border-radius:var(--r-lg)"></video>`);
    return '';
  }

  // Resolve the image for directory cards + the profile sidebar. The member
  // picks logo vs. their (team) photo; fall back to whatever image exists.
  // A member's logo is shown whole on white, never cropped to a square: wide
  // logos lost their sides under object-fit:cover (Felicia, CitySide, Dec 8 2026).
  // Photos (team headshot, gallery) still fill their frame.
  function imgFit(src, m) {
    return src && m && src === (m.logo || '')
      ? 'object-fit:contain;background:#fff;padding:3px;box-sizing:border-box'
      : 'object-fit:cover';
  }

  function cardImage(m) {
    const logo = m.logo || '';
    const person = (Array.isArray(m.team) && m.team[0] && m.team[0].photo) || '';
    if (m.primaryImage === 'person' && person) return person;
    if (m.primaryImage === 'logo' && logo) return logo;
    return logo || person || (m.photos && m.photos[0]) || '';
  }

  function memberTile(m, depth, opts = {}) {
    const tier = (m.tier || 'member').toLowerCase();
    const tierLabel = tier.charAt(0).toUpperCase() + tier.slice(1);
    const href = m.slug ? '/members/' + m.slug : `${depth ? '' : 'members/'}profile.html?id=${encodeURIComponent(m.id)}`;
    // NOTE: no nested <a> inside another <a> (invalid HTML). Card is an <article>;
    // the name and the action links are separate, sibling anchors.
    const phoneDigits = (m.phone || '').replace(/[^\d]/g, '');
    const phone = m.phone ? `<a class="member-tile__row" href="tel:${phoneDigits}" aria-label="Call ${esc(m.name)}"><span aria-hidden="true">📞</span> ${esc(m.phone)}</a>` : '';
    // Smart address → opens a map. Visible "on first glance" per Chamber feedback.
    const addr = [m.address, m.city].filter(Boolean).join(', ');
    const addrLink = addr
      ? `<a class="member-tile__row" href="${esc(mapUrl(m))}" target="_blank" rel="noopener" aria-label="Map ${esc(m.name)}"><span aria-hidden="true">📍</span> ${esc(addr)}</a>` : '';
    const meta = [m.category, m.neighborhood].filter(Boolean).map(esc).join(' · ');
    const since = memberSince(m.joinDate);
    const photo = cardImage(m);
    const seal = photo
      ? `<div class="member-tile__seal" style="padding:0;overflow:hidden"><img src="${esc(photo)}" alt="${esc(m.name || '')} logo" loading="lazy" style="width:100%;height:100%;${imgFit(photo, m)}"></div>`
      : `<div class="member-tile__seal">${esc(m.seal || (m.name || '?')[0])}</div>`;
    return `
      <article class="card card--hover member-tile">
        <div class="member-tile__head">
          ${seal}
          <div class="member-tile__id">
            <a class="member-tile__name" href="${href}">${esc(m.name)}</a>
            ${m.contactName ? `<div class="member-tile__meta" style="color:var(--green-ink);font-weight:600">👤 ${esc(m.contactName)}</div>` : ''}
            <div class="member-tile__meta">${meta}</div>
          </div>
        </div>
        ${m.tagline && !opts.compact ? `<p class="member-tile__tag">${esc(m.tagline)}</p>` : ''}
        ${(addrLink || phone) && !opts.compact ? `<div class="member-tile__facts">${addrLink}${phone}</div>` : ''}
        <div class="member-tile__foot">
          <span class="badge badge--${tier}">${esc(tierLabel)}</span>
          ${since ? `<span class="member-tile__meta" style="margin-right:auto">${tr('Member since')} ${esc(since)}</span>` : ''}
          <a class="btn btn--forest btn--sm" href="${href}">${tr('View profile →')}</a>
        </div>
      </article>`;
  }

  // Reusable share row: social + email + SMS + copy/native-share. Pure HTML;
  // the copy/native button is handled by one delegated listener (below).
  // `compact` drops Email/Text and the "Share" caption — used under each photo
  // in an album, where a six-button row per image swamps the photos themselves.
  function shareMenu(title, url, compact) {
    const t = encodeURIComponent(title || 'West Valley · Warner Center Chamber');
    const u = encodeURIComponent(url);
    const body = encodeURIComponent((title ? title + ' — ' : '') + url);
    return `<div class="share-row${compact ? ' share-row--compact' : ''}" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px;align-items:center">
      ${compact ? '' : `<span class="member-tile__meta" style="font-size:.72rem;text-transform:uppercase;letter-spacing:.04em">${tr('Share')}</span>`}
      <a class="chip" target="_blank" rel="noopener" href="https://www.facebook.com/sharer/sharer.php?u=${u}" aria-label="Share on Facebook">Facebook</a>
      <a class="chip" target="_blank" rel="noopener" href="https://twitter.com/intent/tweet?text=${t}&url=${u}" aria-label="Share on X">X</a>
      <a class="chip" target="_blank" rel="noopener" href="https://www.linkedin.com/sharing/share-offsite/?url=${u}" aria-label="Share on LinkedIn">LinkedIn</a>
      ${compact ? '' : `<a class="chip" href="mailto:?subject=${t}&body=${body}" aria-label="Share by email">Email</a>
      <a class="chip" href="sms:?&body=${body}" aria-label="Share by text message">Text</a>`}
      <button class="chip" type="button" data-share-copy="${esc(url)}" aria-label="Copy or share link">🔗 Copy</button>
    </div>`;
  }
  if (typeof document !== 'undefined' && !window.__wvShareBound) {
    window.__wvShareBound = true;
    document.addEventListener('click', (e) => {
      const c = e.target.closest('[data-share-copy]');
      if (!c) return;
      e.preventDefault();
      const url = c.getAttribute('data-share-copy');
      const flash = () => { const o = c.textContent; c.textContent = '✓ Copied'; setTimeout(() => { c.textContent = o; }, 1500); };
      if (navigator.share) { navigator.share({ url }).catch(() => {}); return; }
      if (navigator.clipboard) navigator.clipboard.writeText(url).then(flash).catch(() => prompt('Copy this link:', url));
      else prompt('Copy this link:', url);
    });
  }

  /* Links already stored without a scheme render as RELATIVE hrefs — a saved
     "www.woodlandhillscc.net" becomes /events/www.woodlandhillscc.net and 404s.
     Saving is fixed server-side, but the rows already on live events have to
     work too, and Postgres is read-only from the tooling, so normalise here as
     well. Same allowlist: anything else gets no href at all. */
  function safeHref(u) {
    const raw = String(u || '').trim();
    if (!raw) return '';
    if (/^(https?:|mailto:|tel:)/i.test(raw)) return raw;
    if (/^[/#]/.test(raw)) return raw;
    if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(raw)) return 'mailto:' + raw;
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$|\?|#)/i.test(raw)) return 'https://' + raw;
    return '';
  }

  // ── Add-to-calendar helpers (Google / Outlook web / Apple .ics) ──
  function _pad(n) { return String(n).padStart(2, '0'); }
  function _parseTime(s) {
    const m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(String(s || ''));
    if (!m) return null;
    let h = parseInt(m[1], 10); const min = m[2] ? parseInt(m[2], 10) : 0;
    const ap = (m[3] || '').toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    if (h > 23 || min > 59) return null;
    return { h, min };
  }
  function _calRange(ev) {
    if (!ev.date) return null;
    const t = _parseTime(ev.time);
    if (!t) {
      const s = new Date(ev.date + 'T00:00:00');
      const e = new Date((ev.endDate || ev.date) + 'T00:00:00'); e.setDate(e.getDate() + 1);
      return { allDay: true, start: s, end: e };
    }
    const s = new Date(ev.date + 'T' + _pad(t.h) + ':' + _pad(t.min) + ':00');
    const et = _parseTime(ev.endTime);
    let e;
    if (ev.endDate || et) {
      const tt = et || { h: (t.h + 2) % 24, min: t.min };
      e = new Date((ev.endDate || ev.date) + 'T' + _pad(tt.h) + ':' + _pad(tt.min) + ':00');
    } else { e = new Date(s.getTime() + 2 * 3600 * 1000); }
    return { allDay: false, start: s, end: e };
  }
  // Last day an event runs, as 'YYYY-MM-DD': its End date when that is after
  // the start, otherwise the start. Compared as strings, like every date here.
  function evLastDay(ev) {
    return ev.endDate && ev.date && ev.endDate > ev.date ? ev.endDate : ev.date;
  }
  // Today as 'YYYY-MM-DD' in the visitor's own time zone (toISOString is UTC,
  // which turns into tomorrow every evening in California).
  function localToday() {
    const t = new Date();
    return t.getFullYear() + '-' + _pad(t.getMonth() + 1) + '-' + _pad(t.getDate());
  }
  const _MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // A multi-day event that has already started is listed under today, not
  // its first day (Felicia, Oct 27 2026: Circus Vargas, Oct 23 - Nov 16, sat
  // in the list as "Oct 23 ... which has past and should be gone"). The copy
  // only changes what the list shows and where it sorts; ev.date is untouched.
  function asListed(ev, today) {
    if (!ev.date || !(ev.date < today && evLastDay(ev) >= today)) return ev;
    return { ...ev, listDate: today, month: _MON3[Number(today.slice(5, 7)) - 1], day: String(Number(today.slice(8, 10))) };
  }
  // "Oct 23 – Nov 16" for an event that runs several days, '' otherwise.
  function runLabel(ev) {
    const last = evLastDay(ev);
    if (!ev.date || last === ev.date) return '';
    const f = (s) => _MON3[Number(s.slice(5, 7)) - 1] + ' ' + Number(s.slice(8, 10));
    return f(ev.date) + ' – ' + f(last);
  }
  function _ymd(d) { return '' + d.getFullYear() + _pad(d.getMonth() + 1) + _pad(d.getDate()); }
  function _hms(d) { return _pad(d.getHours()) + _pad(d.getMinutes()) + '00'; }
  function _gcal(d, allDay) { return allDay ? _ymd(d) : _ymd(d) + 'T' + _hms(d); }
  function _icsEsc(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n'); }
  // big: the event's own page, right under when and where (Michael, Nov 17
  // 2026: "there needs to be an add to calendar button on the events"). It
  // used to be a small line at the very bottom of the page.
  function calendarMenu(ev, big) {
    const r = _calRange(ev); if (!r) return '';
    const loc = ev.venue || ev.address || ev.neighborhood || '';
    const details = (ev.summary || '') + (ev.links && ev.links.length ? '\n\n' + ev.links.map((l) => l.label + ': ' + l.url).join('\n') : '');
    const g = 'https://calendar.google.com/calendar/render?action=TEMPLATE'
      + '&text=' + encodeURIComponent(ev.title || 'Event')
      + '&dates=' + _gcal(r.start, r.allDay) + '%2F' + _gcal(r.end, r.allDay)
      + '&details=' + encodeURIComponent(details) + '&location=' + encodeURIComponent(loc);
    const o = 'https://outlook.live.com/calendar/0/deeplink/compose?path=/calendar/action/compose&rru=addevent'
      + '&subject=' + encodeURIComponent(ev.title || 'Event')
      + '&startdt=' + encodeURIComponent(r.start.toISOString()) + '&enddt=' + encodeURIComponent(r.end.toISOString())
      + '&body=' + encodeURIComponent(details) + '&location=' + encodeURIComponent(loc);
    // The .ics is a REAL served file now (/api/events/<id>.ics) — the old
    // data: URI download was silently ignored by iOS Safari and in-app
    // browsers, i.e. exactly the phones people carry to a mixer (Aug 20 2026).
    const icsHref = (window.ChamberAPI ? ChamberAPI.url('') : '') + '/api/events/' + encodeURIComponent(ev.id || '') + '.ics';
    if (big) {
      return `<div class="cal-row cal-row--big" style="display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 4px;align-items:center;padding:12px 14px;border-radius:12px;background:var(--cream,#f7f2e4)">
      <strong style="font-size:1.05rem;margin-right:4px">📅 Add to my calendar</strong>
      <a class="btn btn--forest btn--sm" target="_blank" rel="noopener" href="${g}">Google</a>
      <a class="btn btn--forest btn--sm" target="_blank" rel="noopener" href="${o}">Outlook</a>
      <a class="btn btn--forest btn--sm" href="${esc(icsHref)}">Apple / iPhone</a>
    </div>`;
    }
    return `<div class="cal-row" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;align-items:center">
      <span class="member-tile__meta" style="font-size:.72rem;text-transform:uppercase;letter-spacing:.04em">📅 Add to calendar</span>
      <a class="chip" target="_blank" rel="noopener" href="${g}">Google</a>
      <a class="chip" target="_blank" rel="noopener" href="${o}">Outlook</a>
      <a class="chip" href="${esc(icsHref)}">Apple / iPhone</a>
    </div>`;
  }

  // ── Event detail modal (click an event to see full info, links, images) ──
  const _eventReg = {};
  // When the modal is opened from a group page, RSVPs route to that group's
  // manager (via contact.html?group=…). Set by initGroupView, null elsewhere.
  let _groupCtx = null;
  function fullDate(ev) {
    if (!ev.date) return 'Date to be announced';
    const d = new Date(ev.date + 'T12:00:00');
    if (isNaN(d)) return ev.month ? ev.month + ' ' + ev.day : '';
    let s = d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    if (ev.endDate && ev.endDate !== ev.date) {
      const e = new Date(ev.endDate + 'T12:00:00');
      if (!isNaN(e)) s += ' – ' + e.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
    }
    if (ev.time) s += ' · ' + ev.time + (ev.endTime ? '–' + ev.endTime : '');
    return s;
  }
  // Event image src: leave absolute URLs (http, leading /, data:) alone; prefix
  // relative paths (e.g. "assets/events/11311.jpg") with the page base so they
  // resolve from subdirectory pages like /events/ instead of 404ing.
  function evImgSrc(u, base, w) {
    u = String(u || '');
    const url = /^(https?:|\/|data:)/i.test(u) ? u : (base || '') + u;
    // ?w asks the server for a properly downscaled render at ~2× the CSS
    // size. A browser squeezing a big upload into a small box in one step
    // aliases fine detail (Felicia, Aug 26 2026 — the Gaspar sponsor logo,
    // a crisp 1800px file, looked "pixelated" at 252px). Uploaded assets
    // only — external URLs pass through untouched.
    return (w && /\/api\/assets\//.test(url) && !/[?&]w=/.test(url))
      ? url + (url.includes('?') ? '&' : '?') + 'w=' + w : url;
  }
  // Same treatment for images INSIDE a rich description (the editor stores
  // them with an inline width) — rewrite each /api/assets/ src to request a
  // render sized for how large it actually displays.
  function sharpenAssetImgs(rootEl) {
    if (!rootEl) return;
    rootEl.querySelectorAll('.ev-card__desc img, .rt-typo img').forEach((im) => {
      const src = im.getAttribute('src') || '';
      if (!/\/api\/assets\//.test(src) || /[?&]w=/.test(src)) return;
      const cssW = parseFloat((im.style && im.style.width) || '') || im.clientWidth || 800;
      im.src = src + (src.includes('?') ? '&' : '?') + 'w=' + Math.min(1600, Math.max(200, Math.ceil(cssW * 2 / 100) * 100));
    });
  }
  // Event images may be plain URL strings or {src, href, label} objects (admin
  // can hyperlink an image, e.g. a sponsor logo → sponsor's site).
  function evImgOf(it) { return typeof it === 'string' ? it : String((it && it.src) || ''); }
  // First <img> inside a rich description. Display only — the value is escaped
  // and size-hinted by the caller exactly like any other event picture, and the
  // HTML itself was sanitised server-side before it was ever stored.
  function firstImgInHtml(html) {
    const m = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(String(html || ''));
    return m ? (m[1] || m[2] || '') : '';
  }
  function evImgHref(it) { return (it && typeof it === 'object' && it.href) ? String(it.href) : ''; }
  // Escape text, then turn URLs and "Click here"-style bare links into real
  // anchors so links pasted into event descriptions are clickable.
  function linkify(text) {
    let s = esc(text);
    s = s.replace(/\bhttps?:\/\/[^\s<>"')]+/gi, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
    s = s.replace(/(^|[\s(])(www\.[^\s<>"')]+)/gi, (m0, pre, u) => `${pre}<a href="https://${u}" target="_blank" rel="noopener">${u}</a>`);
    return s;
  }
  // Google Maps link for an event's venue/address (clickable directions).
  function evMapUrl(ev) {
    const q = [ev.venue, ev.address, ev.neighborhood].filter(Boolean).join(' ');
    return q ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) : '';
  }
  // Friendly date for a group photo's optional date (YYYY-MM-DD → "Jun 8, 2026").
  function fmtPhotoDate(d) {
    if (!d) return '';
    const dt = new Date(String(d) + 'T12:00:00');
    return isNaN(dt) ? String(d) : dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  // "Hosted by …" attribution — a group they chair (links to the group page)
  // or the member's business. Set when a leader posts an event and chooses
  // which identity they are posting as (per the office, Jul 15 2026).
  function hostLine(ev, base = '') {
    const name = ev.hostName || ev.groupName || ev.submittedByName || '';
    if (!name) return '';
    const slug = ev.hostSlug || (ev.hostKind === 'business' ? '' : ev.groupSlug) || '';
    const inner = slug
      ? `<a href="${base}groups/${esc(slug)}" style="color:inherit;text-decoration:underline">${esc(name)}</a>`
      : esc(name);
    // A community submission is labelled as such (Michael, Jul 29 2026): the
    // date is published as a service to the calendar, and the Chamber is not
    // implying it hosts or endorses someone else's event.
    const community = ev.hostKind === 'community'
      ? ` <span style="font-weight:400;opacity:.85" title="Submitted by a local organization that is not a Chamber member. Listed so members can see what else is happening that day.">· community event</span>`
      : '';
    return `<div style="color:var(--gold-deep,#8a6d1a)">🏷️ Hosted by ${inner}${community}</div>`;
  }

  // Sold Out notice (per Felicia, Jul 24 2026) — replaces the RSVP/Buy buttons
  // on an event flagged soldOut: still styled like a button so the card reads
  // the same, but not clickable.
  function soldOutBtn(small) {
    const label = /\/es\//.test(location.pathname) ? 'Agotado' : 'Sold out';
    return `<span class="btn${small ? ' btn--sm' : ''}" aria-disabled="true" style="pointer-events:none;cursor:default;background:var(--slate-mid,#5d6b63);border-color:transparent;color:#fff">${label}</span>`;
  }
  // Label for the paid action button. The office can override the wording per
  // event (Felicia, Jul 29 2026) because "Buy Tickets" is wrong when what's for
  // sale is an ad, a name badge or a sponsorship. Blank falls back to the
  // standard translated label.
  const buyLabel = (ev, fallback) => (ev && ev.ctaLabel ? ev.ctaLabel : tr(fallback));

  // ── Where the two event buttons land ───────────────────────────────────
  // Tickets and RSVP share ONE checkout screen; `tier` decides which row it
  // opens on. Felicia, Jul 30 2026: "when the guest goes directly [to] the
  // Purchase tickets [button] … it is literally just a place to RSVP." Both
  // buttons opened on the FIRST row, which on a mixer is the free member tier
  // — so a guest never saw the $15 option or a card field. Purchase now opens
  // the first PAID row, RSVP the first FREE one. Events with no priced rows
  // still fall back to the general contact form.
  const hasTiers = (ev) => Array.isArray(ev.ticketTypes)
    && ev.ticketTypes.some((t) => t.available !== false && t.name);
  const ticketHref = (ev, base, tier, grpQ = '') =>
    `${base}checkout.html?type=ticket&event=${esc(ev.id)}${tier ? '&tier=' + tier : ''}${grpQ}`;
  // RSVP always goes to the RSVP screen. It used to fall back to the general
  // contact form when an event had no registration tiers, which is why the
  // Sep 24 Education Committee meeting showed "RSVP / Notify me" and collected
  // nothing the office could see (Felicia, Sep 1 2026). checkout.html handles
  // the tier-less case as a plain RSVP.
  const rsvpHrefOf = (ev, base, grpQ = '') => ticketHref(ev, base, 'free', grpQ);

  // Full detail card for an event — used by the dedicated event page (and by
  // the legacy modal). Per the office, Jul 2026: events open on their OWN page
  // with room for sponsors, logos, and photo galleries.
  function eventDetailCard(ev, base, opts = {}) {
    const loc = [ev.venue, ev.address, ev.neighborhood].filter(Boolean).join(' · ');
    // Full flyer leads the modal (portrait-friendly); the image strip follows.
    // Hero: the portrait flyer leads; fall back to the first photo so the modal
    // always feels image-forward (logos/flyers/images — Felicia's request).
    // Flyers: main flyer plus any additional flyers (admin can attach several).
    const flyers = [ev.flyer].concat(Array.isArray(ev.flyers) ? ev.flyers : []).map(evImgOf).filter(Boolean);
    const hero = flyers[0] || ev.thumbnail || evImgOf(ev.images && ev.images[0]) || '';
    // The office picks what fills this slot (Felicia, Jul 29 2026). A flyer-less
    // event used to render the chamber logo at full 560px height, pushing the
    // date/venue/RSVP below the fold — `logoBar` is the compact alternative.
    const mode = ['auto', 'flyer', 'logo', 'both', 'none'].includes(ev.imageMode) ? ev.imageMode : 'auto';
    // Felicia, Jul 30 2026: "The photo at the top is looking strange." A
    // flyer-less event dropped one shrunken seal into an empty green box, which
    // reads as a broken image — and the same seal was already sitting next to
    // the title 40px above it. Make it a deliberate title card instead: the
    // mark at a legible size, the Chamber wordmark, and the date.
    const barWhen = (ev.confirmed && ev.day)
      ? `${runLabel(ev) || `${ev.month || ''} ${ev.day}`}${ev.time ? ' · ' + ev.time : ''}`.trim() : '';
    const logoBar = `<div class="ev-card__logobar">
            <img src="${base}images/wvwccc-logo-200.png" alt="" onerror="this.style.display='none'">
            <div class="ev-card__logobar-txt">
              <span class="ev-card__logobar-name">West Valley · Warner Center<b>Chamber of Commerce</b></span>
              ${barWhen ? `<span class="ev-card__logobar-when">${esc(barWhen)}</span>` : ''}
            </div></div>`;
    const heroImg = hero
      ? `<img class="ev-card__flyer" src="${esc(evImgSrc(hero, base, 1200))}" alt="${esc(ev.title)} flyer" onerror="this.onerror=null;this.src='${base}images/wvwccc-logo-400.png';this.classList.add('ev-card__flyer--ph')">`
      : '';
    let flyerImg;
    if (mode === 'none') flyerImg = '';
    else if (mode === 'logo') flyerImg = logoBar;
    else if (mode === 'both') flyerImg = logoBar + heroImg;
    else if (mode === 'flyer') flyerImg = heroImg;                 // nothing when no flyer
    else flyerImg = heroImg || logoBar;                            // auto
    const moreFlyers = mode === 'none' || mode === 'logo' ? '' : flyers.slice(1).map((u) => `<img class="ev-card__flyer" src="${esc(evImgSrc(u, base, 1200))}" alt="${esc(ev.title)} flyer" loading="lazy">`).join('');
    // Photo strip: each image may carry a link (e.g. sponsor logo → sponsor site).
    const extra = (ev.images || []).filter((it) => evImgOf(it) && evImgOf(it) !== hero).slice(0, 6);
    const imgTag = (it) => {
      const im = `<img src="${esc(evImgSrc(evImgOf(it), base, 800))}" alt="${esc((it && it.label) || '')}" loading="lazy">`;
      const href = evImgHref(it);
      return href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${im}</a>` : im;
    };
    const imgs = flyerImg + moreFlyers + (extra.length ? `<div class="ev-card__imgs">${extra.map(imgTag).join('')}</div>` : '');
    // Sponsor logos (each optionally linked to the sponsor's site).
    const sponsors = (Array.isArray(ev.sponsorLogos) ? ev.sponsorLogos : []).filter((s) => evImgOf(s));
    const sponsorRow = sponsors.length
      ? `<div class="ev-card__sponsors" style="display:flex;flex-wrap:wrap;gap:14px;align-items:center;margin:0 0 16px">${sponsors.map((s) => {
          const im = `<img src="${esc(evImgSrc(evImgOf(s), base, 400))}" alt="${esc(s.label || 'Sponsor logo')}" loading="lazy" style="max-height:64px;max-width:160px;object-fit:contain">`;
          const href = evImgHref(s);
          return href ? `<a href="${esc(href)}" target="_blank" rel="noopener" title="${esc(s.label || '')}">${im}</a>` : im;
        }).join('')}</div>`
      : '';
    // Featured links (type 'featured') get a prominent banner right under the
    // FLYER — e.g. the Gala program (per Michael, Jul 24) — still well above
    // the description and the other buttons. It used to sit above the flyer,
    // which on a phone made a big button the first thing on the page before
    // the flyer itself (Felicia, Aug 19 2026 call).
    const featured = (ev.links || []).filter((l) => l.type === 'featured');
    const featuredRow = featured.length
      ? `<div class="ev-card__featured" style="margin:4px 0 16px;display:grid;gap:10px">${featured.map((l) =>
          `<a href="${esc(safeHref(l.url))}" target="_blank" rel="noopener" style="display:block;text-align:center;padding:15px 20px;border-radius:12px;background:linear-gradient(135deg,var(--green-ink,#12241a),var(--green,#1b3326));color:#f3e8c8;font-weight:700;font-size:1.08rem;letter-spacing:.01em;text-decoration:none;border:1.5px solid var(--gold,#C9A227);box-shadow:0 4px 16px rgba(18,36,26,.28)">${esc(l.label || 'View')} →</a>`).join('')}</div>`
      : '';
    const plainLinks = (ev.links || []).filter((l) => l.type !== 'featured');
    const links = plainLinks.length
      ? `<div class="ev-card__row">${plainLinks.map((l) => `<a class="btn btn--gold btn--sm" target="_blank" rel="noopener" href="${esc(safeHref(l.url))}">${esc(l.label || l.type || 'Details')}</a>`).join('')}</div>` : '';
    // Attached PDFs (donation form, sponsorship levels, …).
    const docs = (ev.documents && ev.documents.length)
      ? `<div class="ev-card__row">${ev.documents.map((dme) => `<a class="btn btn--ghost btn--sm" target="_blank" rel="noopener" href="${esc(evImgSrc(dme.url, base))}">📄 ${esc(dme.label || 'Document')}</a>`).join('')}</div>` : '';
    const grpQ = _groupCtx ? `&group=${encodeURIComponent(_groupCtx.slug)}` : '';
    // ticketed → Buy; ticketed + alsoRsvp → BOTH buttons (e.g. members RSVP
    // free, guests buy); soldOut → a non-clickable Sold Out notice; else RSVP.
    // RSVP destination (Felicia + Diana, Jul 29 2026): when the event has
    // registration tiers set up, RSVP goes to the same screen tickets use — it
    // names the event, shows the tier ("Member — free with pre-registration")
    // and collects attendee details. Only tier-less events fall back to the
    // general contact form.
    // grpQ rides along either way, so a group's RSVP still notifies that
    // group's leaders (not just the office).
    const rsvpBtn = `<a class="btn btn--forest" href="${rsvpHrefOf(ev, base, grpQ)}">RSVP</a>`;
    const buyBtn = `<a class="btn btn--gold" href="${ticketHref(ev, base, 'paid', grpQ)}">${esc(buyLabel(ev, 'Get tickets'))}</a>`;
    // hideCta = the office picked "None" — this event takes neither an RSVP
    // nor a payment, so it shows no button anywhere (Felicia, Jul 30 2026).
    const cta = ev.hideCta ? ''
      : (ev.soldOut ? soldOutBtn() : (ev.ticketed ? (ev.alsoRsvp ? rsvpBtn + ' ' + buyBtn : buyBtn) : rsvpBtn));
    // A member paid $15 for a free-to-members mixer (Felicia + Diana, Aug 3
    // 2026): with just "RSVP" and a gold "Purchase" side by side, nothing on
    // THIS page says which button is whose — the first hint was a note at
    // checkout, after the wrong click. When the tiers split free-member /
    // paid-guest, say so right under the buttons.
    const tkLive = (t) => t.available !== false && !t.soldOut;
    const freeMemberTier = ev.ticketed && ev.alsoRsvp && Array.isArray(ev.ticketTypes)
      && ev.ticketTypes.some((t) => tkLive(t) && String(t.group || '').toLowerCase() === 'member' && !(Number(t.price) > 0));
    const paidGuestTier = freeMemberTier
      && ev.ticketTypes.find((t) => tkLive(t) && String(t.group || '').toLowerCase() === 'guest' && Number(t.price) > 0);
    const ctaHint = (!ev.hideCta && !ev.soldOut && paidGuestTier)
      ? `<p class="member-tile__meta" style="margin:6px 0 0">${tr('Chamber members attend free — use RSVP. Guests:')} ${money(paidGuestTier.price)}.</p>`
      : '';
    // The action buttons live at the TOP of the event (Felicia, Aug 26 2026:
    // "make it so any action buttons whether it is RSVP and or Purchase show
    // up at the top of the event not the bottom") — right under the date and
    // venue, before the flyer and the description, so nobody scrolls a long
    // write-up to find where to sign up. The who-pays hint moves with them.
    const ctaRow = cta ? `<div class="ev-card__cta ev-card__cta--top">${cta}</div>${ctaHint}` : '';
    const desc = ev.description || ev.summary || '';
    // Rich description (admin editor) renders as sanitized HTML; plain text is
    // escaped + auto-linked so pasted URLs and "click here" links actually work.
    const descHtml = ev.descriptionHtml ? ev.descriptionHtml : (desc ? linkify(desc) : '');
    const mapU = evMapUrl(ev);
    const shareUrl = location.origin + '/events/view.html?id=' + encodeURIComponent(ev.id);
    return `
      <div class="ev-card"${opts.dialog ? ' role="dialog" aria-modal="true"' : ''} style="${opts.dialog ? '' : 'max-width:860px;margin:0 auto'}">
        <div class="ev-card__accent"></div>
        ${opts.dialog ? '<button aria-label="Close" data-ev-close class="ev-card__x">×</button>' : ''}
        <div class="ev-card__body">
          <div class="ev-card__head">
            <img class="ev-card__seal" src="/images/wvwccc-logo-200.png" alt="" onerror="this.style.display='none'">
            <div>
              <span class="ev-card__kicker">${esc(ev.category || 'Chamber Event')}</span>
              <h1 class="ev-card__title">${esc(ev.title)}</h1>
            </div>
          </div>
          <div class="ev-card__meta">
            <div class="ev-card__when">📅 ${esc(fullDate(ev))}</div>
            ${loc ? `<div>📍 ${mapU ? `<a href="${esc(mapU)}" target="_blank" rel="noopener" style="color:inherit;text-decoration:underline" title="Open in Google Maps for directions">${esc(loc)}</a> <span style="font-size:.78rem;color:var(--gold-deep)">(map ↗)</span>` : esc(loc)}</div>` : ''}
            ${hostLine(ev, base)}
          </div>
          ${ctaRow}
          ${ev.confirmed ? calendarMenu(ev, true) : ''}
          ${imgs}
          ${featuredRow}
          ${descHtml ? `<div class="ev-card__desc${ev.descriptionHtml ? ' rt-typo' : ''}"${ev.descriptionHtml ? ' style="white-space:normal"' : ''}>${descHtml}</div>` : ''}
          ${sponsorRow}
          ${links}
          ${docs}
          <div id="evAlbums"></div>
          <div class="ev-card__foot">
            ${shareMenu(ev.title, shareUrl)}
          </div>
        </div>
      </div>`;
  }
  // Legacy inline modal — kept for compatibility; the site now navigates to
  // the full event page instead.
  function openEventModal(ev) {
    if (!ev) return;
    const base = /\/(events|members|member|community|admin|auth|es|groups|guides|jobs)\//.test(location.pathname) ? '../' : '';
    const overlay = document.createElement('div');
    overlay.className = 'ev-modal';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(14,42,22,.62);display:flex;align-items:flex-start;justify-content:center;padding:5vh 16px;z-index:9999;overflow-y:auto';
    overlay.innerHTML = eventDetailCard(ev, base, { dialog: true });
    sharpenAssetImgs(overlay);
    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay || e.target.closest('[data-ev-close]')) close(); });
    document.addEventListener('keydown', function esc2(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc2); } });
    document.body.appendChild(overlay);
  }
  // Dedicated event page (events/view.html?id=…) — per the office, Jul 2026:
  // "We want the events to open in full page when we click on them. We need
  // to display the sponsors/logos/many images."
  async function initEventView() {
    const el = document.getElementById('eventView'); if (!el) return;
    const id = new URLSearchParams(location.search).get('id') || decodeURIComponent((location.hash || '').replace(/^#/, ''));
    let ev = null;
    if (id) {
      try { ev = await getJSON(ChamberAPI.url('/api/events/' + encodeURIComponent(id))); } catch (e) { /* not found */ }
      // Not public? It may be a pending or draft event, and the office asked to
      // see one before publishing it (Felicia, Sep 14 2026). Signed in as staff
      // this returns the event and the page says plainly that it is not live;
      // to everyone else it is a 401 and the not-found notice below stands.
      if (!ev || !ev.id) {
        try { ev = await getAuthed(ChamberAPI.url('/api/admin/events/' + encodeURIComponent(id))); } catch (e) { /* not staff */ }
      }
    }
    if (!ev || !ev.id) {
      el.innerHTML = '<p class="notice" style="max-width:640px;margin:0 auto">This event could not be found — it may have been removed or unpublished. <a href="index.html">See all upcoming events →</a></p>';
      return;
    }
    _eventReg[ev.id] = ev;
    document.title = `${ev.title} — West Valley · Warner Center Chamber of Commerce`;
    const previewNote = ev._preview
      ? `<p class="notice" style="max-width:860px;margin:0 auto var(--s-5);border-left:4px solid var(--gold,#b8860b)">
           <strong>Preview — not on the website yet.</strong> This is exactly how the event will look once it is live.
           Only the Chamber office can see this page. To publish it, go to
           <a href="../admin/events.html">Admin → Events</a> and press <strong>✓ Publish</strong> on this event's row.
           ${ev.status && ev.status !== 'approved' ? `<span class="sub" style="display:block;margin-top:4px">Status right now: ${esc(ev.status)}</span>` : ''}
         </p>`
      : '';
    el.innerHTML = previewNote + eventDetailCard(ev, '../');
    sharpenAssetImgs(el);
    // Photos from this event (Diana, Jul 30 2026). Loaded after the card so a
    // slow album fetch never delays the event details themselves.
    const mount = document.getElementById('evAlbums');
    if (mount) mount.innerHTML = await albumSection('event=' + encodeURIComponent(ev.id), 'Photos from this event');
  }
  if (typeof document !== 'undefined' && !window.__wvEventBound) {
    window.__wvEventBound = true;
    document.addEventListener('click', (e) => {
      const t = e.target.closest('[data-ev-detail]');
      if (!t) return;
      if (e.target.closest('a,button')) return; // let real buttons/links work
      e.preventDefault();
      // Events open on their own full page (per the office, Jul 2026 — room
      // for sponsors, logos, and galleries; no more popup).
      const base = /\/(events|members|member|community|admin|auth|es|groups|guides|jobs)\//.test(location.pathname) ? '../' : '';
      const href = base + 'events/view.html?id=' + encodeURIComponent(t.getAttribute('data-ev-detail'));
      if (t.getAttribute('data-ev-newtab')) window.open(href, '_blank', 'noopener');
      else location.href = href;
    });
  }

  function eventCard(ev, depth = 0, opts = {}) {
    _eventReg[ev.id] = ev;
    const base = depth ? '../' : '';
    // On the All-Events list we open the detail in a NEW TAB (deep link to the
    // same events page, which auto-opens the event from the hash). Same-folder
    // link works for both the English and Spanish events pages.
    const newTab = opts.newTab ? ' data-ev-newtab="1"' : '';
    const confirmed = ev.confirmed && ev.day;
    const dateBlock = confirmed
      ? `<div class="event-date"><div class="event-date__mo">${esc(ev.month)}</div><div class="event-date__day">${esc(ev.day)}</div></div>`
      : `<div class="event-date"><div class="event-date__mo">${esc(ev.month || 'TBA')}</div><div class="event-date__day" style="font-size:1rem;padding-top:6px">·</div></div>`;
    const when = confirmed ? `${esc(runLabel(ev) || `${ev.month} ${ev.day}`)} · ${esc(ev.time || '')}` : 'Date to be announced';
    const cta = ev.hideCta ? '' : ev.soldOut ? soldOutBtn(true) : ev.ticketed
      ? (confirmed
          ? `${ev.alsoRsvp ? `<a class="btn btn--ghost btn--sm" href="${rsvpHrefOf(ev, base)}">RSVP</a> ` : ''}<a class="btn btn--gold btn--sm" href="${ticketHref(ev, base, 'paid')}">${esc(buyLabel(ev, 'Get tickets'))}</a>`
          : `<a class="btn btn--ghost btn--sm" href="${base}contact.html?event=${esc(ev.id)}">Notify me</a>`)
      : `<a class="btn btn--ghost btn--sm" href="${rsvpHrefOf(ev, base)}">RSVP</a>`;
    const imgs = (ev.images && ev.images.length)
      ? `<div class="event-imgs" style="display:flex;gap:6px;margin:8px 0 0;flex-wrap:wrap">${ev.images.slice(0, 3).map((u) => `<img src="${esc(evImgSrc(evImgOf(u), base, 200))}" alt="" loading="lazy" style="width:88px;height:64px;object-fit:cover;border-radius:8px">`).join('')}</div>`
      : '';
    const links = (ev.links && ev.links.length)
      ? `<div class="event-links" style="display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 0">${ev.links.map((l) => `<a class="chip chip--gold" target="_blank" rel="noopener" href="${esc(safeHref(l.url))}">${esc(l.label || l.type || 'Details')}</a>`).join('')}</div>`
      : '';
    // A picture beside the date on the home page (Felicia, Sep 14 2026 — "a
    // thumbnail of the featured event or logo on the left side of that event").
    // The office's square thumbnail wins; failing that we fall back to the
    // flyer and then the first image, so an event that already has artwork
    // shows it without anyone re-uploading anything. Nothing to show leaves the
    // row exactly as it was. When a picture IS on the left, the small strip of
    // thumbnails that used to sit under the text is dropped — one picture per
    // row on the home page, not two.
    //
    // Last in the chain is the description itself, and it is the one that
    // actually earns its keep. Felicia, Sep 16 2026: "We like to put images in
    // the text box a lot because we can break up text" — and she is right that
    // uploading the same picture to Thumbnail or Main flyer would then show it
    // twice on the event page, because the detail hero falls back to those
    // fields. Reading the picture she has already placed means she sets
    // nothing and nothing is duplicated. Two of the four events on the home
    // page today keep their only picture this way.
    const thumbSrc = opts.thumb
      ? (ev.thumbnail || ev.flyer || evImgOf(ev.images && ev.images[0]) || firstImgInHtml(ev.descriptionHtml) || '')
      : '';
    const lead = thumbSrc
      ? `<div class="event-row__lead">${dateBlock}<img class="event-thumb" src="${esc(evImgSrc(thumbSrc, base, 280))}" alt="" loading="lazy"></div>`
      : dateBlock;
    // "Home-page blurb" is the office's shorter line for the home page. It was
    // saved but never read, so Diana filled it in and nothing changed (Sep 2026).
    const blurb = (opts.thumb && ev.homeBlurb) ? ev.homeBlurb : (ev.summary || '');
    /* Felicia, Sep 28: the blurb can carry bold, italic, a size and a link.
       homeBlurbHtml is written by sanitizeBlurbHtml on the server and by
       nothing else — the browser's own HTML is never trusted here, exactly as
       with descriptionHtml. An event saved before the toolbar has only the
       plain line, which is escaped as it always was. */
    const blurbOut = (opts.thumb && ev.homeBlurbHtml) ? ev.homeBlurbHtml : esc(blurb);
    return `
      <div class="event-row${thumbSrc ? ' event-row--thumb' : ''}" id="${esc(ev.id)}" data-ev-detail="${esc(ev.id)}"${newTab} style="cursor:pointer">
        ${lead}
        <div>
          <span class="badge">${esc(ev.category || 'Event')}</span>${ev.featured ? '<span class="badge badge--gold" style="margin-left:6px">★ Featured</span>' : ''}
          <h4 style="margin:6px 0 4px">${esc(ev.title)} <span style="color:var(--gold-bright,#b8860b);font-size:.8rem;font-weight:600">${opts.newTab ? 'Open ↗' : 'Details →'}</span></h4>
          <div class="member-tile__meta">${when} · ${esc(ev.venue || ev.neighborhood || '')}</div>
          <p style="margin:6px 0 0;color:var(--slate-mid);font-size:.95rem">${blurbOut}</p>
          ${thumbSrc ? '' : imgs}
          ${links}
          ${confirmed ? calendarMenu(ev) : ''}
          ${shareMenu(ev.title, location.origin + '/events/view.html?id=' + encodeURIComponent(ev.id))}
        </div>
        <div>${cta}</div>
      </div>`;
  }

  // Compact "quick view" row for the events index — mirrors the legacy
  // event_listings.php: date · title · category · M/D/YY · RSVP/Tickets, with
  // full details on click (opens the inline event modal). No flyer/summary here.
  function eventQuickRow(ev, depth = 0) {
    _eventReg[ev.id] = ev;
    const base = depth ? '../' : '';
    const mo = ev.month || (ev.date ? MONTHS[Number(ev.date.slice(5, 7)) - 1] : 'TBA');
    const day = ev.day || (ev.date ? String(Number(ev.date.slice(8, 10))) : '');
    const us = (s) => `${s.slice(5, 7)}/${s.slice(8, 10)}/${s.slice(2, 4)}`;
    const dateUS = ev.date ? us(ev.date) + (evLastDay(ev) !== ev.date ? ' – ' + us(evLastDay(ev)) : '') : 'Date TBA';
    const cta = ev.hideCta ? '' : ev.soldOut ? soldOutBtn(true) : ev.ticketed
      ? `${ev.alsoRsvp ? `<a class="btn btn--ghost btn--sm" href="${rsvpHrefOf(ev, base)}">RSVP</a> ` : ''}<a class="btn btn--gold btn--sm" href="${ticketHref(ev, base, 'paid')}">${esc(buyLabel(ev, 'Tickets'))}</a>`
      : `<a class="btn btn--ghost btn--sm" href="${rsvpHrefOf(ev, base)}">RSVP</a>`;
    return `
      <div class="ev-quick" data-ev-detail="${esc(ev.id)}" style="display:flex;align-items:center;gap:14px;padding:11px 14px;border-bottom:1px solid var(--gold-soft,#e6dcbf);cursor:pointer;flex-wrap:wrap">
        <div style="flex:0 0 64px;text-align:center;line-height:1.05">
          <div style="font-weight:700;color:var(--green,#1b3326);text-transform:uppercase;font-size:.72rem;letter-spacing:.04em">${esc(mo)}</div>
          <div style="font-weight:800;color:var(--green-ink,#12241a);font-size:1.35rem">${esc(day)}</div>
        </div>
        <div style="flex:1 1 140px;min-width:0">
          <span class="ev-quick__title" style="font-weight:700;color:var(--green-ink,#12241a);overflow-wrap:anywhere">${esc(ev.title)}</span>
          ${ev.featured ? ' <span class="badge badge--gold" style="font-size:.68rem">★ Featured</span>' : ''}
          <div class="member-tile__meta">${esc(ev.category || 'Event')} · ${esc(dateUS)}</div>
        </div>
        <div style="flex:0 0 auto">${cta}</div>
      </div>`;
  }

  // Image-forward "upcoming events" preview (homepage). Big flyer thumbnail +
  // title/date/summary + CTAs; clicking anywhere but a real link opens the modal.
  function eventPreviewCard(ev, depth = 0) {
    _eventReg[ev.id] = ev;
    const base = depth ? '../' : '';
    const img = ev.thumbnail || ev.image || evImgOf(ev.images && ev.images[0]) || '';
    // The chamber-logo placeholder is ALWAYS the base; a real image layers on top and
    // removes itself on error — so a missing/broken/slow image never leaves a white box.
    const evPh = `<img src="${base}images/wvwccc-logo-200.png" alt="" class="evp__ph-logo"><span>${esc(ev.month || 'TBA')}</span><strong>${esc(ev.day || '·')}</strong>`;
    const media = `<div class="evp__media evp__media--ph" role="img" aria-label="${esc(ev.title)} flyer">${img ? `<img class="evp__cover" src="${esc(evImgSrc(img, base, 800))}" alt="" loading="lazy" onerror="this.remove()">` : ''}${evPh}</div>`;
    const when = (ev.confirmed && ev.day)
      ? `${esc(ev.month)} ${esc(ev.day)}${ev.time ? ' · ' + esc(ev.time) : ''}`
      : 'Date to be announced';
    const loc = [ev.venue, ev.neighborhood].filter(Boolean).map(esc).join(' · ');
    // Don't repeat the venue line as the summary (common in imported events).
    const sumRaw = String(ev.summary || ev.description || '').trim();
    const sum = (sumRaw && sumRaw.toLowerCase() !== String(ev.venue || '').trim().toLowerCase()
      && sumRaw.toLowerCase() !== String(ev.neighborhood || '').trim().toLowerCase()) ? sumRaw : '';
    const cta = ev.hideCta ? '' : ev.soldOut ? soldOutBtn(true) : ev.ticketed
      ? `${ev.alsoRsvp ? `<a class="btn btn--forest btn--sm" href="${rsvpHrefOf(ev, base)}">RSVP</a> ` : ''}<a class="btn btn--gold btn--sm" href="${ticketHref(ev, base, 'paid')}">${esc(buyLabel(ev, 'Buy tickets'))}</a>`
      : `<a class="btn btn--forest btn--sm" href="${rsvpHrefOf(ev, base)}">RSVP</a>`;
    return `
      <article class="evp card--hover" id="${esc(ev.id)}" data-ev-detail="${esc(ev.id)}">
        ${media}
        <div class="evp__body">
          <span class="badge">${esc(ev.category || 'Event')}</span>${ev.featured ? '<span class="badge badge--gold" style="margin-left:6px">★ Featured</span>' : ''}
          <h3 class="evp__title">${esc(ev.title)}</h3>
          <div class="evp__meta">📅 ${when}${loc ? ' · ' + loc : ''}</div>
          ${sum ? `<p class="evp__sum">${esc(sum)}</p>` : ''}
          <div class="evp__cta">
            <span class="btn btn--ghost btn--sm" role="button" tabindex="0">View details →</span>
            ${cta}
          </div>
        </div>
      </article>`;
  }

  // Leaders wall — members who invest in the Chamber's leader-level marketing
  // program. Grouped by tier (admin-assigned on each member). Renders at the
  // bottom of every page, matching the legacy site's tiered "Leaders" board.
  const LEADER_RANK = { platinum: 1, gold: 2, silver: 3, bronze: 4, supporter: 5, friend: 6 };
  const LEADER_LABEL = { platinum: 'Platinum', gold: 'Gold', silver: 'Silver', bronze: 'Bronze', supporter: 'Supporter', friend: 'Friend Leaders' };
  async function initLeaderBanner(sel, opts = {}) {
    const el = typeof sel === 'string' ? document.querySelector(sel) : sel;
    if (!el) return;
    const depth = opts.depth || 0;
    const section = el.closest('[data-leader-section]');
    let members = [];
    try { members = (await getJSON(ChamberAPI.url('/api/members'))).members || []; }
    catch (e) { section?.setAttribute('hidden', ''); return; }
    const leaders = members
      .filter((m) => LEADER_RANK[(m.tier || '').toLowerCase()] && (m.leaderLogo || m.logo || (m.photos && m.photos[0])))
      .sort((a, b) => LEADER_RANK[a.tier.toLowerCase()] - LEADER_RANK[b.tier.toLowerCase()] || String(a.name).localeCompare(String(b.name)));
    if (!leaders.length) { section?.setAttribute('hidden', ''); return; }
    const fixUrl = (u) => (/^(https?:|\/)/.test(u) ? u : (depth ? '../' : '') + u);
    /* Diana, Sep 28, via Felicia: "Regardless of the width being square or
       rectangular they will all be the same height." The cells always were the
       same; the margin inside each file is not, so the server crops each logo
       to its own artwork and the stylesheet then sets one height. Only a path
       we serve can be cropped — an off-site logo is loaded as it is. */
    const trimUrl = (u) => (/^\//.test(u)
      ? ChamberAPI.url('/api/logo-trim?src=' + encodeURIComponent(u))
      : fixUrl(u));
    const hrefOf = (m) => m.slug ? `${depth ? '../' : ''}members/${m.slug}` : `${depth ? '../' : ''}members/profile.html?id=${encodeURIComponent(m.id)}`;
    const cell = (m) => {
      const tier = (m.tier || '').toLowerCase();
      const logo = m.leaderLogo || m.logo || (m.photos && m.photos[0]);
      return `<a class="leader-cell" href="${hrefOf(m)}" title="${esc(m.name)} · ${esc(LEADER_LABEL[tier] || tier)}">
        <span class="leader-cell__tier">${esc(LEADER_LABEL[tier] || tier)}</span>
        <span class="leader-cell__logo"><img src="${esc(trimUrl(logo))}" data-logo-raw="${esc(fixUrl(logo))}" alt="${esc(m.name)}" loading="lazy"></span>
        <span class="leader-cell__name">${esc(m.name)}</span>
      </a>`;
    };
    // Main leaders (Platinum→Supporter) above the rule; Friend Leaders below it.
    const main = leaders.filter((m) => m.tier.toLowerCase() !== 'friend');
    const friends = leaders.filter((m) => m.tier.toLowerCase() === 'friend');
    el.innerHTML =
      `<div class="leader-wall-grid">${main.map(cell).join('')}</div>` +
      (friends.length ? `<hr class="leader-wall__rule"><div class="leader-wall-grid">${friends.map(cell).join('')}</div>` : '');
    // If the crop cannot be served — an unreadable file, the route missing on a
    // split API host — load the original rather than leaving a hole in the row.
    el.querySelectorAll('.leader-cell__logo img[data-logo-raw]').forEach((img) => {
      img.addEventListener('error', () => {
        const raw = img.getAttribute('data-logo-raw');
        img.removeAttribute('data-logo-raw');
        if (raw) img.src = raw;
      }, { once: true });
    });
    section?.removeAttribute('hidden');
  }

  /* ── The newest members ────────────────────────────────────────────────
     Felicia, Sep 18 2026: "Yes, we still want a new member page. We would like
     the duration of the new members staying on it for 30 days."

     The server decides who is new and how long the window is, so this page
     cannot drift out of step with the number the office set. A member drops
     off on their own thirty-first day; nobody has to take anyone down. */
  async function initNewMembers() {
    const grid = document.getElementById('newMemberGrid');
    if (!grid) return;
    const note = document.getElementById('newMembersNote');
    const empty = document.getElementById('newMembersEmpty');
    let data;
    try { data = await getJSON(ChamberAPI.url('/api/members/new')); }
    catch (e) {
      grid.innerHTML = '';
      if (empty) { empty.hidden = false; empty.textContent = 'The member list is loading slowly — please refresh.'; }
      return;
    }
    const members = data.members || [];
    const days = data.days || 30;
    if (!members.length) {
      grid.innerHTML = '';
      if (note) note.textContent = '';
      if (empty) {
        empty.hidden = false;
        // Say which window is empty. "No new members" on its own reads like the
        // page is broken; "none in the last 30 days" reads like news.
        empty.innerHTML = `No new members in the last ${days} days. `
          + '<a href="directory.html">The full directory</a> has every member.';
      }
      return;
    }
    if (empty) empty.hidden = true;
    if (note) {
      note.textContent = members.length === 1
        ? `One business has joined in the last ${days} days.`
        : `${members.length} businesses have joined in the last ${days} days.`;
    }
    grid.innerHTML = members.map((m) => memberTile(m, 1)).join('');
  }

  /* The date under the "Featured this week" picture, when the picture links to
     an event. Returns quietly for anything else — a spotlight may just as well
     point at a member page or an outside site. */
  async function spotlightEventDate(href, slot) {
    if (!slot) return;
    const m = /[?&]id=([^&#]+)/.exec(String(href || ''));
    if (!m || !/events\/view\.html/.test(String(href))) return;
    let ev;
    try { ev = await getJSON(ChamberAPI.url('/api/events/' + encodeURIComponent(decodeURIComponent(m[1])))); }
    catch (e) { return; }
    if (!ev || !ev.id || !ev.month || !ev.day) return;   // undated or unpublished
    slot.className = 'spotlight-when';
    slot.innerHTML =
      `<div class="event-date"><div class="event-date__mo">${esc(ev.month)}</div><div class="event-date__day">${esc(ev.day)}</div></div>`
      + `<div><div class="spotlight-when__title">${esc(ev.title || '')}</div>`
      + (ev.time ? `<div class="spotlight-when__time">${esc(ev.time)}</div>` : '')
      + '</div>';
  }

  // ── Groups & networks (YPN, Home Improvement, …) ─────────
  async function initGroups() {
    const grid = document.getElementById('groupGrid');
    if (!grid) return;
    let groups = [];
    try { groups = (await getJSON(ChamberAPI.url('/api/groups'))).groups || []; }
    catch (e) { grid.innerHTML = '<p class="notice">Groups are loading slowly — please refresh.</p>'; return; }
    if (!groups.length) { grid.innerHTML = '<p class="notice">Groups are being set up — check back soon.</p>'; return; }
    grid.innerHTML = groups.map((g) => `
      <a class="group-card card--hover" href="/groups/${esc(g.slug)}">
        ${g.logo
          // A group's logo is shown whole on white, never cropped to the band
          // the banner photo fills (Marcia Israel, VSRN, Oct 2026).
          ? `<div class="group-card__media group-card__media--logo"><img src="${esc(g.logo)}" alt="${esc(g.name)} logo" loading="lazy"></div>`
          : `<div class="group-card__media" style="${g.heroImage ? `background-image:url('/${esc(g.heroImage).replace(/^\//, '')}')` : ''}"></div>`}
        <div class="group-card__body">
          <h3>${esc(g.name)}</h3>
          <p class="member-tile__meta">${esc(g.meetingSchedule || '')}</p>
          <p class="group-card__tag">${esc(g.tagline || '')}</p>
          <span class="btn btn--forest btn--sm">View group →</span>
        </div>
      </a>`).join('');
  }

  async function initGroupView() {
    const slug = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() || '');
    _groupCtx = { slug };
    let g = null;
    try { g = (await getJSON(ChamberAPI.url('/api/groups/' + encodeURIComponent(slug)))).group; } catch (e) {}
    if (!g) {
      document.getElementById('gName').textContent = 'Group not found';
      document.getElementById('gTagline').textContent = 'This group may have moved — see all groups below.';
      return;
    }
    document.title = `${g.name} — WVWCCC`;
    document.getElementById('gName').textContent = g.name;
    document.getElementById('gTagline').textContent = g.tagline || '';
    document.getElementById('gDescription').textContent = g.description || '';
    // The networks that the guides grew out of point at them (Nov 2026): the
    // hospitality network's members are the businesses in the event guides,
    // and the referral request is how the public reaches them.
    const GROUP_GUIDES = {
      'event-planning-hospitality-network': [
        ['🎉', '/guides/plan-an-event-west-valley', 'Plan a Party or Special Event'],
        ['🥂', '/guides/company-parties-team-outings', 'Company Parties & Team Outings'],
        ['🏨', '/guides/where-to-stay-west-valley', 'Where to Stay in the West Valley'],
        ['🔎', '/explore.html', 'Explore the West Valley'],
        ['🤝', '/referral.html', 'Request a referral'],
      ],
    };
    const gg = GROUP_GUIDES[g.slug];
    if (gg && !document.getElementById('gGuides')) {
      const box = document.createElement('div');
      box.id = 'gGuides';
      box.className = 'card mt-6';
      box.innerHTML = `<h3 style="margin:0 0 6px">From this network</h3>
        <p class="member-tile__meta" style="margin:0 0 10px">Guides built from the businesses in this group, and the Chamber's referral request for anyone planning an event.</p>
        <div class="chips">${gg.map(([e, href, label]) => `<a class="chip" href="${href}">${e} ${esc(label)}</a>`).join('')}</div>`;
      document.getElementById('gDescription').insertAdjacentElement('afterend', box);
    }
    document.getElementById('gSchedule').textContent = g.meetingSchedule || 'Contact the Chamber office';
    if (g.manager && g.manager.name) {
      const sch = document.getElementById('gSchedule');
      const mgr = document.createElement('p');
      mgr.className = 'member-tile__meta';
      mgr.style.margin = '8px 0 0';
      mgr.textContent = `Group manager: ${g.manager.name}`;
      sch.insertAdjacentElement('afterend', mgr);
    }
    if (g.heroImage) document.getElementById('groupHero').style.backgroundImage = `url('/${String(g.heroImage).replace(/^\//, '')}')`;
    const logoEl = document.getElementById('gLogo');
    if (logoEl && g.logo) { logoEl.src = g.logo; logoEl.alt = `${g.name} logo`; logoEl.hidden = false; }
    if (g.meetingNotes && g.meetingNotes.trim()) {
      document.getElementById('gNotes').hidden = false;
      document.getElementById('gNotesBody').textContent = g.meetingNotes;
    }
    if (Array.isArray(g.photos) && g.photos.length) {
      document.getElementById('gPhotos').hidden = false;
      document.getElementById('gPhotoGrid').innerHTML = g.photos.map((p) => {
        const url = String((p && p.url != null) ? p.url : p).replace(/^\//, '');
        const cap = [p && p.event, p && p.date ? fmtPhotoDate(p.date) : ''].filter(Boolean).join(' · ');
        return `<figure style="margin:0"><a href="/${esc(url)}" target="_blank" rel="noopener"><img src="/${esc(url)}" alt="${esc(g.name)} photo" loading="lazy"></a>${cap ? `<figcaption class="member-tile__meta" style="margin-top:4px">${esc(cap)}</figcaption>` : ''}</figure>`;
      }).join('');
    }
    // Member/manager photo albums for this group (Diana, Jul 30 2026) — the
    // whole reason albums carry a groupSlug: a group page that shows what the
    // group actually did is what gets members posting.
    const albMount = document.getElementById('gAlbums');
    if (albMount) albMount.innerHTML = await albumSection('group=' + encodeURIComponent(g.slug), 'Photo albums');
    // upcoming events that match this group
    if (g.eventMatch) {
      try {
        const evs = (await getJSON(ChamberAPI.url('/api/events'))).events || [];
        const today = new Date().toISOString().slice(0, 10);
        // A leader posting "as this group" tags the event with groupSlug — the
        // most reliable match. Otherwise fall back to the group's name appearing
        // in the title or category (auto-generated meetings, old-site style).
        const mm = (g.eventMatch || '').toLowerCase();
        const mine = evs.filter((e) => e.confirmed && e.date && evLastDay(e) >= today &&
          (e.groupSlug === g.slug || (mm && ((e.title || '').toLowerCase().includes(mm) || (e.category || '').toLowerCase().includes(mm)))))
          .sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))) // soonest first, so a posted one-off isn't buried by recurring meetings
          .slice(0, 4);
        if (mine.length) {
          document.getElementById('gEvents').hidden = false;
          document.getElementById('gEventList').innerHTML = mine.map((e) => eventPreviewCard(e, 1)).join('');
        }
      } catch (e) {}
    }
    // Members roster (active only — the API already strips pending/emails)
    if (Array.isArray(g.members) && g.members.length) {
      const sec = document.getElementById('gMembers');
      if (sec) {
        sec.hidden = false;
        const sorted = g.members.slice().sort((a, b) => (a.role === 'Member' ? 1 : 0) - (b.role === 'Member' ? 1 : 0));
        document.getElementById('gMemberList').innerHTML = sorted.map((m) => {
          const meta = m.business ? ` <span class="member-tile__meta">· ${esc(m.business)}</span>` : '';
          const role = (m.role && m.role !== 'Member') ? ` <span class="badge badge--gold" style="font-size:.62rem;vertical-align:middle">${esc(m.role)}</span>` : '';
          const inner = `<strong>${esc(m.name)}</strong>${meta}${role}`;
          return m.memberId
            ? `<a href="/members/profile.html?id=${encodeURIComponent(m.memberId)}" style="display:block;padding:9px 0;border-bottom:1px solid var(--line,#eee);text-decoration:none;color:inherit">${inner}</a>`
            : `<div style="padding:9px 0;border-bottom:1px solid var(--line,#eee)">${inner}</div>`;
        }).join('');
      }
    }

    // join form → a PENDING request on this group (admin approves it)
    const jf = document.getElementById('groupJoinForm');
    if (jf) {
      const jmsg = document.getElementById('groupJoinMsg');
      jf.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(jf);
        const body = { name: fd.get('name'), email: fd.get('email'), business: fd.get('company') || '' };
        const btn = jf.querySelector('[type="submit"]'); if (btn) btn.disabled = true;
        try {
          const r = await fetch(ChamberAPI.url('/api/groups/' + encodeURIComponent(slug) + '/join'),
            { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
          if (!r.ok) throw new Error('failed');
          if (jmsg) { jmsg.hidden = false; jmsg.textContent = 'Thanks! Your request to join was sent — the Chamber will be in touch.'; }
          jf.reset();
        } catch (err) {
          if (jmsg) { jmsg.hidden = false; jmsg.textContent = 'Sorry — could not send your request. Please try again or call the office.'; }
        } finally { if (btn) btn.disabled = false; }
      });
    }
  }

  /* ── Photo albums (Diana, Jul 30 2026) ────────────────────────────────
     Albums hang off an event, a group, or nothing at all (the Gala). Every
     photo carries its own share row, because "all the images should be
     shareable to social" — sharing one good shot from a mixer is what pulls
     people back to the site, not sharing the gallery index. */
  const albumUrl = (a) => `${location.origin}/albums/${encodeURIComponent(a.id)}`;
  function albumCard(a) {
    const cover = a.cover
      ? `<img src="${esc(a.cover)}" alt="" loading="lazy">`
      : `<div class="alb-card__ph"><img src="/images/wvwccc-logo-200.png" alt=""></div>`;
    const n = a.count || 0;
    return `<a class="alb-card" href="/albums/${encodeURIComponent(a.id)}">
      <div class="alb-card__img">${cover}<span class="alb-card__count">${n} photo${n === 1 ? '' : 's'}</span></div>
      <div class="alb-card__body">
        <h3>${esc(a.title)}</h3>
        ${a.body ? `<p>${esc(a.body)}</p>` : ''}
      </div></a>`;
  }
  /* Escaped text with its web addresses made into links — the album's credit
     line (Robyn Richardson, Oct 30 2026: "RichardsonPortraits.com" after her
     name). Escaped first, so only the links themselves are markup, and only
     http(s) addresses or bare domains on common endings qualify. */
  function linkifyText(s) {
    return esc(s).replace(/\b(https?:\/\/[^\s<]+[^\s<.,;:!?)]|(?:www\.)?[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|us|biz|info|co|io)(?:\/[^\s<]*[^\s<.,;:!?)])?)(?![\w.-]*@)/gi, (m, u, off, all) => {
      if (all[off - 1] === '@') return m;                       // part of an email address
      const href = /^https?:\/\//i.test(u) ? u : 'https://' + u;
      return `<a href="${href}" target="_blank" rel="noopener">${u}</a>`;
    });
  }
  // One photo, with its own share row. shareMenu already handles Facebook / X /
  // LinkedIn / email / text / copy, so a photo shares exactly like an event.
  function photoFigure(p, i, album) {
    const link = albumUrl(album) + '#p' + i;
    const cap = p.caption || album.title;
    // The tile shows the thumbnail; the full-size photo is what the lightbox
    // and "Open full size" use. Photos uploaded before thumbnails existed carry
    // no `thumb` and fall back to the full image, exactly as before.
    return `<figure class="gallery-card" id="p${i}">
      <a href="${esc(p.url)}" data-albumbox="${i}"><img src="${esc(p.thumb || p.url)}" alt="${esc(cap)}" loading="lazy" decoding="async"></a>
      ${p.caption || p.by ? `<figcaption>${esc(p.caption || '')}${p.by ? `<span class="alb-by">📷 ${esc(p.by)}</span>` : ''}</figcaption>` : ''}
      ${shareMenu(cap, link, true)}
    </figure>`;
  }
  /* Videos page (Diana, Sep 2026 — the welcome video, and everything after it).
     The office pastes a YouTube or Vimeo link into Admin → Content as a Video
     post; nothing is uploaded to the site and no file is copied anywhere. Same
     embed rules as a member's profile video, so one paste works in both places. */
  async function initVideos() {
    const grid = document.getElementById('videoGrid');
    if (!grid) return;
    let posts = [];
    try { posts = ((await getJSON(ChamberAPI.url('/api/posts?type=video'))).posts || []); } catch (e) {}
    const playable = posts.filter((p) => videoEmbed(p.linkUrl));
    if (!playable.length) {
      grid.innerHTML = `<p class="notice"><strong>No videos yet.</strong> The office adds one in
        Admin → Content → Publish: choose <em>Video</em>, paste the YouTube or Vimeo link, and it appears here.</p>`;
      return;
    }
    // Newest first — `created` is an ISO string on every post.
    playable.sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')));
    grid.className = 'grid grid-2';
    grid.style.gap = 'var(--s-6)';
    grid.innerHTML = playable.map((p) => `
      <article class="card" style="padding:0;overflow:hidden">
        ${videoEmbed(p.linkUrl).replace('class="video-embed mt-5"', 'class="video-embed"')}
        <div style="padding:var(--s-4)">
          <h3 style="margin:0 0 6px;font-size:1.05rem">${esc(p.title || 'Chamber video')}</h3>
          ${p.body ? `<p class="member-tile__meta" style="margin:0">${esc(p.body)}</p>` : ''}
        </div>
      </article>`).join('');
  }

  async function initGallery() {
    const grid = document.getElementById('galleryGrid');
    if (!grid) return;
    let albums = [];
    try { albums = (await getJSON(ChamberAPI.url('/api/albums'))).albums || []; } catch (e) {}
    // Legacy loose gallery posts (pre-album) still show, as one "Chamber photos"
    // album, so nothing that was already published disappears.
    let loose = [];
    try { loose = ((await getJSON(ChamberAPI.url('/api/posts?type=gallery'))).posts || []).filter((p) => p.imageUrl); } catch (e) {}
    if (!albums.length && !loose.length) {
      grid.className = '';
      grid.innerHTML = `<p class="notice"><strong>No photo albums yet.</strong> Albums are how the Chamber shares
        ribbon cuttings, mixers, and group activity. The office creates one in Admin → Photo Albums, and members
        can add their own shots from the member portal.</p>`;
      return;
    }
    grid.className = 'alb-grid';
    grid.innerHTML = albums.map(albumCard).join('')
      + (loose.length ? albumCard({ id: '_loose', title: 'Chamber photos', cover: loose[0].imageUrl, count: loose.length, body: '' }).replace(`href="/albums/_loose"`, 'href="/gallery.html?all=1"') : '');
    // ?all=1 → the old flat wall of every loose photo.
    if (new URLSearchParams(location.search).get('all')) {
      grid.className = 'gallery-grid gallery-grid--lg';
      const album = { id: '_loose', title: 'Chamber photos' };
      grid.innerHTML = loose.map((p, i) => photoFigure({ url: p.imageUrl, caption: p.title || '' }, i, album)).join('');
      bindLightbox(grid, loose.map((p) => ({ url: p.imageUrl, caption: p.title || '' })));
    }
  }
  async function initAlbumView() {
    const grid = document.getElementById('albumGrid');
    const head = document.getElementById('albumHead');
    if (!grid) return;
    const id = (location.pathname.match(/\/albums\/([^/?#]+)/) || [])[1]
      || new URLSearchParams(location.search).get('album') || '';
    let album = null;
    try { album = (await getJSON(ChamberAPI.url('/api/albums/' + encodeURIComponent(id)))).album; } catch (e) {}
    if (!album) {
      head.innerHTML = '<h1>Album not found</h1>';
      grid.innerHTML = '<p class="notice">This album may have been removed. <a href="/gallery.html">See all albums →</a></p>';
      return;
    }
    document.title = `${album.title} — West Valley · Warner Center Chamber of Commerce`;
    head.innerHTML = `<span class="kicker">Photo album</span>
      <h1>${esc(album.title)}</h1>
      ${album.body ? `<p class="lead" style="max-width:62ch">${linkifyText(album.body)}</p>` : ''}
      <p class="member-tile__meta">${album.count} photo${album.count === 1 ? '' : 's'}</p>
      <div class="btn-row mt-3">
        ${album.photos.length ? `<button type="button" class="btn btn--gold" id="albPlay">▶ ${tr('Play as a slideshow')}</button>` : ''}
        ${shareMenu(album.title, albumUrl(album))}
      </div>`;
    grid.innerHTML = album.photos.length
      ? album.photos.map((p, i) => photoFigure(p, i, album)).join('')
      : '<p class="notice">No photos in this album yet.</p>';
    bindLightbox(grid, album.photos);
    document.getElementById('albPlay')?.addEventListener('click', () => playSlideshow(album, 0));
    mountAlbumUpload(album);
    if (location.hash) { const t = document.querySelector(location.hash); if (t) t.scrollIntoView({ block: 'center' }); }
  }
  /* "Play as a slideshow" — the album as a video without rendering one.
     A 683-photo album is nobody's idea of a scroll, and an encoded MP4 would
     be a huge file the office would have to re-make every time they add a
     photo. This plays the same photos full-screen with crossfades and an
     optional soundtrack, so it is always in step with the album.
     Deliberate choices: full-size images (this is the "look at the photos"
     mode, not the grid), only the next couple preloaded so a phone on data
     never pulls the whole album, and the whole thing honours
     prefers-reduced-motion by cutting instead of drifting. */
  function playSlideshow(album, startAt) {
    const photos = album.photos || [];
    if (!photos.length) return;
    const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let i = Math.max(0, Math.min(startAt || 0, photos.length - 1));
    let playing = true;
    let secs = 5;
    let timer = null;

    const ov = document.createElement('div');
    ov.className = 'wv-show';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', album.title + ' — slideshow');
    ov.innerHTML = `
      <div class="wv-show__stage">
        <img class="wv-show__img" alt="">
        <img class="wv-show__img wv-show__img--next" alt="" aria-hidden="true">
      </div>
      <div class="wv-show__bar" aria-hidden="true"><span class="wv-show__fill"></span></div>
      <div class="wv-show__cap"></div>
      <div class="wv-show__ui">
        <button type="button" data-sh="prev" aria-label="${tr('Previous photo')}">‹</button>
        <button type="button" data-sh="play" aria-label="${tr('Pause')}">❚❚</button>
        <button type="button" data-sh="next" aria-label="${tr('Next photo')}">›</button>
        <span class="wv-show__n" aria-live="polite"></span>
        <label class="wv-show__spd">${tr('Speed')}
          <select data-sh="speed">
            <option value="3">3s</option><option value="5" selected>5s</option>
            <option value="8">8s</option><option value="12">12s</option>
          </select></label>
        ${album.music ? `<button type="button" data-sh="mute" aria-label="${tr('Mute music')}">🔊</button>` : ''}
        <button type="button" data-sh="full" aria-label="${tr('Full screen')}">⛶</button>
        <button type="button" data-sh="x" aria-label="${tr('Close')}">✕ ${tr('Close')}</button>
      </div>`;

    const imgA = ov.querySelector('.wv-show__img:not(.wv-show__img--next)');
    const imgB = ov.querySelector('.wv-show__img--next');
    const fill = ov.querySelector('.wv-show__fill');
    const capEl = ov.querySelector('.wv-show__cap');
    const nEl = ov.querySelector('.wv-show__n');
    const playBtn = ov.querySelector('[data-sh="play"]');
    let front = imgA, back = imgB;

    // The click that opened this counts as the gesture browsers require, so
    // audio is allowed to start. It still may fail on some phones — never let
    // that stop the pictures.
    let audio = null;
    if (album.music) {
      audio = new Audio(album.music);
      audio.loop = true;
      audio.volume = 0.55;
      audio.play().catch(() => {});
    }

    const preload = (n) => {
      for (let k = 1; k <= 2; k++) {
        const p = photos[(n + k) % photos.length];
        if (p) { const im = new Image(); im.src = p.url; }
      }
    };

    function show(n, instant) {
      i = (n + photos.length) % photos.length;
      const p = photos[i];
      back.src = p.url;
      const swap = () => {
        back.classList.add('is-on');
        front.classList.remove('is-on');
        const t = front; front = back; back = t;
        capEl.textContent = p.caption || '';
        capEl.style.display = p.caption ? '' : 'none';
        nEl.textContent = (i + 1) + ' / ' + photos.length;
        preload(i);
      };
      if (instant || calm || back.complete) swap();
      else back.onload = swap;
      restart();
    }

    function restart() {
      clearTimeout(timer);
      fill.style.transition = 'none';
      fill.style.width = '0%';
      if (!playing) return;
      // Next frame, so the reset above actually paints before the run starts.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        fill.style.transition = `width ${secs}s linear`;
        fill.style.width = '100%';
      }));
      timer = setTimeout(() => show(i + 1), secs * 1000);
    }

    const setPlaying = (on) => {
      playing = on;
      playBtn.textContent = on ? '❚❚' : '▶';
      playBtn.setAttribute('aria-label', on ? tr('Pause') : tr('Play'));
      if (audio) { if (on) audio.play().catch(() => {}); else audio.pause(); }
      if (on) restart(); else { clearTimeout(timer); fill.style.transition = 'none'; }
    };

    const close = () => {
      clearTimeout(timer);
      if (audio) { audio.pause(); audio.src = ''; }
      document.removeEventListener('keydown', onKey);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      ov.remove();
      document.body.style.overflow = '';
    };

    function onKey(e) {
      if (e.key === 'Escape') return close();
      if (e.key === 'ArrowRight') { setPlaying(false); show(i + 1, true); }
      if (e.key === 'ArrowLeft') { setPlaying(false); show(i - 1, true); }
      if (e.key === ' ') { e.preventDefault(); setPlaying(!playing); }
      if (e.key.toLowerCase() === 'm' && audio) { audio.muted = !audio.muted; ov.querySelector('[data-sh="mute"]').textContent = audio.muted ? '🔇' : '🔊'; }
    }

    ov.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sh]');
      if (!b) return;
      const a = b.dataset.sh;
      if (a === 'x') return close();
      if (a === 'prev') { setPlaying(false); show(i - 1, true); }
      if (a === 'next') { setPlaying(false); show(i + 1, true); }
      if (a === 'play') setPlaying(!playing);
      if (a === 'mute' && audio) { audio.muted = !audio.muted; b.textContent = audio.muted ? '🔇' : '🔊'; }
      if (a === 'full') {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else ov.requestFullscreen?.().catch(() => {});
      }
    });
    ov.querySelector('[data-sh="speed"]').addEventListener('change', (e) => {
      secs = Number(e.target.value) || 5; restart();
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(ov);
    document.body.style.overflow = 'hidden';
    show(i, true);
    setPlaying(true);
    if (album.musicCredit) {
      const c = document.createElement('p');
      c.className = 'wv-show__credit';
      c.textContent = '♫ ' + album.musicCredit;
      ov.appendChild(c);
    }
  }

  // Shared lightbox for album grids.
  function bindLightbox(grid, photos) {
    grid.addEventListener('click', (e) => {
      const a = e.target.closest('[data-albumbox]'); if (!a) return;
      e.preventDefault();
      let i = +a.dataset.albumbox;
      const ov = document.createElement('div');
      ov.style.cssText = 'position:fixed;inset:0;background:rgba(14,42,22,.94);z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px';
      const draw = () => {
        const p = photos[i];
        ov.innerHTML = `<img src="${esc(p.url)}" alt="" style="max-width:92vw;max-height:78vh;border-radius:12px;box-shadow:0 30px 80px rgba(0,0,0,.5)">
          <p style="color:rgba(255,255,255,.88);margin-top:14px;text-align:center;max-width:70ch">${esc(p.caption || '')}${p.by ? ` <span style="opacity:.7">📷 ${esc(p.by)}</span>` : ''}</p>
          <p style="color:rgba(255,255,255,.6);margin-top:4px;font-size:.85rem">${i + 1} of ${photos.length} · ← → to browse · Esc to close</p>
          <div style="margin-top:10px;display:flex;gap:8px">
            <button type="button" data-prev class="btn btn--ghost-light btn--sm">← Previous</button>
            <a class="btn btn--gold btn--sm" href="${esc(p.url)}" target="_blank" rel="noopener">Open full size ↗</a>
            <button type="button" data-next class="btn btn--ghost-light btn--sm">Next →</button>
          </div>`;
      };
      const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
      const step = (d) => { i = (i + d + photos.length) % photos.length; draw(); };
      const onKey = (ev) => {
        if (ev.key === 'Escape') close();
        if (ev.key === 'ArrowRight') step(1);
        if (ev.key === 'ArrowLeft') step(-1);
      };
      ov.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-prev]')) return step(-1);
        if (ev.target.closest('[data-next]')) return step(1);
        if (ev.target === ov) close();
      });
      document.addEventListener('keydown', onKey);
      draw();
      document.body.appendChild(ov);
    });
  }
  /* Signed-in members add their own shots right on the album — the point of the
     feature (Diana: "so that the members and group managers are encouraged to
     share activity"). Photos go live immediately, so the confirmation says so. */
  async function mountAlbumUpload(album) {
    const wrap = document.getElementById('albumAdd');
    if (!wrap) return;
    let me = null;
    try { me = await getAuthed(ChamberAPI.url('/api/me/albums')); } catch (e) { /* signed out */ }
    if (!me || !me.canAdd) {
      wrap.innerHTML = `<p class="notice mt-5">Chamber members can add their own photos to this album.
        <a href="/auth/login.html">Sign in</a> to add yours.</p>`;
      return;
    }
    if (album.locked && !(me.myGroups || []).includes(String(album.groupSlug || '').toLowerCase())) {
      wrap.innerHTML = '<p class="notice mt-5">This album is closed to new photos.</p>';
      return;
    }
    wrap.innerHTML = `<div class="card mt-6" style="border-left:4px solid var(--gold)">
      <h3>Add your photos</h3>
      <p class="member-tile__meta">Were you there? Add your shots — they appear on this page right away.</p>
      <label class="btn btn--gold mt-3" style="cursor:pointer">＋ Choose photos<input type="file" accept="image/*" multiple hidden id="albUp"></label>
      <div id="albQueue" class="mt-3"></div>
      <p id="albMsg" class="notice mt-3" hidden></p></div>`;
    const msg = document.getElementById('albMsg');
    const say = (t, bad) => { msg.hidden = !t; msg.textContent = t || ''; msg.style.color = bad ? 'var(--red,#b00020)' : ''; };
    document.getElementById('albUp').addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []).slice(0, 20);
      e.target.value = '';
      if (!files.length) return;
      say(`Uploading ${files.length} photo${files.length === 1 ? '' : 's'}…`);
      const photos = [];
      for (const f of files) {
        try {
          // Full size for the lightbox + a 400px thumbnail for the grid, so a
          // member's additions stay as light to browse as the office's.
          const dataUrl = await downscaleImage(f, 1800, 0.85);
          const up = await postJSON(ChamberAPI.url('/api/me/asset'), { dataUrl });
          if (!up || !up.url) continue;
          let thumb = '';
          try {
            const tUp = await postJSON(ChamberAPI.url('/api/me/asset'), { dataUrl: await downscaleImage(f, 400, 0.82) });
            thumb = (tUp && tUp.url) || '';
          } catch (e) { /* no thumb just means the grid uses the full photo */ }
          photos.push({ url: up.url, thumb });
        } catch (err) { /* skip the one that failed, keep the rest */ }
      }
      if (!photos.length) return say('None of those uploaded — try smaller image files.', true);
      try {
        const r = await postJSON(ChamberAPI.url(`/api/me/albums/${encodeURIComponent(album.id)}/photos`), { photos });
        say(`Added ${r.added} photo${r.added === 1 ? '' : 's'} ✓ — they are live on this page now.`);
        setTimeout(() => location.reload(), 900);
      } catch (err) { say(err.message || 'Could not add the photos.', true); }
    });
  }
  // An album section for an event or a group page.
  async function albumSection(query, heading) {
    let albums = [];
    try { albums = (await getJSON(ChamberAPI.url('/api/albums?' + query))).albums || []; } catch (e) {}
    const withPhotos = albums.filter((a) => a.count > 0 || a.cover);
    if (!withPhotos.length) return '';
    return `<div class="alb-section">
      <h3>${esc(heading)}</h3>
      <div class="alb-grid alb-grid--sm">${withPhotos.map(albumCard).join('')}</div>
    </div>`;
  }

  /* ── "Pay the Chamber any amount" portal ───────────────────────────────
     Lives on pay.html (below the three shortcut cards) and on pay-now.html,
     which is nothing but this — Felicia, Jul 30 2026: "a link that will take
     someone directly to a clean page ... with just the Pay the Chamber any
     amount on that page and nothing else above it." Same logic both places, so
     the two can never drift; each page supplies the markup IDs below. */
  /* opts.fund — 'foundation' makes this portal the Community Benefit
     Foundation's own payment page (Felicia, Sep 9 2026: "we would like a
     direct payment link for the foundation like you did for the Chamber").
     Same portal, same checkout; the fund rides through to /api/pay. */
  async function initPayPortal(opts) {
    const portalFund = String((opts && opts.fund) || new URLSearchParams(location.search).get('fund') || '')
      .toLowerCase() === 'foundation' ? 'foundation' : 'chamber';
    const wrap = document.getElementById('payItems');
    const totalEl = document.getElementById('payTotal');
    const msg = document.getElementById('payMsg');
    if (!wrap) return;

    // What people actually pay the Chamber for, from the office's own list.
    // Picking from a menu beats typing a description and guessing an amount.
    let CATALOG = [];

    function row(desc, amt) {
      const div = document.createElement('div');
      div.className = 'pay-item';
      div.style.cssText = 'display:grid;grid-template-columns:1fr 130px 34px;gap:8px;align-items:start';
      div.innerHTML = `
        <div>
          <select class="pi-pick" style="width:100%;padding:10px 12px;border:1px solid var(--gold-soft);border-radius:8px;font:inherit;background:var(--paper)">
            <option value="">What is this for?…</option>
            ${CATALOG.map((c, i) => `<option value="${i}">${esc(c.label)}${c.amount != null ? ` — ${money(c.amount)}` : ''}</option>`).join('')}
            <option value="other">Something else — I'll type it in</option>
          </select>
          <input type="text" class="pi-desc" placeholder="What is this for? (e.g., Name badge)" value="${esc(desc || '')}" hidden
                 style="width:100%;margin-top:8px;padding:10px 12px;border:1px solid var(--gold-soft);border-radius:8px;font:inherit" />
          <p class="pi-note member-tile__meta" style="margin:4px 0 0"></p>
        </div>
        <input type="number" class="pi-amt" placeholder="0.00" min="0" step="0.01" inputmode="decimal" value="${esc(amt || '')}" style="padding:10px 12px;border:1px solid var(--gold-soft);border-radius:8px;font:inherit" />
        <button type="button" class="pi-x" aria-label="Remove item" style="background:none;border:1px solid var(--gold-soft);border-radius:8px;height:38px;cursor:pointer;color:var(--slate-mid)">×</button>`;
      const pick = div.querySelector('.pi-pick');
      const descEl = div.querySelector('.pi-desc');
      const amtEl = div.querySelector('.pi-amt');
      const noteEl = div.querySelector('.pi-note');
      pick.addEventListener('change', () => {
        msg.hidden = true;
        if (pick.value === 'other') {
          descEl.hidden = false; descEl.value = ''; noteEl.textContent = ''; descEl.focus();
        } else if (pick.value === '') {
          descEl.hidden = true; noteEl.textContent = '';
        } else {
          const c = CATALOG[Number(pick.value)];
          descEl.hidden = true; descEl.value = c.label;
          noteEl.textContent = c.note || '';
          // A catalog price fills the amount; a blank one means "the office
          // quoted you" — leave it for the payer to enter.
          if (c.amount != null) amtEl.value = Number(c.amount).toFixed(2);
          else { amtEl.value = ''; noteEl.textContent = (c.note ? c.note + ' — ' : '') + 'enter the amount the office gave you.'; }
        }
        total();
      });
      // A deep link (pay-now.html?for=…) arrives with a description already set.
      // The special value `for=other` is the office's shareable link straight to
      // "Something else — I'll type it in" (Felicia, Aug 21 2026): the free-text
      // box opens empty and focused, no dropdown to walk.
      if (desc) {
        if (String(desc).trim().toLowerCase() === 'other') {
          pick.value = 'other'; descEl.hidden = false; descEl.value = '';
          setTimeout(() => descEl.focus(), 0);
        } else {
          const hit = CATALOG.findIndex((c) => c.label.toLowerCase() === String(desc).toLowerCase());
          if (hit >= 0) { pick.value = String(hit); pick.dispatchEvent(new Event('change')); if (amt) amtEl.value = amt; }
          else { pick.value = 'other'; descEl.hidden = false; descEl.value = desc; }
        }
      }
      div.querySelector('.pi-x').addEventListener('click', () => { div.remove(); if (!wrap.children.length) row(); total(); });
      amtEl.addEventListener('input', total);
      descEl.addEventListener('input', () => { msg.hidden = true; });
      wrap.appendChild(div);
      return div;
    }

    function items() {
      return Array.from(wrap.querySelectorAll('.pay-item')).map((d) => ({
        desc: d.querySelector('.pi-desc').value.trim(),
        amt: parseFloat(d.querySelector('.pi-amt').value) || 0,
      })).filter((i) => i.desc || i.amt > 0);
    }
    function total() {
      const t = items().reduce((s, i) => s + i.amt, 0);
      totalEl.textContent = money(t);
      msg.hidden = true;
      return t;
    }

    document.getElementById('addItem').addEventListener('click', () => { row().querySelector('.pi-pick').focus(); });
    document.getElementById('payGo').addEventListener('click', () => {
      const list = items();
      const t = total();
      if (!t || t < 1) { msg.textContent = 'Please enter what you’re paying for and an amount of at least $1.'; msg.hidden = false; return; }
      if (list.some((i) => !i.desc)) { msg.textContent = 'Please describe each item so it appears on your receipt.'; msg.hidden = false; return; }
      const label = list.map((i) => `${i.desc} (${money(i.amt)})`).join(' + ');
      const base = location.pathname.replace(/[^/]*$/, '');
      location.href = `${base}checkout.html?type=payment&for=${encodeURIComponent(label)}&amount=${encodeURIComponent(t.toFixed(2))}`
        + (portalFund === 'foundation' ? '&fund=foundation' : '');
    });

    // Load the office's list first so the first row already has the menu, then
    // fall back to a plain text box if the API is unreachable.
    try {
      const d = await getJSON(ChamberAPI.url('/api/pay-items'));
      CATALOG = Array.isArray(d.items) ? d.items : [];
    } catch (e) { CATALOG = []; }
    const q = new URLSearchParams(location.search);
    row(q.get('for') || '', q.get('amount') || '');
    if (!CATALOG.length) {                      // no catalog → free text only
      const d0 = wrap.querySelector('.pay-item');
      if (d0) { d0.querySelector('.pi-pick').hidden = true; d0.querySelector('.pi-desc').hidden = false; }
    }
    total();
  }

  function initGeoBanner() {
    const banner = document.getElementById('geoBanner');
    if (!banner) return;
    const saved = localStorage.getItem('wvwccc_place');
    if (saved) {
      document.getElementById('geoPlace').textContent = saved;
      banner.hidden = false;
    }
    const change = document.getElementById('geoChange');
    if (change) change.addEventListener('click', () => {
      const place = prompt('Which neighborhood are you near?', saved || 'Woodland Hills');
      if (place) { localStorage.setItem('wvwccc_place', place); location.reload(); }
    });
  }

  function initConcierge() {
    const form = document.getElementById('conciergeForm');
    if (!form) return;
    const input = document.getElementById('conciergeInput');
    // results panel injected right after the form
    let panel = document.getElementById('conciergeResults');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'conciergeResults';
      panel.hidden = true;
      panel.style.cssText = 'margin-top:var(--s-4);text-align:left';
      form.insertAdjacentElement('afterend', panel);
    }
    const card = (m) => `<a class="card" href="${m.slug ? '/members/' + m.slug : 'members/profile.html?id=' + encodeURIComponent(m.id)}" style="display:flex;gap:12px;align-items:center;text-decoration:none;padding:12px">
        ${m.logo ? `<img src="${esc(m.logo)}" alt="" style="width:46px;height:46px;border-radius:10px;${imgFit(m.logo, m)};flex:none">` : `<span class="member-tile__seal" style="width:46px;height:46px;flex:none">${esc(m.seal || m.name[0])}</span>`}
        <span><strong>${esc(m.name)}</strong><br><span class="member-tile__meta">${esc(m.category || m.group || '')}${m.neighborhood ? ' · ' + esc(m.neighborhood) : ''}</span></span></a>`;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      panel.hidden = false;
      panel.innerHTML = '<p class="member-tile__meta">Asking Wendy…</p>';
      try {
        const res = await fetch(ChamberAPI.url('/api/concierge'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'failed');
        const members = data.members || [];
        panel.innerHTML =
          `<div class="card" style="background:var(--forest,#1f4d3a);color:#fff;padding:14px 16px;margin-bottom:12px"><strong>💬 Wendy:</strong> ${esc(data.answer || '')}</div>` +
          // A question about the Chamber (donate, join…) gets its page, not the directory.
          ((data.pages || []).length ? chamberPageButtons(data.pages) :
          (members.length ? `<div class="grid grid-2" style="gap:10px">${members.map(card).join('')}</div>` : '') +
          `<div class="mt-3"><a class="member-tile__meta" style="text-decoration:underline" href="members/directory.html?q=${encodeURIComponent(q)}">See all directory matches →</a></div>` + wendyExtras(data));
      } catch (err) {
        // graceful fallback: send them to the ranked directory search
        location.href = `members/directory.html?q=${encodeURIComponent(q)}`;
      }
    });
  }

  // ── Hero event-photo slider (admin-managed) ──
  async function initHomeSlider() {
    const hero = document.querySelector('.hero');
    if (!hero) return;
    let slides = [];
    try { slides = (await getJSON(ChamberAPI.url('/api/slides'))).slides || []; } catch (e) { return; }
    if (!slides.length) return; // keep the solid green hero
    // Resolve slide images root-absolute so they work on the homepage, the
    // /es/ homepage, and anywhere else (seed slides store relative paths).
    const heroSrc = (u) => { u = String(u || ''); return /^(https?:|data:|\/)/i.test(u) ? u : '/' + u.replace(/^\.?\//, ''); };
    const layer = document.createElement('div');
    layer.className = 'hero__slides';
    layer.innerHTML = slides.map((s, i) =>
      `<div class="hero__slide${i === 0 ? ' is-active' : ''}" style="background-image:url('${esc(heroSrc(s.imageUrl))}')"></div>`).join('')
      + '<div class="hero__overlay"></div>';
    hero.prepend(layer);
    if (slides.length < 2) return;
    const dots = document.createElement('div');
    dots.className = 'hero__dots';
    dots.innerHTML = slides.map((_, i) => `<button class="${i === 0 ? 'is-active' : ''}" aria-label="Slide ${i + 1}"></button>`).join('');
    hero.appendChild(dots);
    const slideEls = [...layer.querySelectorAll('.hero__slide')];
    const dotEls = [...dots.querySelectorAll('button')];
    let idx = 0;
    const go = (n) => { idx = (n + slides.length) % slides.length; slideEls.forEach((el, i) => el.classList.toggle('is-active', i === idx)); dotEls.forEach((el, i) => el.classList.toggle('is-active', i === idx)); };
    dotEls.forEach((d, i) => d.addEventListener('click', () => go(i)));
    setInterval(() => go(idx + 1), 5500);
  }

  async function initHome() {
    initGeoBanner();
    initConcierge();
    initHomeSlider();
    try {
      const [dir, evd] = await Promise.all([
        getJSON(ChamberAPI.url('/api/members')),
        getJSON(ChamberAPI.url('/api/events')).catch(() => getJSON('data/events.json')).catch(() => ({ events: [] })),
      ]);

      const members = dir.members || [];
      const statEl = document.getElementById('statMembers');
      if (statEl) statEl.textContent = members.length ? members.length + '+' : '—';

      // featured members (or first 6) — compact tiles on the home page so we don't
      // show too much of a member's profile at first glance (Chamber feedback).
      const featured = members.filter((m) => m.featured);
      const show = (featured.length ? featured : members).slice(0, 6);
      const wrap = document.getElementById('featuredMembers');
      if (wrap) wrap.innerHTML = show.map((m) => memberTile(m, 0, { compact: true })).join('');

      // recently active members — top up with featured so the row is never sparse
      try {
        const recent = (await getJSON(ChamberAPI.url('/api/members/recent'))).members || [];
        const rwrap = document.getElementById('recentMembers');
        if (rwrap) {
          const seen = new Set(recent.map((m) => m.id));
          const filler = (featured.length ? featured : members).filter((m) => !seen.has(m.id));
          const show = recent.concat(filler).slice(0, 6); // top 6 only (Chamber feedback)
          if (show.length) {
            rwrap.innerHTML = show.map((m) => memberTile(m, 0, { compact: true })).join('');
            document.getElementById('recentSection').hidden = false;
          }
        }
      } catch (e) { /* no recent logins yet */ }

      // "Featured this week" spotlight — BLANK until staff explicitly pick a member
      // or upload an image in Admin → Sponsorships (Chamber feedback). No auto-fill.
      const heroAside = document.querySelector('.hero__feature');
      const hero = document.getElementById('heroFeature');
      if (heroAside) heroAside.hidden = true;            // stays blank until resolved
      try {
        const { spotlight } = await getJSON(ChamberAPI.url('/api/home-spotlight'));
        if (spotlight && hero) {
          if (spotlight.type === 'image' && spotlight.image) {
            /* Bounded rather than stretched to the column — see .spotlight-img.
               The office uploads whatever it has, and a portrait flyer used to
               run the height of the hero. */
            const inner = `<img class="spotlight-img" src="${esc(spotlight.image)}" alt="${esc(spotlight.caption || 'Featured this week')}">`
              + '<div data-spotlight-when></div>'
              + (spotlight.caption ? `<p style="color:var(--green-ink,#143C20);font-weight:600;margin:10px 0 0">${esc(spotlight.caption)}</p>` : '');
            hero.innerHTML = spotlight.href ? `<a href="${esc(spotlight.href)}" style="text-decoration:none">${inner}</a>` : inner;
            heroAside.hidden = false;
            /* "Diana also likes that if we feature an event, the date will be
               displayed" (Felicia, Sep 18 2026). The spotlight is a picture and
               a link, so the only way to know it is an event is the link — when
               it names one, fetch it and show its date in the same block the
               event rows use. Failure is silent: the picture is the point and
               it is already on the page. */
            spotlightEventDate(spotlight.href, hero.querySelector('[data-spotlight-when]'));
          } else if (spotlight.member) {
            const m = spotlight.member;
            const photo = m.logo || (m.photos && m.photos[0]) || '';
            const seal = photo
              ? `<div class="member-tile__seal" style="padding:0;overflow:hidden"><img src="${esc(photo)}" alt="${esc(m.name)} logo" style="width:100%;height:100%;${imgFit(photo, m)}"></div>`
              : `<div class="member-tile__seal">${esc(m.seal || m.name[0])}</div>`;
            const href = m.slug ? '/members/' + m.slug : 'members/profile.html?id=' + encodeURIComponent(m.id);
            hero.innerHTML = `
              <div class="member-tile">
                <div class="member-tile__head">
                  ${seal}
                  <div>
                    <a class="member-tile__name" href="${href}">${esc(m.name)}</a>
                    <div class="member-tile__meta">${esc(m.category || '')}${m.neighborhood ? ' · ' + esc(m.neighborhood) : ''}</div>
                  </div>
                </div>
                <div class="btn-row mt-3"><a class="btn btn--gold btn--sm" href="${href}">View profile →</a></div>
              </div>`;
            heroAside.hidden = false;
          }
        }
      } catch (e) { /* no spotlight set → the card stays blank */ }

      // events
      // The office PICKS which events show on the homepage (Homepage
      // Management → Featured events, or Events → "Show on homepage"), and
      // THEIR order is the display order (Felicia, Aug 19 2026 call: "we want
      // the top four featured events that we've chosen" — the Oct 21 Food &
      // Wine first even though it's months out). Nothing picked = the section
      // hides entirely; the auto-fill that used to pad it with the next four
      // events is gone by her explicit request ("or not have anything then").
      const todayISO = localToday();
      const upcoming = (evd.events || []).filter((e) => e.confirmed && e.date && evLastDay(e) >= todayISO);
      const homeOrd = (e) => { const n = Number(e.homeOrder); return Number.isFinite(n) && n > 0 ? n : 1e9; };
      const events = upcoming.filter((e) => e.featured)
        .sort((a, b) => homeOrd(a) - homeOrd(b) || a.date.localeCompare(b.date))
        .slice(0, 4);
      const elist = document.getElementById('eventList');
      if (elist) {
        const section = elist.closest('section');
        if (!events.length) { if (section) section.hidden = true; }
        else {
          if (section) section.hidden = false;
          elist.innerHTML = events.map((e) => eventCard(asListed(e, todayISO), 0, { thumb: true })).join('');
        }
      }
    } catch (err) {
      console.error('Home render failed', err);
    }
  }

  // ── Directory page ──────────────────────────────────────
  async function initDirectory() {
    initConcierge();
    const grid = document.getElementById('memberGrid');
    const params = new URLSearchParams(location.search);
    const state = {
      q: params.get('q') || '',
      category: params.get('c') || '',
      hood: params.get('n') || '',
      circle: params.get('g') || '',
    };
    let members = [];
    let circles = [];                 // [{ name, slug, ids:Set }]
    const circlesOf = new Map();      // member id -> Set of group names
    try {
      const dir = await getJSON(ChamberAPI.url('/api/members'));
      // Chamber staff appear on the Board & Leadership page, not in the
      // business directory (they're the office, not member businesses).
      members = (dir.members || []).filter((m) => m.leaderStatus !== 'Staff');
      if (dir._meta && dir._meta.source === 'seed') {
        document.getElementById('dataNotice').innerHTML =
          '<span class="badge badge--bronze">Preview roster</span>';
      }
    } catch (e) { console.error(e); }

    /* Groups & connection circles (Diana, Aug 18 2026). Rosters are kept on the
       group, not on the member, so the index is built here. Entries carry a
       memberId when the office picked the member out of the directory, and only
       a typed name/business when they did not — so fall back to matching those
       against the listing name and contact name. A circle with nobody matched is
       left out of the picker rather than offering a filter that finds nothing. */
    try {
      const gs = await getJSON(ChamberAPI.url('/api/groups'));
      const list = (gs && (gs.groups || gs)) || [];
      const norm = (v) => String(v || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const byId = new Map(members.map((m) => [String(m.id), m]));
      const byName = new Map();
      for (const m of members) {
        for (const k of [m.name, m.contactName]) { const n = norm(k); if (n && !byName.has(n)) byName.set(n, m); }
      }
      circles = list.map((g) => {
        const ids = new Set();
        for (const gm of (g.members || [])) {
          if (gm && gm.status === 'pending') continue;
          const hit = (gm && gm.memberId && byId.get(String(gm.memberId)))
            || byName.get(norm(gm && gm.business)) || byName.get(norm(gm && gm.name));
          if (hit) ids.add(hit.id);
        }
        for (const id of ids) {
          if (!circlesOf.has(id)) circlesOf.set(id, new Set());
          circlesOf.get(id).add(g.name);
        }
        return { name: g.name, slug: g.slug, ids };
      }).filter((c) => c.ids.size).sort((a, b) => a.name.localeCompare(b.name));
    } catch (e) { /* the directory still works without the circle picker */ }

    const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b));
    // Every real business category from the member records — the full list
    // that came over from the old site (Merchant Services, CPA, Insurance
    // Services, …), now including the second and third categories the office's
    // Aug 2026 export added. These sit in the picker's lower tier; the ~20
    // broad parent groups lead it, and the quick-pick chips use the same short
    // list, so a facet value can be either level — catMatch accepts both.
    const cats = uniq(members.flatMap((m) => [m.category, ...(Array.isArray(m.categories) ? m.categories : [])]));
    // The ~20 broad parent groups, most-populated first — this is the short
    // list that leads the picker.
    const groupNames = (() => {
      const counts = {};
      members.forEach((m) => { const g = m.group || 'Other'; counts[g] = (counts[g] || 0) + 1; });
      return Object.keys(counts).filter((g) => g && g !== 'Other').sort((a, b) => counts[b] - counts[a]);
    })();
    const hoods = uniq(members.map((m) => m.neighborhood));
    const catMatch = (m, v) => (m.group || 'Other') === v || m.category === v
      || (Array.isArray(m.categories) && m.categories.includes(v));

    // Collapsed green dropdown: a button that opens a list of choices (Chamber feedback).
    function closeAllDD() {
      document.querySelectorAll('.dd__menu').forEach((mn) => { mn.hidden = true; });
      document.querySelectorAll('.dd__btn[aria-expanded="true"]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
    }
    // `options` is either a flat list of values, or sections:
    //   [{ label, items:[...] }, …]  — used by the category picker so the short
    // list of ~20 broad types comes FIRST and the 250-odd specific categories
    // sit underneath (Felicia, Aug 2026: "if we can have fewer categories…").
    function buildDropdown(elId, allLabel, options, key) {
      const el = document.getElementById(elId);
      if (!el) return;
      const cur = state[key];
      const sections = Array.isArray(options) && options.length && options[0] && options[0].items
        ? options.filter((sec) => sec.items.length)
        : [{ label: '', items: options }];
      const total = sections.reduce((n, sec) => n + sec.items.length, 0);
      // Long lists (the full ~250-category dropdown) get a type-to-filter box
      // pinned to the top of the menu so nobody has to scroll the whole list.
      const filterable = total > 24;
      const optHtml = (o, sub) => `<button type="button" class="dd__opt${sub ? ' dd__opt--sub' : ''}${cur === o ? ' is-active' : ''}" data-val="${esc(o)}" role="option">${esc(o)}</button>`;
      el.innerHTML = `
        <button type="button" class="dd__btn${cur ? ' is-set' : ''}" aria-expanded="false" aria-haspopup="listbox">
          <span>${esc(cur || allLabel)}</span><span class="dd__caret" aria-hidden="true">▾</span>
        </button>
        <div class="dd__menu" role="listbox" hidden>
          ${filterable ? `<div style="position:sticky;top:0;background:#fff;padding:8px;border-bottom:1px solid var(--line,#e2dcc9);z-index:1"><input type="search" class="dd__filter" placeholder="${esc(tr('Type to filter…'))}" aria-label="${esc(tr('Filter the list'))}" autocomplete="off" style="width:100%;padding:7px 10px;border:1px solid var(--line,#d8d2c0);border-radius:8px;font:inherit;font-size:.9rem" /></div>` : ''}
          <button type="button" class="dd__opt${!cur ? ' is-active' : ''}" data-val="" role="option">${esc(allLabel)}</button>
          ${sections.map((sec) => (sec.label ? `<div class="dd__sect">${esc(sec.label)}</div>` : '')
            + sec.items.map((o) => optHtml(o, !!sec.sub)).join('')).join('')}
        </div>`;
      const btn = el.querySelector('.dd__btn'); const menu = el.querySelector('.dd__menu');
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = menu.hidden; closeAllDD();
        menu.hidden = !willOpen; btn.setAttribute('aria-expanded', String(willOpen));
        if (willOpen) { const f = menu.querySelector('.dd__filter'); if (f) { f.value = ''; f.dispatchEvent(new Event('input')); f.focus(); } }
      });
      const filter = menu.querySelector('.dd__filter');
      if (filter) {
        // Clicks/keys inside the filter box must not bubble to the document
        // click-away handler (it would close the menu mid-typing).
        filter.addEventListener('click', (e) => e.stopPropagation());
        filter.addEventListener('input', () => {
          const q = filter.value.trim().toLowerCase();
          menu.querySelectorAll('.dd__opt').forEach((o) => {
            o.hidden = !!q && !!o.dataset.val && !o.dataset.val.toLowerCase().includes(q);
          });
          // A section heading with nothing left under it is just noise.
          menu.querySelectorAll('.dd__sect').forEach((h) => {
            let n = h.nextElementSibling, any = false;
            while (n && !n.classList.contains('dd__sect')) { if (!n.hidden) { any = true; break; } n = n.nextElementSibling; }
            h.hidden = !any;
          });
        });
      }
      menu.querySelectorAll('.dd__opt').forEach((o) => o.addEventListener('click', () => {
        state[key] = o.dataset.val; closeAllDD(); render();
      }));
    }
    function buildFacets() {
      // Broad types first (the short list the office asked for), then every
      // specific category — catMatch accepts a value from either tier.
      buildDropdown('categoryDD', tr('All categories'), [
        { label: tr('Type of business'), items: groupNames },
        { label: tr('Specific category'), items: cats, sub: true },
      ], 'category');
      buildDropdown('hoodDD', tr('All areas'), hoods, 'hood');
      const clr = document.getElementById('clearAll');
      if (clr) clr.hidden = !(state.category || state.hood || state.circle);
    }
    // Real radio inputs, because that is what was asked for and what the old
    // site had — one per group, plus "All members" to come back out of a circle.
    function buildCircles() {
      const wrap = document.getElementById('dirCircles');
      const el = document.getElementById('dirCircleOpts');
      if (!wrap || !el) return;
      if (!circles.length) { wrap.hidden = true; return; }
      wrap.hidden = false;
      const opt = (val, label, count) => `
        <label class="chip${state.circle === val ? ' active' : ''}" style="cursor:pointer;display:inline-flex;align-items:center;gap:6px">
          <input type="radio" name="dirCircle" value="${esc(val)}"${state.circle === val ? ' checked' : ''} style="margin:0">
          <span>${esc(label)}${count != null ? ` (${count})` : ''}</span>
        </label>`;
      el.innerHTML = opt('', tr('All members'), null)
        + circles.map((c) => opt(c.name, c.name, c.ids.size)).join('');
      el.querySelectorAll('input[name="dirCircle"]').forEach((r) => r.addEventListener('change', () => {
        state.circle = r.value; render();
      }));
    }
    // Quick-pick buttons for the most-populated categories (Chamber feedback:
    // "both the field for the category AND choose from top categories buttons").
    // Same short list that leads the dropdown; "Other" is never a useful pick.
    const topCats = groupNames.slice(0, 8);
    function buildTopCats() {
      const el = document.getElementById('dirTopCats');
      if (!el) return;
      el.innerHTML = `<button type="button" class="chip${!state.category ? ' active' : ''}" data-cat="">${esc(tr('All'))}</button>`
        + topCats.map((c) => `<button type="button" class="chip${state.category === c ? ' active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
      el.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => { state.category = b.dataset.cat || ''; render(); }));
    }
    if (!window.__wvDDClose) { window.__wvDDClose = true; document.addEventListener('click', closeAllDD); }

    // Relevance score. -1 = filtered out / no match. Higher = better.
    // Each query word must hit SOME field; matches in name/category rank far
    // above incidental description mentions, and whole-word beats substring
    // (so "hospital" doesn't rank "hospitality" venues at the top).
    // Connector words ("and", "the", "for"…) are dropped so "health and wellness"
    // matches the "Health & Wellness" category; "&" and "and" are interchangeable.
    const STOP = new Set('a an and the of for in on at to or with near my our your find looking need want best top'.split(' '));
    /* Felicia, Sep 16 2026: "When we look up the word Plumber on the directory
       it only shows 3 of our members. When we type in plumbing, it show them
       all."

       The categories are trades — Plumbing, Catering, Roofing — and members
       search for the tradesperson. Neither spelling contains the other, so a
       substring test can never connect them; the three she did get were the
       businesses with "plumber" typed into their keywords by hand.

       So -er/-ers and -ing are treated as the same word. It is a derivation,
       not a loose stem, and that distinction is the whole design: matching any
       field that merely STARTS with "clean" returned eight dentists, because
       "teeth cleaning" sits in their keywords. Pairing the two spellings
       instead makes "cleaner" return exactly what "cleaning" already returns —
       the two agree and nothing new is invented. Measured on the live roster:
       plumber 3 -> 6, caterer 0 -> 7, roofer 0 -> 2, each matching its own
       -ing spelling exactly.

       Four letters of stem minimum, so "other" and "water" are left alone, and
       every form is only ever ADDED — a search can widen, never lose someone it
       used to find. */
    function tradeForms(w) {
      const stem = /ers$/.test(w) ? w.slice(0, -3)
        : /er$/.test(w) ? w.slice(0, -2)
        : /ing$/.test(w) ? w.slice(0, -3) : '';
      if (stem.length < 4) return [];
      return [stem + 'ing', stem + 'er', stem + 'ers'].filter((f) => f !== w);
    }
    /* Diana, Dec 28 2026: "youth organizations" found nobody, and neither did
       "nonprofits". Every word must hit a listing, and the listings say
       "Non-Profit Organization", singular: 64 say "organization", one says
       "organizations". So a plural also tries its singular. Like tradeForms it
       only ever adds a spelling, so no search loses anyone it used to find. */
    function singularForms(w) {
      if (w.length < 4) return [];
      if (/ies$/.test(w)) return [w.slice(0, -3) + 'y'];
      if (/(ss|us|is)$/.test(w)) return [];
      if (/(sses|xes|zes|ches|shes)$/.test(w)) return [w.slice(0, -2)];
      if (/s$/.test(w)) return [w.slice(0, -1)];
      return [];
    }
    /* Words that describe almost every listing ("organizations", "services",
       "business"). They still lift a listing that has them, but they cannot
       rule one out when the search has a real subject: "youth organizations"
       should find a preschool, whose listing says "School", not
       "Organization". A search made only of these words keeps the old rule. */
    const SOFT = new Set('organization organizations org orgs business businesses company companies service services program programs group groups place places provider providers'.split(' '));
    /* Words a visitor uses that the listings put differently, from the
       directory's own categories and keywords (Diana: "Youth organizations
       should list schools, after school programs etc"). A related word counts
       for a little less than the word itself, so direct matches stay on top. */
    const KIDS = 'youth kids kid children child teen teens school preschool tutoring academy camp scouts';
    const RELATED = {
      youth: KIDS, kids: KIDS, kid: KIDS, children: KIDS, child: KIDS, teen: KIDS, teens: KIDS, teenagers: KIDS,
      afterschool: 'tutoring school youth', tutor: 'tutoring', education: 'school educational tutoring academy',
      nonprofit: 'non-profit charity foundation', nonprofits: 'non-profit charity foundation',
      charity: 'non-profit nonprofit foundation', charities: 'non-profit nonprofit foundation',
      church: 'church synagogue faith', faith: 'church synagogue', synagogue: 'synagogue church', temple: 'synagogue church',
      seniors: 'senior', elderly: 'senior', veterans: 'veteran legion', vets: 'veteran legion',
    };
    function scoreOf(m) {
      if (state.category && !catMatch(m, state.category)) return -1;
      if (state.hood && m.neighborhood !== state.hood) return -1;
      if (state.circle && !(circlesOf.get(m.id) || new Set()).has(state.circle)) return -1;
      if (!state.q) return 0;
      // Curated fields decide whether a business is a result. The free-text
      // description only *boosts ranking* — it can't qualify a listing on its
      // own, so a plumber whose blurb happens to mention "restaurants" no longer
      // surfaces under a "restaurant" search (per the office, Jul 2026 —
      // "Reckon & Reckon Plumbing keeps showing on the restaurants page").
      // siteKeywords: words read from the member's own website by AI (Dec 29
      // 2026, backend/site-keywords.js). They qualify a listing, but count
      // below the office's keywords and only as whole words (the third value).
      const fields = [[m.name, 10], [m.category, 6], [(m.categories || []).join(' '), 6], [m.typeOfBusiness, 6], [(m.keywords || []).join(' '), 5], [m.group, 5],
        [m.neighborhood, 4], [m.city, 4], [(m.siteKeywords || []).join(' · '), 3, true], [m.contactName, 3], [m.tagline, 3],
        [(m.tags || []).join(' '), 2]];
      const boosters = [[m.description, 1]];
      const words = state.q.toLowerCase().replace(/&/g, ' ').split(/\s+/)
        .filter((w) => w && !STOP.has(w));
      if (!words.length) return 0;
      // whole = only a whole-word hit counts. Related words use it, so "camp"
      // (for youth) cannot find a city council "campaign".
      const scoreIn = (w, wb, list, whole = false) => {
        let best = 0;
        for (const [val, wt, wholeOnly] of list) {
          if (!val) continue;
          const lv = String(val).toLowerCase();
          if (wb.test(lv)) best = Math.max(best, wt * 2);
          else if (!whole && !wholeOnly && lv.includes(w)) best = Math.max(best, wt);
        }
        return best;
      };
      let total = 0;
      const subject = words.some((w) => !SOFT.has(w));
      for (const w of words) {
        // The word as typed, its trade twin (see tradeForms) and its singular.
        const forms = [w, ...tradeForms(w), ...singularForms(w)];
        const rel = String(RELATED[w] || RELATED[singularForms(w)[0]] || '').split(' ').filter((r) => r && !forms.includes(r));
        let best = 0;
        let boost = 0;
        const tryForm = (f, share) => {
          const wb = new RegExp('\\b' + f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
          best = Math.max(best, Math.round(scoreIn(f, wb, fields, share < 1) * share));
          boost = Math.max(boost, Math.round(scoreIn(f, wb, boosters, share < 1) * share));
        };
        for (const f of forms) tryForm(f, 1);
        for (const f of rel) tryForm(f, 0.6);
        if (best === 0) {
          if (subject && SOFT.has(w)) continue;   // a generic word cannot rule a listing out
          return -1;                              // a query word hit no curated field → not a result
        }
        total += best + boost;       // description only sweetens ranking
      }
      return total;
    }

    function render() {
      buildFacets();
      buildTopCats();
      buildCircles();
      const place = localStorage.getItem('wvwccc_place');
      let scored = members.map((m) => [m, scoreOf(m)]).filter(([, s]) => s >= 0);
      if (state.q) {
        scored.sort((a, b) => b[1] - a[1]);                                  // best matches first
      } else if (place) {
        scored.sort((a, b) => (b[0].neighborhood === place) - (a[0].neighborhood === place));
      }
      const list = scored.map(([m]) => m);
      grid.innerHTML = list.map((m) => memberTile(m, 1)).join('');
      document.getElementById('resultCount').textContent =
        `${list.length} ${list.length === 1 ? tr('member') : tr('members')}` +
        (state.category ? ` · ${state.category}` : '') +
        (state.hood ? ` · ${state.hood}` : '') +
        (state.circle ? ` · ${state.circle}` : '');
      const empty = document.getElementById('emptyState');
      empty.hidden = list.length > 0;
      /* Search words and a filter together can find nobody while each alone
         finds plenty (Diana, Dec 28 2026: Nonprofit & Community has 55, but
         she pressed it with "youth organizations" still in the box and got
         none). Say which two are clashing and offer each on its own. */
      let hint = document.getElementById('emptyHint');
      if (!hint) { hint = document.createElement('div'); hint.id = 'emptyHint'; hint.style.marginTop = '8px'; empty.appendChild(hint); }
      const filterName = state.category || state.hood || state.circle;
      if (!list.length && state.q && filterName) {
        const inFilter = members.filter((m) => {
          if (state.category && !catMatch(m, state.category)) return false;
          if (state.hood && m.neighborhood !== state.hood) return false;
          if (state.circle && !(circlesOf.get(m.id) || new Set()).has(state.circle)) return false;
          return true;
        }).length;
        const qOnly = (() => { const keep = { ...state }; state.category = ''; state.hood = ''; state.circle = '';
          const n = members.filter((m) => scoreOf(m) >= 0).length; Object.assign(state, keep); return n; })();
        hint.innerHTML = `${esc(tr('Nothing in'))} <strong>${esc(filterName)}</strong> ${esc(tr('matches'))} “${esc(state.q)}”.<br>`
          + `<button type="button" data-hint="filter" style="color:var(--green);font-weight:600;text-decoration:underline">${esc(tr('Show all'))} ${inFilter} ${esc(tr('in'))} ${esc(filterName)}</button>`
          + (qOnly ? ` · <button type="button" data-hint="words" style="color:var(--green);font-weight:600;text-decoration:underline">${esc(tr('Search all members for'))} “${esc(state.q)}” (${qOnly})</button>` : '');
        hint.querySelector('[data-hint="filter"]').addEventListener('click', () => { state.q = ''; input.value = ''; render(); });
        hint.querySelector('[data-hint="words"]')?.addEventListener('click', () => { state.category = ''; state.hood = ''; state.circle = ''; render(); });
        hint.hidden = false;
      } else { hint.hidden = true; hint.innerHTML = ''; }
    }

    const form = document.getElementById('dirSearch');
    const input = document.getElementById('dirQuery');
    input.value = state.q;
    form.addEventListener('submit', (e) => { e.preventDefault(); state.q = input.value.trim(); render(); });
    input.addEventListener('input', () => { state.q = input.value.trim(); render(); });
    const reset = () => { state.q = ''; state.category = ''; state.hood = ''; state.circle = ''; input.value = ''; render(); };
    const clear = document.getElementById('clearFilters');
    if (clear) clear.addEventListener('click', reset);
    const clearAll = document.getElementById('clearAll');
    if (clearAll) clearAll.addEventListener('click', () => { state.category = ''; state.hood = ''; state.circle = ''; render(); });

    render();
  }

  // ── Member profile page ─────────────────────────────────
  async function initProfile() {
    // Resolve by ?id= (legacy) OR the slug in a pretty URL (/members/<slug>, /m/<slug>).
    let key = new URLSearchParams(location.search).get('id');
    if (!key) {
      const seg = location.pathname.split('/').filter(Boolean).pop() || '';
      if (seg && !/\.html?$/.test(seg)) key = decodeURIComponent(seg);
    }
    const el = document.getElementById('profile');
    if (!el) return;
    let m = null;
    try {
      const dir = await getJSON(ChamberAPI.url('/api/members'));
      m = (dir.members || []).find((x) => x.id === key || x.slug === key);
    } catch (e) { console.error(e); }
    if (!m) {
      el.innerHTML = '<p class="notice">That member could not be found. <a href="directory.html">Back to the directory</a>.</p>';
      return;
    }
    document.title = `${m.name} — WVWCCC Member`;
    const tier = (m.tier || 'member').toLowerCase();
    const tierLabel = tier.charAt(0).toUpperCase() + tier.slice(1);
    const phoneDigits = (m.phone || '').replace(/[^\d]/g, '');
    // Shorten long URLs (e.g. instagram.com/longhandle/) for the narrow card.
    const webLabel = (u) => { const s = String(u).replace(/^https?:\/\//i, '').replace(/\/$/, ''); return s.length > 28 ? s.slice(0, 27) + '…' : s; };
    const SOCIAL = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', linkedinPersonal: 'LinkedIn (personal)', x: 'X', youtube: 'YouTube', tiktok: 'TikTok', nextdoor: 'Nextdoor' };
    const social = m.social && typeof m.social === 'object'
      ? Object.entries(SOCIAL).filter(([k]) => safeHref(m.social[k])).map(([k, label]) =>
          `<a class="chip" href="${esc(safeHref(m.social[k]))}" target="_blank" rel="noopener">${label}</a>`).join('') : '';
    const reviews = m.reviewLinks && typeof m.reviewLinks === 'object'
      ? ['google', 'yelp'].filter((k) => safeHref(m.reviewLinks[k])).map((k) =>
          `<a class="chip" href="${esc(safeHref(m.reviewLinks[k]))}" target="_blank" rel="noopener">★ ${k === 'google' ? 'Google' : 'Yelp'} reviews</a>`).join('') : '';
    const ctas = Array.isArray(m.ctaLinks) ? m.ctaLinks.filter((c) => safeHref(c.url)).map((c) =>
      `<a class="btn btn--gold btn--sm" href="${esc(safeHref(c.url))}" target="_blank" rel="noopener">${esc(c.label)}</a>`).join('') : '';
    const photos = Array.isArray(m.photos) && m.photos.length
      ? `<div class="grid grid-3 mt-5">${m.photos.map((p) => `<img src="${esc(p)}" alt="" loading="lazy" style="border-radius:var(--r-md);aspect-ratio:4/3;object-fit:cover;width:100%">`).join('')}</div>` : '';
    const facts = [
      m.occupation && ['Occupation', m.occupation],
      m.typeOfBusiness && ['Type of business', m.typeOfBusiness],
      m.yearEstablished && ['Established', m.yearEstablished],
      // Two listings for the same company are told apart by this (Felicia,
      // Sep 18 2026), so it belongs on the profile as well as the card.
      memberSince(m.joinDate) && ['Chamber member since', memberSince(m.joinDate)],
      m.employees && ['Employees', m.employees],
      m.hours && ['Hours', m.hours],
    ].filter(Boolean).map(([k, v]) => `<li><span class="member-tile__meta">${esc(k)}</span><br>${esc(v)}</li>`).join('');
    const primaryImg = cardImage(m);
    const seal = primaryImg
      ? `<img src="${esc(primaryImg)}" alt="${esc(m.name)}" style="width:120px;height:120px;border-radius:var(--r-lg);${imgFit(primaryImg, m)};margin:0 auto var(--s-4);box-shadow:var(--sh-sm)">`
      : `<div class="member-tile__seal" style="width:100px;height:100px;font-size:2.8rem;margin:0 auto var(--s-4)">${esc(m.seal || m.name[0])}</div>`;
    const fullAddr = [m.address, m.city, m.state].filter(Boolean).join(', ');
    const contactRows = [
      m.phone && `<li>📞 <a href="tel:${phoneDigits}">${esc(m.phone)}</a></li>`,
      safeHref(m.website) && `<li>🌐 <a href="${esc(safeHref(m.website))}" target="_blank" rel="noopener" title="${esc(m.website)}">${esc(webLabel(m.website))}</a></li>`,
      m.address && `<li>📍 <a href="${esc(mapUrl(m))}" target="_blank" rel="noopener" title="Open in maps">${esc(fullAddr)}</a></li>`,
    ].filter(Boolean).join('');
    // Member video (YouTube/Vimeo URL → responsive embed; else native <video>).
    const video = m.video ? videoEmbed(m.video) : '';

    const teamArr = Array.isArray(m.team) ? m.team.filter((t) => t && t.name) : [];
    const personCard = (t, primary) => {
      const sz = primary ? 96 : 64;
      const ph = t.photo
        ? `<img src="${esc(t.photo)}" alt="${esc(t.name)}" loading="lazy" style="width:${sz}px;height:${sz}px;border-radius:50%;object-fit:cover;flex:none">`
        : `<div class="member-tile__seal" style="width:${sz}px;height:${sz}px;flex:none">${esc((t.name || '?')[0])}</div>`;
      return `<div style="display:flex;gap:var(--s-4);align-items:flex-start">
        ${ph}
        <div><strong>${esc(t.name)}</strong>${t.title ? `<div class="member-tile__meta">${esc(t.title)}</div>` : ''}
        ${t.bio ? `<p${primary ? '' : ' class="member-tile__meta"'} style="margin:6px 0 0">${esc(t.bio)}</p>` : ''}</div>
      </div>`;
    };
    const teamHtml = teamArr.length ? `
      <div class="meet-team mt-6">
        <h3>Meet the team</h3>
        ${personCard(teamArr[0], true)}
        ${teamArr.length > 1 ? `<div class="grid grid-2 mt-4">${teamArr.slice(1).map((t) => personCard(t, false)).join('')}</div>` : ''}
      </div>` : '';
    const richSection = (title, text) => (text && String(text).trim())
      ? `<div class="mt-5"><h3>${esc(title)}</h3><p style="white-space:pre-wrap;line-height:1.7">${esc(text)}</p></div>` : '';

    el.innerHTML = `
      <div class="grid" style="grid-template-columns:300px 1fr;gap:var(--s-7);align-items:start">
        <aside class="card" style="text-align:center;position:sticky;top:100px">
          ${seal}
          <span class="badge badge--${tier}">${esc(tierLabel === 'Member' ? 'Member' : tierLabel + ' Member')}</span>
          ${m.leaderStatus ? `<div class="mt-3"><span class="badge badge--leader badge--dot">${esc(m.leaderStatus)}</span></div>` : ''}
          <ul style="list-style:none;margin-top:var(--s-4);display:flex;flex-direction:column;gap:10px;text-align:left;overflow-wrap:anywhere;word-break:break-word">${contactRows}</ul>
          ${ctas ? `<div class="btn-row mt-4" style="justify-content:center">${ctas}</div>` : ''}
          <!-- Member-to-member message (Felicia, Aug 27 2026): the directory
               hides emails on purpose, so the website relays the message —
               see /api/members/:id/message. -->
          <div class="mt-4">
            <button class="btn btn--forest btn--sm" id="msgMemberBtn" type="button" style="width:100%">✉️ Message this member</button>
            <form id="msgMemberForm" hidden style="margin-top:10px;text-align:left">
              <textarea name="message" rows="4" required maxlength="4000" placeholder="Your message…" style="width:100%;font:inherit;padding:10px;border:1.5px solid var(--gold-soft,#e6dcbf);border-radius:10px"></textarea>
              <input name="phone" type="tel" maxlength="40" placeholder="Your phone (optional)" style="width:100%;margin-top:8px;font:inherit;padding:8px 10px;border:1.5px solid var(--line,#e4dcc8);border-radius:10px">
              <button class="btn btn--gold btn--sm" type="submit" style="width:100%;margin-top:8px">Send</button>
              <p class="member-tile__meta" style="margin-top:6px">Delivered by the Chamber website to the member's email on file — their address stays private, and replies come straight back to you.</p>
            </form>
            <p class="member-tile__meta" id="msgMemberNote" hidden style="margin-top:8px"></p>
          </div>
          ${(social || reviews) ? `<div class="chips mt-4" style="justify-content:center">${social}${reviews}</div>` : ''}
        </aside>
        <div>
          <span class="kicker">${esc(m.category || '')}${m.neighborhood ? ' · ' + esc(m.neighborhood) : ''}</span>
          <h1>${esc(m.name)}</h1>
          <p class="lead">${esc(m.tagline || '')}</p>
          ${m.description ? `<p>${esc(m.description)}</p>` : ''}
          ${richSection('Services', m.services)}
          ${richSection('Accomplishments', m.accomplishments)}
          ${richSection('Associations', m.associations)}
          ${facts ? `<ul class="grid grid-3 mt-5" style="list-style:none;gap:var(--s-4)">${facts}</ul>` : ''}
          ${teamHtml}
          ${video}
          ${photos}
          <div id="memberOffers" class="mt-6"></div>
          <div class="btn-row mt-6">
            <a class="btn btn--forest" href="directory.html">← Back to directory</a>
            ${m.website ? `<a class="btn btn--ghost" href="${esc(m.website)}" target="_blank" rel="noopener">Visit website ↗</a>` : ''}
            <button class="btn btn--ghost" id="copyShareLink" type="button">🔗 Copy link</button>
          </div>
        </div>
      </div>`;

    // ✉️ Message this member — reveal the form, send through the website.
    const msgBtn = document.getElementById('msgMemberBtn');
    const msgForm = document.getElementById('msgMemberForm');
    const msgNote = document.getElementById('msgMemberNote');
    const msgSay = (s, keepForm) => { msgNote.hidden = false; msgNote.textContent = s; if (!keepForm) msgForm.hidden = true; };
    if (msgBtn) msgBtn.addEventListener('click', () => { msgForm.hidden = !msgForm.hidden; msgNote.hidden = true; });
    if (msgForm) msgForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(msgForm);
      const sb = msgForm.querySelector('button[type="submit"]');
      sb.disabled = true; sb.textContent = 'Sending…';
      try {
        const r = await fetch(ChamberAPI.url('/api/members/' + encodeURIComponent(m.id) + '/message'), {
          method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: fd.get('message'), phone: fd.get('phone') }),
        });
        const body = await r.json().catch(() => ({}));
        if (r.status === 401 || r.status === 403) {
          msgSay('Please sign in to message a member — it takes a second.', true);
          msgNote.innerHTML = 'Please <a href="/auth/login.html">sign in</a> to message a member — your Chamber login works here.';
        } else if (r.status === 409 && body.error === 'no-email') {
          msgSay(`${m.name} doesn't receive messages through the site yet — please call the Chamber office at (818) 347-4737 and they'll connect you.`);
          msgBtn.hidden = true;
        } else if (!r.ok) {
          msgSay(body.error || 'The message could not be sent — please try again.', true);
        } else {
          msgSay(`✓ Sent — ${m.name} will get your message by email, and their reply comes straight to your inbox.`);
          msgBtn.hidden = true;
        }
      } catch (err) {
        msgSay('The message could not be sent — please try again.', true);
      }
      sb.disabled = false; sb.textContent = 'Send';
    });

    // Shareable short URL: chamberdomain/m/<slug>
    const shareBtn = document.getElementById('copyShareLink');
    if (shareBtn) shareBtn.addEventListener('click', () => {
      const url = location.origin + '/m/' + (m.slug || m.id);
      const done = () => { shareBtn.textContent = '✓ Link copied'; setTimeout(() => { shareBtn.textContent = '🔗 Copy link'; }, 1800); };
      if (navigator.clipboard) navigator.clipboard.writeText(url).then(done).catch(() => prompt('Copy this link:', url));
      else prompt('Copy this link:', url);
    });

    // this member's active offers
    try {
      const offers = (await getJSON(ChamberAPI.url('/api/posts?type=discount'))).posts.filter((p) => p.memberId === m.id);
      if (offers.length) document.getElementById('memberOffers').innerHTML =
        `<h3>Member offers</h3><div class="grid grid-2 mt-3">${offers.map(offerCard).join('')}</div>`;
    } catch (e) {}
  }

  // ── Events page (list + month grid) ─────────────────────
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  async function initEvents() {
    const listEl = document.getElementById('eventsList');
    const gridEl = document.getElementById('eventsGrid');
    if (!listEl) return;

    /* The sentence under the heading, if the office has changed it from the
       one written into the page. Its own failure is silent on purpose: the
       markup already holds readable words, so a slow or failed call leaves the
       page looking exactly as it did. */
    const introEl = document.querySelector('[data-events-intro]');
    if (introEl) {
      getJSON(ChamberAPI.url('/api/events-intro'))
        .then((r) => { const t = String((r && r.intro) || '').trim(); if (t) introEl.textContent = t; })
        .catch(() => {});
    }
    let events = [];
    const pickSort = (data) => (data.events || []).filter((e) => e.confirmed && e.date)
      .sort((a, b) => a.date.localeCompare(b.date));
    try {
      events = pickSort(await getJSON(ChamberAPI.url('/api/events')));
    } catch (e) {
      try { events = pickSort(await getJSON('../data/events.json')); } catch (_) { console.error(e); }
    }

    // ── Filters: category + timeframe ──
    const catEl = document.getElementById('evCat');
    const whenEl = document.getElementById('evWhen');
    const countEl = document.getElementById('evCount');
    if (catEl) {
      const cats = [...new Set(events.map((e) => e.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
      catEl.innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');
    }
    // A multi-day event (End date set in admin) counts as on until its LAST day.
    // Matching on the start date alone dropped Circus Vargas (Oct 23 - Nov 16)
    // off "Upcoming" the morning after it opened (Felicia, Oct 26 2026).
    function inWindow(e, when) {
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const d = new Date(e.date + 'T12:00:00');
      const last = new Date(evLastDay(e) + 'T12:00:00');
      if (when === 'all') return true;
      if (when === 'upcoming') return last >= today;
      if (when === 'month') {
        const mStart = new Date(today.getFullYear(), today.getMonth(), 1);
        const mEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0, 23, 59);
        return d <= mEnd && last >= mStart;
      }
      const days = Number(when);
      if (days) { const end = new Date(today); end.setDate(end.getDate() + days); return last >= today && d <= end; }
      return true;
    }
    // Three views: 'quick' (compact legacy list — DEFAULT, per Chamber feedback),
    // 'details' (the image-rich cards), and 'grid' (the month calendar).
    let view = 'quick';
    function renderList() {
      const cat = catEl ? catEl.value : '';
      const when = whenEl ? whenEl.value : 'upcoming';
      const filtered = events.filter((e) => (!cat || e.category === cat) && inWindow(e, when));
      // The FULL events page is strictly chronological - featured events do NOT
      // float to the top here (Felicia + Diana, Aug 20 2026: "On the full event
      // page they should just be in chronological order", "featured Events is an
      // additional listing ... they remain on the main event page in chronological
      // order"). Featuring only drives the homepage section; the list keeps the
      // Featured badge so the office can still see which ones are picked.
      // A multi-day event already under way is listed under today and sorted
      // there, with its whole run on the row.
      const today = localToday();
      const ordered = filtered.map((e) => asListed(e, today))
        .sort((a, b) => (a.listDate || a.date).localeCompare(b.listDate || b.date));
      if (view === 'grid') {
        listEl.hidden = true; gridEl.hidden = false;
      } else {
        gridEl.hidden = true; listEl.hidden = false;
        const empty = '<p class="notice">No events match these filters — try widening the timeframe or choosing “All categories.”</p>';
        listEl.style.gap = view === 'quick' ? '0' : 'var(--s-4)';
        listEl.innerHTML = ordered.length
          ? (view === 'quick'
              ? ordered.map((e) => eventQuickRow(e, 1)).join('')
              : ordered.map((e) => eventCard(e, 1, { newTab: true })).join(''))
          : empty;
      }
      if (countEl) countEl.textContent = filtered.length + ' event' + (filtered.length !== 1 ? 's' : '');
    }
    renderList();
    if (catEl) catEl.addEventListener('change', renderList);
    if (whenEl) whenEl.addEventListener('change', renderList);

    // Deep link: /events/index.html#<eventId> opens that event's detail directly
    // (this is what the new-tab click and Share links point to). Look in the full
    // list so it opens even if the current filter would hide it.
    function openFromHash() {
      const id = decodeURIComponent((location.hash || '').replace(/^#/, ''));
      if (!id) return;
      const ev = events.find((e) => e.id === id) || _eventReg[id];
      // Old shared links (#event-id) land on the event's full page now.
      if (ev) location.replace('view.html?id=' + encodeURIComponent(id));
    }
    openFromHash();
    window.addEventListener('hashchange', openFromHash);

    // month grid
    function buildGrid(year, month) {
      const first = new Date(year, month, 1);
      const startDay = first.getDay();
      const days = new Date(year, month + 1, 0).getDate();
      const byDay = {};
      // A multi-day event sits in every cell it runs, not just its first day.
      const mFirst = new Date(year, month, 1, 12);
      const mLast = new Date(year, month, days, 12);
      events.forEach((e) => {
        const s = new Date(e.date + 'T12:00:00');
        const l = new Date(evLastDay(e) + 'T12:00:00');
        if (isNaN(s) || isNaN(l)) return;
        const d = new Date(Math.max(s, mFirst));
        const stop = Math.min(l, mLast);
        for (; d <= stop; d.setDate(d.getDate() + 1)) {
          (byDay[d.getDate()] = byDay[d.getDate()] || []).push(e);
        }
      });
      let cells = '';
      for (let i = 0; i < startDay; i++) cells += '<div class="cal-cell cal-cell--empty"></div>';
      for (let d = 1; d <= days; d++) {
        const evs = (byDay[d] || []).map((e) =>
          `<a class="cal-event" href="#${esc(e.id)}" title="${esc(e.title)}">${esc(e.title)}</a>`).join('');
        cells += `<div class="cal-cell"><span class="cal-day">${d}</span>${evs}</div>`;
      }
      gridEl.innerHTML =
        `<div class="cal-head" style="display:flex;align-items:center;gap:12px">
           <button type="button" class="chip" data-cal-step="-1" aria-label="Previous month">‹</button>
           <span>${MONTHS[month]} ${year}</span>
           <button type="button" class="chip" data-cal-step="1" aria-label="Next month">›</button>
         </div>
         <div class="cal-grid">
           ${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((d) => `<div class="cal-dow">${d}</div>`).join('')}
           ${cells}
         </div>`;
    }
    // Default grid month = this month. It used to open on events[0], the OLDEST
    // event on file, so it showed Oct 2025 (or year 26, from a typo'd date)
    // with no way forward. The arrows step a month at a time.
    let gY = new Date().getFullYear(), gM = new Date().getMonth();
    buildGrid(gY, gM);
    gridEl.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-cal-step]'); if (!b) return;
      gM += Number(b.dataset.calStep);
      if (gM < 0) { gM = 11; gY--; } else if (gM > 11) { gM = 0; gY++; }
      buildGrid(gY, gM);
    });

    // view toggle (Quick list · Details · Calendar)
    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        view = btn.dataset.view;
        document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b === btn));
        renderList();
      });
    });

    mountCommunityEventForm();
  }

  /* Community (non-member) event submission — verify the email, then submit.
     Felicia, Jul 29 2026: the chamber wants visibility of other organizations'
     dates; Michael's condition was that every listing is attributable. */
  function mountCommunityEventForm() {
    const form = document.getElementById('communityEventForm');
    if (!form) return;
    // "＋ Add Your Event" at the top of the page (Felicia, Aug 25 2026) —
    // glide to the card and put the cursor in the first field, instead of a
    // hard anchor jump that lands the card flush against the screen edge.
    document.getElementById('addYourEventBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById('communityEventCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => form.querySelector('[name="title"]')?.focus({ preventScroll: true }), 600);
    });
    const step1 = document.getElementById('ceStep1');
    // Anchor to step 1: the captcha is checked by /api/public/event/verify, which
    // fires from the step-1 "Email me a code" button. The default placement (before
    // the submit button) would bury the widget inside the hidden #ceStep2, where it
    // never renders — the visitor could never get a token and step 1 would always
    // fail. Step 2 is gated by the emailed code instead, so it needs no captcha.
    mountTurnstile(form, step1);
    const step2 = document.getElementById('ceStep2');
    const m1 = document.getElementById('ceMsg');
    const m2 = document.getElementById('ceMsg2');
    const say = (el, t, bad) => {
      el.hidden = !t; el.textContent = t || '';
      el.style.borderColor = bad ? 'var(--red)' : 'var(--green)';
      el.style.color = bad ? 'var(--red)' : '';
    };
    const emailEl = form.querySelector('[name="email"]');

    const sendCode = async (btn, msgEl) => {
      const addr = (emailEl.value || '').trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return say(msgEl, 'Enter your email address first.', true);
      const was = btn.textContent; btn.disabled = true; btn.textContent = 'Sending…';
      try {
        const r = await fetch(ChamberAPI.url('/api/public/event/verify'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: addr, 'cf-turnstile-response': ChamberAPI.turnstileToken(form) }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.ok === false) return say(msgEl, d.error || 'Could not send the code.', true);
        step2.hidden = false;
        say(msgEl, `Code sent to ${addr}. Enter it below to finish — it expires in 30 minutes.`);
        form.querySelector('[name="code"]').focus();
      } catch (e) { say(msgEl, 'Could not reach the Chamber right now. Please try again.', true); }
      // The token is single-use and now spent — clear it so "Send a new code"
      // (and any retry after an error) starts from a fresh challenge.
      finally { btn.disabled = false; btn.textContent = was; resetTurnstile(form); }
    };
    document.getElementById('ceSendCode')?.addEventListener('click', (e) => sendCode(e.target, m1));
    document.getElementById('ceResend')?.addEventListener('click', (e) => sendCode(e.target, m2));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const fd = new FormData(form);
      if (!String(fd.get('code') || '').trim()) return say(m2, 'Enter the 6-digit code from your email.', true);
      const btn = form.querySelector('[type="submit"]');
      const was = btn.textContent; btn.disabled = true; btn.textContent = 'Submitting…';
      try {
        const r = await fetch(ChamberAPI.url('/api/public/event'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: fd.get('email'), code: fd.get('code'),
            title: fd.get('title'), organization: fd.get('organization'),
            date: fd.get('date'), time: fd.get('time'),
            venue: fd.get('venue'), address: fd.get('address'),
            summary: fd.get('summary'), website: fd.get('website'),
          }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.ok === false) return say(m2, d.error || 'Could not submit the event.', true);
        form.reset(); step2.hidden = true; say(m1, '');
        say(m2, 'Thank you — your event is with Chamber staff for review and appears on the community calendar once approved.');
        m2.hidden = false;
      } catch (err) { say(m2, 'Could not reach the Chamber right now. Please try again, or call (818) 347-4737.', true); }
      finally { btn.disabled = false; btn.textContent = was; }
    });
  }

  // ── Checkout (AGMS / NMI Collect.js) ────────────────────
  async function initCheckout() {
    const params = new URLSearchParams(location.search);
    const kind = params.get('type') || 'donation';
    /* Chamber or Community Benefit Foundation (Felicia, Sep 9 2026). This is
       for what the payer READS — who they are paying, and whether the gift is
       tax-deductible. Where the money actually settles is decided by the
       server from the event or the donation project, never from this. */
    let fund = String(params.get('fund') || '').toLowerCase() === 'foundation' ? 'foundation' : 'chamber';
    const entityName = () => fund === 'foundation'
      ? 'WVWCCC Community Benefit Foundation' : 'West Valley · Warner Center Chamber of Commerce';
    const summary = document.getElementById('orderSummary');
    const title = document.getElementById('coTitle');
    const amountInput = document.getElementById('amount');
    const amountLabel = document.getElementById('amountLabel');
    // The Pay button always names the exact charge (per the office, Jul 2026 —
    // a "$1 test" on a ticket checkout charged the real $200 ticket price and
    // nothing on screen said so before the tap).
    const payBtnEl = document.getElementById('payBtn');
    // Free (RSVP) mode — a $0 tier means there is nothing to charge, so the card
    // section and amount box come off the screen and the button confirms an RSVP
    // on this same page (Felicia + Diana, Jul 29 2026: an RSVP should look like
    // the ticket screen, naming the event, not a generic "contact us" form).
    let freeMode = false;
    const setFreeMode = (on) => {
      freeMode = !!on;
      const cardBlock = document.getElementById('payCardBlock');
      const amountField = document.getElementById('amountField');
      const secureNote = document.getElementById('paySecureNote');
      const rsvpNote = document.getElementById('rsvpNote');
      if (cardBlock) cardBlock.hidden = freeMode;
      if (amountField) amountField.hidden = freeMode;
      if (secureNote) secureNote.hidden = freeMode;
      if (rsvpNote) rsvpNote.hidden = !freeMode;
      // A hidden required field would block submit with an un-focusable error,
      // and a free RSVP has no card to run AVS against — so billing goes too.
      if (amountInput) amountInput.required = !freeMode;
      const form0 = document.getElementById('payForm');
      // A free RSVP submits through /api/contact, which verifies Turnstile — so
      // this path needs a widget or it fails the captcha outright. Paid orders
      // get the same widget only when the server asks for it (/api/pay-human-check
      // below). mountTurnstile is idempotent, so the two share one widget.
      if (freeMode && form0) mountTurnstile(form0, payBtnEl);
      const billing = document.getElementById('payBillingBlock');
      if (billing) billing.hidden = freeMode;
      ['address1', 'zip'].forEach((n) => {
        const el = form0 && form0.querySelector(`[name="${n}"]`);
        if (el) el.required = !freeMode;
      });
      syncPayBtn();
    };
    const syncPayBtn = () => {
      if (!payBtnEl) return;
      if (freeMode) { payBtnEl.textContent = 'Confirm my RSVP'; return; }
      const a = Number(amountInput && amountInput.value);
      payBtnEl.textContent = a > 0 ? `Pay ${money(a)} securely` : 'Pay securely';
    };
    if (amountInput) amountInput.addEventListener('input', syncPayBtn);

    // Submit a free RSVP through the same inquiry pipeline the office already
    // watches (Inquiries + the RSVP view on the event), then show the same
    // confirmation panel a paid order gets.
    async function submitFreeRsvp() {
      const fd = new FormData(form);
      const attendees = Array.from(document.querySelectorAll('#tixNames [data-att-row]'))
        .map((r) => ({
          name: (r.querySelector('[data-attendee]')?.value || '').trim(),
          email: (r.querySelector('[data-att-email]')?.value || '').trim(),
          phone: (r.querySelector('[data-att-phone]')?.value || '').trim(),
        })).filter((a) => a.name || a.email || a.phone);
      const payload = {
        kind: 'rsvp',
        reason: 'RSVP',
        firstName: fd.get('firstName') || '', lastName: fd.get('lastName') || '',
        email: fd.get('email') || '', phone: fd.get('phone') || '', company: fd.get('company') || '',
        event: extra.eventTitle ? `${extra.eventTitle} [${params.get('event') || ''}]` : (params.get('event') || ''),
        // The same details as structured fields (Felicia, Aug 18 2026). The
        // office's notification is built from these, so it can read like the
        // old site's RSVP confirmation instead of a wall of text with the raw
        // event id in it. `message` stays as-is for Admin -> Inquiries.
        eventTitle: extra.eventTitle || '',
        ticketType: extra.ticketType || '',
        quantity: Number(extra.quantity) || 1,
        attendees,
        // Carried from a group page so the group's leaders get notified too.
        ...(params.get('group') ? { group: params.get('group') } : {}),
        message: [
          label,
          extra.ticketType ? `Registration type: ${extra.ticketType}` : '',
          extra.quantity ? `Attending: ${extra.quantity}` : '',
          attendees.length ? 'Attendees:\n' + attendees.map((a, i) => `  ${i + 1}. ${a.name} · ${a.email} · ${a.phone}`).join('\n') : '',
        ].filter(Boolean).join('\n'),
      };
      payload['cf-turnstile-response'] = ChamberAPI.turnstileToken(form);
      const r = await fetch(ChamberAPI.url('/api/contact'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const data = await r.json().catch(() => ({}));
      resetTurnstile(form); // single-use token — spent whether or not this succeeded
      if (!r.ok || data.ok === false) throw new Error(data.error || 'Could not record your RSVP.');
      form.hidden = true;
      const ok = document.getElementById('paySuccess');
      if (ok) {
        ok.hidden = false;
        const h = ok.querySelector('h3'); if (h) h.textContent = 'You’re on the list — thank you!';
        const p = ok.querySelector('p');
        if (p) p.innerHTML = `We’ve got your RSVP for <strong>${esc(extra.eventTitle || 'the event')}</strong>. `
          + 'A confirmation is on its way to your email. See you there!';
        /* Add-to-calendar right here (Michael, Sep 8 2026: "Right now they need
           to go back and then to the event page to add to the calendar"). The
           moment someone has said they are coming is the moment they will put
           it in their diary — sending them back two pages loses most of them.
           The event is fetched because this page only carries its id and title.
           Anything that fails here leaves the thank-you exactly as it was. */
        const evId = params.get('event') || '';
        if (evId) {
          (async () => {
            try {
              const full = await getJSON(ChamberAPI.url('/api/events/' + encodeURIComponent(evId)));
              const menu = calendarMenu(full);
              if (!menu) return;
              const box = document.createElement('div');
              box.style.cssText = 'margin-top:14px;padding-top:12px;border-top:1px solid var(--line,#e4dcc8)';
              box.innerHTML = menu;
              p.insertAdjacentElement('afterend', box);
            } catch (e) { /* no calendar row rather than a broken thank-you */ }
          })();
        }
      }
      // A free RSVP is still a conversion — filling the room is the point of the
      // event page, so it should show up next to paid tickets in GA4.
      if (window.wvTrack) window.wvTrack('generate_lead', {
        currency: 'USD',
        value: 0,
        lead_type: 'event_rsvp',
        event_title: extra.eventTitle || '',
        ticket_type: extra.ticketType || '',
        quantity: Number(extra.quantity) || 1,
      });
    }

    // Build the order context. A `sku` param (from join.html / donate.html) is
    // resolved against the /api/skus catalog so prices have one source of truth.
    let label = 'Payment', sku = kind, presetAmount = params.get('amount') || '';
    // Receipt context (event title, ticket type/qty) — sent with /api/pay so the
    // emailed receipt can match the legacy ChamberWare format.
    const extra = {};
    const skuParam = params.get('sku') || '';
    let catalog = null;
    if (skuParam || kind === 'membership' || kind === 'donation') {
      try { catalog = await getJSON(ChamberAPI.url('/api/skus')); }
      catch (e) { try { catalog = await getJSON('data/skus.json'); } catch (e2) {} }
    }
    const findSku = (list, id) => (catalog && (catalog[list] || []).find((x) => x.sku === id)) || null;

    if (kind === 'ticket') {
      const id = params.get('event'); sku = `ticket:${id}`;
      title.textContent = 'Event tickets';
      let ev = null;
      // Admin-managed events (incl. ticket types set in Admin → Events) live in the
      // API store; the static seed file is only a fallback.
      try { ev = ((await getJSON(ChamberAPI.url('/api/events'))).events || []).find((e) => e.id === id); } catch (e) {}
      if (!ev) { try { ev = (await getJSON('data/events.json')).events.find((e) => e.id === id); } catch (e) {} }
      label = ev ? `Tickets — ${ev.title}` : 'Event tickets';
      // A Foundation event's ticket money belongs to the 501(c)(3) — the
      // office sets that per event in Admin → Events → "Money goes to".
      if (ev && ev.fund === 'foundation') fund = 'foundation';
      const evMeta = ev
        ? `<strong>${esc(ev.title)}</strong><br><span class="member-tile__meta">${esc(ev.month || '')} ${esc(ev.day || '')} · ${esc(ev.venue || ev.neighborhood || '')}</span>`
        : '<strong>Event tickets</strong>';
      // Secret link-key prices (e.g. board-member gala tickets) only appear
      // when the shared link carries ?key=<their key>.
      const linkKey = String(params.get('key') || '').trim().toLowerCase();
      // FREE tiers belong here too (Felicia, Jul 29 2026). The old filter
      // required a price above zero, so a "Member — Free with pre-registration"
      // row silently disappeared: an event whose only rows were a free member
      // tier and a guest tier with the price left blank fell through to the
      // "enter the amount shown" box, which is what she saw instead of $15.
      // Any named, available row now shows — free ones read "Free".
      const types = (ev && Array.isArray(ev.ticketTypes) ? ev.ticketTypes : [])
        .filter((t) => t.available !== false && t.name)
        .filter((t) => !t.linkKey || t.linkKey === linkKey);
      // Sold out (per the office, Jul 24 2026): the whole event is flagged, or
      // every listed price is individually sold out — close the checkout.
      if ((ev && ev.soldOut) || (types.length && types.every((t) => t.soldOut))) {
        title.textContent = 'Sold out';
        summary.innerHTML = `${evMeta}<p class="notice mt-3"><strong>This event is sold out</strong> — ticket sales are closed. Questions? Call the Chamber office at (818) 347-4737 or email <a href="mailto:felicia@woodlandhillscc.net">felicia@woodlandhillscc.net</a>.</p>`;
        const payForm = document.getElementById('payForm');
        ['payBtn', 'amountField', 'payError', 'sandboxNotice'].forEach((i2) => { const el2 = document.getElementById(i2); if (el2) el2.style.display = 'none'; });
        const left = document.getElementById('payDetails') || (payForm && payForm.querySelector('div')); if (left) left.style.display = 'none';
        return;
      }
      // Effective price: use the early-bird price until its cutoff, then the standard price.
      const nowT = Date.now();
      const priceOf = (t) => (t.earlyPrice != null && t.earlyUntil && nowT < Date.parse(t.earlyUntil)) ? Number(t.earlyPrice) : Number(t.price);
      // Group options into <optgroup>s (Tickets / Sponsorships / Program Ads / …) when a group is set.
      const optionsHtml = (() => {
        const groups = [];
        types.forEach((t, i) => {
          const g = t.group || '';
          let bucket = groups.find((x) => x.g === g);
          if (!bucket) { bucket = { g, items: [] }; groups.push(bucket); }
          // Free tiers read "Free" — and when the name already spells out the
          // terms ("Member — free with pre-registration") the dropdown shows
          // exactly that wording, which is what Diana asked for.
          const p = priceOf(t);
          const priceTxt = t.soldOut ? 'SOLD OUT' : (p > 0 ? money(p) : 'Free');
          const spellsItOut = p <= 0 && /free/i.test(t.name);
          bucket.items.push(`<option value="${i}"${t.soldOut ? ' disabled' : ''}>${esc(t.name)}${spellsItOut && !t.soldOut ? '' : ' — ' + priceTxt}</option>`);
        });
        if (groups.length === 1 && groups[0].g === '') return groups[0].items.join('');
        // The admin stores audience as 'member' / 'guest' — show it the way a
        // visitor reads it, not the raw value.
        const groupLabel = (g) => ({ member: 'Members', guest: 'Guests' }[String(g).toLowerCase()] || g);
        return groups.map((b) => b.g ? `<optgroup label="${esc(groupLabel(b.g))}">${b.items.join('')}</optgroup>` : b.items.join('')).join('');
      })();
      if (types.length) {
        // Ticket picker: type dropdown + quantity → total auto-fills (amounts are
        // staff-entered in Admin → Events, so buyers never guess the price).
        summary.innerHTML = `${evMeta}
          <div class="field mt-4" style="margin-bottom:var(--s-3)"><label for="tixType">Ticket / item</label>
            <select id="tixType" style="width:100%;padding:10px 12px;border:1.5px solid var(--line);border-radius:var(--r-md);font:inherit;background:var(--paper)">
              ${optionsHtml}
            </select></div>
          <div class="field" style="margin-bottom:var(--s-2)"><label for="tixQty">Quantity</label>
            <select id="tixQty" style="width:100%;padding:10px 12px;border:1.5px solid var(--line);border-radius:var(--r-md);font:inherit;background:var(--paper)"></select></div>
          <div id="tixNames"></div>
          <div class="field" id="tixInvitedWrap" hidden style="margin-bottom:var(--s-2)"><label for="tixInvited">Invited by <span class="member-tile__meta">(which board member invited you?)</span></label>
            <input id="tixInvited" placeholder="Board member's name" /></div>
          <p class="notice" id="tixOther" hidden style="margin:0 0 var(--s-2)"></p>
          <p class="member-tile__meta" id="tixCalc" style="text-align:right"></p>`;
        amountLabel.textContent = 'Total (USD)';
        amountInput.readOnly = true;
        amountInput.style.background = 'var(--cream-deep, #f3ecda)';
        const typeSel = document.getElementById('tixType');
        const qtySel = document.getElementById('tixQty');
        const calc = document.getElementById('tixCalc');
        const buildQty = () => {
          const t = types[Number(typeSel.value)] || types[0];
          const max = Math.max(1, Math.min(10, t.qty || 10));
          const cur = Math.min(Number(qtySel.value) || 1, max);
          qtySel.innerHTML = Array.from({ length: max }, (_, i) => `<option${i + 1 === cur ? ' selected' : ''}>${i + 1}</option>`).join('');
        };
        const namesDiv = document.getElementById('tixNames');
        // Name + email + phone REQUIRED for every attendee (per the office,
        // Jul 14 2026 — the buyer often isn't attendee 1, and the office needs
        // to reach each guest). Values survive qty changes.
        const buildNames = (qty) => {
          const prev = Array.from(namesDiv.querySelectorAll('[data-att-row]')).map((r) => ({
            name: r.querySelector('[data-attendee]')?.value || '',
            email: r.querySelector('[data-att-email]')?.value || '',
            phone: r.querySelector('[data-att-phone]')?.value || '',
          }));
          namesDiv.innerHTML = Array.from({ length: qty }, (_, i) => `
            <div data-att-row style="margin-bottom:var(--s-2)">
              <div class="field" style="margin:0 0 6px"><label>Attendee ${i + 1} name *</label>
                <input data-attendee required value="${esc(prev[i]?.name || '')}" placeholder="${i === 0 ? 'Who is this ticket for?' : 'Guest name'}" /></div>
              <div class="grid grid-2" style="gap:var(--s-2)">
                <div class="field" style="margin:0"><label>Their email *</label>
                  <input data-att-email type="email" required value="${esc(prev[i]?.email || '')}" placeholder="guest@email.com" /></div>
                <div class="field" style="margin:0"><label>Their phone *</label>
                  <input data-att-phone type="tel" required value="${esc(prev[i]?.phone || '')}" placeholder="(818) 555-0100" /></div>
              </div>
            </div>`).join('');
        };
        const update = () => {
          buildQty();
          const t = types[Number(typeSel.value)] || types[0];
          const qty = Number(qtySel.value) || 1;
          buildNames(qty);
          // Link-key tickets (e.g. the board-member gala price) capture who
          // invited the buyer, so the office can see who sold what (Diana, Jul 14).
          const invWrap = document.getElementById('tixInvitedWrap');
          if (invWrap) invWrap.hidden = !t.linkKey;
          const unit = priceOf(t);
          const total = unit * qty;
          amountInput.value = total.toFixed(2);
          calc.textContent = unit > 0
            ? `${qty} × ${t.name} @ ${money(unit)} = ${money(total)}`
            : `${qty} × ${t.name} — no charge`;
          label = unit > 0
            ? `Tickets — ${ev.title} · ${qty} × ${t.name} @ ${money(unit)}`
            : `RSVP — ${ev.title} · ${qty} × ${t.name}`;
          sku = `ticket:${id}:${t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`;
          extra.eventTitle = ev.title; extra.ticketType = t.name; extra.quantity = qty;
          // A free tier is an RSVP, not a sale — hide the card fields entirely so
          // a member choosing "Member — free with pre-registration" completes on
          // this same screen (with the event named at the top) instead of being
          // sent to a generic "contact the chamber" form (Felicia + Diana, Jul 29).
          setFreeMode(total <= 0);
          // Mixers are mixed: members free, guests $15. Whichever row they are
          // on, point at the other kind by name, so nobody registers free by
          // accident or hunts for the paid option (Felicia, Jul 30 2026).
          const other = document.getElementById('tixOther');
          if (other) {
            const alt = unit > 0
              ? types.find((x) => !x.soldOut && priceOf(x) <= 0)
              : types.find((x) => !x.soldOut && priceOf(x) > 0);
            other.hidden = !alt;
            if (alt) {
              other.innerHTML = unit > 0
                ? `Chamber member? <strong>${esc(alt.name)}</strong> is free — switch to it above.`
                : `Not a member? Choose <strong>${esc(alt.name)}</strong> above — that one is ${money(priceOf(alt))}.`;
            }
          }
          syncPayBtn();
        };
        typeSel.addEventListener('change', update);
        qtySel.addEventListener('change', update);
        // Which row to open on. `&tier=paid` comes from the Purchase / Get
        // tickets button, `&tier=free` from RSVP (Felicia, Jul 30 2026 — both
        // buttons used to land on row 1, the free member tier, so Purchase
        // looked "literally just a place to RSVP"). Also accepts an audience
        // ('member' / 'guest') or a row number, for links the office writes by
        // hand into an event description.
        const want = String(params.get('tier') || '').trim().toLowerCase();
        const buyable = (t) => !t.soldOut;
        const wanted = (() => {
          if (!want) return -1;
          if (want === 'paid') return types.findIndex((t) => buyable(t) && priceOf(t) > 0);
          if (want === 'free') return types.findIndex((t) => buyable(t) && priceOf(t) <= 0);
          if (/^\d+$/.test(want)) return types[Number(want)] ? Number(want) : -1;
          return types.findIndex((t) => buyable(t)
            && (String(t.group || '').toLowerCase() === want || String(t.name || '').toLowerCase() === want));
        })();
        // The browser preselects the first <option> even when it's disabled —
        // fall back to the first price that is actually buyable (not sold out).
        const firstBuyable = types.findIndex(buyable);
        const startAt = wanted >= 0 ? wanted : firstBuyable;
        if (startAt > 0) typeSel.value = String(startAt);
        update();
        // Free-only events read as a registration, not a sale.
        if (types.every((t) => priceOf(t) <= 0)) title.textContent = 'Event registration';
      } else if (String(params.get('tier') || '').trim().toLowerCase() === 'free') {
        // No registration tiers, but they arrived on the RSVP button — so this
        // is an event the office set to take RSVPs and simply never priced.
        // Register them properly rather than sending them to the office
        // (Felicia, Sep 1 2026 — RSVPs on the Education Committee meeting were
        // going nowhere). Same free path a $0 tier uses: it lands in Admin →
        // Inquiries and on the event's RSVP list.
        title.textContent = 'Event registration';
        summary.innerHTML = `${evMeta}<p class="member-tile__meta mt-3">Let us know you are coming — there is nothing to pay.</p>`;
        extra.eventTitle = ev ? ev.title : '';
        extra.quantity = 1;
        label = ev ? `RSVP — ${ev.title}` : 'RSVP';
        sku = `ticket:${params.get('event') || ''}`;
        setFreeMode(true);
      } else {
        // No registration tiers configured on this event yet. Rather than an
        // open amount box (Felicia, Jul 29 — "it doesn't say $15, it has all
        // other numbers"), send them to the office and say why.
        summary.innerHTML = `${evMeta}<p class="notice mt-3">Registration for this event isn't set up online yet.
          Please call the Chamber office at <strong>(818) 347-4737</strong> or email
          <a href="mailto:felicia@woodlandhillscc.net">felicia@woodlandhillscc.net</a> and we'll take care of it.</p>`;
        ['payBtn', 'amountField', 'payError', 'payCardBlock', 'payBillingBlock', 'paySecureNote'].forEach((i2) => {
          const el2 = document.getElementById(i2); if (el2) el2.style.display = 'none';
        });
        const pf = document.getElementById('payForm');
        const left = document.getElementById('payDetails') || (pf && pf.querySelector('div')); if (left) left.style.display = 'none';
        return;
      }
    } else if (kind === 'membership') {
      // Reached from the Join application (Felicia, Jul 31 2026: "hit submit,
      // it should take them to the payment portal and the amount of their
      // membership should be populated"). The application stashes the contact
      // details in sessionStorage so nobody types their name twice — read once,
      // clear immediately.
      const item = findSku('memberships', skuParam);
      const tier = item ? item.tier : (params.get('tier') || 'membership');
      sku = item ? item.sku : `membership:${tier}`;
      title.textContent = 'Chamber membership';
      label = `Membership — ${item ? item.label : tier}`;
      if (item && item.amount != null && !presetAmount) presetAmount = String(item.amount);
      let fromApp = null;
      try {
        fromApp = JSON.parse(sessionStorage.getItem('wvJoinPrefill') || 'null');
        sessionStorage.removeItem('wvJoinPrefill');
      } catch (e) { /* no stash — a direct visit */ }
      // Website or "No website" on every new membership (Felicia, Oct 2026),
      // so it reaches the receipt the office gets. Added here only, so event
      // tickets and donations never ask for it.
      const pfw = document.getElementById('payForm');
      const phoneEl = pfw && pfw.querySelector('[name="phone"]');
      if (phoneEl && !pfw.querySelector('[name="website"]')) {
        const wrap = document.createElement('div');
        wrap.className = 'field'; wrap.setAttribute('data-website-field', '');
        wrap.innerHTML = '<label for="payWebsite">Business website</label>'
          + '<input id="payWebsite" name="website" type="text" inputmode="url" autocomplete="url" maxlength="200" placeholder="yourbusiness.com" required />'
          + '<label style="display:flex;align-items:center;gap:8px;margin-top:8px;font-weight:400;cursor:pointer"><input type="checkbox" name="noWebsite" value="yes" style="width:auto" /> We don\'t have a website</label>';
        (phoneEl.closest('.grid') || phoneEl.closest('.field')).insertAdjacentElement('afterend', wrap);
      }
      if (fromApp) {
        const pf = document.getElementById('payForm');
        ['firstName', 'lastName', 'email', 'phone', 'company'].forEach((n) => {
          const el = pf && pf.querySelector(`[name="${n}"]`);
          if (el && !el.value && fromApp[n]) el.value = String(fromApp[n]);
        });
        const w = pf && pf.querySelector('[name="website"]');
        if (w && fromApp.website === 'No website') { const nb = pf.querySelector('[name="noWebsite"]'); if (nb) nb.checked = true; }
        else if (w && !w.value && fromApp.website) w.value = String(fromApp.website);
      }
      wireWebsiteField(pfw);
      // With a dues + activation breakdown on the sku (2026 dues sheet), the
      // total is a first-year figure — calling it "Annual dues" would misstate
      // what renews next year, so the line spells out both parts.
      const firstYear = item && item.dues != null && item.activation;
      summary.innerHTML = (fromApp ? '<p class="notice" style="margin:0 0 var(--s-3)"><strong>✓ Application received.</strong> One last step — pay your first-year dues below and you’re in.</p>' : '')
        + (item
          ? `<strong>${esc(item.label)}</strong><br><span class="member-tile__meta">${firstYear
              ? `First year · $${esc(item.amount)} — $${esc(item.dues)} annual dues + a one-time $${esc(item.activation)} activation fee`
              : `Annual dues · $${esc(item.amount)}`}</span>${item.blurb ? `<p class="member-tile__meta mt-2">${esc(item.blurb)}</p>` : ''}<p class="member-tile__meta mt-2">Charged once today for your first year — renewals are arranged by the Chamber office. Questions? Call (818) 347-4737.</p>`
          : `<strong>Annual membership</strong><br><span class="member-tile__meta">${esc(tier)}</span><p class="notice mt-3">Dues are based on your tier — enter the amount the office gave you, or call (818) 347-4737.</p>`);
      amountLabel.textContent = firstYear ? 'First-year total (USD)' : 'Dues amount (USD)';
      // A catalog level has one price — lock the box so a typo can't charge
      // the wrong dues (the server refuses a mismatched amount regardless).
      if (item && item.amount != null) {
        amountInput.readOnly = true;
        amountInput.style.background = 'var(--cream-deep, #f3ecda)';
      }
    } else if (kind === 'payment') {
      // Office-directed payment link: the Chamber emails a URL like
      //   checkout.html?type=payment&for=2026%20Dues%20Renewal&amount=450
      // `for` labels the charge on the receipt; `amount` presets (still editable).
      const what = params.get('for') || 'Chamber payment';
      sku = 'payment:' + what.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
      title.textContent = 'Make a payment';
      label = `Payment: ${what}`;
      // A link the office generated carries lock=1: the amount is fixed, so the
      // payer cannot type $2,000 in place of $200 (Michael, Jul 29 — no more
      // "did you mean to pay that?" follow-up calls).
      const locked = params.get('lock') === '1' && Number(params.get('amount')) > 0;
      summary.innerHTML = `<strong>${esc(what)}</strong><p class="member-tile__meta mt-2">${locked
        ? 'This amount was set by the Chamber office. Pay securely by card below.'
        : 'Pay the Chamber securely by card. If the amount was not filled in for you, enter the amount provided by the Chamber office.'}</p>`;
      amountLabel.textContent = locked ? 'Amount due (USD)' : 'Amount (USD)';
      if (locked) {
        amountInput.readOnly = true;
        amountInput.style.background = 'var(--cream-deep, #f3ecda)';
      }
    } else {
      const item = findSku('donations', skuParam);
      const project = params.get('project') || 'General Fund';
      sku = skuParam ? `donation:${skuParam}` : `donation:${project}`;
      title.textContent = 'Make a donation';
      label = `Donation — ${project}`;
      if (item && item.amount != null && !presetAmount) presetAmount = String(item.amount);
      // Ask the site which project this is: the CBF ones are the 501(c)(3)'s.
      // Until this, the page told EVERY donor their gift was tax-deductible —
      // true of the Foundation's projects, not of the Chamber's own (Grateful
      // Hearts, the Asian Cultural Festival), which are 501(c)(6) income.
      try {
        const dp = await getJSON(ChamberAPI.url('/api/donation-projects'));
        const hit = (dp.projects || []).find((x) => String(x.key).trim().toLowerCase() === project.trim().toLowerCase());
        if (hit) fund = hit.cbf ? 'foundation' : 'chamber';
      } catch (e) { /* keep the ?fund= hint from the page they came from */ }
      summary.innerHTML = `<strong>Donation</strong><br><span class="member-tile__meta">${esc(project)}</span>`
        + `<p class="member-tile__meta mt-2">${fund === 'foundation'
          ? 'Your gift goes to the <strong>WVWCCC Community Benefit Foundation</strong>, a 501(c)(3) — it is tax-deductible, and your receipt says so.'
          : 'Your gift supports this Chamber community program. The Chamber is a 501(c)(6), so a gift to it is not tax-deductible as a charitable contribution.'}</p>`;
      amountLabel.textContent = 'Donation amount (USD)';
    }
    // One line under the order summary naming who is actually being paid —
    // it belongs on the screen before the card, not only on the receipt.
    if (fund === 'foundation' && summary) {
      const who = document.createElement('p');
      who.className = 'member-tile__meta mt-2';
      who.style.cssText = 'border-top:1px solid var(--line,#e3ded1);padding-top:8px';
      who.innerHTML = 'Paid to the <strong>WVWCCC Community Benefit Foundation</strong> (501(c)(3)) — a separate charitable organization from the Chamber.';
      summary.appendChild(who);
    }
    if (presetAmount) amountInput.value = presetAmount;
    syncPayBtn();

    // (Promo-code UI removed Jul 2026 — the Chamber decided against promo codes.)

    const cfg = window.WVWCCC_PAY || {};
    const form = document.getElementById('payForm');
    const errEl = document.getElementById('payError');
    /* One click, one charge (Sep 11 2026). The free-RSVP branch below has
       always disabled this button while it worked; the PAID branch never did,
       so a second click tokenized the card again and posted a second charge.
       On Sep 10 a member double-clicked a $70 ticket 2 seconds apart — the
       gateway happened to decline the duplicate, which is luck, not a design.

       Unlocking is the delicate half: Collect.js will not tokenize an invalid
       card field and then never calls its callback, so a naive lock strands
       the payer on a dead button — worse than the bug. Three ways back out:
       showErr (every error path already calls it), validationCallback (a bad
       field), and a timer that can never leave the button stuck. */
    let payLocked = false;
    let payTimer = null;
    const clearPayTimer = () => { if (payTimer) { clearTimeout(payTimer); payTimer = null; } };
    const unlockPay = () => {
      payLocked = false;
      clearPayTimer();
      if (payBtnEl) payBtnEl.disabled = false;
      syncPayBtn();
    };
    const lockPay = () => {
      payLocked = true;
      if (payBtnEl) { payBtnEl.disabled = true; payBtnEl.textContent = 'Processing…'; }
      payTimer = setTimeout(unlockPay, 25000);
    };
    const showErr = (m) => { errEl.textContent = m; errEl.hidden = false; unlockPay(); };

    // No tokenization key yet → show notice, keep UI but block live submit.
    // A FREE RSVP still goes through: it never touches the card gateway.
    if (!cfg.tokenizationKey) {
      document.getElementById('sandboxNotice').hidden = false;
      form.addEventListener('submit', async (e) => {
        e.preventDefault(); errEl.hidden = true;
        if (!form.reportValidity()) return;
        if (freeMode) {
          try { await submitFreeRsvp(); } catch (err) { showErr(err.message || 'Could not record your RSVP.'); }
          return;
        }
        showErr('Card processing is not enabled yet (AGMS sandbox key pending). Your details look good — add the key to go live.');
      });
      return;
    }

    // Load Collect.js with the tokenization key and wire inline fields.
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = cfg.collectSrc;
      s.setAttribute('data-tokenization-key', cfg.tokenizationKey);
      s.onload = resolve; s.onerror = () => reject(new Error('Collect.js failed to load'));
      document.head.appendChild(s);
    }).catch((e) => showErr(e.message));

    if (!window.CollectJS) return;

    /* The "I am human" box AGMS asked for after the Dec 10 2026 card testing.
       The server says whether it checks (PAY_TURNSTILE on Render) and the box
       appears only then, so the two are one switch. Dec 10-11 they were two:
       the server checked, this page had no box, every payment was refused.
       If the question cannot be answered the page shows no box and the
       server decides, which is the same as before the box existed. */
    let humanCheck = false;
    fetch(ChamberAPI.url('/api/pay-human-check'))
      .then((r) => r.json())
      .then((j) => { if (j && j.required) { humanCheck = true; mountTurnstile(form, payBtnEl); } })
      .catch(() => {});
    const HUMAN_MSG = 'Please tick the "I am human" box above the Pay button. If no box appears, call the Chamber office at (818) 347-4737 to pay by phone.';

    window.CollectJS.configure({
      variant: 'inline',
      // Collect.js refuses to tokenize an invalid field and never fires
      // `callback`, so this is the only signal that the attempt is over.
      validationCallback: (field, valid) => { if (!valid) unlockPay(); },
      fields: {
        ccnumber: { selector: '#ccnumber', placeholder: '•••• •••• •••• ••••' },
        ccexp: { selector: '#ccexp', placeholder: 'MM / YY' },
        cvv: { selector: '#cvv', placeholder: 'CVV' },
      },
      callback: async (resp) => {
        try {
          const fd = new FormData(form);
          const body = {
            kind, sku,
            /* The secret-price key rides along so the SERVER can check it.
               Filtering the dropdown by ?key= only hides the price in the
               browser; the sku is a slug of the tier name ("Ambassador" ->
               "ambassador"), so without this the discounted price was
               purchasable by anyone who guessed it. */
            linkKey: String(params.get('key') || '').trim().toLowerCase(),
            /* Which fund this belongs to. The server re-derives it from the
               event or the donation project and only takes these at face
               value for a custom payment link the office built itself. */
            fund, project: params.get('project') || '',
            paymentToken: resp.token,
            turnstileToken: ChamberAPI.turnstileToken(form),
            amount: amountInput.value,
            firstName: fd.get('firstName'), lastName: fd.get('lastName'), email: fd.get('email'),
            company: fd.get('company'), phone: fd.get('phone'),
            // Only membership checkout has these (see the website field above).
            website: fd.get('noWebsite') ? 'No website' : (fd.get('website') || ''),
            noWebsite: fd.get('noWebsite') ? 'yes' : '',
            // AVS: the gateway requires billing street + ZIP with every charge.
            address1: fd.get('address1'), city: fd.get('city'), state: fd.get('state'), zip: fd.get('zip'),
            // Masked card info from Collect.js (e.g. "411111******1111", "visa") —
            // shown on the emailed receipt as XXXX-1111; never the full number.
            cardLast4: (resp.card && resp.card.number ? String(resp.card.number).slice(-4) : ''),
            cardType: (resp.card && resp.card.type) || '',
            attendees: Array.from(document.querySelectorAll('#tixNames [data-att-row]'))
              .map((r) => ({
                name: (r.querySelector('[data-attendee]')?.value || '').trim(),
                email: (r.querySelector('[data-att-email]')?.value || '').trim(),
                phone: (r.querySelector('[data-att-phone]')?.value || '').trim(),
              })).filter((a) => a.name || a.email || a.phone),
            invitedBy: (document.getElementById('tixInvited')?.value || '').trim().slice(0, 80),
            description: label,
            ...extra,
          };
          // Membership dues charge ONCE — no auto-recurring plan. Renewals are
          // the office's call (they often quote a different rate), so nobody
          // gets silently re-billed a year later.
          const r = await fetch(ChamberAPI.url('/api/pay'), {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
          });
          const data = await r.json();
          // A token is single use, and this one has been spent.
          if (!data.ok) { resetTurnstile(form); return showErr(data.error || 'Payment declined.'); }
          clearPayTimer();           // charged: nothing left to unlock
          form.hidden = true;
          document.getElementById('paySuccess').hidden = false;
          document.getElementById('txnId').textContent = data.transactionId || '—';
          // GA4 ecommerce conversion. `amount` is the locked qty x price total,
          // so the per-item price is that divided back out. wvTrack is a no-op
          // when analytics.js is blocked — the receipt above already rendered.
          const gaQty = Number(extra.quantity) || 1;
          const gaTotal = Number(amountInput.value) || 0;
          if (window.wvTrack) window.wvTrack('purchase', {
            transaction_id: data.transactionId || '',
            value: gaTotal,
            currency: 'USD',
            items: [{
              item_id: sku,
              item_name: extra.eventTitle || label,
              item_category: kind,
              item_variant: extra.ticketType || '',
              price: gaQty ? gaTotal / gaQty : gaTotal,
              quantity: gaQty,
            }],
          });
        } catch (e) { resetTurnstile(form); showErr('Could not complete payment. Please try again.'); }
      },
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault(); errEl.hidden = true;
      if (!form.reportValidity()) return;
      // Free tier → record the RSVP; there is no charge to tokenize.
      if (freeMode) {
        const btn = payBtnEl; const was = btn ? btn.textContent : '';
        if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
        try { await submitFreeRsvp(); }
        catch (err) { showErr(err.message || 'Could not record your RSVP. Please call the office at (818) 347-4737.'); }
        finally { if (btn) { btn.disabled = false; btn.textContent = was; } }
        return;
      }
      if (payLocked) return;     // the first charge is still in flight
      if (humanCheck && !ChamberAPI.turnstileToken(form)) return showErr(HUMAN_MSG);
      lockPay();
      window.CollectJS.startPaymentRequest();
    });
  }

  // ── Generic lead/contact form → /api/contact ────────────
  // Cloudflare Turnstile captcha — added to a form when a site key is configured
  // (js/api-base.js). The widget injects a hidden cf-turnstile-response input that
  // FormData picks up; verified server-side. No-op until the key is set.
  // The implementation lives in api-base.js next to the key, so the landing pages
  // (which do not load chamber.js) get the same widget from one definition.
  function mountTurnstile(form, anchor) { return ChamberAPI.mountTurnstile(form, anchor); }
  function resetTurnstile(form) { return ChamberAPI.resetTurnstile(form); }

  // Formspree project forms (the office set these to reach Felicia). Lead forms
  // dual-send: Formspree (emails the office) + /api/contact (durable admin log).
  const LEAD_FS_PROJECT = '3015387617890926306';
  const LEAD_FS_KEY = { 'membership-application': 'membership', membership: 'membership', sponsorship: 'sponsorship', events: 'events', press: 'press' };
  const LEAD_FS_GENERAL = 'mojbggnq';
  function leadFsEndpoint(kind) {
    return LEAD_FS_KEY[kind]
      ? 'https://formspree.io/p/' + LEAD_FS_PROJECT + '/f/' + LEAD_FS_KEY[kind]
      : 'https://formspree.io/f/' + LEAD_FS_GENERAL;
  }
  /* "Business website" + "We don't have a website" (Felicia, Oct 2026).
     Ticking the box clears and disables the address, so exactly one of the
     two is always given; the address must look like a domain. */
  function wireWebsiteField(form) {
    const input = form && form.querySelector('[name="website"]');
    const none = form && form.querySelector('[name="noWebsite"]');
    if (!input || !none || input.dataset.wired) return;
    input.dataset.wired = '1';
    const es = LANG === 'es';
    const sync = () => {
      input.disabled = none.checked; input.required = !none.checked;
      if (none.checked) { input.value = ''; input.setCustomValidity(''); }
    };
    const check = () => {
      const v = input.value.trim();
      const ok = !v || /^(none|n\/?a)$/i.test(v) || (!/\s/.test(v) && /^(https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(v));
      input.setCustomValidity(ok ? '' : (es ? 'Escriba algo como sunegocio.com, o marque “No tenemos sitio web”.' : 'Use something like yourbusiness.com, or tick “We don’t have a website”.'));
    };
    none.addEventListener('change', sync);
    input.addEventListener('input', check);
    sync();
  }

  function initLeadForm(formId, msgId, kind, opts) {
    const form = document.getElementById(formId);
    const msg = document.getElementById(msgId);
    if (!form) return;
    mountTurnstile(form);
    wireWebsiteField(form);
    // Honeypot — bots fill every box; humans never see this one. Formspree
    // discards `_gotcha` submissions natively and /api/contact files them as
    // spam, so both delivery channels stay clean (Felicia, Jul 31 2026).
    if (!form.querySelector('[name="_gotcha"]')) {
      const hp = document.createElement('input');
      hp.type = 'text'; hp.name = '_gotcha'; hp.tabIndex = -1;
      hp.autocomplete = 'off'; hp.setAttribute('aria-hidden', 'true');
      hp.style.cssText = 'position:absolute;left:-9999px';
      form.appendChild(hp);
    }
    // prefill reason from ?reason= or ?event=
    const params = new URLSearchParams(location.search);
    const reason = form.querySelector('[name="reason"]');
    if (reason && params.get('reason')) {
      [...reason.options].forEach((o) => { if (o.value === params.get('reason')) reason.value = o.value; });
    } else if (reason && params.get('event')) {
      // Arrived via an event's RSVP button → pre-select the RSVP reason.
      [...reason.options].forEach((o) => { if (/rsvp/i.test(o.value)) reason.value = o.value; });
    }
    // Resolve ?event=<id> to a human-readable title so the office email says
    // "RSVP — Health & Wellness Network (Jul 27)" instead of a raw "le-11182".
    let eventLabel = '';
    // Kept whole, not just its label, so the thank-you can offer add-to-calendar
    // without sending anyone back to the event page (Michael, Sep 8 2026).
    let eventObj = null;
    if (params.get('event')) {
      (async () => {
        try {
          const evs = (await getJSON(ChamberAPI.url('/api/events'))).events || [];
          const ev = evs.find((x) => x.id === params.get('event'));
          if (ev) { eventObj = ev; eventLabel = `${ev.title}${ev.month && ev.day ? ` (${ev.month} ${ev.day})` : ''}`; }
        } catch (e) { /* raw id still sent as fallback */ }
      })();
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      // A filled honeypot means a bot — pretend it worked and send nothing.
      const hpEl = form.querySelector('[name="_gotcha"]');
      if (hpEl && hpEl.value) {
        msg.hidden = false;
        msg.textContent = 'Thank you — your message has been sent. The Chamber will be in touch.';
        return;
      }
      if (!form.reportValidity()) return;
      const payload = { kind };
      new FormData(form).forEach((v, k) => { if (k !== '_gotcha') payload[k] = v; });
      if (params.get('event')) payload.event = eventLabel ? `${eventLabel} [${params.get('event')}]` : params.get('event');
      if (params.get('group')) payload.group = params.get('group');
      const btn = form.querySelector('button[type="submit"]');
      const label = btn.textContent; btn.disabled = true; btn.textContent = 'Sending…';
      try {
        // 1) Formspree → emails the Chamber office (Felicia). 2) /api/contact →
        //    durable admin Inquiries log. Success if EITHER channel accepts.
        const who = [payload.firstName, payload.lastName].filter(Boolean).join(' ') || payload.name || payload.company || '';
        const subject = (/rsvp/i.test(payload.reason || '') && eventLabel)
          ? `RSVP — ${eventLabel}${who ? ' — ' + who : ''}`
          : kind === 'membership-application'
            ? `Membership application — ${payload.company || who}`
            : 'Website ' + (payload.reason || kind) + (eventLabel ? ' — ' + eventLabel : '') + (payload.company ? ' — ' + payload.company : who ? ' — ' + who : '');
        // The applicant's chosen password goes ONLY to our server (hashed on
        // arrival); the office's email copy just notes that one was chosen.
        const fsPayload = Object.assign({ _subject: subject }, payload);
        if (fsPayload.password) { fsPayload.password = undefined; fsPayload.chosePassword = 'yes — stored securely, active on approval'; }
        const fsP = fetch(leadFsEndpoint(kind), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(fsPayload),
        }).then((r) => r.ok).catch(() => false);
        const apiP = fetch(ChamberAPI.url('/api/contact'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        }).then(async (r) => { try { return !!(await r.json()).ok; } catch (e) { return r.ok; } }).catch(() => false);
        const [fsOk, apiOk] = await Promise.all([fsP, apiP]);
        msg.hidden = false;
        if (fsOk || apiOk) {
          form.reset();
          msg.textContent = 'Thank you — your message has been sent. The Chamber will be in touch.';
          msg.style.borderColor = 'var(--green)';
          /* An RSVP is not "a message". Say so, and put the calendar links
             right here: the moment someone says they are coming is the moment
             they will add it to their diary, and making them navigate back to
             the event page loses most of them. */
          if (/rsvp/i.test(payload.reason || '') && eventObj) {
            const cal = calendarMenu(eventObj);
            msg.innerHTML = `You’re on the list for <strong>${esc(eventObj.title || 'the event')}</strong> — thank you! `
              + 'A confirmation is on its way to your email.' + (cal || '');
          }
          // A membership application is a conversion (GA4 key event) — same
          // signal the free-RSVP path sends.
          if (kind === 'membership-application' && window.wvTrack) {
            window.wvTrack('generate_lead', { lead_type: 'membership_application', currency: 'USD', value: 0 });
          }
          // Page-specific follow-through (join.html hands off to the payment
          // page here, with the submitted fields still in hand post-reset).
          if (opts && typeof opts.onSuccess === 'function') { try { opts.onSuccess(payload); } catch (err2) { /* thank-you already shown */ } }
        } else {
          msg.textContent = 'Something went wrong. Please call (818) 347-4737.';
        }
      } catch (err) {
        msg.hidden = false;
        msg.textContent = 'Could not send right now. Please call the office at (818) 347-4737.';
      } finally { btn.disabled = false; btn.textContent = label; resetTurnstile(form); }
    });
  }

  // ── Jobs board ──────────────────────────────────────────
  // Jobs board — member-submitted openings (admin-approved posts, type 'job').
  function jobCard(p) {
    const meta = p.meta || {};
    const apply = p.ctaUrl
      ? `<a class="btn btn--gold btn--sm" href="${esc(p.ctaUrl)}" target="_blank" rel="noopener">${esc(p.ctaLabel || tr('Apply'))}</a>`
      : (meta.applyEmail ? `<a class="btn btn--gold btn--sm" href="mailto:${esc(meta.applyEmail)}?subject=${encodeURIComponent('Application: ' + (p.title || ''))}">${tr('Apply by email')}</a>` : '');
    return `
      <article class="card card--hover job-card">
        <div style="display:flex;justify-content:space-between;gap:var(--s-4);flex-wrap:wrap;align-items:flex-start">
          <div>
            <h3 style="margin-bottom:2px">${esc(p.title)}</h3>
            <div class="member-tile__meta">
              ${p.memberId ? `<a href="/members/profile.html?id=${esc(p.memberId)}">${esc(p.authorName || '')}</a>` : esc(p.authorName || '')}
              ${meta.location ? ' · 📍 ' + esc(meta.location) : ''}
              ${meta.community ? ` · <span title="Posted by a local business that is not a Chamber member. Listed as a community service — the Chamber does not vouch for the employer.">${tr('Community posting')}</span>` : ''}
            </div>
          </div>
          ${apply}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
          ${meta.jobType ? `<span class="badge">${esc(meta.jobType)}</span>` : ''}
          ${meta.payRange ? `<span class="badge badge--gold">${esc(meta.payRange)}</span>` : ''}
        </div>
        ${p.body ? `<p class="mt-3">${esc(p.body)}</p>` : ''}
      </article>`;
  }
  async function initJobs() {
    initFeaturedSlot('jobs', '#jobsFeatured', { depth: 1 });
    const list = document.getElementById('jobsList');
    const count = document.getElementById('jobsCount');
    let jobs = [];
    try { jobs = (await getJSON(ChamberAPI.url('/api/posts?type=job'))).posts || []; } catch (e) {}
    const L = LANG === 'es';
    const render = (arr) => {
      list.innerHTML = arr.length ? arr.map(jobCard).join('')
        : (L ? '<div class="notice">No hay puestos disponibles ahora. Los negocios miembros publican vacantes gratis desde el <a href="/member/post.html">portal de miembros</a> — o <a href="/es/join.html">únase a la Cámara</a> para llegar al talento local.</div>'
             : '<div class="notice">No open positions right now. Member businesses post openings free from the <a href="/member/post.html">member portal</a> — or <a href="/join.html">join the Chamber</a> to reach local talent here.</div>');
    };
    count.textContent = jobs.length ? `${jobs.length} ${jobs.length === 1 ? tr('open position') : tr('open positions')}` : '';
    render(jobs);
    const sb = document.getElementById('jobsSearch');
    if (sb) sb.addEventListener('input', () => {
      const q = sb.value.trim().toLowerCase();
      render(!q ? jobs : jobs.filter((p) => [p.title, p.body, p.authorName, p.meta && p.meta.location, p.meta && p.meta.jobType].filter(Boolean).join(' ').toLowerCase().includes(q)));
    });

    // Non-member job submission (Felicia, Jul 29 2026) → staff review queue.
    const pjf = document.getElementById('publicJobForm');
    if (pjf) {
      mountTurnstile(pjf);
      const pjm = document.getElementById('publicJobMsg');
      const say = (t, bad) => {
        pjm.hidden = !t; pjm.textContent = t || '';
        pjm.style.borderColor = bad ? 'var(--red)' : 'var(--green)';
        pjm.style.color = bad ? 'var(--red)' : '';
      };
      pjf.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!pjf.reportValidity()) return;
        const fd = new FormData(pjf);
        const btn = pjf.querySelector('[type="submit"]');
        const was = btn.textContent; btn.disabled = true; btn.textContent = 'Submitting…';
        try {
          const r = await fetch(ChamberAPI.url('/api/public/job'), {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: fd.get('title'), company: fd.get('company'), email: fd.get('email'),
              body: fd.get('body'), applyUrl: fd.get('applyUrl'),
              meta: { jobType: fd.get('jobType'), location: fd.get('location'), payRange: fd.get('payRange') },
              'cf-turnstile-response': ChamberAPI.turnstileToken(pjf),
            }),
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok || d.ok === false) { say(d.error || 'Could not submit the posting — please try again.', true); return; }
          pjf.reset();
          say('Thank you — your posting is with Chamber staff for review. It appears on this page once approved, usually within a business day.');
        } catch (err) { say('Could not reach the Chamber right now. Please try again, or call (818) 347-4737.', true); }
        // Single-use token: a server-side field error (missing title, flagged
        // wording) burns it, so without this a corrected resubmit would fail the
        // captcha instead. pjf.reset() also wipes the input on success.
        finally { btn.disabled = false; btn.textContent = was; resetTurnstile(pjf); }
      });
    }
  }

  // ── Posts: discounts (offers) + member community board ──
  function offerCard(p) {
    return `
      <article class="card card--hover">
        ${p.imageUrl ? `<img src="${esc(p.imageUrl)}" alt="" loading="lazy" style="width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:var(--r-md);margin-bottom:var(--s-3)">` : ''}
        <span class="badge badge--gold">${tr('Offer')}</span>
        <h3 style="margin:8px 0 4px">${esc(p.title)}</h3>
        ${p.authorName ? `<div class="member-tile__meta">${p.memberId ? `<a href="/members/profile.html?id=${esc(p.memberId)}">${esc(p.authorName)}</a>` : esc(p.authorName)}</div>` : ''}
        <p class="mt-2">${esc(p.body || '')}</p>
        ${p.code ? `<p class="mt-2"><span class="badge">${LANG==='es'?'Código':'Code'}: ${esc(p.code)}</span></p>` : ''}
        ${p.ctaUrl ? `<a class="btn btn--gold btn--sm mt-3" href="${esc(p.ctaUrl)}" target="_blank" rel="noopener">${esc(p.ctaLabel || tr('Redeem'))}</a>` : ''}
        ${shareMenu((p.title || 'Member offer') + ' — WVWCCC', location.origin + '/deals.html')}
      </article>`;
  }
  function postCard(p) {
    return `
      <article class="card">
        ${p.imageUrl ? `<img src="${esc(p.imageUrl)}" alt="" loading="lazy" style="width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:var(--r-md);margin-bottom:var(--s-3)">` : ''}
        <div class="member-tile__meta">${esc(p.authorName || 'Member')}${p.created ? ' · ' + new Date(p.created).toLocaleDateString() : ''}</div>
        <h3 style="margin:4px 0">${esc(p.title)}</h3>
        <p style="white-space:pre-line;line-height:1.55">${esc(p.body || '')}</p>
        ${p.linkUrl ? `<a href="${esc(p.linkUrl)}" target="_blank" rel="noopener">${esc(p.ctaLabel || 'Learn more')} ↗</a>` : ''}
        ${shareMenu((p.title || 'Chamber update') + ' — WVWCCC', location.origin + '/community/board.html')}
      </article>`;
  }

  // Link previews — for posts that link out without their own image, pull the
  // linked page's og:image/title/description so the card shows a rich preview.
  async function loadPreviews(posts) {
    await Promise.all((posts || []).map(async (p) => {
      if (p.imageUrl || !p.linkUrl) return;
      try {
        const pv = await getJSON(ChamberAPI.url('/api/link-preview?url=' + encodeURIComponent(p.linkUrl)));
        if (pv && pv.ok && (pv.image || pv.description)) p._preview = pv;
      } catch (e) {}
    }));
    return posts;
  }
  const postImage = (p) => p.imageUrl || (p._preview && p._preview.image) || '';

  // Bulletin-board card for Valley Biz Buzz — clamped body that expands on click.
  function newsCard(p) {
    const d = p.created ? new Date(p.created) : null;
    const date = d && !isNaN(d) ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    const body = String(p.body || '').trim();
    const long = body.length > 240 || body.split('\n').length > 4;
    const img = postImage(p);
    return `
      <article class="card" style="display:flex;gap:18px;padding:20px 22px;align-items:flex-start">
        ${img ? `<img src="${esc(img)}" alt="" loading="lazy" style="width:128px;height:128px;object-fit:cover;border-radius:12px;flex-shrink:0">`
          : `<div aria-hidden="true" style="width:56px;height:56px;border-radius:12px;flex-shrink:0;background:var(--gold-soft);color:var(--gold-deep);display:flex;align-items:center;justify-content:center;font-size:1.4rem">📣</div>`}
        <div style="min-width:0;flex:1">
          <div class="member-tile__meta" style="margin-bottom:5px">${esc(p.authorName || 'WVWC Chamber')}${date ? ' · ' + esc(date) : ''}</div>
          <h3 style="margin:0 0 7px;font-size:1.18rem;line-height:1.25">${esc(p.title)}</h3>
          <p data-biz-body style="white-space:pre-line;color:var(--slate-mid,#444);line-height:1.6;margin:0;${long ? 'display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden' : ''}">${esc(body)}</p>
          <div style="margin-top:12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
            ${long ? '<button class="chip" data-biz-more>Read full post</button>' : ''}
            ${p.linkUrl ? `<a class="chip chip--gold" href="${esc(p.linkUrl)}" target="_blank" rel="noopener">${esc(p.ctaLabel || 'Learn more')} ↗</a>` : ''}
          </div>
        </div>
      </article>`;
  }
  if (typeof document !== 'undefined' && !window.__wvBizBound) {
    window.__wvBizBound = true;
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-biz-more]');
      if (!b) return;
      const body = b.closest('article').querySelector('[data-biz-body]');
      if (body) { body.style.webkitLineClamp = 'unset'; body.style.display = 'block'; body.style.overflow = 'visible'; b.remove(); }
    });
  }
  async function initPostsFeed(type, containerId, render, empty) {
    const el = document.getElementById(containerId);
    if (!el) return;
    try {
      const posts = (await getJSON(ChamberAPI.url('/api/posts?type=' + type))).posts || [];
      if (posts.length) { el.innerHTML = posts.map(render).join(''); await loadPreviews(posts); el.innerHTML = posts.map(render).join(''); }
      else { el.innerHTML = `<div class="notice">${empty}</div>`; }
    } catch (e) { el.innerHTML = '<div class="notice">Could not load right now.</div>'; }
  }
  function offerRow(p) {
    return `<article class="card" style="display:flex;gap:14px;align-items:center;padding:12px 16px">
      ${p.imageUrl ? `<img src="${esc(p.imageUrl)}" alt="" loading="lazy" style="width:66px;height:66px;object-fit:cover;border-radius:9px;flex-shrink:0">`
        : '<div aria-hidden="true" style="width:66px;height:66px;border-radius:9px;background:var(--gold-soft);color:var(--gold-deep);display:flex;align-items:center;justify-content:center;font-size:1.4rem;flex-shrink:0">%</div>'}
      <div style="flex:1;min-width:0">
        <div style="display:flex;gap:8px;align-items:baseline;flex-wrap:wrap"><strong>${esc(p.title)}</strong>${p.code ? `<span class="badge">Code: ${esc(p.code)}</span>` : ''}</div>
        <div class="member-tile__meta">${p.memberId ? `<a href="members/profile.html?id=${esc(p.memberId)}">${esc(p.authorName || 'Member')}</a>` : esc(p.authorName || '')}</div>
        <p style="margin:4px 0 0;color:var(--slate-mid,#444);font-size:.92rem;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${esc(p.body || '')}</p>
      </div>
      ${p.ctaUrl ? `<a class="btn btn--gold btn--sm" href="${esc(p.ctaUrl)}" target="_blank" rel="noopener" style="flex-shrink:0">${esc(p.ctaLabel || 'Redeem')}</a>` : ''}
    </article>`;
  }
  async function initDeals() {
    const el = document.getElementById('dealsList'); if (!el) return;
    let offers = [];
    try { offers = (await getJSON(ChamberAPI.url('/api/posts?type=discount'))).posts || []; }
    catch (e) { el.innerHTML = '<div class="notice">Could not load offers right now.</div>'; return; }
    let view = 'grid';
    function render() {
      if (!offers.length) { el.className = ''; el.innerHTML = `<div class="notice">${tr('No member offers yet — check back soon, or members can post one from their portal.')}</div>`; return; }
      if (view === 'grid') { el.className = 'grid grid-3'; el.style.gap = 'var(--s-5)'; el.innerHTML = offers.map(offerCard).join(''); }
      else { el.className = ''; el.removeAttribute('style'); el.innerHTML = `<div style="display:flex;flex-direction:column;gap:10px;max-width:780px;margin:0 auto">${offers.map(offerRow).join('')}</div>`; }
    }
    render();
    document.querySelectorAll('[data-deals-view]').forEach((b) => b.addEventListener('click', () => {
      view = b.dataset.dealsView;
      document.querySelectorAll('[data-deals-view]').forEach((x) => x.classList.toggle('active', x === b));
      render();
    }));
  }
  const initCommunity = () => initPostsFeed('member_post', 'communityList', postCard, 'No community posts yet. Members can post the first one from their portal.');
  const initNews = () => initPostsFeed('news', 'newsList', newsCard, 'No news yet — check back soon.');

  // Newspaper layout for Valley Biz Buzz (masthead + lead story + columns).
  async function initBizBuzz() {
    const el = document.getElementById('bizbuzz'); if (!el) return;
    // Office-edited settings (Admin → Content → Biz Buzz page). If they cannot
    // load, the page keeps the copy already in its HTML.
    let cfg = null;
    try { cfg = (await getJSON(ChamberAPI.url('/api/bizbuzz-page'))).page || null; } catch (e) {}
    applyBizBuzzSettings(cfg);
    loadBizEditions();
    if (cfg && cfg.showStories === false) { el.hidden = true; const dl0 = document.getElementById('bizDateline'); if (dl0) dl0.hidden = true; return; }
    let posts = [];
    try { posts = (await getJSON(ChamberAPI.url('/api/posts?type=news'))).posts || []; }
    catch (e) { el.innerHTML = '<div class="notice">Could not load right now.</div>'; return; }
    if (cfg && cfg.storyMonths > 0) {
      const cutoff = new Date(); cutoff.setMonth(cutoff.getMonth() - cfg.storyMonths);
      posts = posts.filter((p) => !p.created || new Date(p.created) >= cutoff);
    }
    const dl = document.getElementById('bizDateline');
    if (dl) dl.innerHTML = `<span>${LANG === 'es' ? 'Desde 1930' : 'Since 1930'}</span><span>${new Date().toLocaleDateString(LANG === 'es' ? 'es-ES' : undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</span><span class="biz-hide-sm">Tarzana · Woodland Hills · Reseda · Warner Center</span>`;
    if (!posts.length) { el.innerHTML = '<p class="notice">No news yet — check back soon.</p>'; return; }
    const fmt = (p) => { const d = p.created ? new Date(p.created) : null; return d && !isNaN(d) ? d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : ''; };
    const render = () => {
      const lead = posts[0], rest = posts.slice(1);
      const leadImg = postImage(lead);
      const leadHtml = `<article style="display:grid;grid-template-columns:${leadImg ? '1.25fr 1fr' : '1fr'};gap:30px;align-items:start;padding-bottom:30px;border-bottom:3px double var(--green-ink,#1b3326);margin-bottom:30px" class="biz-lead">
        <div>
          <div style="font-family:var(--mono);font-size:.64rem;letter-spacing:.14em;text-transform:uppercase;color:var(--gold-deep);margin-bottom:8px">Lead Story · ${esc(fmt(lead))}${lead._preview && lead._preview.siteName ? ' · ' + esc(lead._preview.siteName) : ''}</div>
          <h2 style="font-family:var(--display);font-size:clamp(1.9rem,3.8vw,3rem);line-height:1.08;margin:0 0 14px">${esc(lead.title)}</h2>
          <p data-biz-body style="line-height:1.75;color:var(--slate-mid,#33403a);white-space:pre-line;display:-webkit-box;-webkit-line-clamp:7;-webkit-box-orient:vertical;overflow:hidden">${esc(lead.body || (lead._preview && lead._preview.description) || '')}</p>
          <div style="margin-top:14px">${lead.linkUrl ? `<a class="chip chip--gold" target="_blank" rel="noopener" href="${esc(lead.linkUrl)}">${esc(lead.ctaLabel || 'Read more')} ↗</a> ` : ''}<button class="chip" data-biz-more>Full story</button></div>
        </div>
        ${leadImg ? `<img src="${esc(leadImg)}" alt="" loading="lazy" style="width:100%;border:1px solid var(--green-ink,#1b3326);filter:grayscale(.15)">` : ''}
      </article>`;
      const colHtml = `<div class="biz-cols" style="column-count:3;column-gap:34px;column-rule:1px solid var(--gold-soft,#e6dcbf)">${rest.map((p) => { const im = postImage(p); return `
        <article style="break-inside:avoid;margin:0 0 26px;padding-bottom:20px;border-bottom:1px solid var(--gold-soft,#e6dcbf)">
          ${im ? `<img src="${esc(im)}" alt="" loading="lazy" style="width:100%;margin-bottom:9px;filter:grayscale(.15)">` : ''}
          <div style="font-family:var(--mono);font-size:.58rem;letter-spacing:.12em;text-transform:uppercase;color:var(--gold-deep)">${esc(fmt(p))}${p._preview && p._preview.siteName ? ' · ' + esc(p._preview.siteName) : ''}</div>
          <h3 style="font-family:var(--display);font-size:1.2rem;line-height:1.2;margin:3px 0 7px">${esc(p.title)}</h3>
          <p data-biz-body style="font-size:.9rem;line-height:1.6;color:var(--slate-mid,#33403a);white-space:pre-line;display:-webkit-box;-webkit-line-clamp:6;-webkit-box-orient:vertical;overflow:hidden">${esc(p.body || (p._preview && p._preview.description) || '')}</p>
          <div style="margin-top:7px">${p.linkUrl ? `<a style="font-size:.8rem;color:var(--gold-deep)" target="_blank" rel="noopener" href="${esc(p.linkUrl)}">${esc(p.ctaLabel || 'Read more')} ↗</a> · ` : ''}<button data-biz-more style="font-size:.8rem;color:var(--gold-deep);background:none;border:none;cursor:pointer;text-decoration:underline;padding:0">Read more</button></div>
        </article>`; }).join('')}</div>`;
      el.innerHTML = leadHtml + colHtml;
    };
    render();
    await loadPreviews(posts);
    render();
  }

  // Section visibility for everyone; the wording only on the English page,
  // since the office writes it in English (the Spanish page keeps its own).
  function applyBizBuzzSettings(cfg) {
    if (!cfg) return;
    const show = (id, on) => { const n = document.getElementById(id); if (n) n.hidden = !on; };
    show('podcast', cfg.showPodcast !== false);
    show('newsletter', cfg.showNewsletter !== false);
    if (LANG === 'es') return;
    const set = (id, v) => { const n = document.getElementById(id); if (n && v) n.textContent = v; };
    set('bizTagline', cfg.tagline);
    set('podcastBlurb', cfg.podcastBlurb);
    set('newsletterBlurb', cfg.newsletterBlurb);
  }
  // The latest Valley Biz Connect issues, straight from Admin → Content →
  // Newsletters, so the box updates itself when the office publishes one.
  // The box already says "Valley Biz Connect"; an issue titled "Valley Biz
  // Connect October 2026" (as October's was) would read the name twice.
  const issueLabel = (t) => String(t || '').replace(/^\s*valley\s+biz\s+connect\b[\s—–:|-]*/i, '').trim() || String(t || '');
  async function loadBizEditions() {
    const box = document.getElementById('bizEditions'); if (!box) return;
    const L = LANG === 'es';
    let issues = [];
    try { issues = (await getJSON(ChamberAPI.url('/api/posts?type=newsletter'))).posts || []; } catch (e) {}
    issues = issues.filter((p) => p.linkUrl).slice(0, 3);
    box.innerHTML = issues.length
      ? `<div style="font-family:var(--mono);font-size:.64rem;letter-spacing:.14em;text-transform:uppercase;color:var(--gold-bright);margin-bottom:10px">${L ? 'Ediciones recientes' : 'Latest issues'}</div>`
        + issues.map((p) => `<a href="${esc(p.linkUrl)}" target="_blank" rel="noopener" style="display:flex;gap:10px;align-items:center;color:#fff;text-decoration:none;padding:10px 12px;border:1px solid rgba(255,255,255,.22);border-radius:10px;margin-bottom:8px"><span style="font-size:1.15rem" aria-hidden="true">📄</span><span><strong>Valley Biz Connect</strong><br><span style="font-size:.82rem;color:rgba(255,255,255,.78)">${esc(issueLabel(p.title))}</span></span></a>`).join('')
      : '';
  }

  // ── Board of Directors / leadership (data-driven from leaderStatus) ──
  // Design: gold-ringed headshot medallions (Page Image → logo → initial),
  // person → office/title in gold small caps → business. Officers render larger.
  function ensureBoardCss() {
    if (document.getElementById('wv-board-css')) return;
    const st = document.createElement('style'); st.id = 'wv-board-css';
    st.textContent = '.board-card{display:block;text-decoration:none;color:inherit;padding:10px 6px;border-radius:16px;transition:transform .25s ease}'
      + '.board-card:hover{transform:translateY(-4px)}'
      + '.board-face{transition:transform .3s ease,box-shadow .3s ease}'
      + '.board-card:hover .board-face{transform:scale(1.045);box-shadow:0 0 0 3px #fff,0 0 0 6px var(--gold,#C9A227),0 16px 34px rgba(18,36,26,.26)!important}'
      + '.board-rule{display:flex;align-items:center;gap:14px;justify-content:center;margin:0 0 26px}'
      + '.board-rule::before,.board-rule::after{content:"";height:2px;width:64px;background:linear-gradient(90deg,transparent,var(--gold,#C9A227));display:block}'
      + '.board-rule::after{background:linear-gradient(90deg,var(--gold,#C9A227),transparent)}';
    document.head.appendChild(st);
  }
  function boardCard(m, depth, opts = {}) {
    ensureBoardCss();
    const base = depth ? '../' : '';
    const slug = m.slug || m.id;
    const person = m.contactName || m.name;
    // "Page Image" (headshot) leads on leadership pages; the directory logo is
    // only the fallback — members pick each image separately in their portal.
    // opts.noLogo (Leaders page) skips the logo fallback so a company mark is
    // never squashed into the round face slot.
    const face = m.pageImage || (opts.noLogo ? '' : m.logo);
    const size = opts.size || 128;
    // The gold initial medallion sits UNDERNEATH the photo — if the photo ever
    // fails to load it removes itself and the medallion shows instead of a
    // broken white circle (seen once mid-deploy, Jul 2026).
    const medallion = `<div aria-hidden="true" class="board-face" style="position:absolute;inset:0;border-radius:50%;background:linear-gradient(140deg,var(--green-deep,#1E5631),#12301c);color:var(--gold-bright,#e3c55f);display:flex;align-items:center;justify-content:center;font-family:var(--display);font-size:${Math.round(size / 2.5)}px;box-shadow:0 0 0 3px #fff,0 0 0 5px var(--gold-soft,#e6dcbf),0 10px 24px rgba(18,36,26,.12)">${esc((person || '?')[0].toUpperCase())}</div>`;
    const pic = `<div style="position:relative;width:${size}px;height:${size}px;margin:0 auto">${medallion}${face
      ? `<img class="board-face" src="${esc(face)}" alt="${esc(person)}" loading="lazy" onerror="this.remove()" style="position:absolute;inset:0;width:${size}px;height:${size}px;border-radius:50%;object-fit:cover;box-shadow:0 0 0 3px #fff,0 0 0 5px var(--gold,#C9A227),0 10px 24px rgba(18,36,26,.16)">`
      : ''}</div>`;
    const title = m.boardTitle || m.leaderStatus;
    return `
      <article style="text-align:center">
        <a href="${base}members/${esc(slug)}" class="board-card">
          ${pic}
          <div style="font-family:var(--display);font-size:${opts.size && opts.size > 128 ? '1.3rem' : '1.16rem'};margin-top:16px;color:var(--green-ink,#1b3326)">${esc(person)}</div>
          ${title ? `<div style="color:var(--gold-deep,#8a6d1a);font-weight:700;font-size:.7rem;letter-spacing:.12em;text-transform:uppercase;margin-top:5px">${esc(title)}</div>` : ''}
          ${m.contactName && m.name !== m.contactName ? `<div class="member-tile__meta" style="margin-top:4px">${esc(m.name)}</div>` : ''}
          <div style="color:var(--gold-deep);font-size:.78rem;margin-top:7px;opacity:.75">View profile →</div>
        </a>
      </article>`;
  }
  const LEADER_GROUP_LABEL = { 'Staff': 'Chamber Staff', 'Leader': 'Executive Officers', 'Board Member': 'Board of Directors', 'Past President': 'Past Presidents', 'Ambassador': 'Ambassadors' };
  // Board pages read like a printed roster: alphabetical by LAST name.
  const lastNameOf = (m) => { const p = String(m.contactName || m.name).trim().split(/\s+/); return p[p.length - 1]; };
  async function initBoard(depth = 0) {
    const el = document.getElementById('boardGrid'); if (!el) return;
    // Each designation is its own deep-linkable view: leadership.html?group=<status>.
    const only = new URLSearchParams(location.search).get('group') || '';
    let members = [];
    try { members = (await getJSON(ChamberAPI.url('/api/members'))).members || []; }
    catch (e) { el.innerHTML = '<p class="notice">Could not load the roster right now.</p>'; return; }
    // Ambassadors are cleared from this page for now (per the Chamber office,
    // Jul 2026). Re-add 'Ambassador' to ORDER + tabs to bring the section back.
    // Staff leads the page (per Diana, Jul 13 — board meeting order: Staff / Officers / Board).
    const ORDER = ['Staff', 'Leader', 'Board Member', 'Past President'];
    const base = depth ? '../' : '';
    // Sub-nav so visitors can jump to the Board or officers view.
    const tabs = [['', 'Everyone'], ['Staff', 'Staff'], ['Leader', 'Officers'], ['Board Member', 'Board of Directors']];
    // Ambassadors live on their own page (Felicia, Aug 10 2026) — the last
    // chip crosses over rather than filtering this one.
    const subnav = `<nav class="chips" style="justify-content:center;margin-bottom:var(--s-6)" aria-label="Leadership groups">${tabs.map(([g, l]) =>
      `<a class="chip${only === g ? ' chip--gold' : ''}" href="${base}leadership.html${g ? ('?group=' + encodeURIComponent(g)) : ''}">${l}</a>`).join('')}<a class="chip" href="${base}ambassadors.html">Ambassadors →</a></nav>`;
    const want = only && ORDER.includes(only) ? [only] : ORDER;
    // Officers rank by office, per Diana (Jul 13): President → President Elect
    // → VP → CFO → Secretary. Everyone else reads like a printed roster,
    // alphabetical by last name.
    const officerRank = (m) => {
      const t = String(m.boardTitle || '').toLowerCase();
      if (t.includes('president of the board')) return 0;
      if (t.includes('president elect') || t.includes('president-elect')) return 1;
      if (t.includes('vice president') || /\bvp\b/.test(t)) return 2;
      if (t.includes('financial') || /\bcfo\b/.test(t)) return 3;
      if (t.includes('secretary')) return 4;
      return 5;
    };
    // Staff: the CEO leads, everyone else alphabetical.
    const staffRank = (m) => {
      const t = String(m.boardTitle || '').toLowerCase();
      return (t.includes('chief executive') || /\bceo\b/.test(t)) ? 0 : 1;
    };
    // A member counts for a section via their primary designation OR any
    // extra designation (per the office, Jul 2026 — e.g. someone who is a
    // Board Member AND an Ambassador appears on every matching page).
    const hasDesig = (m, g) => m.leaderStatus === g || (Array.isArray(m.designations) && m.designations.includes(g));
    const groups = {};
    want.forEach((g) => {
      const list = members.filter((m) => hasDesig(m, g))
        .sort((a, b) => (g === 'Leader' ? officerRank(a) - officerRank(b) : g === 'Staff' ? staffRank(a) - staffRank(b) : 0) || lastNameOf(a).localeCompare(lastNameOf(b)));
      if (list.length) groups[g] = list;
    });
    if (!Object.keys(groups).length) { el.innerHTML = subnav + '<p class="notice">This roster is being finalized — check back soon. (Admins: set each member\'s designation under Members.)</p>'; return; }
    const section = (g, list) => {
      const officers = g === 'Leader' || g === 'Staff';
      // Staff and officers sit up top, larger, on their own centered rows; the
      // board is a classic 4-up gallery. Gold hairline rules frame each section title.
      const grid = officers
        ? `<div style="display:flex;flex-wrap:wrap;justify-content:center;gap:var(--s-7)">${list.map((m) => `<div style="flex:0 1 240px">${boardCard(m, depth, { size: 156 })}</div>`).join('')}</div>`
        : `<div class="grid grid-4" style="gap:var(--s-6)">${list.map((m) => boardCard(m, depth)).join('')}</div>`;
      return `
        <div style="margin-bottom:var(--s-8)">
          <div class="board-rule"><h2 style="margin:0;white-space:nowrap">${esc(LEADER_GROUP_LABEL[g] || g)}</h2></div>
          ${grid}
        </div>`;
    };
    // Single-group view: one section. Combined view: a section per group.
    const body = (only ? [only] : ORDER).filter((g) => groups[g]).map((g) => section(g, groups[g])).join('');
    el.innerHTML = subnav + body;
  }

  // ── Ambassadors page — its own page, separate from Board & Leadership and
  // Chamber Leaders (Felicia, Aug 10 2026). Everyone designated Ambassador
  // (primary status OR an extra designation), as a printed-roster gallery,
  // alphabetical by last name.
  async function initAmbassadors(depth = 0) {
    const el = document.getElementById('ambassadorGrid'); if (!el) return;
    ensureBoardCss();
    let members = [];
    try { members = (await getJSON(ChamberAPI.url('/api/members'))).members || []; }
    catch (e) { el.innerHTML = '<p class="notice">Could not load the roster right now.</p>'; return; }
    const list = members.filter((m) => m.leaderStatus === 'Ambassador'
      || (Array.isArray(m.designations) && m.designations.includes('Ambassador')))
      .sort((a, b) => lastNameOf(a).localeCompare(lastNameOf(b)));
    if (!list.length) { el.innerHTML = '<p class="notice">This roster is being finalized — check back soon. (Admins: set a member\'s designation to Ambassador under Members.)</p>'; return; }
    el.innerHTML = `
      <div class="board-rule"><h2 style="margin:0;white-space:nowrap">${esc(LEADER_GROUP_LABEL.Ambassador)}</h2></div>
      <div class="grid grid-4" style="gap:var(--s-6)">${list.map((m) => boardCard(m, depth)).join('')}</div>`;
  }

  // ── Chamber Leaders page — members in the leader marketing package ──
  // Grouped by level (Platinum → Friend), designated via the member's tier in
  // the admin console. Cards match the Board/Ambassador page: headshot
  // (pageImage) or logo, person + company, linked to the member profile.
  async function initLeaders(depth = 0) {
    const el = document.getElementById('leadersGrid'); if (!el) return;
    ensureBoardCss();
    let members = [];
    try { members = (await getJSON(ChamberAPI.url('/api/members'))).members || []; }
    catch (e) { el.innerHTML = '<p class="notice">Could not load the roster right now.</p>'; return; }
    const LEVELS = ['platinum', 'gold', 'silver', 'bronze', 'supporter', 'friend'];
    const LABEL = { platinum: 'Platinum', gold: 'Gold', silver: 'Silver', bronze: 'Bronze', supporter: 'Supporter', friend: 'Friend' };
    const leaders = members.filter((m) => LEVELS.includes(String(m.tier || '').toLowerCase()));
    if (!leaders.length) {
      el.innerHTML = '<p class="notice">Our Chamber Leaders roster is being finalized — check back soon. (Admins: set a member\'s leader level under Members → Tier.)</p>';
      return;
    }
    // Leaders are BUSINESSES: show a headshot circle only when the member set a
    // Page Image; otherwise their logo in a clean contained tile (never crammed
    // into a circle), else the initial medallion.
    const base = depth ? '../' : '';
    const leaderCell = (m, levelLabel) => {
      const slug = m.slug || m.id;
      const media = m.pageImage
        ? `<div style="position:relative;width:112px;height:112px;margin:0 auto"><img class="board-face" src="${esc(m.pageImage)}" alt="${esc(m.contactName || m.name)}" loading="lazy" onerror="this.remove()" style="width:112px;height:112px;border-radius:50%;object-fit:cover;box-shadow:0 0 0 3px #fff,0 0 0 5px var(--gold,#C9A227),0 8px 20px rgba(18,36,26,.14)"></div>`
        : (m.leaderLogo || m.logo)
          ? `<div class="board-face" style="width:132px;height:96px;margin:0 auto;background:#fff;border:1px solid var(--gold-soft,#e6dcbf);border-radius:12px;display:flex;align-items:center;justify-content:center;padding:8px;box-shadow:0 8px 20px rgba(18,36,26,.08)"><img src="${esc(m.leaderLogo || m.logo)}" alt="${esc(m.name)} logo" loading="lazy" onerror="this.parentNode.textContent='${esc((m.name || '?')[0].toUpperCase())}'" style="max-width:100%;max-height:100%;object-fit:contain"></div>`
          : `<div aria-hidden="true" class="board-face" style="width:112px;height:112px;border-radius:50%;background:linear-gradient(140deg,var(--green-deep,#1E5631),#12301c);color:var(--gold-bright,#e3c55f);display:flex;align-items:center;justify-content:center;font-family:var(--display);font-size:44px;margin:0 auto;box-shadow:0 0 0 3px #fff,0 0 0 5px var(--gold-soft,#e6dcbf)">${esc((m.name || '?')[0].toUpperCase())}</div>`;
      return `
        <article style="text-align:center">
          <a href="${base}members/${esc(slug)}" class="board-card">
            ${media}
            <div style="font-family:var(--display);font-size:1.08rem;margin-top:14px;color:var(--green-ink,#1b3326)">${esc(m.name)}</div>
            <div style="color:var(--gold-deep,#8a6d1a);font-weight:700;font-size:.68rem;letter-spacing:.12em;text-transform:uppercase;margin-top:4px">${esc(levelLabel)} Leader</div>
            ${m.contactName ? `<div class="member-tile__meta" style="margin-top:3px">${esc(m.contactName)}</div>` : ''}
          </a>
        </article>`;
    };
    const groups = {};
    leaders.forEach((m) => { const t = String(m.tier).toLowerCase(); (groups[t] = groups[t] || []).push(m); });
    el.innerHTML = LEVELS.filter((t) => groups[t]).map((t) => `
      <div style="margin-bottom:var(--s-7)">
        <div class="board-rule"><h2 style="margin:0;white-space:nowrap">${LABEL[t]} Leaders</h2></div>
        <div class="grid grid-4" style="gap:var(--s-6)">${groups[t]
          .sort((a, b) => String(a.name).localeCompare(String(b.name)))
          .map((m) => leaderCell(m, LABEL[t])).join('')}</div>
      </div>`).join('');
  }

  // ── Dining Guide — Chamber member restaurants only ──
  const DINING_RE = /restaurant|dining|food|caf[eé]|bakery|steak|grill|eatery|coffee|catering|\bbar\b|brewery|deli|pizza|cuisine|kitchen|bistro|diner|\bpub\b|juice|dessert|ice ?cream|hoagie|sandwich|taco|sushi|bbq|churrasc|wine tasting|frozen/i;
  /* Every category a member is filed under, not just the first one: Taomi Tea
     N Treats is filed "Member" first and "Coffee,Tea" second, and was missing
     from the dining page for it (Nov 2026). */
  function isDining(m) {
    return [m.category].concat(m.categories || [], m.tags || [], m.keywords || []).filter(Boolean).some((t) => DINING_RE.test(t));
  }
  function diningCard(m) {
    const seal = m.logo
      ? `<img src="${esc(m.logo)}" alt="" loading="lazy" style="width:64px;height:64px;border-radius:12px;${imgFit(m.logo, m)}">`
      : `<div class="member-tile__seal">${esc(m.seal || m.name[0])}</div>`;
    const phoneDigits = (m.phone || '').replace(/[^\d]/g, '');
    const tags = (m.tags || []).slice(0, 4).map((t) => `<span class="chip">${esc(t)}</span>`).join('');
    return `
      <article class="card card--hover member-tile">
        <div class="member-tile__head">${seal}
          <div><a class="member-tile__name" href="${m.slug ? '/members/' + m.slug : 'members/profile.html?id=' + encodeURIComponent(m.id)}">${esc(m.name)}</a>
          <div class="member-tile__meta">${esc(m.category || 'Dining')}${m.neighborhood ? ' · ' + esc(m.neighborhood) : ''}</div></div>
        </div>
        <p class="member-tile__tag">${esc(m.tagline || '')}</p>
        ${tags ? `<div class="chips">${tags}</div>` : ''}
        <div class="member-tile__links">
          ${m.phone ? `<a href="tel:${phoneDigits}">${esc(m.phone)}</a>` : ''}
          ${m.website ? `<a href="${esc(m.website)}" target="_blank" rel="noopener">Menu / site ↗</a>` : ''}
        </div>
      </article>`;
  }
  async function initDining() {
    const grid = document.getElementById('diningGrid');
    if (!grid) return;
    let members = [];
    try { members = (await getJSON(ChamberAPI.url('/api/members'))).members || []; } catch (e) {}
    const dining = members.filter(isDining);
    const cnt = document.getElementById('diningCount');
    if (cnt) cnt.textContent = dining.length ? `${dining.length} member dining spot${dining.length === 1 ? '' : 's'}` : '';
    function renderList(list) {
      grid.innerHTML = list.length
        ? list.map(diningCard).join('')
        : '<div class="notice">No matches — try a different search, or browse all below.</div>';
    }
    renderList(dining);

    // instant filter
    const sb = document.getElementById('diningSearch');
    if (sb) sb.addEventListener('input', () => {
      const q = sb.value.trim().toLowerCase();
      if (!q) return renderList(dining);
      renderList(dining.filter((m) => [m.name, m.category, m.neighborhood, m.city, m.tagline, (m.tags || []).join(' '), (m.keywords || []).join(' ')].filter(Boolean).join(' ').toLowerCase().includes(q)));
    });

    // Ask Wendy (AI concierge, scoped to dining)
    const ask = document.getElementById('diningAsk');
    if (ask) ask.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('diningAskInput');
      const out = document.getElementById('diningAskOut');
      const q = input.value.trim(); if (!q) return;
      out.innerHTML = '<div class="member-tile__meta">Asking Wendy…</div>';
      try {
        const r = await (await fetch(ChamberAPI.url('/api/concierge'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q, context: 'restaurant dining' }) })).json();
        // Only show members that are actually dining spots (a stray "|| true"
        // here let ANY member Wendy mentioned — e.g. a plumber — render as a
        // restaurant card; per Felicia, Jul 14).
        const picks = (r.members || []).filter(isDining).slice(0, 3);
        out.innerHTML = `<div style="background:#fff;border:1px solid var(--gold-soft,#e6dcbf);border-radius:10px;padding:12px 14px"><strong>💬 Wendy:</strong> ${esc(r.answer || 'Here are a few spots.')}</div>`
          + (picks.length ? `<div class="grid grid-3 mt-3" style="gap:var(--s-4)">${picks.map((m) => diningCard(m)).join('')}</div>` : '')
          + wendyExtras(r);
      } catch (err) { out.innerHTML = '<div class="notice">Could not reach Wendy right now — use the filter below.</div>'; }
    });
  }

  // ── Featured placement: one sponsored member per page/guide ──
  // Admin-assigned (Admin → Sponsorships). Renders a banner card above the
  // page's listings; stays hidden when the slot is unassigned.
  async function initFeaturedSlot(slot, sel, opts = {}) {
    const el = typeof sel === 'string' ? document.querySelector(sel) : sel;
    if (!el) return;
    const depth = opts.depth || 0;
    let m = null;
    try { m = ((await getJSON(ChamberAPI.url('/api/featured?slots=' + encodeURIComponent(slot)))).featured || {})[slot]; }
    catch (e) { return; }
    if (!m) return;
    const href = m.slug ? `/members/${m.slug}` : `/members/profile.html?id=${encodeURIComponent(m.id)}`;
    const photo = m.logo || m.leaderLogo || (m.photos && m.photos[0]) || '';
    const fixUrl = (u) => (/^(https?:|\/)/.test(u) ? u : '/' + u);
    el.innerHTML = `
      <aside class="featured-spot" aria-label="${tr('Featured Member')}">
        <div class="featured-spot__badge">★ ${tr('Featured Member')}</div>
        ${photo ? `<a class="featured-spot__logo" href="${href}"><img src="${esc(fixUrl(photo))}" alt="${esc(m.name)} logo" loading="lazy"></a>` : ''}
        <div class="featured-spot__body">
          <a class="featured-spot__name" href="${href}">${esc(m.name)}</a>
          <div class="member-tile__meta">${[m.category, m.neighborhood].filter(Boolean).map(esc).join(' · ')}</div>
          ${m.tagline ? `<p class="featured-spot__tag">${esc(m.tagline)}</p>` : ''}
        </div>
        <div class="featured-spot__cta">
          <a class="btn btn--gold btn--sm" href="${href}">${tr('View profile →')}</a>
          ${m.website ? `<a class="btn btn--ghost btn--sm" href="${esc(m.website)}" target="_blank" rel="noopener">${tr('Website')}</a>` : ''}
        </div>
      </aside>`;
    el.hidden = false;
  }

  // ── Join / "list your business" CTA band (guides & resource pages) ──
  function joinCtaHtml(depth = 0, opts = {}) {
    const base = '../'.repeat(depth || 0);
    const L = LANG === 'es';
    const joinUrl = (typeof location !== 'undefined' ? location.origin : '') + (L ? '/es/join.html' : '/join.html');
    const what = opts.what || (L ? 'negocio' : 'business');
    const head = L ? `¿Su ${esc(what)} es parte de la historia del West Valley?` : `Is your ${esc(what)} part of the West Valley story?`;
    const sub = L ? `Únase a la Cámara para aparecer aquí — o comparta esto con un ${esc(what)} que debería estar en esta página.`
      : `Join the Chamber to be listed here — or share this with a ${esc(what)} that belongs on this page.`;
    return `
      <section class="join-cta">
        <div class="join-cta__inner">
          <div>
            <h2>${head}</h2>
            <p>${sub}</p>
          </div>
          <div class="join-cta__actions">
            <a class="btn btn--gold btn--lg" href="${base}join.html">${tr('Become a member')}</a>
            <button class="btn btn--ghost btn--lg" type="button" data-share-copy="${esc(joinUrl)}" style="color:#fff;border-color:rgba(255,255,255,.4)">${tr('Share the join link')}</button>
          </div>
        </div>
      </section>`;
  }
  function mountJoinCta(sel, opts = {}) {
    const el = typeof sel === 'string' ? document.querySelector(sel) : sel;
    if (el) el.outerHTML = joinCtaHtml(opts.depth || 0, opts);
  }

  // A guide card shows its Canva cover when it has one, otherwise its emoji.
  function guideCardArt(g) {
    return g.image
      ? `<img src="${esc(g.image)}" alt="" loading="lazy" width="1200" height="630" style="display:block;width:100%;height:auto;aspect-ratio:1200/630;object-fit:cover;border-radius:var(--r-md,10px);margin-bottom:10px">`
      : `<div class="guide-card__emoji" aria-hidden="true">${esc(g.emoji || '📘')}</div>`;
  }

  // ── Community guides (/guides) ───────────────────────────
  async function initGuides() {
    const grid = document.getElementById('guideGrid');
    if (!grid) return;
    let guides = [];
    try { guides = (await getJSON(ChamberAPI.url('/api/guides'))).guides || []; } catch (e) {}
    const gbase = LANG === 'es' ? '/es/guides/' : '/guides/';
    grid.innerHTML = guides.length ? guides.map((g) => `
      <a class="card card--hover guide-card" href="${gbase}${esc(g.slug)}">
        ${guideCardArt(g)}
        <h3>${esc((LANG === 'es' && g.title_es) || g.title)}</h3>
        <p class="member-tile__meta">${esc((LANG === 'es' && g.lede_es) || g.lede || '')}</p>
        <span class="btn btn--forest btn--sm mt-3">${tr('Open guide →')}</span>
      </a>`).join('') : `<p class="notice">${LANG === 'es' ? 'Las guías se están preparando — vuelva pronto.' : 'Guides are being set up — check back soon.'}</p>`;
  }

  async function initGuideView(depth = 1) {
    const L = LANG === 'es';
    const slug = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() || '');
    let g = null;
    try { g = await getJSON(ChamberAPI.url('/api/guides/' + encodeURIComponent(slug))); } catch (e) {}
    if (!g || g.error) {
      document.getElementById('guideTitle').textContent = L ? 'Guía no encontrada' : 'Guide not found';
      document.getElementById('guideMembers').innerHTML = `<div class="notice">${L ? 'Esta guía pudo haberse movido — <a href="./">ver todas las guías</a>.' : 'This guide may have moved — <a href="/guides/">see all guides</a>.'}</div>`;
      return;
    }
    const gt = (L && g.title_es) || g.title, gl = (L && g.lede_es) || g.lede, gi = (L && g.intro_es) || g.intro, gk = (L && g.kicker_es) || g.kicker;
    document.title = `${gt} — West Valley · Warner Center Chamber of Commerce`;
    document.getElementById('guideKicker').textContent = gk || (L ? 'Guía Comunitaria' : 'Community Guide');
    document.getElementById('guideTitle').textContent = (g.emoji ? g.emoji + ' ' : '') + gt;
    document.getElementById('guideLede').textContent = gl || '';
    if (gi) document.getElementById('guideIntro').textContent = gi;
    // Share the guide (Nov 2026: the guides are meant to be passed along), and
    // for occasion guides, the referral request with the occasion ticked.
    const introEl = document.getElementById('guideIntro');
    if (introEl && !document.getElementById('guideShare')) {
      const box = document.createElement('div');
      box.id = 'guideShare';
      box.style.cssText = 'margin:calc(-1 * var(--s-4)) 0 var(--s-6)';
      const refQs = g.referral ? new URLSearchParams(Object.entries({ occasion: g.referral.occasion || '', need: g.referral.need || '' }).filter(([, x]) => x)).toString() : '';
      const ref = g.referral && /^[a-z]*$/.test(g.referral.occasion || '') && /^[a-z,]*$/.test(g.referral.need || '')
        ? `<div class="card" style="margin-top:var(--s-4);padding:14px 16px;border:1px solid var(--gold-soft,#e6dcbf);display:flex;gap:12px;align-items:center;flex-wrap:wrap">
            <span style="font-size:1.4rem" aria-hidden="true">🤝</span>
            <span style="flex:1;min-width:200px">${L ? '<strong>¿Prefiere que la Cámara lo conecte?</strong> Díganos qué está planeando y la oficina le recomendará negocios miembros.' : '<strong>Rather the Chamber connected you?</strong> Tell us what you are planning and the office will recommend member businesses.'}</span>
            <a class="btn btn--gold btn--sm" href="${L ? '/es' : ''}/referral.html${refQs ? '?' + refQs : ''}">${L ? 'Pedir una recomendación →' : 'Request a referral →'}</a>
          </div>` : '';
      box.innerHTML = shareMenu(gt, location.origin + location.pathname) + ref;
      introEl.insertAdjacentElement('afterend', box);
    }

    initFeaturedSlot('guide:' + g.slug, '#guideFeatured', { depth });

    let members = [];
    try { members = (await getJSON(ChamberAPI.url('/api/members'))).members || []; } catch (e) {}
    // Occasion guides (dining, holiday, meeting spaces — Oct 2026) add curated
    // sections, an Ask Wendy box, member deals and related guides. Guides
    // without those fields render exactly as before.
    const sectionMembers = renderGuideSections(g, members, depth);
    const cats = new Set((g.categories || []).map((c) => c.toLowerCase()));
    const kws = (g.keywords || []).map((k) => k.toLowerCase());
    const matches = members.filter((m) => {
      const mcats = [m.category].concat(m.categories || []).filter(Boolean).map((c) => c.toLowerCase());
      if (mcats.some((c) => cats.has(c))) return true;
      const hay = [m.name, m.category, m.tagline, m.typeOfBusiness, (m.keywords || []).join(' '), (m.tags || []).join(' ')].filter(Boolean).join(' ').toLowerCase();
      return kws.some((k) => hay.includes(k));
    }).sort((a, b) => String(a.name).localeCompare(String(b.name)));

    const grid = document.getElementById('guideMembers');
    const count = document.getElementById('guideCount');
    if (count) count.textContent = matches.length ? `${matches.length} ${matches.length === 1 ? tr('business') : tr('businesses')}` : '';
    const upJoin = '../'.repeat(depth) + (L ? 'es/join.html' : 'join.html');
    const render = (list) => {
      grid.innerHTML = list.length
        ? list.map((m) => memberTile(m, depth)).join('')
        : `<div class="notice">${L ? '¿Conoce un negocio que pertenece aquí?' : 'No member businesses in this guide yet — know one that belongs here?'} <a href="${upJoin}">${L ? 'Invítelo a unirse →' : 'Invite them to join →'}</a></div>`;
    };
    // A sectioned guide with no categories/keywords of its own is complete in
    // its sections — skip the "every member" list instead of showing "none yet".
    const hasRules = (g.categories || []).length || (g.keywords || []).length;
    const allBlock = document.getElementById('guideAllBlock');
    if (sectionMembers.length && !hasRules) {
      if (allBlock) allBlock.hidden = true;
    } else {
      if (sectionMembers.length) { const h = document.getElementById('guideAllHead'); if (h) h.hidden = false; }
      render(matches);
    }
    const sb = document.getElementById('guideSearch');
    if (sb) sb.addEventListener('input', () => {
      const q = sb.value.trim().toLowerCase();
      render(!q ? matches : matches.filter((m) => [m.name, m.category, m.neighborhood, m.tagline, (m.keywords || []).join(' ')].filter(Boolean).join(' ').toLowerCase().includes(q)));
    });

    const inGuide = new Set(sectionMembers.concat(matches).map((m) => m.id));
    initGuideAsk(g, inGuide, depth);
    initGuideDeals(g, inGuide, depth);
    initGuideRelated(g, depth);
  }

  // Curated occasion sections. Each lists member slugs in the editor's order,
  // then appends any other member whose category is in the section's
  // `categories`, so a new caterer shows up under "Office catering" the day the
  // office approves them. A slug that no longer resolves (member left) simply
  // drops out. Returns every member shown, de-duplicated.
  function renderGuideSections(g, members, depth) {
    const box = document.getElementById('guideSections');
    if (!box || !Array.isArray(g.sections) || !g.sections.length) return [];
    const L = LANG === 'es';
    const bySlug = new Map(members.filter((m) => m.slug).map((m) => [m.slug, m]));
    const shown = new Map();
    const parts = [];
    for (const sec of g.sections) {
      const list = [];
      const seen = new Set();
      for (const slug of sec.members || []) {
        const m = bySlug.get(slug);
        if (m && !seen.has(m.id)) { seen.add(m.id); list.push(m); }
      }
      const scats = new Set((sec.categories || []).map((c) => c.toLowerCase()));
      if (scats.size) {
        members
          .filter((m) => !seen.has(m.id) && [m.category].concat(m.categories || []).filter(Boolean).some((c) => scats.has(c.toLowerCase())))
          .sort((a, b) => String(a.name).localeCompare(String(b.name)))
          .forEach((m) => { seen.add(m.id); list.push(m); });
      }
      if (!list.length) continue;
      list.forEach((m) => shown.set(m.id, m));
      const title = (L && sec.title_es) || sec.title;
      const blurb = (L && sec.blurb_es) || sec.blurb;
      parts.push({ id: sec.id, title, html: `
        <section class="guide-section" ${sec.id ? `id="${esc(sec.id)}"` : ''} style="margin-bottom:var(--s-7);scroll-margin-top:90px">
          <h2 style="margin:0 0 6px">${esc(title)}</h2>
          ${blurb ? `<p class="member-tile__meta" style="max-width:68ch;margin:0 0 var(--s-4)">${esc(blurb)}</p>` : ''}
          <div class="grid grid-3" style="gap:var(--s-4)">${list.map((m) => memberTile(m, depth)).join('')}</div>
        </section>` });
    }
    if (!parts.length) return [];
    const jump = parts.filter((x) => x.id).map((x) => `<a class="chip" href="#${esc(x.id)}">${esc(x.title)}</a>`).join('');
    box.innerHTML = (jump ? `<nav class="chips" aria-label="${L ? 'Secciones' : 'Sections'}" style="margin-bottom:var(--s-6)">${jump}</nav>` : '')
      + parts.map((x) => x.html).join('');
    box.hidden = false;
    return [...shown.values()];
  }

  // Ask Wendy, scoped to the guide. Picks from this guide come first; if Wendy
  // only finds members outside it, her answer still shows with those picks.
  function initGuideAsk(g, inGuide, depth) {
    const box = document.getElementById('guideAsk');
    if (!box || !g.ask) return;
    const L = LANG === 'es';
    const ph = (L && g.ask.placeholder_es) || g.ask.placeholder || '';
    box.innerHTML = `
      <div class="card" style="padding:18px 20px;margin-bottom:var(--s-6);background:var(--cream-deep,#f3ecda);border:1px solid var(--gold-soft,#e6dcbf)">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap"><span style="font-size:1.3rem" aria-hidden="true">💬</span><strong>${L ? 'Pregúntele a Wendy' : 'Ask Wendy'}</strong> <span class="member-tile__meta">${L ? '— la conserje de la Cámara. Solo recomienda miembros.' : '— the Chamber concierge. She only recommends members.'}</span></div>
        <form id="guideAskForm" style="display:flex;gap:8px;flex-wrap:wrap">
          <input id="guideAskInput" maxlength="300" aria-label="${L ? 'Su pregunta para Wendy' : 'Your question for Wendy'}" placeholder="${esc(ph)}" style="flex:1;min-width:220px;padding:11px 14px;border:1px solid var(--gold-soft,#e6dcbf);border-radius:10px;font:inherit" />
          <button class="btn btn--forest" type="submit">${L ? 'Preguntar' : 'Ask Wendy'}</button>
        </form>
        <div id="guideAskOut" style="margin-top:12px" aria-live="polite"></div>
      </div>`;
    box.hidden = false;
    document.getElementById('guideAskForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = document.getElementById('guideAskInput').value.trim();
      const out = document.getElementById('guideAskOut');
      if (!q) return;
      out.innerHTML = `<p class="member-tile__meta">${L ? 'Wendy está buscando…' : 'Wendy is looking…'}</p>`;
      try {
        const r = await (await fetch(ChamberAPI.url('/api/concierge'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: q.slice(0, 400), context: g.ask.context || '' }) })).json();
        const all = r.members || [];
        const picks = all.filter((m) => inGuide.has(m.id)).concat(all.filter((m) => !inGuide.has(m.id))).slice(0, 3);
        out.innerHTML = `<p style="margin:0">${esc(r.answer || r.error || '')}</p>`
          + (picks.length ? `<div class="grid grid-3 mt-3" style="gap:var(--s-4)">${picks.map((m) => memberTile(m, depth)).join('')}</div>` : '')
          // Sections of THIS guide are already on the page; link the others.
          + wendyExtras({ ...r, sections: (r.sections || []).filter((x) => x.slug !== g.slug), guides: (r.guides || []).filter((x) => x.slug !== g.slug) });
      } catch (err) {
        out.innerHTML = `<p class="member-tile__meta">${L ? 'Wendy no está disponible ahora. Llame a la Cámara al (818) 347-4737.' : 'Wendy is unavailable right now. Call the Chamber at (818) 347-4737.'}</p>`;
      }
    });
  }

  // Member deals from businesses in this guide (Diana, Oct 12 2026: teach
  // members to post holiday corporate deals). Deals whose text matches the
  // guide's `highlight` words sort first. With none posted, the box still
  // invites members to post one.
  async function initGuideDeals(g, inGuide, depth) {
    const box = document.getElementById('guideDeals');
    if (!box || !g.deals) return;
    const L = LANG === 'es';
    let offers = [];
    try { offers = (await getJSON(ChamberAPI.url('/api/posts?type=discount'))).posts || []; } catch (e) {}
    let hi = null;
    try { hi = g.deals.highlight ? new RegExp(g.deals.highlight, 'i') : null; } catch (e) { hi = null; }
    const mine = offers.filter((p) => p.memberId && inGuide.has(p.memberId));
    const score = (p) => (hi && hi.test((p.title || '') + ' ' + (p.body || ''))) ? 0 : 1;
    mine.sort((a, b) => score(a) - score(b));
    const title = (L && g.deals.title_es) || g.deals.title || (L ? 'Ofertas de miembros' : 'Member deals');
    const cta = (L && g.deals.cta_es) || g.deals.cta || (L ? '¿Es miembro? Publique su oferta' : 'Chamber members: post your deal');
    const post = '/member/post.html';
    box.innerHTML = `
      <section style="margin-bottom:var(--s-7)">
        <h2 style="margin:0 0 6px">${esc(title)}</h2>
        <p class="member-tile__meta" style="margin:0 0 var(--s-4)"><a href="${post}">${esc(cta)} →</a></p>
        ${mine.length
          ? `<div class="grid grid-3" style="gap:var(--s-4)">${mine.slice(0, 9).map(offerCard).join('')}</div>`
          : `<div class="notice">${L ? 'Las ofertas de los miembros aparecerán aquí en cuanto se publiquen.' : 'Member deals appear here as soon as they are posted.'}</div>`}
      </section>`;
    box.hidden = false;
  }

  // Cards linking to sibling guides named in `related`.
  async function initGuideRelated(g, depth) {
    const box = document.getElementById('guideRelated');
    if (!box || !Array.isArray(g.related) || !g.related.length) return;
    const L = LANG === 'es';
    let guides = [];
    try { guides = (await getJSON(ChamberAPI.url('/api/guides'))).guides || []; } catch (e) {}
    const list = g.related.map((s) => guides.find((x) => x.slug === s)).filter(Boolean);
    if (!list.length) return;
    const base = L ? '/es/guides/' : '/guides/';
    box.innerHTML = `
      <h2 style="margin:var(--s-7) 0 var(--s-4)">${L ? 'Más guías' : 'More guides'}</h2>
      <div class="grid grid-3" style="gap:var(--s-4)">${list.map((x) => `
        <a class="card card--hover guide-card" href="${base}${esc(x.slug)}">
          ${guideCardArt(x)}
          <h3 style="margin:6px 0 4px">${esc((L && x.title_es) || x.title)}</h3>
          <p class="member-tile__meta" style="margin:0">${esc((L && x.lede_es) || x.lede || '')}</p>
        </a>`).join('')}</div>`;
    box.hidden = false;
  }

  // ── Real estate (member-submitted listings, admin-approved) ──
  function listingCard(p) {
    const meta = p.meta || {};
    const facts = [meta.price, meta.beds && `${meta.beds} bd`, meta.baths && `${meta.baths} ba`, meta.sqft && `${Number(String(meta.sqft).replace(/[^\d]/g, '')) ? Number(String(meta.sqft).replace(/[^\d]/g, '')).toLocaleString() : meta.sqft} sq ft`].filter(Boolean);
    return `
      <article class="card card--hover listing-card">
        ${p.imageUrl ? `<img class="listing-card__img" src="${esc(p.imageUrl)}" alt="" loading="lazy">` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:6px">
          <span class="badge badge--gold">${esc(tr(meta.listingType) || 'Listing')}</span>
          <span class="badge">${esc(meta.dealType || '')}</span>
        </div>
        <h3 style="margin:0 0 4px">${esc(p.title)}</h3>
        ${meta.address ? `<div class="member-tile__meta">📍 ${esc(meta.address)}</div>` : ''}
        ${facts.length ? `<div class="listing-card__facts">${facts.map(esc).join(' · ')}</div>` : ''}
        <p class="mt-2">${esc(p.body || '')}</p>
        ${p.authorName ? `<div class="member-tile__meta mt-2">${tr('Listed by')} ${p.memberId ? `<a href="/members/profile.html?id=${esc(p.memberId)}">${esc(p.authorName)}</a>` : esc(p.authorName)}</div>` : ''}
        ${p.ctaUrl ? `<a class="btn btn--gold btn--sm mt-3" href="${esc(p.ctaUrl)}" target="_blank" rel="noopener">${esc(p.ctaLabel || tr('Details'))}</a>` : ''}
      </article>`;
  }
  async function initRealEstate() {
    const L = LANG === 'es';
    initFeaturedSlot('real-estate', '#reFeatured', { depth: 0 });
    const grid = document.getElementById('reList');
    const countEl = document.getElementById('reCount');
    let listings = [];
    try { listings = (await getJSON(ChamberAPI.url('/api/posts?type=listing'))).posts || []; } catch (e) {}
    // Realtor members directory strip
    try {
      const members = (await getJSON(ChamberAPI.url('/api/members'))).members || [];
      const realtors = members.filter((m) => /real estate|realtor|broker/i.test([m.category, ...(m.categories || [])].filter(Boolean).join(' ')))
        .sort((a, b) => String(a.name).localeCompare(String(b.name)));
      const rgrid = document.getElementById('reAgents');
      if (rgrid && realtors.length) {
        rgrid.innerHTML = realtors.map((m) => memberTile(m, 0)).join('');
        const rc = document.getElementById('reAgentsCount');
        if (rc) rc.textContent = `${realtors.length} ${L ? 'profesionales miembros' : 'member professionals'}`;
      }
    } catch (e) {}
    let tab = 'all';
    const render = () => {
      const list = tab === 'all' ? listings : listings.filter((p) => (p.meta && p.meta.listingType) === tab);
      if (countEl) countEl.textContent = list.length ? `${list.length} ${list.length === 1 ? tr('active listing') : tr('active listings')}` : '';
      grid.innerHTML = list.length
        ? list.map(listingCard).join('')
        : (L ? `<div class="notice">Aún no hay anuncios. Los agentes miembros publican gratis desde el <a href="/member/post.html">portal de miembros</a> — y cualquier agente del West Valley puede <a href="/es/join.html">unirse a la Cámara</a> para anunciar aquí.</div>`
             : `<div class="notice">No ${tab === 'all' ? '' : tab.toLowerCase() + ' '}listings yet. Realtor members can post listings free from the <a href="/member/post.html">member portal</a> — and any West Valley realtor can <a href="/join.html">join the Chamber</a> to list here.</div>`);
    };
    document.querySelectorAll('[data-re-tab]').forEach((b) => b.addEventListener('click', () => {
      tab = b.getAttribute('data-re-tab');
      document.querySelectorAll('[data-re-tab]').forEach((x) => x.classList.toggle('chip--active', x === b));
      render();
    }));
    render();
  }

  /* ── Wendy's extras (Nov 2026) ─────────────────────────────
     Under any Ask Wendy answer: the guide sections that fit the question and,
     when the visitor is planning something, the referral request with their
     occasion and needs already ticked. The concierge returns both. */
  /* The Chamber's own page for a question about the Chamber (donate, join,
     pay, sponsor, contact…), shown first and as a button (Dec 31 2026: Diana
     asked Wendy how to donate and was sent to member nonprofits). */
  function chamberPageButtons(pages) {
    const L = LANG === 'es';
    const ok = (u) => typeof u === 'string' && /^\/[\w\-\/.]+(\?[\w=&-]+)?$/.test(u);
    const btns = (pages || []).filter((p) => ok(p.url)).slice(0, 3).map((p, i) =>
      `<a class="btn ${i ? 'btn--ghost' : 'btn--gold'} btn--sm" href="${esc(L && ok(p.url_es) ? p.url_es : p.url)}">${esc(p.emoji || '')} ${esc((L && p.title_es) || p.title)} →</a>`);
    return btns.length ? `<div class="btn-row" style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap">${btns.join('')}</div>` : '';
  }

  function wendyExtras(r) {
    const L = LANG === 'es';
    const gbase = L ? '/es/guides/' : '/guides/';
    const secs = (r.sections || []).slice(0, 3).map((s) => `<a class="chip" href="${gbase}${esc(s.slug)}#${esc(s.sectionId)}">${esc(s.emoji || '📘')} ${esc((L && s.title_es) || s.title)}<span class="member-tile__meta" style="margin-left:4px">· ${esc((L && s.guideTitle_es) || s.guideTitle)}</span></a>`);
    const guides = secs.length ? [] : (r.guides || []).slice(0, 2).map((g) => `<a class="chip" href="${gbase}${esc(g.slug)}">${esc(g.emoji || '📘')} ${esc((L && g.title_es) || g.title)}</a>`);
    const links = secs.concat(guides);
    const ref = r.referral && r.referral.suggest && /^\/referral\.html(\?[\w=&%,.-]*)?$/.test(r.referral.url || '')
      ? `<div class="card" style="margin-top:12px;padding:14px 16px;border:1px solid var(--gold-soft,#e6dcbf);display:flex;gap:12px;align-items:center;flex-wrap:wrap">
          <span style="font-size:1.4rem" aria-hidden="true">🤝</span>
          <span style="flex:1;min-width:200px">${L ? '<strong>¿Está planeando algo?</strong> Cuéntele a la Cámara qué necesita y la oficina lo conectará con los negocios miembros adecuados.' : '<strong>Planning something?</strong> Tell the Chamber what you need and the office will connect you with the right member businesses.'}</span>
          <a class="btn btn--gold btn--sm" href="${L ? '/es' : ''}${esc(r.referral.url)}">${L ? 'Pedir una recomendación →' : 'Request a referral →'}</a>
        </div>` : '';
    return chamberPageButtons(r.pages) + (links.length ? `<div style="margin-top:12px"><div class="member-tile__meta" style="font-size:.72rem;text-transform:uppercase;letter-spacing:.04em;margin-bottom:6px">${L ? 'En las guías' : 'In the guides'}</div><div class="chips">${links.join('')}</div></div>` : '') + ref;
  }

  /* ── Referral request (/referral.html, Nov 2026) ──────────
     Diana once connected Tim Gaspar's wife with a DJ through the Chamber. This
     is that, as a form: what they are planning, when, how many, roughly what
     budget and which services, so the office can match them to members. It
     goes to Formspree and to Admin → Inquiries (kind "referral"), and the
     server emails the office every one. Ticked boxes carry English values on
     the Spanish page too, so the office reads one language. */
  function initReferral() {
    const form = document.getElementById('refForm');
    if (!form) return;
    const L = LANG === 'es';
    const msg = document.getElementById('refMsg');
    mountTurnstile(form);
    const params = new URLSearchParams(location.search);
    const occ = form.querySelector('[name="occasion"]');
    const want = params.get('occasion');
    if (occ && want) [...occ.options].forEach((o) => { if (o.dataset.key === want) occ.value = o.value; });
    const needs = new Set(String(params.get('need') || '').split(',').filter(Boolean));
    form.querySelectorAll('[name="need"]').forEach((c) => { if (needs.has(c.dataset.key)) c.checked = true; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const hp = form.querySelector('[name="_gotcha"]');
      if (hp && hp.value) { msg.hidden = false; msg.textContent = L ? 'Gracias, recibimos su solicitud.' : 'Thank you, your request is in.'; return; }
      if (!form.reportValidity()) return;
      const fd = new FormData(form);
      const v = (k) => String(fd.get(k) || '').trim();
      const services = fd.getAll('need');
      const connect = form.querySelector('[name="connect"]:checked');
      const lines = [
        `OCCASION: ${v('occasion') || '—'}`,
        `DATE: ${v('date') || 'Not set yet'}${v('flexible') ? ' (flexible)' : ''}`,
        `GUESTS: ${v('guests') || '—'}`,
        `AREA: ${v('area') || '—'}`,
        `BUDGET: ${v('budget') || '—'}`,
        `LOOKING FOR: ${services.length ? services.join(', ') : '—'}`,
        `HOW TO CONNECT: ${connect ? connect.value : '—'}`,
        `BEST WAY TO REACH THEM: ${v('contactBy') || '—'}`,
        `CHAMBER MEMBER: ${v('member') || '—'}`,
        `HEARD ABOUT US: ${v('heard') || '—'}`,
        `PAGE LANGUAGE: ${L ? 'Spanish' : 'English'}`,
        '',
        `DETAILS: ${v('details') || '—'}`,
      ];
      const payload = {
        kind: 'referral',
        reason: `Referral request — ${v('occasion') || 'Other'}`.slice(0, 120),
        name: v('name'), email: v('email'), phone: v('phone'), company: v('company'),
        message: lines.join('\n'),
      };
      const token = form.querySelector('[name="cf-turnstile-response"]');
      if (token) payload['cf-turnstile-response'] = token.value;
      const btn = form.querySelector('button[type="submit"]');
      const label = btn.textContent; btn.disabled = true; btn.textContent = L ? 'Enviando…' : 'Sending…';
      let sent = false;
      try {
        const fsP = fetch(leadFsEndpoint('referral'), {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ _subject: `${payload.reason} — ${payload.name}`, name: payload.name, email: payload.email, phone: payload.phone, company: payload.company, message: payload.message }),
        }).then((r) => r.ok).catch(() => false);
        const apiP = fetch(ChamberAPI.url('/api/contact'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
          .then(async (r) => { try { return !!(await r.json()).ok; } catch (err) { return r.ok; } }).catch(() => false);
        const [fsOk, apiOk] = await Promise.all([fsP, apiP]);
        msg.hidden = false;
        if (fsOk || apiOk) {
          sent = true;
          form.querySelectorAll('input,select,textarea,button').forEach((el) => { el.disabled = true; });
          msg.style.borderColor = 'var(--green)';
          msg.innerHTML = L
            ? '<strong>¡Recibido!</strong> La oficina de la Cámara tiene su solicitud y se comunicará con usted para conectarlo con los negocios miembros. Mientras tanto, vea la <a href="/es/guides/plan-an-event-west-valley">guía para organizar eventos</a>.'
            : '<strong>Request received.</strong> The Chamber office has it and will be in touch to connect you with member businesses. In the meantime, browse the <a href="/guides/plan-an-event-west-valley">event planning guide</a>.';
          if (window.wvTrack) window.wvTrack('generate_lead', { lead_type: 'referral_request', currency: 'USD', value: 0 });
          msg.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          msg.style.borderColor = 'var(--red)';
          msg.textContent = L ? 'No se pudo enviar. Llame a la Cámara al (818) 347-4737.' : 'Sorry, that didn’t go through. Please call the Chamber at (818) 347-4737.';
        }
      } catch (err) {
        msg.hidden = false; msg.style.borderColor = 'var(--red)';
        msg.textContent = L ? 'Error de red. Llame a la Cámara al (818) 347-4737.' : 'Network error. Please call the Chamber at (818) 347-4737.';
      } finally {
        // Sent: the form stays locked. Not sent: the button comes back for a retry.
        if (!sent) { btn.disabled = false; btn.textContent = label; }
        resetTurnstile(form);
      }
    });
  }

  /* ── Explore the West Valley (/explore.html, Nov 2026) ────
     One box over every guide, guide section and member: results update as the
     visitor types (/api/explore), and pressing Enter asks Wendy for a
     recommendation on top. */
  function initExplore() {
    const form = document.getElementById('exploreForm');
    if (!form) return;
    const L = LANG === 'es';
    const input = document.getElementById('exploreQ');
    const out = document.getElementById('exploreOut');
    const wendy = document.getElementById('exploreWendy');
    const gbase = L ? '/es/guides/' : '/guides/';
    let seq = 0;
    const render = (r) => {
      const secs = (r.sections || []).map((s) => `
        <a class="card card--hover" href="${gbase}${esc(s.slug)}#${esc(s.sectionId)}" style="display:block;padding:14px 16px;text-decoration:none">
          <div class="member-tile__meta">${esc(s.emoji || '📘')} ${esc((L && s.guideTitle_es) || s.guideTitle)}</div>
          <strong style="display:block;margin:4px 0 2px">${esc((L && s.title_es) || s.title)}</strong>
          <span class="member-tile__meta">${s.count} ${s.count === 1 ? (L ? 'negocio miembro' : 'member business') : (L ? 'negocios miembros' : 'member businesses')} →</span>
        </a>`).join('');
      const guides = (r.guides || []).map((g) => `<a class="chip" href="${gbase}${esc(g.slug)}">${esc(g.emoji || '📘')} ${esc((L && g.title_es) || g.title)}</a>`).join('');
      const mem = (r.members || []).slice(0, 6).map((m) => memberTile(m, 0)).join('');
      const pagesTop = chamberPageButtons(r.pages);
      out.innerHTML = (pagesTop ? `<div style="margin-bottom:var(--s-5)">${pagesTop}</div>` : '')
        + (secs ? `<h2 style="margin:0 0 var(--s-4)">${L ? 'En las guías' : 'In the guides'}</h2><div class="grid grid-3" style="gap:var(--s-4);margin-bottom:var(--s-5)">${secs}</div>` : '')
        + (guides ? `<div class="chips" style="margin-bottom:var(--s-6)">${guides}</div>` : '')
        + (mem ? `<h2 style="margin:0 0 var(--s-4)">${L ? 'Negocios miembros' : 'Member businesses'}</h2><div class="grid grid-3" style="gap:var(--s-4)">${mem}</div>` : '')
        + (!pagesTop && !secs && !guides && !mem ? `<div class="notice">${L ? 'Nada todavía con esas palabras. Pruebe otras, o pídale a la Cámara una recomendación.' : 'Nothing yet for those words. Try others, or ask the Chamber for a referral.'}</div>` : '')
        + wendyExtras({ referral: r.referral });
      out.hidden = false;
    };
    const search = async (q) => {
      const my = ++seq;
      if (!q) { out.hidden = true; out.innerHTML = ''; return; }
      try {
        const r = await getJSON(ChamberAPI.url('/api/explore?q=' + encodeURIComponent(q)));
        if (my === seq) render(r);
      } catch (e) { /* the typed search is a convenience; Enter still asks Wendy */ }
    };
    let t = null;
    input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => search(input.value.trim()), 300); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      clearTimeout(t); search(q);
      try { history.replaceState(null, '', '?q=' + encodeURIComponent(q)); } catch (err) { /* cosmetic */ }
      if (!wendy) return;
      wendy.hidden = false;
      wendy.innerHTML = `<p class="member-tile__meta">${L ? 'Wendy está buscando…' : 'Wendy is looking…'}</p>`;
      try {
        const r = await (await fetch(ChamberAPI.url('/api/concierge'), { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: (L ? q + ' (responde en español)' : q).slice(0, 400), context: 'exploring the West Valley: eat, stay, meet, celebrate, family fun' }) })).json();
        wendy.innerHTML = `<div class="card" style="background:var(--forest,#1f4d3a);color:#fff;padding:14px 16px"><strong>💬 Wendy:</strong> ${esc(r.answer || r.error || '')}</div>`
          + chamberPageButtons(r.pages)
          + ((r.members || []).length ? `<div class="grid grid-3 mt-3" style="gap:var(--s-4)">${r.members.slice(0, 3).map((m) => memberTile(m, 0)).join('')}</div>` : '');
      } catch (err) {
        wendy.innerHTML = `<p class="member-tile__meta">${L ? 'Wendy no está disponible ahora.' : 'Wendy is unavailable right now.'}</p>`;
      }
    });
    const q0 = new URLSearchParams(location.search).get('q');
    if (q0) { input.value = q0.slice(0, 200); search(input.value.trim()); }
    const sh = document.getElementById('exploreShare');
    if (sh) sh.innerHTML = shareMenu(document.title.split(' — ')[0], location.origin + location.pathname);
  }

  return { initHome, initEventView, initDirectory, initNewMembers, initProfile, initEvents, initCheckout, initLeadForm, initJobs, initDeals, initCommunity, initNews, initBizBuzz, initBoard, initLeaders, initDining, offerCard, postCard, newsCard, memberTile, eventCard, eventPreviewCard, initLeaderBanner, initGroups, initGroupView, initGallery, initVideos, initAlbumView, initPayPortal, initAmbassadors, initFeaturedSlot, joinCtaHtml, mountJoinCta, initGuides, initGuideView, initRealEstate, initReferral, initExplore, wendyExtras, chamberPageButtons, getJSON, esc };
})();

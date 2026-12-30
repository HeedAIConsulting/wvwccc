/* ============================================================
   WVWCCC Admin Console — shell + page logic (vanilla)
   ============================================================ */
window.Admin = (function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const apiBase = (window.ChamberAPI ? ChamberAPI.url('') : '');
  /* Artwork imported from the old website is stored as a path relative to the
     site root — "assets/events/11262.jpg". The public pages resolve that
     correctly because they know their own depth. The admin pages live under
     /admin/, so the very same string asked the server for
     /admin/assets/events/11262.jpg, got a 404, and drew a broken image box on
     the event — which is what Felicia was looking at on the Oct 21 Food & Wine
     event while editing it (her session, Sep 15 2026). 23 event images and 2
     flyers on the live site are stored this way. Anything already absolute,
     rooted, or a data/blob URL passes through untouched. */
  const adminSrc = (u) => {
    const v = String(u == null ? '' : u).trim();
    if (!v || /^(https?:|data:|blob:|\/)/i.test(v)) return v;
    return '/' + v.replace(/^\.?\//, '');
  };

  // Downscale an image File to a JPEG data URL (keeps uploads small + within vision limits).
  function downscaleImage(file, maxDim = 1600, quality = 0.85) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const img = new Image();
        img.onload = () => {
          let w = img.width, h = img.height;
          const scale = Math.min(1, maxDim / Math.max(w, h));
          w = Math.round(w * scale); h = Math.round(h * scale);
          const c = document.createElement('canvas'); c.width = w; c.height = h;
          c.getContext('2d').drawImage(img, 0, 0, w, h);
          resolve(c.toDataURL('image/jpeg', quality));
        };
        img.onerror = reject; img.src = fr.result;
      };
      fr.onerror = reject; fr.readAsDataURL(file);
    });
  }

  async function api(pathname, opts = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    const res = await fetch(apiBase + pathname, { credentials: 'same-origin', ...opts, headers });
    if (res.status === 401 || res.status === 403) {
      // not signed in (or not staff) → send to staff login
      location.href = '../auth/staff-login.html';
      throw new Error('auth required');
    }
    if (!res.ok) throw new Error(`${pathname} → ${res.status}`);
    return res.json();
  }

  // Sign out — clears the session cookie server-side, then back to staff login.
  // Direct fetch (not api()) so a stale session 401 doesn't hijack the redirect.
  async function logout() {
    try { await fetch(apiBase + '/api/auth/logout', { method: 'POST', credentials: 'same-origin' }); } catch (e) {}
    location.href = '../auth/staff-login.html';
  }

  const NAV = [
    { grp: 'Manage' },
    { href: 'index.html', icon: '▦', label: 'Dashboard', key: 'dashboard' },
    { href: 'members.html', icon: '◉', label: 'Members', key: 'members' },
    { href: 'membership.html', icon: '📋', label: 'Membership', key: 'membership' },
    { href: 'board.html', icon: '★', label: 'Board & Officers', key: 'board' },
    { href: 'renewals.html', icon: '↻', label: 'Renewals', key: 'renewals' },
    { href: 'approvals.html', icon: '✓', label: 'Approvals', key: 'approvals' },
    { href: 'events.html', icon: '◆', label: 'Events', key: 'events' },
    { href: 'ribbon-cuttings.html', icon: '✂', label: 'Ribbon Cuttings', key: 'ribbon' },
    { href: 'groups.html', icon: '◎', label: 'Groups', key: 'groups' },
    { href: 'ambassadors.html', icon: '🏅', label: 'Ambassadors', key: 'ambassadors' },
    { href: 'content.html', icon: '✎', label: 'Content', key: 'content' },
    { href: 'images.html', icon: '🖼', label: 'Image Library', key: 'images' },
    { href: 'albums.html', icon: '📸', label: 'Photo Albums', key: 'albums' },
    { href: 'slides.html', icon: '▭', label: 'Homepage Management', key: 'slides' },
    { href: 'sponsorships.html', icon: '★', label: 'Sponsorships', key: 'sponsorships' },
    { href: 'leader-banner.html', icon: '▦', label: 'Leader Banner', key: 'leader-banner' },
    { href: 'ai-assistant.html', icon: '✦', label: 'AI Assistant', key: 'assistant' },
    { href: 'ai-assistant.html?tpl=1', icon: '❏', label: 'Email Templates', key: 'templates' },
    { href: 'tools.html', icon: '⚒', label: 'Tools', key: 'tools' },
    { href: 'users.html', icon: '⚷', label: 'Users & Roles', key: 'users' },
    { grp: 'Revenue & contact' },
    { href: 'payments.html', icon: '$', label: 'Pay Log', key: 'payments' },
    { href: 'leads.html', icon: '✉', label: 'Inquiries', key: 'leads' },
    { grp: 'Live pages' },
    { href: '../leadership.html', icon: '↗', label: 'Board & Leadership', ext: true },
    { href: '../members/directory.html', icon: '↗', label: 'Directory', ext: true },
    { grp: 'Help' },
    { href: 'about.html', icon: 'ⓘ', label: 'About / Support', key: 'about' },
  ];

  function mountShell(active) {
    document.body.classList.add('admin');
    const side = document.querySelector('[data-admin-nav]');
    if (side) {
      side.innerHTML = `
        <div class="admin-brand">
          <img src="../images/wvwccc-logo-200.png" alt="WVWCCC" />
          <div><b>WVWCCC</b><span>Admin Console</span></div>
        </div>
        <nav class="admin-nav">
          ${NAV.map((n) => n.grp
            ? `<div class="grp">${esc(n.grp)}</div>`
            : `<a href="${n.href}" ${n.ext ? 'target="_blank" rel="noopener" title="Opens the live website page in a new tab"' : ''} class="${n.key === active ? 'active' : ''}"><span class="ico">${n.icon}</span>${esc(n.label)}</a>`).join('')}
        </nav>
        <div class="admin-sidebar__foot">
          <a href="../index.html">↗ View live site</a>
          <button type="button" class="admin-logout" data-admin-logout>⎋ Sign out</button>
        </div>`;
      const out = side.querySelector('[data-admin-logout]');
      if (out) out.addEventListener('click', logout);
    }
    // Also surface Sign out in the top bar — far more discoverable than the
    // sidebar foot, especially for non-technical staff (Chamber feedback).
    const bar = document.querySelector('.admin-topbar');
    if (bar && !bar.querySelector('[data-admin-omni]')) mountOmniSearch(bar);
    if (bar && !bar.querySelector('[data-admin-logout-top]')) {
      const guide = document.createElement('button');
      guide.type = 'button';
      guide.className = 'admin-logout';
      guide.setAttribute('data-admin-guide', '');
      guide.style.cssText = 'background:var(--gold,#C9A227);color:var(--green-ink,#143c20);border-color:var(--gold,#C9A227);font-weight:600';
      guide.textContent = '❔ Guide';
      guide.addEventListener('click', () => openHelp());
      bar.appendChild(guide);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'admin-logout';
      b.setAttribute('data-admin-logout-top', '');
      b.setAttribute('aria-label', 'Sign out');
      b.textContent = '⎋ Sign out';
      b.addEventListener('click', logout);
      bar.appendChild(b);
    }
    // Wide tables scroll inside their panel instead of stretching the page —
    // an overflowing roster pushed right-edge buttons off-screen at 100% zoom.
    document.querySelectorAll('table.admin-table').forEach((t) => {
      if (t.parentElement.classList.contains('table-scroll')) return;
      if (t.parentElement.getAttribute('style')?.includes('overflow-x')) return;
      const w = document.createElement('div');
      w.className = 'table-scroll';
      t.parentNode.insertBefore(w, t);
      w.appendChild(t);
    });
    // First visit: auto-open the help assistant once (reopen anytime via ❔ Guide).
    try { if (!localStorage.getItem('wv_admin_tour_seen')) { openHelp(); localStorage.setItem('wv_admin_tour_seen', '1'); } } catch (e) {}
    // If we arrived via a "Show me" link, highlight the relevant control.
    helpHighlight();
  }

  // ── Global quick search (every admin page, per Diana) ──
  // One box that looks across members, events, payments, and inquiries and
  // jumps straight to the match. Data loads once on first focus, then filters
  // as you type — no extra clicks.
  let _omniData = null;
  async function omniLoad() {
    if (_omniData) return _omniData;
    const [members, events, orders, leads] = await Promise.all([
      api('/api/admin/members').then((r) => r.members || []).catch(() => []),
      api('/api/admin/events').then((r) => r.events || []).catch(() => []),
      api('/api/admin/orders').then((r) => r.orders || []).catch(() => []),
      api('/api/admin/leads').then((r) => r.leads || []).catch(() => []),
    ]);
    _omniData = { members, events, orders, leads };
    return _omniData;
  }
  function mountOmniSearch(bar) {
    const wrap = document.createElement('div');
    wrap.setAttribute('data-admin-omni', '');
    wrap.style.cssText = 'position:relative;flex:1 1 260px;max-width:420px;margin-left:auto';
    wrap.innerHTML = `
      <input type="search" placeholder="🔎 Quick search — members, events, payments, inquiries…" autocomplete="off"
        style="width:100%;padding:9px 12px;border:1.5px solid var(--line,#d8d2bf);border-radius:10px;font:inherit;font-size:.88rem" />
      <div data-omni-results style="position:absolute;top:calc(100% + 6px);left:0;right:0;background:#fff;border:1px solid var(--line,#d8d2bf);border-radius:12px;box-shadow:0 16px 40px rgba(0,0,0,.16);max-height:60vh;overflow:auto;z-index:400;display:none"></div>`;
    const input = wrap.querySelector('input');
    const panel = wrap.querySelector('[data-omni-results]');
    const rowCss = 'display:flex;gap:8px;align-items:center;padding:9px 12px;text-decoration:none;color:var(--green-ink,#1b3326);border-bottom:1px solid var(--cream-deep,#f3ecda);font-size:.88rem';
    const grpCss = 'font-size:.62rem;letter-spacing:.12em;text-transform:uppercase;color:var(--gold-deep,#8a6d1a);padding:9px 12px 3px;font-weight:700';
    const dateOf = (o) => (o.received || o.created || o.date || '').slice(0, 10);
    async function search(q) {
      q = q.trim().toLowerCase();
      if (q.length < 2) { panel.style.display = 'none'; return; }
      panel.style.display = 'block';
      panel.innerHTML = '<div style="padding:12px;color:var(--slate-mid,#6b7a72)">Searching…</div>';
      const d = await omniLoad();
      const hit = (s) => String(s || '').toLowerCase().includes(q);
      const M = d.members.filter((m) => hit(m.name) || hit(m.contactName) || hit(m.email) || hit(m.category) || hit(m.phone)).slice(0, 6);
      const E = d.events.filter((e) => hit(e.title) || hit(e.venue) || hit(e.category) || hit(e.date)).slice(0, 6);
      const O = d.orders.filter((o) => hit(o.name) || hit(o.email) || hit(o.sku) || hit(o.transactionId) || hit(String(o.amount))).slice(0, 6);
      const L = d.leads.filter((l) => hit(l.name) || hit(l.email) || hit(l.kind) || hit(l.reason) || hit(l.message) || hit(l.event)).slice(0, 6);
      // "How do I…" tasks from the Guide, so a search for a page or a job
      // ("biz buzz", "welcome letter") lands on the place to do it. Diana,
      // Oct 13 2026: she searched for Biz Buzz here and got "No matches".
      const words = q.split(/\s+/).filter(Boolean);
      const H = HELP.filter((h) => words.every((w) => (h.t + ' ' + h.kw).toLowerCase().includes(w))).slice(0, 4);
      const out = [];
      if (H.length) out.push(`<div style="${grpCss}">How do I…</div>` + H.map((h) =>
        `<a style="${rowCss}" href="${esc(h.href)}?help=${encodeURIComponent(h.id)}"><span>💡</span><span><b>${esc(h.t)}</b><br><span style="color:var(--slate-mid)">${esc(h.tip || '')}</span></span></a>`).join(''));
      if (M.length) out.push(`<div style="${grpCss}">Members</div>` + M.map((m) =>
        `<a style="${rowCss}" href="members.html?focus=${encodeURIComponent(m.id)}"><span>◉</span><span><b>${esc(m.name)}</b>${m.contactName ? ' — ' + esc(m.contactName) : ''}<br><span style="color:var(--slate-mid)">${esc(m.category || '')}</span></span></a>`).join(''));
      if (E.length) out.push(`<div style="${grpCss}">Events</div>` + E.map((e) =>
        `<a style="${rowCss}" href="events.html?focus=${encodeURIComponent(e.id)}"><span>◆</span><span><b>${esc(e.title)}</b><br><span style="color:var(--slate-mid)">${esc(e.date || 'no date')} · ${esc(e.venue || '')}</span></span></a>`).join(''));
      if (O.length) out.push(`<div style="${grpCss}">Payments</div>` + O.map((o) =>
        `<a style="${rowCss}" href="payments.html?q=${encodeURIComponent(q)}"><span>$</span><span><b>$${Number(o.amount || 0).toFixed(2)} — ${esc(o.name || o.email || '')}</b><br><span style="color:var(--slate-mid)">${esc(o.kind || '')} · ${esc(dateOf(o))} · ${esc(o.status || '')}</span></span></a>`).join(''));
      if (L.length) out.push(`<div style="${grpCss}">Inquiries</div>` + L.map((l) => {
        // Membership applications/interest live on their own tab now.
        const sec = leadSection(l);
        const dest = (sec === 'membership' || sec === 'interest') ? 'membership.html' : 'leads.html';
        return `<a style="${rowCss}" href="${dest}?q=${encodeURIComponent(q)}"><span>${sec === 'membership' || sec === 'interest' ? '📋' : '✉'}</span><span><b>${esc(l.name || l.email || 'Inquiry')}</b><br><span style="color:var(--slate-mid)">${esc(l.reason || l.kind || '')} · ${esc(dateOf(l))}</span></span></a>`;
      }).join(''));
      panel.innerHTML = out.length ? out.join('') : '<div style="padding:12px;color:var(--slate-mid,#6b7a72)">No matches. Try a name, event title, amount, email, or what you want to do.</div>';
    }
    let deb;
    input.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(() => search(input.value), 200); });
    input.addEventListener('focus', () => { omniLoad(); if (input.value.trim().length >= 2) search(input.value); });
    document.addEventListener('click', (e) => { if (!wrap.contains(e.target)) panel.style.display = 'none'; });
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { panel.style.display = 'none'; input.blur(); } });
    bar.appendChild(wrap);
  }

  // ── Help assistant: searchable how-to with clickable "Show me" links ──
  const HELP = [
    { id: 'group-add-members', t: 'Add members to a group / Connection Circle', kw: 'group network connection circle roster add member leader join', href: 'groups.html', sel: '#grpMemberSearch', tip: 'Open a group, then search your directory here and click a member to add them. You can also “Add someone manually.”' },
    { id: 'group-manager', t: 'Set a group / network manager', kw: 'group manager rsvp join request leader contact', href: 'groups.html', sel: '#grpMgrSearch', tip: 'Search a member to set as the group’s manager — they receive that group’s join requests and meeting RSVPs.' },
    { id: 'group-leader-access', t: 'Let a group leader run their own group', kw: 'group leader chair manage themselves own members roster access sign in login committee connection circle self', href: 'groups.html', sel: '#grpMgrEmail', tip: 'Put the leader’s email in Manager email and save. They then sign in as a member and get their own Manage group page — roster, group email, meetings and RSVPs. The Groups list shows which leaders can already do this.' },
    { id: 'group-approve', t: 'Approve a “Join this group” request', kw: 'group join request approve pending decline', href: 'groups.html', sel: '#grpPending', tip: 'Edit a group and click Approve or Decline here — it saves right away, no Save group needed.' },
    { id: 'image-library', t: 'Reuse an image you already uploaded', kw: 'image library gallery photo logo reuse upload media council headshot sponsor', href: 'images.html', sel: '#libSearch', tip: 'Every image you have ever uploaded lives here — name and tag them, then pick them anywhere with the 📁 Library button.' },
    { id: 'ambassador-tracker', t: 'See who volunteered and their points', kw: 'ambassador tracker volunteer points tier leaderboard registration check-in greeter shift', href: 'ambassadors.html', sel: '#leaderRows', tip: 'Every volunteer shift with points and tiers. Set the roles you need covered on each event under Events.' },
    { id: 'ambassador-logged', t: 'Ambassadors logging work that was not at an event', kw: 'ambassador log activity contribution tier social post review buddy report referral tlc connect promote grow retain not an event enter their activity', href: 'ambassadors.html', sel: '#volEventFilter', tip: 'Ambassadors record posts, reviews, Buddy check-ins and referrals themselves from their member dashboard. They arrive worth 0 points — you set what each is worth in the Points column here. Filter to “Logged by ambassadors” to see just those.' },
    { id: 'volunteer-roles', t: 'Ask for volunteers at an event', kw: 'volunteer roles ambassador event registration greeter setup points needed', href: 'events.html', sel: '#evVolunteers', tip: 'Add the jobs you need covered and what each is worth — ambassadors sign up for them from their member portal.' },
    { id: 'cbf-donations', t: 'Change what donors can give to', kw: 'donation project cbf community benefit foundation cleanup earth day education adopt a school', href: 'content.html', sel: '#dpRows', tip: 'Edit the list on the Donate and Community Benefit Foundation pages. Tick CBF for Foundation initiatives.' },
    { id: 'ticket-secret-price', t: 'Hide a ticket price and share it with only some people', kw: 'secret hidden price link key ambassador board member discount special rate invite only share link coupon reveal', href: 'events.html', sel: '#evTickets', tip: 'On the price row, fill in Link key with a word only you share (ambassador2026, not ambassador). Save. The row then shows the exact link to send \u2014 hit Copy. That price is invisible to anyone who opens the event normally.' },
    { id: 'event-fund', t: 'Send an event\u2019s money to the Foundation instead of the Chamber', kw: 'foundation cbf 501c3 chamber event money deposit account bank which account funds ticket sponsorship charitable tax deductible', href: 'events.html', sel: '#evFundWrap', tip: 'On the event, set \u201cMoney goes to\u201d to Community Benefit Foundation. Ticket and sponsorship money from that event is then deposited to the Foundation\u2019s account and the buyer\u2019s receipt names the Foundation. Chamber is the default.' },
    { id: 'foundation-link', t: 'The Foundation\u2019s own payment link', kw: 'foundation cbf donation link donate 501c3 payment page share email give tax deductible', href: 'payments.html', sel: '#plFund', tip: 'Paste woodlandhillscc.net/donate-foundation.html \u2014 anything paid there goes to the Foundation. For a one-off amount you quoted, use the payment link below and set \u201cDeposit it to\u201d = Community Benefit Foundation.' },
    { id: 'payment-link', t: 'Send someone a payment link', kw: 'payment link invoice custom charge sponsorship email amount bill quote', href: 'payments.html', sel: '#plFor', tip: 'Name the charge, set the amount, then copy the link or have the site email it. The amount is locked so they cannot type the wrong number.' },
    { id: 'pay-menu', t: 'Change what people can pay for online', kw: 'payment list menu dropdown breakfast mixer badge renewal price pay page', href: 'payments.html', sel: '#piRows', tip: 'This is the drop-down on the public Make a payment page. Leave a price blank when the amount varies.' },
    { id: 'event-create', t: 'Create or edit an event', kw: 'event create edit add date venue ticket calendar feature homepage', href: 'events.html', sel: '#eventForm', tip: 'Fill in the event here. Toggle “Feature on homepage” to spotlight it.' },
    { id: 'event-flyer', t: 'Make an event from a flyer (AI auto-fill)', kw: 'event flyer poster pdf upload ai autofill', href: 'events.html', sel: '#evFlyer', tip: 'Upload a flyer (image or PDF) and the AI reads it and fills the event form for you to review.' },
    { id: 'member-edit', t: 'Edit a member’s profile / listing', kw: 'member profile edit description services accomplishments associations social logo photos', href: 'members.html', sel: '#memberSearch', tip: 'Search the member, then click their name to edit their public listing (incl. services, accomplishments, associations & social links).' },
    { id: 'bizbuzz-page', t: 'Update or take down the Biz Buzz page', kw: 'biz buzz bizbuzz news community stories story podcast newsletter take down remove hide page old', href: 'content.html', sel: '#bizBuzzPanel', tip: 'Change the stories, the podcast and newsletter boxes, or take the whole page down. Click a story title to edit it; Delete takes it off.' },
    { id: 'welcome-letter', t: 'Change the new member welcome letter', kw: 'welcome letter email new member onboarding copy wording edit text template greeting', href: 'content.html', sel: '#wlBody', tip: 'Edit the words the new member gets. Keep {{link}} in it — that is their sign-in link. “See it filled in” shows the finished letter before you save.' },
    { id: 'member-second-login', t: 'Give a second person access to one member’s profile', kw: 'second login two logins another rep representative partner admin colleague spouse add email sign in cannot log in access profile', href: 'members.html', sel: '#memberSearch', tip: 'Find the business, click 🔑 Logins, then type their email and click “➕ Give them access”. Each representative gets their own password and both open the same profile — adding one never changes the other’s sign-in.' },
    { id: 'member-password', t: 'Set or reset a member’s password', kw: 'password reset set member login access', href: 'members.html', sel: '#memberSearch', tip: 'Find the member, then use “Set password” or “Reset link.”' },
    { id: 'approve-member', t: 'Approve a new member sign-up', kw: 'approve new member signup pending application', href: 'approvals.html', tip: 'New sign-ups and member-submitted posts wait here for your OK before they go public.' },
    { id: 'renew', t: 'Renew a member', kw: 'renew renewal expiring expire membership dues', href: 'renewals.html', tip: 'See who’s expiring soon and renew in one click.' },
    { id: 'ai', t: 'Ask the AI assistant / draft content', kw: 'ai assistant claude draft email newsletter analyze membership attach', href: 'ai-assistant.html', sel: '#chatInput', tip: 'Type your question, or attach a flyer/PDF/image to work from. Save chats to share.' },
    { id: 'templates', t: 'Save & use an email template', kw: 'email template draft reuse felicia message redraft', href: 'ai-assistant.html?tpl=1', sel: '#tplOpen', tip: 'Save the emails you reuse, then pick one, add the specifics, and it drafts a fresh version.' },
    { id: 'slider', t: 'Change the homepage banner images', kw: 'hero slider banner homepage image slide rotate', href: 'slides.html', tip: 'Add, reorder, or remove the rotating homepage banner images.' },
    { id: 'content', t: 'Post news, a deal, or a photo', kw: 'news post content deal offer coupon gallery announcement biz buzz', href: 'content.html', tip: 'Write news posts, member-board posts, offers/deals, and gallery photos.' },
    { id: 'newsletter-publish', t: 'Publish the Valley Biz Connect newsletter', kw: 'newsletter valley biz connect magazine issue pdf monthly publish upload canva drive link', href: 'content.html', sel: '#nlUrl', tip: 'In Google Drive: Share → “Anyone with the link” → Copy link, then paste it here with the issue title and click “Fetch & publish”. Any size — the site shrinks the PDF and makes the cover for you.' },
    { id: 'video-publish', t: 'Put a video on the website', kw: 'video youtube vimeo watch welcome film clip media publish embed', href: 'content.html', sel: '#postForm', tip: 'Set Type to “Video”, paste the YouTube or Vimeo link into Link, add a title, and Publish. It appears on the public Videos page.' },
    { id: 'home-popup', t: 'Show a popup on the home page (picture or video)', kw: 'popup pop up homepage promo announcement video welcome gala flyer modal', href: 'slides.html', sel: '#popEnabled', tip: 'Fill in the headline, add a picture OR paste a video link to play it in the popup, set “Auto-hide after” so it retires itself, then tick “Show the popup on the homepage”.' },
    { id: 'leader-banner', t: 'Change a logo on the leader banner at the bottom of the site', kw: 'leader banner logo bottom wall platinum gold silver bronze supporter friend sponsor level update change', href: 'leader-banner.html', tip: 'Every logo on that banner, in the order it appears. Replace one, or remove its banner logo so the member\u2019s own profile logo is used — editing the profile alone does not change the banner.' },
    { id: 'sponsors', t: 'Manage sponsors & featured placements', kw: 'sponsor sponsorship featured placement logo advertise', href: 'sponsorships.html', tip: 'Manage featured placements and sponsor logos.' },
    { id: 'users', t: 'Create a login / set staff roles', kw: 'user role staff admin login create account super', href: 'users.html', tip: 'Create logins; Super Admins can set roles and member expirations.' },
    { id: 'payments', t: 'See payments & receipts (and refund)', kw: 'payment pay log receipt dues ticket donation revenue order refund', href: 'payments.html', tip: 'Every payment through the site, with receipts and a Refund button on each paid order.' },
    { id: 'membership-tab', t: 'See pending membership applications & interest', kw: 'membership pending application prospect interest applied approve join stalled call list', href: 'membership.html', tip: 'Applications waiting for approval sit on top — anyone still listed hasn’t been approved, so it doubles as your follow-up call list. People who only asked about joining are right below.' },
    { id: 'inquiries', t: 'Read website inquiries (jobs / general / RSVPs)', kw: 'inquiry contact message lead request rsvp job general spam', href: 'leads.html', tip: 'Form submissions from the website in separate sections — event RSVPs, job inquiries, group joins, and general messages. Membership has its own tab now.' },
    { id: 'event-rsvps', t: 'See RSVPs & payments for an event (download list)', kw: 'event rsvp payment attendee list download csv per event', href: 'events.html', tip: 'On any event row, click "RSVPs / $" to see who RSVP\'d and paid — and download the list.' },
    { id: 'event-home', t: 'Pick which events show on the homepage (order 1–4)', kw: 'homepage event order featured pick home 1 2 3 4', href: 'events.html', tip: 'Edit an event → check "Show on homepage" and set Home order 1–4. Only picked events show, in your order.' },
    { id: 'directory-pdf', t: 'Create a PDF of the member directory', kw: 'directory pdf print export download roster book', href: 'members.html', sel: '#dirPdfBtn', tip: 'Click "Directory PDF" for a print-ready directory — use your browser\'s Save as PDF.' },
    { id: 'bulk-upload', t: 'Upload new members in bulk (CSV)', kw: 'bulk upload csv import new members monthly chamberware many', href: 'members.html', sel: '#bulkUploadBtn', tip: 'Click "Bulk upload (CSV)", pick the export file, preview, and Import. Existing companies are updated, never duplicated.' },
    { id: 'member-by-category', t: 'Get a list of just one kind of business (restaurants, salons…)', kw: 'category list restaurants restaurant salon retail filter search just only type of business invite email group mailing list directory of', href: 'members.html', sel: '#memberSearch', tip: 'Type the category in the search box — “restaurant” — then click ⬇ Export CSV. For several kinds at once, separate them with commas: “massage, chiropractic, gyms”. Each member shows what it matched on (🔎), and the file holds exactly the members on screen, with their emails.' },
    { id: 'csv-export', t: 'Download a member report (CSV — pick columns & join dates)', kw: 'export csv download report members spreadsheet excel column category joindate join date zip filter sort', href: 'members.html', sel: '#csvExportBtn', tip: 'Click "⬇ Export CSV" — pick the columns (category, join date, ZIP…), optionally a joined-date range, and download. The search box and filter narrow what exports.' },
    { id: 'member-view', t: 'Open a member\'s portal view (assist a member)', kw: 'member view login as impersonate password help assist portal', href: 'members.html', sel: '#memberSearch', tip: 'Find the member → "Member view link" gives a 20-minute sign-in link. Open it in a private/incognito window to see exactly what they see.' },
    { id: 'board-manager', t: 'Manage the Board & Leadership page (people, titles, photos)', kw: 'board officers leadership page manage title headshot photo add remove president', href: 'board.html', tip: 'One place to add or remove board members, set officer titles, and upload headshots.' },
    { id: 'group-announce', t: 'Email everyone in a group', kw: 'group email announce members notify meeting reminder agenda blast', href: 'groups.html', tip: 'Manage a group → ✉️ Email the group. It looks like an email: subject, message, and a meeting to attach — its date, place and Add-to-calendar buttons go under your message.' },
    { id: 'group-add-meeting', t: 'Add a group\'s meeting to the calendar (one date or monthly)', kw: 'group meeting add event calendar monthly recurring schedule series network circle', href: 'groups.html', tip: 'Manage a group → 📅 Meetings → ＋ Add a meeting. Pick the first date, then How often — e.g. Once a month → 1st → Wed. The calendar shows every date before you add them. On Admin → Events, ⟳ Repeat does the same for any event.' },
    { id: 'support', t: 'Submit a support request to Heed', kw: 'support help ticket problem bug broken screenshot heed contact', href: 'about.html', sel: '#supportForm', tip: 'Send us a message with a screenshot — or use the 🛟 Support button on any page.' },
  ];
  function openHelp() {
    if (document.querySelector('[data-admin-help]')) return;
    const ov = document.createElement('div');
    ov.className = 'chat-modal'; ov.setAttribute('data-admin-help', '');
    ov.innerHTML = `<div class="chat-modal__box" style="max-width:680px">
      <button class="chat-modal__x" data-x aria-label="Close" type="button">×</button>
      <h2 style="margin:0 0 4px">How can we help? 🌿</h2>
      <p class="sub" style="margin:0 0 12px">Search for what you want to do, then click <strong>“Show me”</strong> to jump right to it. Reopen anytime with the <strong>❔ Guide</strong> button.</p>
      <input id="helpSearch" placeholder="Search…  e.g. add members to a group" autocomplete="off" style="width:100%;padding:11px 13px;border:1.5px solid var(--line);border-radius:10px;font:inherit;margin-bottom:12px" />
      <div id="helpList" style="display:flex;flex-direction:column;gap:8px;max-height:56vh;overflow:auto;padding-right:4px"></div>
      <div style="margin-top:14px;text-align:right"><a class="btn btn--ghost btn--sm" href="about.html">Still stuck? Contact Heed support →</a></div>
    </div>`;
    const list = ov.querySelector('#helpList');
    const render = (q) => {
      q = (q || '').trim().toLowerCase();
      const items = HELP.filter((h) => !q || (h.t + ' ' + h.kw).toLowerCase().includes(q));
      list.innerHTML = items.length ? items.map((h) => `<a class="help-row" href="${esc(h.href)}${h.href.indexOf('?') >= 0 ? '&' : '?'}help=${esc(h.id)}">
        <span class="grow"><span class="help-t">${esc(h.t)}</span><span class="sub" style="line-height:1.5">${esc(h.tip)}</span></span>
        <span class="help-show">Show me →</span></a>`).join('') : `<p class="sub" style="padding:8px">No match — try other words, or <a href="about.html">contact support</a>.</p>`;
    };
    render('');
    const close = () => ov.remove();
    ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x]')) close(); });
    document.addEventListener('keydown', function k(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', k); } });
    ov.querySelector('#helpSearch').addEventListener('input', (e) => render(e.target.value));
    document.body.appendChild(ov);
    setTimeout(() => ov.querySelector('#helpSearch').focus(), 60);
  }
  /* ==========================================================
     IMAGE LIBRARY (Felicia, Jul 29 2026)
     "Is there a gallery now in the back end?" — one store of every
     image the office has uploaded, so a council-member headshot or a
     sponsor logo is uploaded once and picked from a list forever after.
     pickImage() is the shared picker; every upload box on the console
     gets a "Library" button next to it via libraryBtn()/bindLibraryBtn().
     ========================================================== */
  const LIB_KINDS = [['', 'All images'], ['photo', 'Photos & flyers'], ['logo', 'Logos'], ['headshot', 'Headshots']];
  const prettySize = (n) => (!n ? '' : n > 900000 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const prettyDate = (d) => { const t = d ? new Date(d) : null; return t && !isNaN(t) ? t.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : ''; };

  // fetch that hands back the parsed body even on 4xx (the delete route
  // answers 409 + the in-use list, which api() would throw away).
  async function apiRaw(pathname, opts = {}) {
    const res = await fetch(apiBase + pathname, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opts });
    if (res.status === 401 || res.status === 403) { location.href = '../auth/staff-login.html'; throw new Error('auth required'); }
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, body };
  }

  async function libraryList({ q = '', kind = '' } = {}) {
    const qs = new URLSearchParams();
    if (q) qs.set('q', q);
    if (kind) qs.set('kind', kind);
    const out = await api('/api/admin/assets' + (qs.toString() ? '?' + qs : ''));
    return out.assets || [];
  }

  // Upload one File into the library (downscaled) and return the new row.
  async function libraryUpload(file, { kind = 'photo', tags = '' } = {}) {
    const isPdf = /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name || '');
    const dataUrl = isPdf
      ? await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); })
      : await downscaleImage(file, 1800, 0.85);
    const up = await api('/api/me/asset', {
      method: 'POST',
      body: JSON.stringify({ kind: isPdf ? 'doc' : kind, dataUrl, name: file.name || '', tags }),
    });
    return { id: up.id, url: up.url, name: (file.name || '').replace(/\.[a-z0-9]{2,5}$/i, ''), kind, tags, created: new Date().toISOString() };
  }

  /* Open the library picker.
     opts: { multiple, kind, title, max }
     Resolves to an array of URLs, or null when cancelled. */
  function pickImage(opts = {}) {
    const { multiple = false, kind = '', title = 'Choose an image', max = 24 } = opts;
    return new Promise((resolve) => {
      const chosen = new Set();
      let rows = [];
      const ov = document.createElement('div');
      ov.className = 'chat-modal';
      ov.setAttribute('data-img-picker', '');
      ov.innerHTML = `<div class="chat-modal__box" style="max-width:880px">
        <button class="chat-modal__x" data-x aria-label="Close" type="button">×</button>
        <h2 style="margin:0 0 4px">🖼 ${esc(title)}</h2>
        <p class="sub" style="margin:0 0 12px">Pick from images you've already uploaded${multiple ? ' — click as many as you need' : ''}, or add a new one. Everything you upload anywhere on the console lands here automatically.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px">
          <input data-q placeholder="Search by name or tag…" autocomplete="off" style="flex:1;min-width:190px;padding:10px 12px;border:1.5px solid var(--line,#ddd);border-radius:10px;font:inherit" />
          <select data-kind class="admin-select" style="max-width:170px">
            ${LIB_KINDS.map(([v, l]) => `<option value="${v}" ${v === kind ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
          <label class="btn btn--ghost btn--sm" style="cursor:pointer;white-space:nowrap">⬆ Upload new<input type="file" accept="image/*" multiple hidden data-up></label>
        </div>
        <p data-msg class="notice" hidden style="margin:0 0 10px"></p>
        <div data-grid style="display:grid;grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:10px;max-height:52vh;overflow:auto;padding:2px"></div>
        <div style="display:flex;gap:8px;justify-content:flex-end;align-items:center;margin-top:14px;flex-wrap:wrap">
          <span data-count class="sub" style="margin-right:auto"></span>
          <button type="button" class="btn btn--ghost btn--sm" data-cancel>Cancel</button>
          <button type="button" class="btn btn--forest btn--sm" data-use disabled>Use ${multiple ? 'selected' : 'this image'}</button>
        </div>
      </div>`;
      const grid = ov.querySelector('[data-grid]');
      const msg = ov.querySelector('[data-msg]');
      const useBtn = ov.querySelector('[data-use]');
      const countEl = ov.querySelector('[data-count]');
      const say = (t, bad) => { msg.hidden = !t; msg.textContent = t || ''; msg.style.color = bad ? 'var(--red,#b00020)' : ''; };

      const paint = () => {
        countEl.textContent = rows.length
          ? `${rows.length} image${rows.length === 1 ? '' : 's'}${chosen.size ? ` · ${chosen.size} selected` : ''}`
          : '';
        useBtn.disabled = !chosen.size;
        if (!rows.length) {
          grid.innerHTML = `<p class="sub" style="grid-column:1/-1;padding:14px">No images yet — click <strong>Upload new</strong> to add the first one.</p>`;
          return;
        }
        grid.innerHTML = rows.map((a) => `<button type="button" data-pick="${esc(a.id)}" title="${esc(a.name || a.id)}"
          style="border:2.5px solid ${chosen.has(a.url) ? 'var(--gold,#C9A227)' : 'var(--line,#e3e3e3)'};background:#fff;border-radius:10px;padding:5px;cursor:pointer;text-align:left;display:flex;flex-direction:column;gap:4px">
          <span style="display:block;height:88px;border-radius:6px;overflow:hidden;background:#f6f6f4">
            <img src="${esc(a.url)}" alt="" loading="lazy" style="width:100%;height:100%;object-fit:contain">
          </span>
          <span style="font-size:.74rem;line-height:1.25;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.name || 'Untitled')}</span>
          <span class="sub" style="font-size:.68rem">${esc(prettySize(a.size))}${a.size && a.created ? ' · ' : ''}${esc(prettyDate(a.created))}</span>
        </button>`).join('');
        grid.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => {
          const a = rows.find((r) => r.id === b.dataset.pick); if (!a) return;
          if (multiple) {
            if (chosen.has(a.url)) chosen.delete(a.url);
            else if (chosen.size >= max) return say(`You can pick up to ${max} at a time.`, true);
            else chosen.add(a.url);
            paint();
          } else { chosen.clear(); chosen.add(a.url); finish(); }
        }));
      };

      const load = async () => {
        try {
          rows = await libraryList({ q: ov.querySelector('[data-q]').value.trim(), kind: ov.querySelector('[data-kind]').value });
          paint();
        } catch (e) { say('Could not load the image library.', true); }
      };
      const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
      const finish = () => { const out = [...chosen]; close(); resolve(out.length ? out : null); };
      const onKey = (e) => { if (e.key === 'Escape') { close(); resolve(null); } };

      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x]') || e.target.closest('[data-cancel]')) { close(); resolve(null); } });
      useBtn.addEventListener('click', finish);
      let t; ov.querySelector('[data-q]').addEventListener('input', () => { clearTimeout(t); t = setTimeout(load, 220); });
      ov.querySelector('[data-kind]').addEventListener('change', load);
      ov.querySelector('[data-up]').addEventListener('change', async (e) => {
        const files = [...e.target.files]; if (!files.length) return;
        say(`Uploading ${files.length} image${files.length === 1 ? '' : 's'}…`);
        let bad = 0;
        for (const f of files) {
          try { const a = await libraryUpload(f, { kind: kind || 'photo' }); chosen.add(a.url); } catch (_) { bad++; }
        }
        e.target.value = '';
        say(bad ? `${bad} image${bad === 1 ? '' : 's'} could not be uploaded (PNG/JPG/WebP).` : '', !!bad);
        await load();
        if (!multiple && chosen.size === 1 && !bad) finish();
      });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(ov);
      load();
      setTimeout(() => ov.querySelector('[data-q]').focus(), 60);
    });
  }

  // Markup for a "Library" button — drop it next to any upload control.
  const libraryBtn = (key, label = '📁 Library') =>
    `<button type="button" data-lib="${esc(key)}" class="btn btn--ghost btn--sm" title="Pick an image you've already uploaded">${esc(label)}</button>`;

  /* Drop a "Choose from library" button straight after a file input.
     Used wherever the upload control is a plain <input type=file> that we do
     not want to restructure. Idempotent — safe to call on every re-render. */
  function addLibBtn(fileEl, onPick, opts = {}) {
    if (!fileEl || fileEl._libAdded) return;
    fileEl._libAdded = true;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn--ghost btn--sm';
    b.style.marginTop = '6px';
    b.textContent = opts.label || '📁 Choose from library';
    b.title = 'Pick an image you have already uploaded';
    b.addEventListener('click', async () => {
      const urls = await pickImage(opts);
      if (urls && urls.length) onPick(urls);
    });
    fileEl.insertAdjacentElement('afterend', b);
  }

  /* Wire every [data-lib="<key>"] inside `root` to the picker.
     onPick(urls) receives the chosen URLs. */
  function bindLibraryBtn(root, key, onPick, opts = {}) {
    (root || document).querySelectorAll(`[data-lib="${key}"]`).forEach((b) => {
      if (b._libBound) return;
      b._libBound = true;
      b.addEventListener('click', async () => {
        const urls = await pickImage(opts);
        if (urls && urls.length) onPick(urls);
      });
    });
  }

  /* ── Admin → Image Library page ───────────────────────────── */
  async function initImages() {
    mountShell('images');
    const grid = document.getElementById('libGrid');
    const msg = document.getElementById('libMsg');
    const countEl = document.getElementById('libCount');
    if (!grid) return;
    const qEl = document.getElementById('libSearch');
    const kEl = document.getElementById('libKind');
    let rows = [];
    const say = (t, bad) => { if (!msg) return; msg.hidden = !t; msg.textContent = t || ''; msg.style.color = bad ? 'var(--red,#b00020)' : 'var(--green,#2b6b3f)'; };

    const paint = () => {
      countEl.textContent = rows.length ? `${rows.length} image${rows.length === 1 ? '' : 's'} in the library` : '';
      if (!rows.length) {
        grid.innerHTML = `<p class="sub" style="grid-column:1/-1;padding:18px">Nothing here yet. Use <strong>⬆ Upload images</strong> above — or just keep working normally: every logo and flyer you upload anywhere on the console shows up here automatically.</p>`;
        return;
      }
      grid.innerHTML = rows.map((a) => `<div class="panel" style="padding:10px;margin:0">
        <a href="${esc(a.url)}" target="_blank" rel="noopener" title="Open full size"
           style="display:block;height:130px;border-radius:8px;overflow:hidden;background:#f6f6f4;margin-bottom:8px">
          <img src="${esc(a.url)}" alt="" loading="lazy" style="width:100%;height:100%;object-fit:contain">
        </a>
        <input data-name="${esc(a.id)}" value="${esc(a.name || '')}" placeholder="Name this image…"
               style="width:100%;margin-bottom:6px;font-weight:600" title="A clear name makes it findable later — e.g. 'Councilmember Blumenfield headshot'">
        <input data-tags="${esc(a.id)}" value="${esc(a.tags || '')}" placeholder="Tags (council, sponsor, mixer…)"
               style="width:100%;margin-bottom:6px;font-size:.82rem">
        <p class="sub" style="margin:0 0 8px;font-size:.72rem">${esc(prettySize(a.size))}${a.size && a.created ? ' · ' : ''}${esc(prettyDate(a.created))}${a.kind ? ' · ' + esc(a.kind) : ''}</p>
        <div style="display:flex;gap:5px;flex-wrap:wrap">
          <button type="button" data-copy="${esc(a.url)}" class="btn btn--ghost btn--sm" title="Copy the image address">⧉ Copy link</button>
          <button type="button" data-where="${esc(a.id)}" class="btn btn--ghost btn--sm" title="See which events and profiles use this image">? Where used</button>
          <button type="button" data-del="${esc(a.id)}" class="btn btn--ghost btn--sm" style="color:var(--red,#b00020)">🗑</button>
        </div>
        <p class="sub" data-info="${esc(a.id)}" style="margin:6px 0 0;font-size:.74rem"></p>
      </div>`).join('');

      // Rename / retag saves on blur — no Save button to forget.
      grid.querySelectorAll('[data-name],[data-tags]').forEach((el) => el.addEventListener('change', async () => {
        const id = el.dataset.name || el.dataset.tags;
        const field = el.dataset.name ? 'name' : 'tags';
        try {
          await api('/api/admin/assets/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ [field]: el.value }) });
          const row = rows.find((r) => r.id === id); if (row) row[field] = el.value;
          say('Saved ✓');
        } catch (_) { say('Could not save that name.', true); }
      }));
      grid.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
        const full = location.origin + b.dataset.copy;
        try { await navigator.clipboard.writeText(full); say('Link copied ✓'); }
        catch (_) { prompt('Copy this image link:', full); }
      }));
      grid.querySelectorAll('[data-where]').forEach((b) => b.addEventListener('click', async () => {
        const info = grid.querySelector(`[data-info="${b.dataset.where}"]`);
        info.textContent = 'Checking…';
        try {
          const r = await api('/api/admin/assets/' + encodeURIComponent(b.dataset.where) + '/usage');
          info.textContent = r.usedIn && r.usedIn.length ? 'Used in: ' + r.usedIn.join(' · ') : 'Not used anywhere yet — safe to delete.';
        } catch (_) { info.textContent = 'Could not check.'; }
      }));
      grid.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
        const id = b.dataset.del;
        const row = rows.find((r) => r.id === id) || {};
        if (!confirm(`Delete "${row.name || id}" from the library?\n\nIf it's on a live event or profile, you'll get a warning first.`)) return;
        const r1 = await apiRaw('/api/admin/assets/' + encodeURIComponent(id), { method: 'DELETE' });
        if (r1.status === 409) {
          const where = (r1.body.usedIn || []).join('\n• ');
          if (!confirm(`⚠ This image is still in use:\n\n• ${where}\n\nDeleting it will leave a broken image in those places. Delete anyway?`)) return;
          const r2 = await apiRaw('/api/admin/assets/' + encodeURIComponent(id) + '?force=1', { method: 'DELETE' });
          if (!r2.ok) return say(r2.body.error || 'Could not delete that image.', true);
        } else if (!r1.ok) return say(r1.body.error || 'Could not delete that image.', true);
        rows = rows.filter((r) => r.id !== id); paint(); say('Deleted ✓');
      }));
    };

    const load = async () => {
      try { rows = await libraryList({ q: qEl.value.trim(), kind: kEl.value }); paint(); }
      catch (e) { say('Could not load the image library.', true); }
    };
    let t; qEl.addEventListener('input', () => { clearTimeout(t); t = setTimeout(load, 220); });
    kEl.addEventListener('change', load);
    document.getElementById('libUpload')?.addEventListener('change', async (e) => {
      const files = [...e.target.files]; if (!files.length) return;
      say(`Uploading ${files.length} image${files.length === 1 ? '' : 's'}…`);
      let bad = 0;
      for (const f of files) { try { await libraryUpload(f); } catch (_) { bad++; } }
      e.target.value = '';
      say(bad ? `${bad} of ${files.length} could not be uploaded — images must be PNG/JPG/GIF/WebP.` : `Uploaded ${files.length} image${files.length === 1 ? '' : 's'} ✓`, !!bad);
      load();
    });
    load();
  }

  // After a "Show me" navigation (?help=<id>): show a tip banner + pulse the target element.
  function helpHighlight() {
    const id = new URLSearchParams(location.search).get('help');
    if (!id) return;
    const h = HELP.find((x) => x.id === id); if (!h) return;
    const host = document.querySelector('.admin-content') || document.body;
    const ban = document.createElement('div');
    ban.className = 'help-banner';
    ban.innerHTML = `<span>💡 <strong>${esc(h.t)}</strong> — ${esc(h.tip)}</span><button type="button" aria-label="Dismiss">✕</button>`;
    ban.querySelector('button').addEventListener('click', () => ban.remove());
    host.insertBefore(ban, host.firstChild);
    if (h.sel) {
      setTimeout(() => {
        const el = document.querySelector(h.sel);
        if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('help-pulse'); setTimeout(() => el.classList.remove('help-pulse'), 3200); }
      }, 500);
    }
  }

  function statusPill(s) { s = s || 'approved'; return `<span class="pill pill--${s}">${esc(s)}</span>`; }

  /* ── "See their view" (Felicia, Aug 20 2026) ──────────────────────────
     The office walks group leaders through their own page by phone. This
     mints a 20-minute sign-in link for that member and explains, in three
     numbered steps on screen, how to open it without signing the office out
     of admin. Shared by Members rows and the Groups → Manage panel, because
     that is where she looked for it first. */
  async function openMemberView(memberIdOrEmail, whoLabel) {
    try {
      const byEmail = String(memberIdOrEmail || '').includes('@');
      const rr = await apiRaw(byEmail
        ? `/api/admin/login-link-by-email?email=${encodeURIComponent(memberIdOrEmail)}`
        : `/api/admin/members/${encodeURIComponent(memberIdOrEmail)}/login-link`);
      if (!rr.ok && rr.body && rr.body.error === 'multiple-logins') {
        // Two or more representatives share this account (Felicia, Aug 25
        // 2026) — each has their own sign-in, so ask whose view to open.
        document.querySelector('[data-mv-modal]')?.remove();
        const pick = document.createElement('div');
        pick.className = 'chat-modal'; pick.setAttribute('data-mv-modal', '');
        pick.innerHTML = `<div class="chat-modal__box" style="max-width:460px">
          <button class="chat-modal__x" data-x aria-label="Close" type="button">×</button>
          <h2 style="margin:0 0 4px">Whose view?</h2>
          <p class="sub" style="margin:0 0 12px">${rr.body.logins.length} people can sign in on this account — one sign-in per representative. Pick the person you're helping:</p>
          <div style="display:flex;flex-direction:column;gap:8px">
            ${rr.body.logins.map((em) => `<button type="button" data-pick="${esc(em)}" style="cursor:pointer;text-align:left;background:var(--green-deep,#1E5631);color:#fff;border:none;border-radius:8px;padding:9px 14px;font-size:.9rem;font-weight:600">👁 ${esc(em)}</button>`).join('')}
          </div></div>`;
        pick.addEventListener('click', (e2) => { if (e2.target === pick || e2.target.closest('[data-x]')) pick.remove(); });
        pick.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => { pick.remove(); openMemberView(b.dataset.pick, whoLabel); }));
        document.body.appendChild(pick);
        return;
      }
      if (!rr.ok) throw new Error((rr.body && rr.body.error) || `error ${rr.status}`);
      const r = rr.body;
      const copied = navigator.clipboard ? await navigator.clipboard.writeText(r.link).then(() => true).catch(() => false) : false;
      document.querySelector('[data-mv-modal]')?.remove();
      const ov = document.createElement('div');
      ov.className = 'chat-modal'; ov.setAttribute('data-mv-modal', '');
      const kbd = 'background:#f0ede4;border:1px solid #ccc;border-radius:4px;padding:1px 6px;font-family:inherit';
      ov.innerHTML = `<div class="chat-modal__box" style="max-width:540px">
        <button class="chat-modal__x" data-x aria-label="Close" type="button">×</button>
        <h2 style="margin:0 0 4px">See ${esc(whoLabel || r.email)}'s view of the website</h2>
        <p class="sub" style="margin:0 0 14px">Three steps. This window stays signed in as <strong>you</strong> the whole time.</p>
        <ol style="margin:0 0 14px;padding-left:22px;line-height:1.95">
          <li><strong>The link is ${copied ? 'copied ✓' : 'below'}</strong>${copied ? ' — nothing to do here.' : ':'}
            ${copied ? '' : `<div style="margin:6px 0"><input readonly value="${esc(r.link)}" style="width:100%;font-size:.78rem" onclick="this.select()"></div>`}
            <button type="button" class="btn btn--ghost btn--sm" data-mv-copy style="margin-top:4px">${copied ? '📋 Copy it again' : '📋 Copy the link'}</button></li>
          <li><strong>Open a private window</strong> — hold <kbd style="${kbd}">Ctrl</kbd> + <kbd style="${kbd}">Shift</kbd> + <kbd style="${kbd}">N</kbd> together (on a Mac: <kbd style="${kbd}">⌘</kbd> + <kbd style="${kbd}">Shift</kbd> + <kbd style="${kbd}">N</kbd>). A new dark window opens.</li>
          <li><strong>Paste the link</strong> into that window's address bar and press Enter. You are now looking at their screen — click along with them on the phone.</li>
        </ol>
        <p class="sub" style="margin:0">The private window is what keeps you signed in here as yourself. The link works for 20 minutes, and you can also email it to them if they are locked out.</p>
      </div>`;
      const close = () => ov.remove();
      ov.addEventListener('click', (e2) => { if (e2.target === ov || e2.target.closest('[data-x]')) close(); });
      ov.querySelector('[data-mv-copy]')?.addEventListener('click', async (e2) => {
        try { await navigator.clipboard.writeText(r.link); e2.target.textContent = '✓ Copied'; }
        catch (err) { window.prompt('Copy this link:', r.link); }
      });
      document.body.appendChild(ov);
    } catch (err) {
      alert(/no-login/i.test(err.message || '')
        ? `${memberIdOrEmail} has no website login yet, so there's no view to open. Use ➕ Create login (or 🔑 Logins → Give them access) first.`
        : 'Could not open that member view: ' + (err.message || ''));
    }
  }

  // ── Dashboard ──
  /* A Chamber mailbox the email service has stopped sending to (Felicia,
     Nov 16 2026: four days of receipt copies and mixer RSVPs never reached
     her, and nothing on the site said so). Red, at the top, until someone
     clicks Unblock. */
  async function renderMailBlocked() {
    const box = document.getElementById('mailBlocked');
    if (!box) return;
    let blocked = [];
    try { ({ blocked } = await api('/api/admin/office-mail')); } catch (e) { return; }
    if (!blocked || !blocked.length) { box.hidden = true; box.innerHTML = ''; return; }
    const when = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    box.hidden = false;
    box.innerHTML = blocked.map((b) => `<div class="mail-blocked" data-blocked="${esc(b.address)}">
      <h2>⚠ Email to ${esc(b.address)} is not being delivered</h2>
      <p>Since ${esc(when(b.since))}, the website's email to this address has not arrived: ${esc(String(b.count))} ${b.count === 1 ? 'email' : 'emails'} so far, including copies of payment receipts and RSVP notices. Customers still get their own receipts.</p>
      <p>Nothing is lost. Everything those emails said is here:</p>
      <ul>
        <li>Payments: <a href="payments.html">Pay Log</a></li>
        <li>RSVPs: <a href="leads.html">Inquiries</a> → Event RSVPs, or <a href="events.html">Events</a> → RSVPs / $ on the event</li>
      </ul>
      <p>Why: ${esc(b.reason || 'the email service reported it as undeliverable')}</p>
      <p>Once the mailbox is receiving email again, click Unblock so the website starts sending to it.</p>
      <button type="button" class="btn btn--forest btn--sm" data-unblock="${esc(b.address)}">Unblock ${esc(b.address)}</button>
      <span class="mb-msg" data-msg style="margin-left:10px"></span>
    </div>`).join('');
    box.querySelectorAll('[data-unblock]').forEach((btn) => btn.addEventListener('click', async () => {
      const msg = btn.parentElement.querySelector('[data-msg]');
      btn.disabled = true; msg.textContent = 'Unblocking…';
      try {
        const r = await fetch(apiBase + '/api/admin/office-mail/unblock', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address: btn.dataset.unblock }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
        msg.textContent = `Unblocked. New email to ${j.address} will be sent again.`;
        setTimeout(renderMailBlocked, 2500);
      } catch (e) { msg.textContent = e.message; btn.disabled = false; }
    }));
  }

  async function initDashboard() {
    mountShell('dashboard');
    renderMailBlocked();
    try {
      const s = await api('/api/admin/summary');
      const g = s.glance || {};
      // What each card is actually made of (Michael, Jul 30 2026 — "the top
      // cards need more description and information at a glance"). The big
      // number says how many; this line says of what, so nobody has to open a
      // page to find out whether it needs them.
      const KIND_WORD = {
        member: 'member', job: 'job', post: 'post', event: 'event',
        'community-event': 'community event', 'group-join': 'group join', ribbon: 'ribbon cutting',
      };
      const plural = (n, w) => `${n} ${w}${n === 1 ? '' : (w.endsWith('h') ? 'es' : 's')}`;
      const waitingHint = () => {
        const by = s.pendingByKind || {};
        const parts = Object.keys(by).filter((k) => by[k]).map((k) => plural(by[k], KIND_WORD[k] || k));
        return parts.length ? parts.slice(0, 3).join(' · ') : 'Nothing needs you right now';
      };
      const pendingAll = s.pendingAll != null ? s.pendingAll : s.pendingMembers;
      const cards = [
        {
          num: s.members, lbl: 'Members', href: 'members.html',
          hint: g.membersPending ? `${g.membersActive} active · ${g.membersPending} awaiting approval` : `${g.membersActive || s.members} active listings`,
        },
        // One number for EVERYTHING waiting on the office (Felicia, Jul 29) —
        // members, jobs, events, group joins, ribbon cuttings. Clicking it
        // opens the full list rather than one section's page.
        { num: pendingAll, lbl: 'Waiting for you', accent: pendingAll > 0, detail: 'approvals', hint: waitingHint() },
        { num: s.leaders, lbl: 'Leaders / Board', href: 'members.html', hint: 'Board, officers and sponsor leaders' },
        {
          num: s.newLeads, lbl: 'New inquiries', accent: s.newLeads > 0, href: 'leads.html',
          hint: g.leads7 ? `${g.leads7} came in this week` : 'None in the last 7 days',
        },
        {
          num: s.pendingPosts, lbl: 'Pending content', accent: s.pendingPosts > 0, href: 'content.html',
          hint: s.pendingPosts ? 'Member offers and posts to review' : 'Nothing waiting to publish',
        },
        {
          num: s.orders, lbl: 'Payments logged', detail: 'payments',
          hint: g.lastPayment ? `Most recent: ${g.lastPayment}` : 'No payments recorded yet',
        },
        {
          num: '$' + (s.revenue || 0).toLocaleString(), lbl: 'Revenue processed', detail: 'payments',
          hint: (g.revenue30 && g.revenue30 !== '$0') ? `${g.revenue30} in the last 30 days` : 'All time, card payments only',
        },
      ];
      // Next event gets its own card — the office's most-asked question of the
      // dashboard, and previously nowhere on it.
      if (g.nextEvent) {
        cards.push({
          num: g.nextEvent.when, lbl: 'Next event', href: 'events.html?focus=' + encodeURIComponent(g.nextEvent.id),
          hint: g.nextEvent.title, wide: true,
        });
      }
      // Every stat card is clickable (Diana): section cards jump to their page;
      // the money cards open an on-the-spot breakdown with payment dates.
      const inner = (c, arrow) => `<div class="num">${esc(c.num)}</div>
        <div class="lbl">${esc(c.lbl)} ${arrow}</div>
        ${c.hint ? `<div class="hint">${esc(c.hint)}</div>` : ''}`;
      document.getElementById('statRow').innerHTML = cards.map((c) => c.detail
        ? `<button type="button" class="stat-card${c.accent ? ' accent' : ''}${c.wide ? ' wide' : ''}" data-stat-detail="${c.detail}" style="text-align:left;border:0;font:inherit;cursor:pointer">${inner(c, '— see breakdown →')}</button>`
        : `<a class="stat-card${c.accent ? ' accent' : ''}${c.wide ? ' wide' : ''}" href="${c.href}" style="text-decoration:none;color:inherit;cursor:pointer">${inner(c, '→')}</a>`).join('');
      // "Waiting for you" → the whole approval queue in one place, each row
      // linking to where it gets approved (Felicia, Jul 29 2026).
      document.querySelectorAll('[data-stat-detail="approvals"]').forEach((btn) => btn.addEventListener('click', async () => {
        if (document.querySelector('[data-approvals-panel]')) return;
        const ov = document.createElement('div');
        ov.className = 'chat-modal'; ov.setAttribute('data-approvals-panel', '');
        ov.innerHTML = `<div class="chat-modal__box" style="max-width:720px">
          <button class="chat-modal__x" data-x aria-label="Close" type="button">×</button>
          <h2 style="margin:0 0 4px">Waiting for you</h2>
          <p class="sub" style="margin:0 0 14px">Everything that needs your yes or no, in one place. Click a row to go where you approve it.</p>
          <div data-rows style="display:flex;flex-direction:column;gap:8px;max-height:60vh;overflow:auto"></div>
        </div>`;
        const close = () => ov.remove();
        ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x]')) close(); });
        document.addEventListener('keydown', function k(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', k); } });
        document.body.appendChild(ov);
        const rows = ov.querySelector('[data-rows]');
        rows.innerHTML = '<p class="sub">Loading…</p>';
        try {
          const { items } = await api('/api/admin/approvals-feed');
          const ICON = { member: '◉', job: '💼', post: '✎', event: '◆', 'community-event': '◇', 'group-join': '◎', ribbon: '✂' };
          rows.innerHTML = items.length ? items.map((it) => `<a href="${esc(it.href)}" class="help-row" style="text-decoration:none">
            <span class="grow">
              <span class="help-t">${esc(ICON[it.kind] || '•')} ${esc(it.title)}</span>
              <span class="sub" style="line-height:1.5">${esc(it.label)}${it.who ? ' · ' + esc(it.who) : ''}</span>
            </span>
            <span class="help-show">Review →</span></a>`).join('')
            : '<p class="sub" style="padding:10px">Nothing waiting — you\'re all caught up. 🌿</p>';
        } catch (e) { rows.innerHTML = '<p class="sub">Could not load the list.</p>'; }
      }));
      // Revenue / payments breakdown modal: totals by type + every payment with its date.
      document.querySelectorAll('[data-stat-detail="payments"]').forEach((btn) => btn.addEventListener('click', async () => {
        if (document.querySelector('[data-pay-breakdown]')) return;
        const ov = document.createElement('div');
        ov.className = 'chat-modal'; ov.setAttribute('data-pay-breakdown', '');
        ov.innerHTML = `<div class="chat-modal__box" style="max-width:760px">
          <button class="chat-modal__x" data-x aria-label="Close" type="button">×</button>
          <h2 style="margin:0 0 4px">Revenue breakdown</h2>
          <p class="sub" style="margin:0 0 12px">Every payment processed, newest first. <a href="payments.html">Open the full Pay Log →</a></p>
          <div data-body style="max-height:60vh;overflow:auto"><p class="sub">Loading…</p></div>
        </div>`;
        const close = () => ov.remove();
        ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x]')) close(); });
        document.body.appendChild(ov);
        try {
          const { orders } = await api('/api/admin/orders');
          const paid = orders.filter((o) => (o.status || 'paid') === 'paid');
          const byKind = {};
          paid.forEach((o) => { const k = o.kind || 'other'; byKind[k] = (byKind[k] || 0) + Number(o.amount || 0); });
          const total = paid.reduce((t, o) => t + Number(o.amount || 0), 0);
          const sorted = orders.slice().sort((a, b) => String(b.created).localeCompare(String(a.created)));
          ov.querySelector('[data-body]').innerHTML = `
            <div class="stat-row" style="margin-bottom:14px">
              <div class="stat-card"><div class="num">$${total.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div><div class="lbl">total (excl. refunds)</div></div>
              ${Object.entries(byKind).map(([k, v]) => `<div class="stat-card"><div class="num">$${v.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div><div class="lbl">${esc(k)}</div></div>`).join('')}
            </div>
            <table class="admin-table"><thead><tr><th>Date</th><th>Payer</th><th>For</th><th>Amount</th><th>Status</th></tr></thead><tbody>
              ${sorted.length ? sorted.map((o) => `<tr>
                <td style="white-space:nowrap">${esc(new Date(o.created).toLocaleDateString())}</td>
                <td><span class="name">${esc(o.name || o.email || '—')}</span></td>
                <td class="sub">${esc(o.kind || '')}${o.sku ? ' · ' + esc(o.sku) : ''}</td>
                <td>$${Number(o.amount || 0).toFixed(2)}</td>
                <td>${statusPill(o.status || 'paid')}</td></tr>`).join('') : '<tr><td colspan="5" class="sub">No payments yet.</td></tr>'}
            </tbody></table>`;
        } catch (e) { ov.querySelector('[data-body]').innerHTML = '<p class="sub">Could not load payments.</p>'; }
      }));
      // (Roster is the imported live membership; no import-needed notice.)
      const leads = (await api('/api/admin/leads')).leads.slice(0, 5);
      document.getElementById('recentLeads').innerHTML = leads.length
        ? leads.map((l) => { const sec = leadSection(l); const dest = (sec === 'membership' || sec === 'interest') ? 'membership.html' : 'leads.html'; return `<tr><td class="sub" style="white-space:nowrap">${esc(String(l.received || '').slice(0, 10))}</td><td><a class="name" href="${dest}" title="Open ${sec === 'membership' || sec === 'interest' ? 'membership' : 'inquiries'}">${esc(l.name || '—')}</a><div class="sub">${esc(l.email)}</div></td><td>${esc(l.reason || l.kind)}</td><td>${statusPill(l.status)}</td></tr>`; }).join('')
        : '<tr><td colspan="4" class="sub">No inquiries yet.</td></tr>';
    } catch (e) { showAuthError(e); }

    // ── Renewals at a glance + newest members + quick-renew ──
    try {
      const { members } = await api('/api/admin/members');
      const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
      const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      const nextRenewal = (m) => {
        if (m.expireDate) { const e = new Date(m.expireDate + 'T12:00:00'); if (!isNaN(e)) return e; }
        if (!m.joinDate) return null;
        const jd = new Date(m.joinDate + 'T12:00:00'); if (isNaN(jd)) return null;
        const term = Number(m.termMonths) || 12; const today = startOfToday(); let r = new Date(jd); let g = 0;
        while (r < today && g++ < 300) r.setMonth(r.getMonth() + term);
        return r;
      };
      const daysUntil = (d) => Math.round((d - startOfToday()) / 86400000);
      const rows = members.map((m) => ({ m, r: nextRenewal(m) })).filter((x) => x.r).map((x) => ({ ...x, days: daysUntil(x.r) })).sort((a, b) => a.days - b.days);
      const c30 = rows.filter((x) => x.days <= 30).length, c60 = rows.filter((x) => x.days <= 60).length, c90 = rows.filter((x) => x.days <= 90).length;
      const glance = document.getElementById('renewGlance');
      if (glance) {
        glance.innerHTML = `<div class="stat-row" style="margin-bottom:14px">
          <div class="stat-card ${c30 ? 'accent' : ''}"><div class="num">${c30}</div><div class="lbl">due in 30 days</div></div>
          <div class="stat-card"><div class="num">${c60}</div><div class="lbl">due in 60 days</div></div>
          <div class="stat-card"><div class="num">${c90}</div><div class="lbl">due in 90 days</div></div>
        </div>
        <table class="admin-table"><thead><tr><th>Member</th><th>Renews</th><th>In</th><th>Offline renewal</th></tr></thead><tbody id="renewSoon"></tbody></table>`;
        const soon = rows.filter((x) => x.days <= 90).slice(0, 8);
        const tb = document.getElementById('renewSoon');
        tb.innerHTML = soon.length ? soon.map(({ m, r, days }) => `<tr data-id="${esc(m.id)}">
          <td><a class="name" href="members.html?focus=${encodeURIComponent(m.id)}" title="Open in Members">${esc(m.name)}</a></td>
          <td>${r.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</td>
          <td>${days <= 0 ? 'now' : days + ' days'}</td>
          <td><button class="btn btn--forest btn--sm" data-renew>Renew +1 yr</button> <span class="saved-flash" data-flash>renewed ✓</span></td></tr>`).join('')
          : '<tr><td colspan="4" class="sub">Nothing due within 90 days. 🎉</td></tr>';
        tb.querySelectorAll('tr[data-id]').forEach((tr) => {
          const id = tr.dataset.id, flash = tr.querySelector('[data-flash]');
          tr.querySelector('[data-renew]').addEventListener('click', async (e) => {
            const btn = e.target; btn.disabled = true;
            const cur = rows.find((x) => x.m.id === id);
            const nd = new Date(cur.r); nd.setFullYear(nd.getFullYear() + 1);
            try { await api('/api/admin/members/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ expireDate: ymd(nd) }) }); flash.classList.add('show'); btn.textContent = 'Renewed → ' + ymd(nd); }
            catch (err) { btn.disabled = false; alert('Could not renew.'); }
          });
        });
      }
      const newest = members.filter((m) => m.joinDate).sort((a, b) => String(b.joinDate).localeCompare(String(a.joinDate))).slice(0, 8);
      const nm = document.getElementById('newestMembers');
      if (nm) nm.innerHTML = newest.length ? newest.map((m) => `<tr><td><a class="name" href="members.html?focus=${encodeURIComponent(m.id)}" title="Open in Members">${esc(m.name)}</a><div class="sub">${esc(m.neighborhood || m.city || '')}</div></td><td>${esc(m.category || '')}</td><td>${esc(m.joinDate || '')}</td></tr>`).join('') : '<tr><td colspan="3" class="sub">—</td></tr>';
    } catch (e) { /* dashboard extras best-effort */ }
  }

  // ── Members (status radios) ──
  /* How long a member stays on the New Members page (Felicia, Sep 18 2026:
     "the duration of the new members staying on it for 30 days"). Kept as a
     setting rather than a constant so the office can change its mind without
     asking anyone. */
  async function initNewMemberWindow() {
    const input = document.getElementById('nmDays');
    const btn = document.getElementById('nmDaysSave');
    const msg = document.getElementById('nmDaysMsg');
    if (!input || !btn) return;
    try { input.value = (await api('/api/admin/new-member-window')).days; }
    catch (e) { input.placeholder = '30'; }
    btn.addEventListener('click', async () => {
      btn.disabled = true; const was = btn.textContent; btn.textContent = 'Saving…';
      try {
        const r = await api('/api/admin/new-member-window', { method: 'POST', body: JSON.stringify({ days: input.value }) });
        input.value = r.days;
        if (msg) { msg.style.color = 'var(--green)'; msg.textContent = `Saved — members show for ${r.days} days.`; }
      } catch (e) {
        if (msg) { msg.style.color = 'var(--red)'; msg.textContent = 'Choose a number between 1 and 365.'; }
      } finally { btn.disabled = false; btn.textContent = was; }
    });
  }

  /* Search words from member websites (Diana, Dec 28 2026). Status, the run
     buttons, and one member's words with remove / restore. The server does
     the reading and the AI batch (backend/site-keywords.js); this only shows
     it and lets the office take a word back. */
  async function initSiteKeywords() {
    const panel = document.getElementById('siteKwPanel');
    if (!panel) return;
    const status = document.getElementById('skStatus');
    const runBtn = document.getElementById('skRun');
    const allBtn = document.getElementById('skRunAll');
    const find = document.getElementById('skFind');
    const sug = document.getElementById('skSuggest');
    const box = document.getElementById('skMember');
    const when = (iso) => { try { return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return iso || ''; } };
    let timer = null;
    async function refresh() {
      let s;
      try { s = await api('/api/admin/site-keywords'); } catch (e) { status.textContent = 'Could not load the status.'; return; }
      const c = s.counts || {}, j = s.job;
      const busy = j && (j.status === 'reading' || j.status === 'submitted');
      let line = `${c.withWords || 0} of ${c.members || 0} members have website words (${c.fromWebsite || 0} read from their website, ${c.fromListing || 0} from their listing).`;
      if (!s.keyConfigured) line += ' The AI key is not set on the server, so nothing can be read yet.';
      else if (j && j.status === 'reading') line += ` Now reading ${j.total} member websites — this takes a few minutes.`;
      else if (j && j.status === 'submitted') line += ` Sent ${j.total} members to the AI on ${when(j.submittedAt)}; results usually arrive within the hour and appear here on their own.`;
      else if (j && j.status === 'done') line += ` Last run ${when(j.finishedAt)}: ${j.updated || 0} ${j.updated === 1 ? 'member' : 'members'} updated${j.failed ? `, ${j.failed} could not be read this time and will be tried again` : ''}.`;
      else if (j && j.status === 'failed') line += ` The last run did not go through (${j.error || 'unknown error'}).`;
      if (!busy && c.waiting) line += c.waiting === 1 ? ' 1 new or changed member is waiting.' : ` ${c.waiting} new or changed members are waiting.`;
      status.textContent = line;
      runBtn.disabled = allBtn.disabled = !!busy || !s.keyConfigured;
      clearTimeout(timer);
      if (busy) timer = setTimeout(refresh, j.status === 'reading' ? 15000 : 120000);
    }
    async function run(mode) {
      if (mode === 'all' && !confirm('Re-read every member website? It takes a few minutes, then about an hour for the AI, and costs a few dollars.')) return;
      runBtn.disabled = allBtn.disabled = true;
      try { await api('/api/admin/site-keywords/run', { method: 'POST', body: JSON.stringify({ mode }) }); }
      catch (e) { alert((e.body && e.body.error) || 'Could not start the run.'); }
      setTimeout(refresh, 1500);
    }
    runBtn.addEventListener('click', () => run('changed'));
    allBtn.addEventListener('click', () => run('all'));

    let roster = null;
    async function members() { if (!roster) { try { roster = (await api('/api/admin/members')).members || []; } catch (e) { roster = []; } } return roster; }
    async function show(id) {
      sug.hidden = true;
      let d;
      try { d = await api('/api/admin/site-keywords/member/' + encodeURIComponent(id)); } catch (e) { box.innerHTML = '<p class="sub">Could not load that member.</p>'; return; }
      const e = d.entry;
      const head = `<p style="margin:6px 0 4px"><strong>${esc(d.name)}</strong>${d.website ? ` · <a href="${esc(/^https?:/i.test(d.website) ? d.website : 'https://' + d.website)}" target="_blank" rel="noopener">${esc(d.website)}</a>` : ''}</p>`;
      if (!e) {
        box.innerHTML = head + `<p class="sub">No website words yet${d.unreadable ? ` — the website could not be read (${esc(d.unreadable)})` : ''}.</p>`;
        return;
      }
      const chip = (w, removed) => `<span style="display:inline-flex;align-items:center;gap:4px;margin:3px 4px 3px 0;padding:3px 4px 3px 10px;border:1px solid var(--line,#ddd);border-radius:999px;background:${removed ? '#f3f0e8' : '#fff'};${removed ? 'text-decoration:line-through;color:var(--muted,#888)' : ''}">${esc(w)}`
        + `<button type="button" data-skw="${esc(w)}" data-ska="${removed ? 'restore' : 'remove'}" title="${removed ? 'Put it back' : 'Remove this word'}" style="border:none;background:none;cursor:pointer;font-weight:700;color:${removed ? 'var(--green)' : 'var(--red,#b00020)'};text-decoration:none">${removed ? '↺' : '×'}</button></span>`;
      box.innerHTML = head
        + `<p class="sub" style="margin:0 0 4px">Read from ${e.source === 'website' ? 'their website' : 'their listing (the website could not be read)'} on ${esc(when(e.at))}. Click × to remove a word.</p>`
        + `<div>${(e.words || []).map((w) => chip(w, false)).join('') || '<span class="sub">No words kept.</span>'}</div>`
        + ((e.removed || []).length ? `<p class="sub" style="margin:8px 0 2px">Removed by the office (click ↺ to put one back):</p><div>${e.removed.map((w) => chip(w, true)).join('')}</div>` : '');
      box.querySelectorAll('[data-skw]').forEach((b) => b.addEventListener('click', async () => {
        try { await api('/api/admin/site-keywords/member/' + encodeURIComponent(id) + '/word', { method: 'POST', body: JSON.stringify({ word: b.dataset.skw, action: b.dataset.ska }) }); }
        catch (err) { alert('Could not change that word.'); }
        show(id);
      }));
    }
    find.addEventListener('input', async () => {
      const q = find.value.trim().toLowerCase();
      if (q.length < 2) { sug.hidden = true; return; }
      const hits = (await members()).filter((m) => String(m.name || '').toLowerCase().includes(q)).slice(0, 8);
      sug.innerHTML = hits.map((m) => `<button type="button" data-skid="${esc(m.id)}" style="display:block;width:100%;text-align:left;padding:6px 10px;border:none;background:none;cursor:pointer">${esc(m.name)}</button>`).join('') || '<p class="sub" style="padding:6px 10px;margin:0">No member by that name.</p>';
      sug.hidden = false;
      sug.querySelectorAll('[data-skid]').forEach((b) => b.addEventListener('click', () => { find.value = b.textContent; show(b.dataset.skid); }));
    });
    refresh();
  }

  async function initMembers() {
    initNewMemberWindow();
    initSiteKeywords();
    mountShell('members');
    let opts = { leaderOptions: ['', 'Leader', 'Board Member', 'New Member', 'Past President', 'Ambassador', 'Staff'], statusOptions: ['approved', 'pending', 'suspended', 'inactive'] };
    try { opts = await api('/api/admin/options'); } catch (e) {}
    const tiers = ['platinum', 'gold', 'silver', 'bronze', 'supporter', 'friend', 'member', 'in-kind', 'complimentary'];
    const tbody = document.getElementById('memberRows');
    const search = document.getElementById('memberSearch');
    const memberById = {};

    // Add-member form (offline signup)
    const addToggle = document.getElementById('addMemberToggle');
    const addForm = document.getElementById('addMemberForm');
    if (addToggle && addForm) {
      addToggle.addEventListener('click', () => { addForm.style.display = addForm.style.display === 'none' ? 'block' : 'none'; });
      addForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const msg = document.getElementById('addMemberMsg');
        const fd = new FormData(addForm);
        const body = Object.fromEntries(fd.entries());
        if (!body.name) { msg.hidden = false; msg.textContent = 'Name is required.'; return; }
        const btn = addForm.querySelector('button[type="submit"]'); btn.disabled = true;
        try {
          const r = await api('/api/admin/members', { method: 'POST', body: JSON.stringify(body) });
          msg.hidden = false; msg.style.borderColor = 'var(--green)';
          msg.textContent = 'Added: ' + (r.member ? r.member.name : body.name) + (r.login ? ' — ' + r.login : '');
          addForm.reset();
          load(search.value.trim());
        } catch (err) { msg.hidden = false; msg.textContent = 'Could not add member.'; }
        finally { btn.disabled = false; }
      });
    }

    // Next renewal = manual expire date if set, else the joinDate anniversary
    // (same math as the Renewals page) — used by the "Renewal date" sort.
    const nextRenewalOf = (m) => {
      if (m.expireDate) { const e = new Date(m.expireDate + 'T12:00:00'); if (!isNaN(e)) return e; }
      if (!m.joinDate) return null;
      const jd = new Date(m.joinDate + 'T12:00:00'); if (isNaN(jd)) return null;
      const term = Number(m.termMonths) || 12;
      const today = new Date(); today.setHours(0, 0, 0, 0);
      let r = new Date(jd), g = 0;
      while (r < today && g++ < 300) r.setMonth(r.getMonth() + term);
      return r;
    };
    let lastLoaded = [];   // what's on screen — the CSV export works from this
    async function load(q) {
      try {
        let { members } = await api('/api/admin/members' + (q ? `?q=${encodeURIComponent(q)}` : ''));
        // Designation / leader-level filter (e.g. show just the Ambassadors to
        // clean the list, or just the Gold leaders).
        const fv = document.getElementById('memberFilter')?.value || '';
        if (fv.startsWith('ls:')) members = members.filter((m) => (m.leaderStatus || '') === fv.slice(3));
        if (fv.startsWith('tier:')) members = members.filter((m) => String(m.tier || '').toLowerCase() === fv.slice(5));
        // Roster ordering (per the office, Jul 2026): alphabetical, renewal
        // date, join date, category, or pending-first.
        const sv = document.getElementById('memberSort')?.value || 'az';
        const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
        const FAR = 8640000000000000; // undated members sink to the bottom
        const SORTS = {
          az: byName,
          za: (a, b) => byName(b, a),
          renewal: (a, b) => ((nextRenewalOf(a) || FAR) - (nextRenewalOf(b) || FAR)) || byName(a, b),
          joinNew: (a, b) => String(b.joinDate || '').localeCompare(String(a.joinDate || '')) || byName(a, b),
          joinOld: (a, b) => String(a.joinDate || '0000') === '0000' ? 1 : String(a.joinDate || 'zzzz').localeCompare(String(b.joinDate || 'zzzz')) || byName(a, b),
          category: (a, b) => String(a.category || 'zzz').localeCompare(String(b.category || 'zzz'), undefined, { sensitivity: 'base' }) || byName(a, b),
          status: (a, b) => {
            const rank = { pending: 0, suspended: 1, inactive: 2, approved: 3 };
            return (rank[a.status || 'approved'] - rank[b.status || 'approved']) || byName(a, b);
          },
        };
        members = members.slice().sort(SORTS[sv] || byName);
        lastLoaded = members;
        document.getElementById('memberCount').textContent = `${members.length} members${fv ? ' (filtered)' : ''}`;
        // Chunked render — the full roster is ~25k DOM nodes; paint the first 80
        // instantly and expand on demand. Search still queries the whole roster.
        const CHUNK = 80;
        members.forEach((m) => { memberById[m.id] = m; });
        const renderRows = (list) => { tbody.innerHTML = list.map((m) => row(m)).join(''); bind(); };
        if (members.length > CHUNK + 20) {
          renderRows(members.slice(0, CHUNK));
          const tr = document.createElement('tr');
          tr.innerHTML = `<td colspan="9" style="text-align:center;padding:14px"><button class="btn btn--ghost btn--sm" type="button">Show all ${members.length} members ↓</button><div class="sub" style="margin-top:6px">Showing first ${CHUNK} — or use search above</div></td>`;
          tr.querySelector('button').addEventListener('click', () => renderRows(members));
          tbody.appendChild(tr);
        } else renderRows(members);
      } catch (e) { showAuthError(e); }
    }
    /* ── 🔑 Logins manager (Felicia, Aug 25 2026) ─────────────────────────
       "Can more than one representative have access to the profile account?"
       Yes. Each representative gets their OWN sign-in — their email, their
       password — and every one of them opens the same business profile.
       This box is where the office sees who has access, gives the second
       admin their own sign-in, and removes someone who left the company. */
    async function openLoginsManager(memberId, hint) {
      const m = memberById[memberId] || {};
      document.querySelector('[data-lg-modal]')?.remove();
      const ov = document.createElement('div');
      ov.className = 'chat-modal'; ov.setAttribute('data-lg-modal', '');
      document.body.appendChild(ov);
      let dirty = false;
      const close = () => { ov.remove(); if (dirty) load(search.value.trim()); };
      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x]')) close(); });
      const btn = 'cursor:pointer;background:none;border:1px solid var(--line,#d7d2c6);border-radius:6px;padding:3px 8px;font-size:.78rem';
      const paint = async () => {
        let logins = [];
        try { ({ logins } = await api(`/api/admin/members/${encodeURIComponent(memberId)}/logins`)); }
        catch (e) { alert('Could not load the logins: ' + (e.message || '')); close(); return; }
        const rowOf = (u) => {
          const isMemberLogin = (u.role || 'member') === 'member' && u.source !== 'bootstrap';
          const when = u.lastLogin ? 'last signed in ' + new Date(u.lastLogin).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'hasn\'t signed in yet';
          const state = u.needsReset ? ' · still needs to set their password' : '';
          // A login created without a name carries its email as its username;
          // printing the address twice on one card says nothing.
          const who = u.username && String(u.username).toLowerCase() !== String(u.email).toLowerCase() ? u.username : '';
          return `<div style="border:1px solid var(--line,#e4dcc8);border-radius:10px;padding:10px 14px;display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between">
            <div style="min-width:180px">
              <strong style="word-break:break-all">${esc(u.email)}</strong>${isMemberLogin ? '' : ' <span class="sub">(' + esc(u.role || 'staff') + ' account)</span>'}
              <div class="sub">${esc(who)}${who ? ' · ' : ''}${when}${state}</div>
            </div>
            ${isMemberLogin ? `<div style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" data-lg-view="${esc(u.email)}" title="See the website exactly as this person sees it" style="${btn};background:var(--green-deep,#1E5631);color:#fff;border:none;font-weight:700">👁 View as</button>
              <button type="button" data-lg-signin="${esc(u.email)}" title="Email them a one-click sign-in link (no password needed), sent by the website — expires in 20 min" style="${btn};border-color:var(--gold,#C9A227);font-weight:600">✉ Sign-in link</button>
              <button type="button" data-lg-reset="${esc(u.email)}" title="Email them a set-a-password link, sent by the website — expires in 1 hour" style="${btn}">✉ Reset link</button>
              <button type="button" data-lg-setpw="${esc(u.email)}" title="Set this person's password now (e.g. over the phone)" style="${btn}">Set password</button>
              <button type="button" data-lg-remove="${esc(u.email)}" title="Take away this person's sign-in — the business profile itself stays" style="${btn};color:#8a2f22;border-color:#c9a79f">✕ Remove</button>
            </div>` : ''}
          </div>`;
        };
        ov.innerHTML = `<div class="chat-modal__box" style="max-width:660px">
          <button class="chat-modal__x" data-x aria-label="Close" type="button">×</button>
          <h2 style="margin:0 0 4px">Who can sign in for ${esc(m.name || 'this member')}</h2>
          <p class="sub" style="margin:0 0 12px">Each person has their <strong>own</strong> sign-in and their <strong>own</strong> password — and they all open the same business profile, so two admins can keep it up to date.${hint ? ' ' + esc(hint) : ''}</p>
          <div style="display:flex;flex-direction:column;gap:8px">${logins.length ? logins.map(rowOf).join('') : '<p class="sub" style="margin:0">No one can sign in yet — add the first person below.</p>'}</div>
          <form data-lg-add style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;border-top:1px solid var(--line,#e4dcc8);padding-top:12px">
            <input name="email" type="email" required placeholder="their email — this becomes their sign-in" style="flex:2;min-width:220px" />
            <input name="name" type="text" placeholder="their name (optional)" style="flex:1;min-width:140px" />
            <button type="submit" class="btn btn--forest btn--sm" style="white-space:nowrap">➕ Give them access</button>
          </form>
          <p class="sub" style="margin:8px 0 0">They'll get an email from the website to set their own password. Adding a second representative never changes the first one's sign-in.</p>
        </div>`;
        ov.querySelectorAll('[data-lg-view]').forEach((b) => b.addEventListener('click', () => openMemberView(b.dataset.lgView)));
        ov.querySelectorAll('[data-lg-signin]').forEach((b) => b.addEventListener('click', async () => {
          b.disabled = true; const was = b.textContent; b.textContent = 'Sending…';
          try { const r = await api(`/api/admin/members/${encodeURIComponent(memberId)}/send-signin`, { method: 'POST', body: JSON.stringify({ email: b.dataset.lgSignin }) });
            b.textContent = '✓ Sent'; setTimeout(() => { b.textContent = was; b.disabled = false; }, 2500);
            alert('A one-click sign-in link was emailed to ' + r.email + '. It expires in 20 minutes.');
          } catch (err) { b.disabled = false; b.textContent = was; alert('Could not send: ' + (err.message || 'error')); }
        }));
        ov.querySelectorAll('[data-lg-reset]').forEach((b) => b.addEventListener('click', async () => {
          b.disabled = true; const was = b.textContent; b.textContent = 'Sending…';
          try { const r = await api(`/api/admin/members/${encodeURIComponent(memberId)}/send-reset`, { method: 'POST', body: JSON.stringify({ email: b.dataset.lgReset }) });
            b.textContent = '✓ Sent'; setTimeout(() => { b.textContent = was; b.disabled = false; }, 2500);
            alert('A set-your-password link was emailed to ' + r.email + ' from the website. It expires in 1 hour.');
          } catch (err) { b.disabled = false; b.textContent = was; alert('Could not send: ' + (err.message || 'error')); }
        }));
        ov.querySelectorAll('[data-lg-setpw]').forEach((b) => b.addEventListener('click', async () => {
          const em = b.dataset.lgSetpw;
          const pw = prompt(`Set a new password for ${em} (minimum 8 characters).\nThey can sign in with it immediately.`);
          if (pw === null) return;
          if (pw.length < 8) { alert('Password must be at least 8 characters.'); return; }
          try { await api('/api/admin/users/' + encodeURIComponent(em) + '/set-password', { method: 'POST', body: JSON.stringify({ password: pw }) }); alert('Password set for ' + em); }
          catch (err) { alert('Could not set password: ' + (err.message || '')); }
        }));
        ov.querySelectorAll('[data-lg-remove]').forEach((b) => b.addEventListener('click', async () => {
          const em = b.dataset.lgRemove;
          if (!confirm(`Take away ${em}'s sign-in?\n\nThe business profile stays exactly as it is — only this person's access goes away. Anyone else on the account keeps theirs.`)) return;
          try {
            await api(`/api/admin/members/${encodeURIComponent(memberId)}/remove-login`, { method: 'POST', body: JSON.stringify({ email: em }) });
            dirty = true; await paint();
          } catch (err) { alert('Could not remove that login: ' + (err.message || '')); }
        }));
        ov.querySelector('[data-lg-add]')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const f = e.target;
          const addr = String(new FormData(f).get('email') || '').trim();
          const who = String(new FormData(f).get('name') || '').trim();
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) { alert('Please enter a valid email address.'); return; }
          const sb = f.querySelector('button[type="submit"]'); sb.disabled = true; sb.textContent = 'Adding…';
          try {
            const rr = await apiRaw(`/api/admin/members/${encodeURIComponent(memberId)}/create-login`, { method: 'POST', body: JSON.stringify({ email: addr, name: who || undefined }) });
            if (!rr.ok) { alert(rr.body && rr.body.error ? rr.body.error : 'Could not add that login.'); sb.disabled = false; sb.textContent = '➕ Give them access'; return; }
            dirty = true; await paint();
          } catch (err) { alert('Could not add that login: ' + (err.message || '')); sb.disabled = false; sb.textContent = '➕ Give them access'; }
        });
      };
      await paint();
    }

    // Every category a member carries (up to three), not only the first.
    const allCategories = (m) => [...new Set([m.category, ...(Array.isArray(m.categories) ? m.categories : [])].filter(Boolean))].join(', ');
    function row(m) {
      const id = esc(m.id);
      const radios = opts.leaderOptions.map((o) => {
        const checked = (m.leaderStatus || '') === o ? 'checked' : '';
        const lbl = o || 'None';
        return `<input type="radio" name="ld-${id}" id="ld-${id}-${esc(o || 'none')}" value="${esc(o)}" ${checked}><label for="ld-${id}-${esc(o || 'none')}">${esc(lbl)}</label>`;
      }).join('');
      const emailLine = m.email
        ? `<div class="sub">✉ <a href="mailto:${esc(m.email)}">${esc(m.email)}</a></div>`
        : '<div class="sub" style="opacity:.7">no login email on file</div>';
      // "✓ sent <date>" on the button answers "did the welcome go out?" at a
      // glance (Felicia, Jul 13). Clicking again previews + resends.
      const welcomeLbl = m.welcomeSent
        ? `✓ Welcome sent ${new Date(m.welcomeSent).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
        : '✉ Welcome email';
      // 🔑 Logins — every sign-in on the account, one per representative
      // (Felicia, Aug 25 2026: "some accounts have 2 admins working on their
      // profiles"). The count shows at a glance when a second rep has access.
      const loginCount = Array.isArray(m.logins) ? m.logins.length : 0;
      const pwActions = m.email
        ? `<button type="button" data-welcome title="${m.welcomeSent ? 'Already sent — click to preview and resend the welcome letter' : 'Email this member the Chamber welcome letter with their website login link'}" style="cursor:pointer;background:${m.welcomeSent ? 'var(--cream,#faf6ea)' : 'none'};border:1px solid var(--gold,#C9A227);border-radius:6px;padding:3px 8px;font-size:.8rem;font-weight:600;${m.welcomeSent ? 'opacity:.75' : ''}">${welcomeLbl}</button>
           <button type="button" data-logins title="See everyone who can sign in on this account — add a second representative, or remove one who left" style="cursor:pointer;background:none;border:1px solid var(--gold,#C9A227);border-radius:6px;padding:3px 8px;font-size:.8rem;font-weight:600">🔑 Logins${loginCount > 1 ? ` (${loginCount})` : ''}</button>
           <button type="button" data-setpw="${esc(m.email)}" title="Set this member's password now" style="cursor:pointer;background:none;border:1px solid var(--line,#d7d2c6);border-radius:6px;padding:3px 8px;font-size:.8rem">Set password</button>
           <button type="button" data-sendsignin="${id}" title="Email them a one-click sign-in link (no password needed) — sent by the website, expires in 20 min" style="cursor:pointer;background:none;border:1px solid var(--gold,#C9A227);border-radius:6px;padding:3px 8px;font-size:.8rem;font-weight:600">✉ Sign-in link</button>
           <button type="button" data-sendreset="${id}" title="Email them a set-a-password link — sent by the website (not from your Outlook), expires in 1 hour" style="cursor:pointer;background:none;border:1px solid var(--line,#d7d2c6);border-radius:6px;padding:3px 8px;font-size:.8rem">✉ Reset link</button>
           <button type="button" data-resetlink="${esc(m.email)}" title="Copy the reset link to paste somewhere yourself (most of the time, use ✉ Reset link instead so the website sends it)" style="cursor:pointer;background:none;border:1px solid var(--line,#d7d2c6);border-radius:6px;padding:3px 8px;font-size:.8rem">Copy link</button>
           <button type="button" data-resetlink2 hidden></button>`
        : `<button type="button" data-createlogin title="This member has no website login yet — create one and email them a set-your-password link" style="cursor:pointer;background:var(--gold,#C9A227);color:var(--green-ink,#143c20);border:none;border-radius:6px;padding:4px 10px;font-size:.8rem;font-weight:700">➕ Create login</button>`;
      return `<tr data-id="${id}">
        <td><button type="button" data-editname title="Edit this member" style="background:none;border:none;padding:0;font:inherit;font-weight:600;color:var(--green-deep,#1E5631);cursor:pointer;text-align:left">${esc(m.name)}</button>${m.contactName ? `<div style="font-weight:600;color:var(--green-ink,#1b3326);font-size:.85rem">👤 ${esc(m.contactName)}</div>` : ''}<div class="sub">${esc(allCategories(m))}${m.neighborhood ? ' · ' + esc(m.neighborhood) : ''}</div>${m.matched ? `<div class="sub" style="color:var(--green-deep,#1E5631)" title="Why this member is in the search results">🔎 ${esc(m.matched)}</div>` : ''}${emailLine}
          <!-- Lives in the FIRST column on purpose: this table is wider than
               the screen, so anything in the last column is off the right edge
               until you scroll sideways — which is why Felicia reported the
               button as missing entirely (Aug 20 2026). -->
          ${m.email ? `<button type="button" data-loginlink title="See the website exactly as this member sees it — for walking a group leader through their page by phone" style="margin-top:6px;cursor:pointer;background:var(--green-deep,#1E5631);color:#fff;border:none;border-radius:6px;padding:4px 10px;font-size:.78rem;font-weight:700">👁 See their view</button>` : ''}</td>
        <td><select class="admin-select" data-field="tier">${tiers.map((t) => `<option ${((m.tier || 'member') === t) ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
        <td><select class="admin-select" data-field="status">${opts.statusOptions.map((s) => `<option ${((m.status || 'approved') === s) ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
        <td><div class="radio-group" data-field="leaderStatus">${radios}</div>
          <details style="margin-top:6px"${Array.isArray(m.designations) && m.designations.length ? ' open' : ''}>
            <summary class="sub" style="cursor:pointer" title="Show this member on more than one leadership page at once">+ Also shows as…</summary>
            <div data-desigs style="display:flex;gap:4px 12px;flex-wrap:wrap;margin-top:4px">
              ${opts.leaderOptions.filter((o) => o).map((o) => `<label style="display:inline-flex;align-items:center;gap:4px;font-size:.78rem;cursor:pointer"><input type="checkbox" value="${esc(o)}" ${Array.isArray(m.designations) && m.designations.includes(o) ? 'checked' : ''}>${esc(o)}</label>`).join('')}
            </div>
          </details>
        </td>
        <td><label class="toggle"><input type="checkbox" data-field="featured" ${m.featured ? 'checked' : ''}><span class="track"></span></label></td>
        <td>
          <!-- WRAPS. It used to be white-space:nowrap, which pushed the last
               buttons (including "Member view") off the right edge of the
               screen — Felicia reported the button as missing because she
               literally could not see it (Aug 20 2026). -->
          <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">
          <button type="button" data-save title="Save the tier / status / designation / featured changes for this member" style="cursor:pointer;background:var(--gold,#C9A227);color:var(--green-ink,#143c20);border:none;border-radius:6px;padding:4px 12px;font-size:.8rem;font-weight:700;opacity:.45" disabled>Save</button>
          <button type="button" data-edit title="Edit this member's public profile" style="cursor:pointer;background:var(--green-deep,#1E5631);color:#fff;border:none;border-radius:6px;padding:4px 10px;font-size:.8rem">Edit profile</button>
          <a href="../members/profile.html?id=${id}" target="_blank" title="View public profile" style="text-decoration:none">View ↗</a>
          ${pwActions}
          <span class="saved-flash" data-flash>saved ✓</span>
          </div>
        </td>
      </tr>`;
    }
    function bind() {
      tbody.querySelectorAll('tr[data-id]').forEach((tr) => {
        const id = tr.dataset.id;
        const flash = tr.querySelector('[data-flash]');
        const saveBtn = tr.querySelector('[data-save]');
        // Changes queue up and apply on the row's SAVE button (per Diana — an
        // explicit save with visible confirmation, not silent auto-save).
        const pending = {};
        const markDirty = () => { if (saveBtn) { saveBtn.disabled = false; saveBtn.style.opacity = '1'; saveBtn.textContent = 'Save'; } };
        const save = async (patch) => {
          try {
            await api(`/api/admin/members/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
            flash.textContent = 'updated ✓ ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
            flash.classList.add('show'); setTimeout(() => flash.classList.remove('show'), 2600);
          } catch (e) { showAuthError(e); throw e; }
        };
        saveBtn?.addEventListener('click', async () => {
          if (!Object.keys(pending).length) return;
          saveBtn.disabled = true; saveBtn.textContent = 'Saving…';
          try {
            await save({ ...pending });
            Object.keys(pending).forEach((k) => delete pending[k]);
            saveBtn.textContent = 'Saved ✓'; saveBtn.style.opacity = '.45';
          } catch (e) { saveBtn.disabled = false; saveBtn.textContent = 'Save'; }
        });
        tr.querySelectorAll('[data-field="tier"],[data-field="status"]').forEach((el) =>
          el.addEventListener('change', () => { pending[el.dataset.field] = el.value; markDirty(); }));
        tr.querySelectorAll('[data-field="leaderStatus"] input').forEach((el) =>
          el.addEventListener('change', () => { pending.leaderStatus = el.value; markDirty(); }));
        // "+ Also shows as…" — extra designations queue on the same Save.
        tr.querySelectorAll('[data-desigs] input').forEach((el) =>
          el.addEventListener('change', () => {
            pending.designations = [...tr.querySelectorAll('[data-desigs] input:checked')].map((c) => c.value);
            markDirty();
          }));
        tr.querySelector('[data-field="featured"]').addEventListener('change', (e) =>
          { pending.featured = e.target.checked; markDirty(); });
        // ✉ Welcome email — shows the EXACT letter first (per the office,
        // Jul 2026: "we want to see a copy of the welcome letter"), then
        // sends on confirmation.
        tr.querySelector('[data-welcome]')?.addEventListener('click', async (e) => {
          const btn = e.target;
          btn.disabled = true;
          try {
            const p = await api(`/api/admin/members/${encodeURIComponent(id)}/send-welcome`, { method: 'POST', body: JSON.stringify({ preview: true }) });
            const ov = document.createElement('div');
            ov.style.cssText = 'position:fixed;inset:0;background:rgba(14,42,22,.55);display:flex;align-items:flex-start;justify-content:center;padding:6vh 16px;z-index:9999;overflow-y:auto';
            ov.innerHTML = `<div role="dialog" aria-modal="true" style="max-width:640px;width:100%;background:#fff;border-radius:12px;padding:22px 26px">
                <h3 style="margin:0 0 4px">Welcome email preview</h3>
                <p class="sub" style="margin:0 0 12px">To: <strong>${esc(p.to)}</strong> · Subject: ${esc(p.subject)}</p>
                <pre style="white-space:pre-wrap;font:inherit;background:var(--cream,#faf6ea);border:1px solid var(--line,#e4dcc8);border-radius:10px;padding:14px 16px;max-height:50vh;overflow:auto">${esc(p.text)}</pre>
                <div class="btn-row" style="margin-top:14px;display:flex;gap:10px">
                  <button class="btn btn--forest btn--sm" data-send>✉ Send it</button>
                  <button class="btn btn--ghost btn--sm" data-x>Cancel</button>
                </div>
              </div>`;
            ov.addEventListener('click', (ev) => { if (ev.target === ov || ev.target.closest('[data-x]')) { ov.remove(); btn.disabled = false; } });
            ov.querySelector('[data-send]').addEventListener('click', async (ev) => {
              ev.target.disabled = true; ev.target.textContent = 'Sending…';
              try {
                const r = await api(`/api/admin/members/${encodeURIComponent(id)}/send-welcome`, { method: 'POST' });
                ov.remove();
                const m2 = memberById[id]; if (m2 && r.welcomeSent) m2.welcomeSent = r.welcomeSent;
                btn.textContent = '✓ Welcome sent ' + new Date(r.welcomeSent || Date.now()).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                btn.style.background = 'var(--cream,#faf6ea)'; btn.style.opacity = '.75';
                btn.title = 'Already sent — click to preview and resend the welcome letter';
                btn.disabled = false;
                if (r.loginCreated) alert('Welcome email sent — a website login was also created for ' + r.email + '.');
              } catch (err) {
                ev.target.disabled = false; ev.target.textContent = '✉ Send it';
                alert('Could not send: ' + (err.message || 'error'));
              }
            });
            document.body.appendChild(ov);
          } catch (err) {
            btn.disabled = false;
            alert('Could not load the preview: ' + (err.message || 'error'));
          }
        });
        // Open the member's portal view (magic sign-in link, 20 minutes).
        // A real step-by-step dialog, not a window.prompt — Felicia (Aug 20
        // 2026) couldn't follow the one-line version, and she's the one who
        // uses this to walk group leaders through their pages by phone.
        tr.querySelector('[data-loginlink]')?.addEventListener('click', () => openMemberView(id));
        tr.querySelector('[data-reset]')?.addEventListener('click', async () => {
          if (!confirm('Force this member to set a new password at next login? Their current password will stop working.')) return;
          try {
            const r = await api(`/api/admin/members/${encodeURIComponent(id)}/reset-password`, { method: 'POST' });
            flash.classList.add('show'); setTimeout(() => flash.classList.remove('show'), 1500);
            alert(r.message || 'Password reset queued.');
          } catch (e) { showAuthError(e); }
        });
        // 🔑 Everyone who can sign in on this account (add / remove a rep).
        tr.querySelector('[data-logins]')?.addEventListener('click', () => openLoginsManager(id));
        // Create a website login for a member who doesn't have one yet.
        tr.querySelector('[data-createlogin]')?.addEventListener('click', async (e) => {
          const m = memberById[id];
          const addr = prompt(`Create a website login for ${m ? m.name : 'this member'}.\n\nTheir email address (this becomes their sign-in):`);
          if (addr === null) return;
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr.trim())) { alert('Please enter a valid email address.'); return; }
          e.target.disabled = true; e.target.textContent = 'Creating…';
          try {
            const r = await api(`/api/admin/members/${encodeURIComponent(id)}/create-login`, { method: 'POST', body: JSON.stringify({ email: addr.trim() }) });
            alert(`✓ Login created for ${r.email}.\n${r.detail}\n\nThey'll set their own password from the emailed link (or use "Reset link" here to copy one).`);
            load(search.value.trim());
          } catch (err) {
            e.target.disabled = false; e.target.textContent = '➕ Create login';
            alert('Could not create the login: ' + (err.message || 'error'));
          }
        });
        tr.querySelector('[data-edit]')?.addEventListener('click', () => openProfileEditor(memberById[id]));
        // Clicking the business name opens the same admin editor.
        tr.querySelector('[data-editname]')?.addEventListener('click', () => openProfileEditor(memberById[id]));
        // Set this member's password now (e.g. over the phone).
        tr.querySelector('[data-setpw]')?.addEventListener('click', async (e) => {
          const email = e.currentTarget.dataset.setpw;
          const pw = prompt(`Set a new password for ${email} (minimum 8 characters).\nThe member can sign in with it immediately.`);
          if (pw === null) return;
          if (pw.length < 8) { alert('Password must be at least 8 characters.'); return; }
          try { await api('/api/admin/users/' + encodeURIComponent(email) + '/set-password', { method: 'POST', body: JSON.stringify({ password: pw }) });
            flash.classList.add('show'); setTimeout(() => flash.classList.remove('show'), 1500); alert('Password set for ' + email); }
          catch (err) { alert('Could not set password: ' + (err.message || '')); }
        });
        // ✉ Reset link — the WEBSITE emails it (not staff Outlook, where
        // filters were eating it — Felicia, Jul 15).
        tr.querySelector('[data-sendreset]')?.addEventListener('click', async (e) => {
          const btn = e.currentTarget; btn.disabled = true; const was = btn.textContent; btn.textContent = 'Sending…';
          try { const r = await api('/api/admin/members/' + encodeURIComponent(btn.dataset.sendreset) + '/send-reset', { method: 'POST' });
            btn.textContent = '✓ Sent'; setTimeout(() => { btn.textContent = was; btn.disabled = false; }, 2500);
            alert('A set-your-password link was emailed to ' + r.email + ' from the website. It expires in 1 hour.');
          } catch (err) { btn.disabled = false; btn.textContent = was; alert('Could not send: ' + (err.message || 'error')); }
        });
        // ✉ Sign-in link — one-click passwordless magic link, emailed by the site.
        tr.querySelector('[data-sendsignin]')?.addEventListener('click', async (e) => {
          const btn = e.currentTarget; btn.disabled = true; const was = btn.textContent; btn.textContent = 'Sending…';
          try { const r = await api('/api/admin/members/' + encodeURIComponent(btn.dataset.sendsignin) + '/send-signin', { method: 'POST' });
            btn.textContent = '✓ Sent'; setTimeout(() => { btn.textContent = was; btn.disabled = false; }, 2500);
            alert('A one-click sign-in link was emailed to ' + r.email + ' from the website. It expires in 20 minutes — they click it and they\'re in, no password needed.');
          } catch (err) { btn.disabled = false; btn.textContent = was; alert('Could not send: ' + (err.message || 'error')); }
        });
        // Copy the reset link to paste yourself (fallback — usually use ✉ Reset link).
        tr.querySelector('[data-resetlink]')?.addEventListener('click', async (e) => {
          try {
            const r = await api('/api/admin/users/' + encodeURIComponent(e.currentTarget.dataset.resetlink) + '/reset-link');
            const copied = navigator.clipboard ? await navigator.clipboard.writeText(r.link).then(() => true).catch(() => false) : false;
            window.prompt(copied ? 'Reset link copied — paste it to the member (expires in 1 hour):' : 'Copy this reset link and send it to the member (expires in 1 hour):', r.link);
          } catch (err) { alert('Could not generate a reset link: ' + (err.message || '')); }
        });
      });
    }

    // ── Profile editor modal: admins edit the member's PUBLIC listing ──
    function openProfileEditor(m) {
      if (!m) return;
      let logoUrl = m.logo || '';
      let pageImageUrl = m.pageImage || '';
      let photos = Array.isArray(m.photos) ? m.photos.slice(0, 8) : [];
      const F = [
        ['name', 'Business name'], ['category', 'Category'], ['contactName', 'Contact name'],
        ['phone', 'Phone'], ['website', 'Website'], ['address', 'Address'],
        ['city', 'City'], ['zip', 'ZIP'], ['neighborhood', 'Neighborhood'],
        ['tagline', 'Tagline (one line on the card)'], ['video', 'Video URL (YouTube/Vimeo)'],
      ];
      const ov = document.createElement('div');
      ov.style.cssText = 'position:fixed;inset:0;background:rgba(14,42,22,.5);z-index:500;display:flex;align-items:flex-start;justify-content:center;padding:5vh 16px;overflow-y:auto';
      ov.innerHTML = `
        <form class="panel" style="max-width:640px;width:100%;padding:var(--s-6);margin:0" role="dialog" aria-modal="true">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--s-4)">
            <h3 style="margin:0">Edit profile — ${esc(m.name)}</h3>
            <button type="button" data-x style="background:none;border:none;font-size:1.5rem;cursor:pointer;color:var(--muted)">×</button>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <div class="field" style="grid-column:1/-1;margin:0">
              <label>Directory Image <span class="sub">(usually the logo — shown on the directory card &amp; public profile)</span></label>
              <div style="display:flex;align-items:center;gap:14px">
                <div data-logo-prev style="flex:none;width:72px;height:72px;border-radius:12px;border:1px solid var(--line,#e4dcc8);overflow:hidden;display:grid;place-items:center;background:#f6f3ea"></div>
                <div style="flex:1">
                  <input type="file" data-logo-file accept="image/png,image/jpeg,image/webp" />
                  <p class="sub" style="margin:4px 0 0">PNG, JPG or WebP, up to ~2.5&nbsp;MB. Replaces the current image on Save.</p>
                </div>
                <button type="button" data-logo-clear class="btn btn--ghost btn--sm" style="flex:none">Remove</button>
              </div>
            </div>
            <div class="field" style="grid-column:1/-1;margin:0">
              <label>Page Image <span class="sub">(usually a headshot — used on the Board, Ambassador &amp; Leaders pages)</span></label>
              <div style="display:flex;align-items:center;gap:14px">
                <div data-pageimg-prev style="flex:none;width:72px;height:72px;border-radius:50%;border:1px solid var(--line,#e4dcc8);overflow:hidden;display:grid;place-items:center;background:#f6f3ea"></div>
                <div style="flex:1">
                  <input type="file" data-pageimg-file accept="image/png,image/jpeg,image/webp" />
                  <p class="sub" style="margin:4px 0 0">Shown as a circle — a square headshot works best.</p>
                </div>
                <button type="button" data-pageimg-clear class="btn btn--ghost btn--sm" style="flex:none">Remove</button>
              </div>
            </div>
            <div class="field" style="grid-column:1/-1;margin:0;border:1px solid var(--gold-soft,#e6dcbf);border-radius:10px;padding:10px 12px;background:var(--cream,#faf6ea)">
              <label>Login / contact email <span class="sub">(sign-in, welcome &amp; reset emails go here — updating it moves their login too)</span></label>
              <div style="display:flex;gap:8px">
                <input type="email" data-email-input value="${esc(m.email || '')}" placeholder="member@business.com" style="flex:1" />
                <button type="button" data-email-save class="btn btn--gold btn--sm" style="flex:none">Update email</button>
              </div>
              <p class="sub" data-email-msg style="margin:6px 0 0" hidden></p>
            </div>
            ${F.map(([k, lbl]) => `<div class="field" style="margin:0;${k === 'tagline' || k === 'name' ? 'grid-column:1/-1' : ''}">
              <label>${lbl}</label><input name="${k}" value="${esc(m[k] || '')}" /></div>`).join('')}
            <div class="field" style="grid-column:1/-1;margin:0"><label>Description</label>
              <textarea name="description" rows="4">${esc(m.description || '')}</textarea></div>
            <div class="field" style="grid-column:1/-1;margin:0"><label>Services <span class="sub">(what this business offers)</span></label>
              <textarea name="services" rows="3">${esc(m.services || '')}</textarea></div>
            <div class="field" style="grid-column:1/-1;margin:0"><label>Accomplishments <span class="sub">(awards, recognition, milestones)</span></label>
              <textarea name="accomplishments" rows="3">${esc(m.accomplishments || '')}</textarea></div>
            <div class="field" style="grid-column:1/-1;margin:0"><label>Associations <span class="sub">(affiliations &amp; memberships)</span></label>
              <textarea name="associations" rows="3">${esc(m.associations || '')}</textarea></div>
            <div class="field" style="grid-column:1/-1;margin:0"><label>Social media links</label>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                ${[['facebook', 'Facebook'], ['instagram', 'Instagram'], ['linkedin', 'LinkedIn (business)'], ['linkedinPersonal', 'LinkedIn (personal)'], ['x', 'X (Twitter)'], ['youtube', 'YouTube'], ['tiktok', 'TikTok'], ['nextdoor', 'Nextdoor']].map(([k, lbl]) => `<input name="soc_${k}" placeholder="${lbl} URL" value="${esc((m.social && m.social[k]) || '')}" />`).join('')}
              </div></div>
            <div class="field" style="margin:0"><label>Primary image</label>
              <select name="primaryImage">
                <option value="">Auto</option>
                <option value="logo" ${m.primaryImage === 'logo' ? 'selected' : ''}>Logo</option>
                <option value="person" ${m.primaryImage === 'person' ? 'selected' : ''}>Person photo</option>
              </select></div>
            <div class="field" style="grid-column:1/-1;margin:0"><label>Team <span class="sub">(JSON: [{"name","title","bio","photo"}])</span></label>
              <textarea name="team" rows="4">${esc(JSON.stringify(m.team || []))}</textarea></div>
            <div class="field" style="grid-column:1/-1;margin:0"><label>Photo gallery <span class="sub">(shown on the public profile — up to 8)</span></label>
              <input type="file" data-photo-file accept="image/png,image/jpeg,image/webp" multiple />
              <p class="sub" style="margin:4px 0 0">JPG, PNG or WebP, ~2.5&nbsp;MB each. A short video goes in the “Video URL” field above (YouTube/Vimeo).</p>
              <div data-photo-list style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px"></div>
            </div>
          </div>
          <p data-msg class="sub" style="margin:10px 0 0" hidden></p>
          <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:var(--s-4)">
            <button type="button" data-x class="btn btn--ghost btn--sm">Cancel</button>
            <button type="submit" class="btn btn--forest btn--sm">Save profile</button>
          </div>
        </form>`;
      const close = () => ov.remove();
      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x]')) close(); });
      ov.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const body = Object.fromEntries([...fd.entries()]);
        // Collect the soc_* inputs into a single social object.
        const social = {};
        ['facebook', 'instagram', 'linkedin', 'linkedinPersonal', 'x', 'youtube', 'tiktok', 'nextdoor'].forEach((k) => { if (body['soc_' + k]) social[k] = body['soc_' + k].trim(); delete body['soc_' + k]; });
        body.social = social;
        body.logo = logoUrl;
        body.pageImage = pageImageUrl;
        body.photos = photos;
        try { body.team = body.team ? JSON.parse(body.team) : []; } catch (parseErr) { body.team = m.team || []; }
        if (!body.primaryImage) delete body.primaryImage;
        const btn = e.target.querySelector('[type="submit"]'); btn.disabled = true; btn.textContent = 'Saving…';
        try {
          await api(`/api/admin/members/${encodeURIComponent(m.id)}/profile`, { method: 'PATCH', body: JSON.stringify(body) });
          close(); load(search.value.trim());
        } catch (err) {
          const msg = ov.querySelector('[data-msg]'); msg.hidden = false; msg.textContent = 'Save failed — try again.';
          btn.disabled = false; btn.textContent = 'Save profile';
        }
      });
      document.body.appendChild(ov);
      // ── Login email change (its own endpoint — also moves the login account) ──
      ov.querySelector('[data-email-save]')?.addEventListener('click', async (e) => {
        const inp = ov.querySelector('[data-email-input]');
        const msgE = ov.querySelector('[data-email-msg]');
        const v = (inp.value || '').trim();
        if (!v || v.toLowerCase() === String(m.email || '').toLowerCase()) { msgE.hidden = false; msgE.textContent = 'Type the new email address first.'; return; }
        if (!confirm(`Change ${m.contactName || m.name}'s email to ${v}?\n\n• Sign-in, welcome and reset emails use the new address from now on.\n• The old address (${m.email || 'none on file'}) stops working for sign-in.`)) return;
        e.target.disabled = true; e.target.textContent = 'Updating…';
        try {
          const r = await api(`/api/admin/members/${encodeURIComponent(m.id)}/email`, { method: 'PATCH', body: JSON.stringify({ email: v }) });
          m.email = r.email;
          msgE.hidden = false;
          msgE.textContent = r.loginMoved
            ? '✓ Updated — their login now uses the new address. Send them a reset or magic link if they need to get in right away.'
            : '✓ Updated. No login existed yet — use ➕ Create login (or the welcome email) to set one up at the new address.';
        } catch (err) { msgE.hidden = false; msgE.textContent = 'Could not update: ' + (err.message || 'error'); }
        finally { e.target.disabled = false; e.target.textContent = 'Update email'; }
      });
      // ── Logo upload (file → data URL → /api/me/asset → url, saved with the profile) ──
      const logoPrev = ov.querySelector('[data-logo-prev]');
      const logoFile = ov.querySelector('[data-logo-file]');
      const logoClear = ov.querySelector('[data-logo-clear]');
      const msgEl = ov.querySelector('[data-msg]');
      const drawLogo = () => {
        logoPrev.innerHTML = logoUrl
          ? `<img src="${esc(logoUrl)}" alt="logo" style="width:100%;height:100%;object-fit:contain;background:#fff" />`
          : '<span class="sub" style="font-size:.62rem;text-align:center;line-height:1.2;padding:4px">No logo</span>';
      };
      drawLogo();
      logoFile?.addEventListener('change', async (e) => {
        const f = e.target.files[0]; if (!f) return;
        if (f.size > 2.6 * 1024 * 1024) { msgEl.hidden = false; msgEl.textContent = 'Logo too large — please use an image under ~2.5 MB.'; return; }
        msgEl.hidden = false; msgEl.textContent = 'Uploading logo…';
        try {
          const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
          const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'logo', dataUrl, name: f.name || '' }) });
          logoUrl = up.url; drawLogo(); msgEl.textContent = 'Logo uploaded — click Save profile to apply.';
        } catch (err) { msgEl.textContent = 'Logo upload failed (PNG/JPG/WebP, ≤2.5 MB).'; }
      });
      addLibBtn(logoFile, (urls) => {
        logoUrl = urls[0]; drawLogo();
        msgEl.hidden = false; msgEl.textContent = 'Logo chosen — click Save profile to apply.';
      }, { kind: 'logo', title: 'Choose a logo' });
      logoClear?.addEventListener('click', () => { logoUrl = ''; drawLogo(); if (logoFile) logoFile.value = ''; msgEl.hidden = false; msgEl.textContent = 'Logo will be removed on Save.'; });
      // ── Page Image (headshot for Board / Ambassador / Leaders pages) ──
      const piPrev = ov.querySelector('[data-pageimg-prev]');
      const piFile = ov.querySelector('[data-pageimg-file]');
      const piClear = ov.querySelector('[data-pageimg-clear]');
      const drawPageImg = () => {
        piPrev.innerHTML = pageImageUrl
          ? `<img src="${esc(pageImageUrl)}" alt="page image" style="width:100%;height:100%;object-fit:cover" />`
          : '<span class="sub" style="font-size:.62rem;text-align:center;line-height:1.2;padding:4px">No photo</span>';
      };
      drawPageImg();
      piFile?.addEventListener('change', async (e) => {
        const f = e.target.files[0]; if (!f) return;
        if (f.size > 2.6 * 1024 * 1024) { msgEl.hidden = false; msgEl.textContent = 'Photo too large — please use an image under ~2.5 MB.'; return; }
        msgEl.hidden = false; msgEl.textContent = 'Uploading page image…';
        try {
          const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
          const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'headshot', dataUrl, name: f.name || '' }) });
          pageImageUrl = up.url; drawPageImg(); msgEl.textContent = 'Page image uploaded — click Save profile to apply.';
        } catch (err) { msgEl.textContent = 'Page image upload failed (PNG/JPG/WebP, ≤2.5 MB).'; }
      });
      addLibBtn(piFile, (urls) => {
        pageImageUrl = urls[0]; drawPageImg();
        msgEl.hidden = false; msgEl.textContent = 'Page image chosen — click Save profile to apply.';
      }, { kind: 'headshot', title: 'Choose a photo' });
      piClear?.addEventListener('click', () => { pageImageUrl = ''; drawPageImg(); if (piFile) piFile.value = ''; msgEl.hidden = false; msgEl.textContent = 'Page image will be removed on Save.'; });
      // ── Photo gallery (multi-upload → /api/me/asset → urls, saved with the profile) ──
      const photoFile = ov.querySelector('[data-photo-file]');
      const photoList = ov.querySelector('[data-photo-list]');
      const drawPhotos = () => {
        photoList.innerHTML = photos.map((u, i) => `
          <div style="position:relative;width:72px;height:72px;border-radius:10px;overflow:hidden;border:1px solid var(--line,#e4dcc8)">
            <img src="${esc(u)}" alt="" style="width:100%;height:100%;object-fit:cover" />
            <button type="button" data-rmphoto="${i}" title="Remove" style="position:absolute;top:2px;right:2px;width:20px;height:20px;border:none;border-radius:50%;background:rgba(0,0,0,.6);color:#fff;font-size:.85rem;line-height:1;cursor:pointer">×</button>
          </div>`).join('');
        photoList.querySelectorAll('[data-rmphoto]').forEach((b) => b.addEventListener('click', () => { photos.splice(Number(b.dataset.rmphoto), 1); drawPhotos(); }));
      };
      drawPhotos();
      photoFile?.addEventListener('change', async (e) => {
        const files = [...e.target.files].slice(0, 8 - photos.length);
        if (!files.length) { msgEl.hidden = false; msgEl.textContent = 'Gallery is full (8 photos max) — remove one first.'; return; }
        for (const f of files) {
          if (f.size > 2.6 * 1024 * 1024) { msgEl.hidden = false; msgEl.textContent = `Skipped ${f.name} — over ~2.5 MB.`; continue; }
          msgEl.hidden = false; msgEl.textContent = 'Uploading photos…';
          try {
            const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
            const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl, name: f.name || '' }) });
            photos.push(up.url); drawPhotos();
          } catch (err) { msgEl.textContent = 'A photo failed to upload (JPG/PNG/WebP, ≤2.5 MB).'; }
        }
        if (photoFile) photoFile.value = '';
        msgEl.textContent = 'Photos uploaded — click Save profile to apply.';
      });
      addLibBtn(photoFile, (urls) => {
        urls.slice(0, 8 - photos.length).forEach((u) => photos.push(u));
        drawPhotos();
        msgEl.hidden = false; msgEl.textContent = 'Photos added — click Save profile to apply.';
      }, { multiple: true, title: 'Choose gallery photos', max: 8 });
      ov.querySelector('input:not([type=file])')?.focus();
    }

    // ── Bulk upload (CSV) — for the monthly "new members" export ──
    // Parses the CSV in the browser, shows a preview, then sends the rows to
    // /api/admin/members/import. Matching by company name means re-uploading
    // an overlapping export can't create duplicates.
    function parseCsv(text) {
      const rows = []; let row = [], cur = '', inQ = false;
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inQ) {
          if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
          else cur += c;
        } else if (c === '"') inQ = true;
        else if (c === ',') { row.push(cur); cur = ''; }
        else if (c === '\n' || c === '\r') {
          if (c === '\r' && text[i + 1] === '\n') i++;
          row.push(cur); cur = '';
          if (row.some((v) => v.trim() !== '')) rows.push(row);
          row = [];
        } else cur += c;
      }
      row.push(cur);
      if (row.some((v) => v.trim() !== '')) rows.push(row);
      return rows;
    }
    const HEADER_MAP = {
      joindate: 'joinDate', 'join date': 'joinDate', joined: 'joinDate',
      company: 'name', business: 'name', name: 'name', member: 'name',
      lastname: 'lastName', 'last name': 'lastName', firstname: 'firstName', 'first name': 'firstName',
      contact: 'contactName', contactname: 'contactName', 'contact name': 'contactName',
      address: 'address', address1: 'address', city: 'city', state: 'state', zip: 'zip', zipcode: 'zip',
      phone: 'phone', telephone: 'phone', website: 'website', url: 'website', web: 'website',
      email: 'email', 'e-mail': 'email',
      bc_text: 'category', category: 'category', type: 'category', 'business category': 'category',
    };
    function csvToMembers(text) {
      const rows = parseCsv(text);
      if (rows.length < 2) return { error: 'That file has no data rows.' };
      const headers = rows[0].map((h) => HEADER_MAP[h.trim().toLowerCase()] || null);
      if (!headers.includes('name')) return { error: 'Could not find a COMPANY / name column in the header row.' };
      const members = rows.slice(1).map((r) => {
        const m = {};
        headers.forEach((h, i) => { if (h && r[i] != null && String(r[i]).trim()) m[h] = String(r[i]).trim(); });
        return m;
      }).filter((m) => m.name);
      return { members };
    }
    /* ── ⬇ Export CSV (Felicia, Aug 21 2026) ─────────────────────────────
       "A csv button to sort members by various columns so we can run various
       reports. Example: see members that joined in August of 2026 until now…
       choose by columns of category/joindate/zip." Pick the columns, set an
       optional joined-date range, download. Works from lastLoaded, so the
       search box, designation filter, and sort order all carry into the file —
       what you see is what you export. */
    const CSV_COLS = [
      ['name', 'Company', true], ['contactName', 'Contact', true], ['email', 'Email', true],
      ['phone', 'Phone', true], ['category', 'Category', false], ['allCategories', 'All categories', true], ['joinDate', 'Join date', true],
      ['address', 'Address', false], ['city', 'City', false], ['zip', 'ZIP', true],
      ['neighborhood', 'Neighborhood', false], ['website', 'Website', false],
      ['tier', 'Tier', false], ['status', 'Status', false], ['leaderStatus', 'Designation', false],
      // Diana, Dec 30 2026: a list of several categories for Susan Roberts.
      // "Matched on" says why each member is in it, so a wrong row is easy to
      // spot and delete; it is empty when nothing was searched.
      ['keywords', 'Keywords', false], ['siteKeywords', 'Website words', false], ['matched', 'Matched on', true],
    ];
    const csvValue = (m, k) => {
      if (k === 'allCategories') return allCategories(m);
      const v = m[k];
      return Array.isArray(v) ? v.join(', ') : v;
    };
    document.getElementById('csvExportBtn')?.addEventListener('click', () => {
      if (document.querySelector('[data-csv-export]')) return;
      const ov = document.createElement('div');
      ov.className = 'chat-modal'; ov.setAttribute('data-csv-export', '');
      ov.innerHTML = `<div class="chat-modal__box" style="max-width:560px">
        <button class="chat-modal__x" data-x aria-label="Close" type="button">×</button>
        <h2 style="margin:0 0 4px">Export members to CSV</h2>
        <p class="sub" style="margin:0 0 12px">The file opens in Excel or Google Sheets. It contains the <strong>${lastLoaded.length} member${lastLoaded.length === 1 ? '' : 's'} currently shown</strong> — use the search box or filter first to narrow it. To get several kinds of business in one file, type them in the search box separated by commas: <em>massage, chiropractic, gyms</em>.</p>
        <div class="sub" style="font-weight:700;margin-bottom:6px">Columns</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px 12px">
          ${CSV_COLS.map(([k, label, on]) => `<label style="display:flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" data-col="${k}" ${on ? 'checked' : ''}>${label}</label>`).join('')}
        </div>
        <div class="sub" style="font-weight:700;margin:14px 0 6px">Only members who joined… <span style="font-weight:400">(optional)</span></div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
          <label class="sub">on or after <input type="date" data-from style="padding:6px 8px;border:1px solid var(--line,#ddd);border-radius:8px;font:inherit"></label>
          <label class="sub">on or before <input type="date" data-to style="padding:6px 8px;border:1px solid var(--line,#ddd);border-radius:8px;font:inherit"></label>
        </div>
        <p class="sub" style="margin:8px 0 0">Members with no join date on file are left out whenever a date is set.</p>
        <p class="sub" data-csv-msg style="margin:8px 0 0" hidden></p>
        <div style="display:flex;gap:10px;margin-top:16px">
          <button class="btn btn--forest" data-go type="button">⬇ Download CSV</button>
          <button class="btn btn--ghost" data-x2 type="button">Cancel</button>
        </div>
      </div>`;
      const close = () => ov.remove();
      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x],[data-x2]')) close(); });
      ov.querySelector('[data-go]').addEventListener('click', () => {
        const cols = [...ov.querySelectorAll('[data-col]:checked')].map((c) => c.dataset.col);
        const msg = ov.querySelector('[data-csv-msg]');
        if (!cols.length) { msg.hidden = false; msg.textContent = 'Pick at least one column.'; return; }
        const from = ov.querySelector('[data-from]').value, to = ov.querySelector('[data-to]').value;
        let list = lastLoaded;
        if (from || to) {
          list = list.filter((m) => m.joinDate
            && (!from || String(m.joinDate) >= from)
            && (!to || String(m.joinDate) <= to));
        }
        if (!list.length) { msg.hidden = false; msg.textContent = 'No members match that date range.'; return; }
        const label = (k) => (CSV_COLS.find(([key]) => key === k) || [k, k])[1];
        const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
        const csv = [cols.map(label).map(cell).join(',')]
          .concat(list.map((m) => cols.map((k) => cell(csvValue(m, k))).join(',')))
          .join('\r\n');
        // BOM so Excel reads accents (café, señor) correctly.
        const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'members' + (from || to ? `-joined-${from || 'start'}-to-${to || 'now'}` : '') + '-' + new Date().toISOString().slice(0, 10) + '.csv';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        msg.hidden = false; msg.style.color = 'var(--green-deep,#1E5631)';
        msg.textContent = `✓ Downloaded ${list.length} member${list.length === 1 ? '' : 's'}, ${cols.length} column${cols.length === 1 ? '' : 's'}.`;
      });
      document.body.appendChild(ov);
    });

    document.getElementById('bulkUploadBtn')?.addEventListener('click', () => {
      if (document.querySelector('[data-bulk-upload]')) return;
      const ov = document.createElement('div');
      ov.className = 'chat-modal'; ov.setAttribute('data-bulk-upload', '');
      ov.innerHTML = `<div class="chat-modal__box" style="max-width:780px">
        <button class="chat-modal__x" data-x aria-label="Close" type="button">×</button>
        <h2 style="margin:0 0 4px">Bulk upload members</h2>
        <p class="sub" style="margin:0 0 12px">Upload a CSV — like the monthly “new members” export. Expected columns (any order): <strong>COMPANY, FIRSTNAME, LASTNAME, EMAIL, PHONE, ADDRESS, CITY, STATE, ZIP, WEBSITE, JOINDATE, BC_TEXT</strong>. Companies already in the directory are updated (never duplicated).</p>
        <input type="file" accept=".csv,text/csv" data-bulk-file style="margin-bottom:10px" />
        <div data-bulk-preview></div>
        <label style="display:flex;gap:8px;align-items:center;margin:12px 0" title="Each new login gets a set-your-password welcome email"><input type="checkbox" data-bulk-invites> Send welcome / set-password emails to new logins</label>
        <div style="display:flex;gap:10px;justify-content:flex-end">
          <button type="button" class="btn btn--ghost btn--sm" data-x>Cancel</button>
          <button type="button" class="btn btn--forest btn--sm" data-bulk-go disabled>Import</button>
        </div>
        <div data-bulk-results style="margin-top:12px;max-height:38vh;overflow:auto"></div>
      </div>`;
      const close = () => ov.remove();
      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x]')) close(); });
      document.body.appendChild(ov);
      const prev = ov.querySelector('[data-bulk-preview]');
      const goBtn = ov.querySelector('[data-bulk-go]');
      let parsed = [];
      ov.querySelector('[data-bulk-file]').addEventListener('change', async (e) => {
        const f = e.target.files[0]; if (!f) return;
        const out = csvToMembers(await f.text());
        if (out.error) { prev.innerHTML = `<p class="sub" style="color:#b00020">${esc(out.error)}</p>`; goBtn.disabled = true; return; }
        parsed = out.members;
        prev.innerHTML = `<p class="sub"><strong>${parsed.length}</strong> member${parsed.length === 1 ? '' : 's'} found — preview:</p>
          <div style="overflow-x:auto;max-height:30vh;overflow-y:auto"><table class="admin-table"><thead><tr><th>Company</th><th>Contact</th><th>Email</th><th>Phone</th><th>Joined</th><th>Category</th></tr></thead><tbody>
          ${parsed.slice(0, 60).map((m) => `<tr><td><span class="name">${esc(m.name)}</span></td><td>${esc([m.firstName, m.lastName].filter(Boolean).join(' ') || m.contactName || '')}</td><td class="sub">${esc(m.email || '')}</td><td class="sub">${esc(m.phone || '')}</td><td class="sub">${esc(m.joinDate || '')}</td><td class="sub">${esc(m.category || '')}</td></tr>`).join('')}
          </tbody></table></div>${parsed.length > 60 ? `<p class="sub">…and ${parsed.length - 60} more.</p>` : ''}`;
        goBtn.disabled = !parsed.length;
      });
      goBtn.addEventListener('click', async () => {
        if (!parsed.length) return;
        const invites = ov.querySelector('[data-bulk-invites]').checked;
        if (!confirm(`Import ${parsed.length} member${parsed.length === 1 ? '' : 's'}?${invites ? ' Welcome emails WILL be sent to new logins.' : ' No emails will be sent.'}`)) return;
        goBtn.disabled = true; goBtn.textContent = 'Importing…';
        const resBox = ov.querySelector('[data-bulk-results]');
        try {
          const r = await api('/api/admin/members/import', { method: 'POST', body: JSON.stringify({ members: parsed, sendInvites: invites }) });
          const s = r.summary || {};
          resBox.innerHTML = `<p><strong>Done ✓</strong> — ${s.added || 0} added · ${s.matched || 0} matched existing · ${s.skipped || 0} skipped · ${s.errors || 0} errors</p>
            <table class="admin-table"><thead><tr><th>Company</th><th>Result</th><th>Detail</th></tr></thead><tbody>
            ${(r.results || []).map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.action)}</td><td class="sub">${esc(x.detail || '')}</td></tr>`).join('')}
            </tbody></table>`;
          goBtn.textContent = 'Imported ✓';
          load(search.value.trim());
        } catch (err) {
          resBox.innerHTML = `<p class="sub" style="color:#b00020">Import failed: ${esc(err.message || 'error')}</p>`;
          goBtn.disabled = false; goBtn.textContent = 'Import';
        }
      });
    });

    document.getElementById('memberFilter')?.addEventListener('change', () => load(search.value.trim()));
    document.getElementById('memberSort')?.addEventListener('change', () => load(search.value.trim()));
    let t; search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => load(search.value.trim()), 250); });
    // Deep links from the dashboard / other admin pages: ?q= prefills search,
    // ?focus=<memberId> opens that member's editor straight away.
    const params = new URLSearchParams(location.search);
    const focusId = params.get('focus');
    const q = params.get('q') || '';
    if (q && search) search.value = q;
    load(q).then(() => { if (focusId && memberById[focusId]) openProfileEditor(memberById[focusId]); });
  }

  // ── Approvals queue ──
  async function initApprovals() {
    mountShell('approvals');
    try {
      const { members } = await api('/api/admin/members?status=pending');
      const wrap = document.getElementById('approvalList');
      // Every field the applicant gave, in one view (per Felicia, Jul 2026 —
      // the pending list showed only name/category with no way to see more).
      const FIELD_LABELS = [['name', 'Business'], ['contactName', 'Contact'], ['email', 'Email'], ['phone', 'Phone'],
        ['category', 'Category'], ['typeOfBusiness', 'Type of business'], ['tier', 'Tier'], ['address', 'Address'],
        ['city', 'City'], ['state', 'State'], ['zip', 'ZIP'], ['neighborhood', 'Neighborhood'], ['website', 'Website'],
        ['tagline', 'Tagline'], ['description', 'Description'], ['joinDate', 'Applied / joined'], ['group', 'Group']];
      const showDetail = (m) => {
        const rows = FIELD_LABELS.filter(([k]) => m[k]).map(([k, l]) =>
          `<tr><td class="sub" style="white-space:nowrap;padding:6px 14px 6px 0;vertical-align:top">${l}</td><td style="padding:6px 0">${esc(String(m[k]))}</td></tr>`).join('');
        const ov = document.createElement('div');
        ov.style.cssText = 'position:fixed;inset:0;background:rgba(14,42,22,.55);display:flex;align-items:flex-start;justify-content:center;padding:6vh 16px;z-index:9999;overflow-y:auto';
        ov.innerHTML = `<div class="panel" role="dialog" aria-modal="true" style="max-width:640px;width:100%;background:#fff;border-radius:12px;padding:22px 26px">
            <div style="display:flex;justify-content:space-between;align-items:start;gap:12px">
              <h3 style="margin:0">${esc(m.name)} <span class="pill pill--pending">pending</span></h3>
              <button class="btn btn--ghost btn--sm" data-x>✕ Close</button>
            </div>
            <table style="margin-top:12px;border-collapse:collapse">${rows || '<tr><td class="sub">Only the name was provided.</td></tr>'}</table>
            <div class="btn-row" style="margin-top:16px">
              <button class="btn btn--forest btn--sm" data-mapprove>✓ Approve</button>
              <a class="btn btn--ghost btn--sm" href="members.html?focus=${encodeURIComponent(m.id)}">Open in Members (full edit)</a>
            </div>
          </div>`;
        ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x]')) ov.remove(); });
        ov.querySelector('[data-mapprove]').addEventListener('click', async () => {
          await api(`/api/admin/members/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: JSON.stringify({ status: 'approved' }) });
          ov.remove(); document.querySelector(`tr[data-id="${m.id}"]`)?.remove();
        });
        document.body.appendChild(ov);
      };
      wrap.innerHTML = members.length ? members.map((m) => `
        <tr data-id="${esc(m.id)}" style="cursor:pointer" title="Click for the full application details">
          <td><span class="name">${esc(m.name)}</span><div class="sub">${esc(m.contactName || '')} · ${esc(m.email || m.phone || '')}</div></td>
          <td>${esc(m.category || '')}</td>
          <td>
            <button class="btn btn--ghost btn--sm" data-detail>Details</button>
            <button class="btn btn--forest btn--sm" data-approve>Approve</button>
            <button class="btn btn--ghost btn--sm" data-suspend>Decline</button>
          </td>
        </tr>`).join('')
        : '<tr><td colspan="3" class="sub">Nothing waiting for approval. 🎉</td></tr>';
      wrap.querySelectorAll('tr[data-id]').forEach((tr) => {
        const id = tr.dataset.id;
        const m = members.find((x) => x.id === id);
        const act = async (status) => {
          await api(`/api/admin/members/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status }) });
          tr.remove();
        };
        tr.querySelector('[data-approve]')?.addEventListener('click', (e) => { e.stopPropagation(); act('approved'); });
        tr.querySelector('[data-suspend]')?.addEventListener('click', (e) => { e.stopPropagation(); act('suspended'); });
        tr.querySelector('[data-detail]')?.addEventListener('click', (e) => { e.stopPropagation(); showDetail(m); });
        tr.addEventListener('click', (e) => { if (!e.target.closest('button')) showDetail(m); });
      });
    } catch (e) { showAuthError(e); }
  }

  // ── Pay Log ──
  /* ── Custom payment links + the public payment menu ────────
     Both from Felicia's Jul 29 2026 call: the invoice-equivalent link the
     office can email on the spot, and the drop-down of things people call to
     pay for so nobody types a description and guesses an amount. */
  function initPaymentTools() {
    // ── Send someone a payment link ──
    const plFor = document.getElementById('plFor');
    if (plFor) {
      const plAmount = document.getElementById('plAmount');
      const plMsg = document.getElementById('plMsg');
      const plOut = document.getElementById('plOut');
      const say = (t, bad) => { plMsg.hidden = !t; plMsg.textContent = t || ''; plMsg.style.color = bad ? 'var(--red,#b00020)' : 'var(--green,#2b6b3f)'; };
      const build = async (send) => {
        say('');
        plOut.innerHTML = '';
        const body = {
          for: plFor.value.trim(),
          amount: plAmount.value,
          lock: true,
          // Which account this one settles into (Felicia, Sep 9 2026).
          fund: (document.getElementById('plFund') || {}).value || 'chamber',
          ...(send ? {
            to: document.getElementById('plTo').value.trim(),
            name: document.getElementById('plName').value.trim(),
            message: document.getElementById('plMessage').value.trim(),
          } : {}),
        };
        if (!body.for) return say('Say what the payment is for — it prints on their receipt.', true);
        if (!(Number(body.amount) > 0)) return say('Enter an amount greater than zero.', true);
        if (send && !body.to) return say('Add the email address to send it to (or use “Create the link” and copy it).', true);
        const r = await apiRaw('/api/admin/payment-link', { method: 'POST', body: JSON.stringify(body) });
        if (!r.ok) return say(r.body.error || 'Could not create the link.', true);
        const { url, sent, error } = r.body;
        plOut.innerHTML = `<div class="panel" style="padding:12px;margin:0;background:#faf8f3">
          <p class="sub" style="margin:0 0 6px"><strong>${esc(body.for)}</strong> — $${Number(body.amount).toFixed(2)} (amount locked)</p>
          <input value="${esc(url)}" readonly data-pl-url style="width:100%;font-family:var(--mono,monospace);font-size:.8rem;padding:8px 10px;border:1px solid var(--line,#ddd);border-radius:8px">
          <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
            <button type="button" class="btn btn--ghost btn--sm" data-pl-copy>⧉ Copy link</button>
            <a class="btn btn--ghost btn--sm" href="${esc(url)}" target="_blank" rel="noopener">↗ Open it yourself to check</a>
          </div></div>`;
        plOut.querySelector('[data-pl-copy]').addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(url); say('Link copied ✓'); }
          catch (_) { plOut.querySelector('[data-pl-url]').select(); say('Press Ctrl+C to copy the highlighted link.'); }
        });
        if (send) say(sent ? `Emailed to ${body.to} ✓ — the link is below too, in case they ask again.` : (error || 'The link is ready, but the email did not go out — copy it and send it yourself.'), !sent);
        else say('Link ready — copy it into an email, a text, or a calendar invite.');
      };
      document.getElementById('plMake')?.addEventListener('click', () => build(false));
      document.getElementById('plSend')?.addEventListener('click', () => build(true));
    }

    // ── The public "Make a payment" menu ──
    const piRows = document.getElementById('piRows');
    if (piRows) {
      const piMsg = document.getElementById('piMsg');
      const say2 = (t, bad) => { piMsg.hidden = !t; piMsg.textContent = t || ''; piMsg.style.color = bad ? 'var(--red,#b00020)' : 'var(--green,#2b6b3f)'; };
      let items = [];
      const draw = () => {
        piRows.innerHTML = items.map((it, i) => `<div style="display:grid;grid-template-columns:1.4fr 110px 1.4fr 34px;gap:8px;margin-bottom:8px;align-items:center">
          <input data-pi="${i}" data-f="label" value="${esc(it.label || '')}" placeholder="Breakfast tickets" />
          <input data-pi="${i}" data-f="amount" type="number" min="0" step="0.01" value="${it.amount != null ? esc(it.amount) : ''}" placeholder="blank = varies" title="Leave blank when the price varies — the payer is asked to enter it" />
          <input data-pi="${i}" data-f="note" value="${esc(it.note || '')}" placeholder="Short note shown under the choice" />
          <button type="button" data-pirm="${i}" class="btn btn--ghost btn--sm" style="color:var(--red,#b00020)">×</button>
        </div>`).join('') || '<p class="sub">Nothing on the list yet — click “Add an item”.</p>';
        piRows.querySelectorAll('[data-pi]').forEach((el) => el.addEventListener('input', () => {
          const it = items[+el.dataset.pi];
          const f = el.dataset.f;
          it[f] = f === 'amount' ? (el.value === '' ? null : Number(el.value)) : el.value;
        }));
        piRows.querySelectorAll('[data-pirm]').forEach((b) => b.addEventListener('click', () => { items.splice(+b.dataset.pirm, 1); draw(); }));
      };
      document.getElementById('piAdd')?.addEventListener('click', () => { items.push({ label: '', amount: null, note: '' }); draw(); });
      document.getElementById('piSave')?.addEventListener('click', async () => {
        const clean = items.filter((i) => (i.label || '').trim());
        try {
          const r = await api('/api/admin/pay-items', { method: 'POST', body: JSON.stringify({ items: clean }) });
          items = r.items || clean; draw();
          say2(`Saved ✓ — ${items.length} item${items.length === 1 ? '' : 's'} now show on the public payment page.`);
        } catch (e) { say2('Could not save the list.', true); }
      });
      api('/api/admin/pay-items').then((r) => { items = r.items || []; draw(); }).catch(() => { items = []; draw(); });
    }
  }

  /* ── Photo Albums (Diana, Jul 30 2026) ──────────────────────────────────
     "A photo gallery for events or whatever the admins want to create.
     Especially to associate with the groups so that the members and group
     managers are encouraged to share activity." Every photo slot here offers
     the Image Library as well as an upload, because Michael's other half of the
     ask was that a logo or a shot already on the site be reusable rather than
     re-uploaded. */
  async function initAlbums() {
    mountShell('albums');
    const listEl = document.getElementById('abList');
    const listMsg = document.getElementById('abListMsg');
    const msg = document.getElementById('abMsg');
    const say = (el, t, bad) => { el.hidden = !t; el.textContent = t || ''; el.style.color = bad ? 'var(--red,#b00020)' : 'var(--green,#2b6b3f)'; };
    let albums = [];
    let events = [];
    let groups = [];

    // Attach-to dropdowns: an album is far more useful hanging off the event or
    // group it documents, so make that a one-click choice, not an id to paste.
    try { events = ((await api('/api/events')).events || []).slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).slice(0, 120); } catch (e) {}
    try { groups = (await api('/api/groups')).groups || []; } catch (e) {}
    const fillPickers = (evSel, grpSel) => {
      if (evSel) evSel.innerHTML = '<option value="">— none —</option>'
        + events.map((e) => `<option value="${esc(e.id)}">${esc(e.title)}${e.date ? ' · ' + esc(e.date) : ''}</option>`).join('');
      if (grpSel) grpSel.innerHTML = '<option value="">— none —</option>'
        + groups.map((g) => `<option value="${esc(g.slug)}">${esc(g.name)}</option>`).join('');
    };
    fillPickers(document.getElementById('abEvent'), document.getElementById('abGroup'));
    bindLibraryBtn(document, 'abCover', (urls) => { document.getElementById('abCover').value = urls[0] || ''; },
      { title: 'Choose a cover image' });

    async function load() {
      try { albums = (await api('/api/albums')).albums || []; }
      catch (e) { return say(listMsg, 'Could not load the albums.', true); }
      if (!albums.length) {
        listEl.innerHTML = '<p class="sub">No albums yet. Create the first one above — a good starting point is your most recent event.</p>';
        return;
      }
      const evTitle = (id) => (events.find((e) => e.id === id) || {}).title || '';
      const grpName = (s) => (groups.find((g) => g.slug === s) || {}).name || '';
      listEl.innerHTML = albums.map((a) => {
        const tags = [
          a.eventId ? `◆ ${esc(evTitle(a.eventId) || a.eventId)}` : '',
          a.groupSlug ? `◎ ${esc(grpName(a.groupSlug) || a.groupSlug)}` : '',
          a.locked ? '🔒 Closed to members' : '',
        ].filter(Boolean).join(' · ');
        return `<div class="panel" data-ab="${esc(a.id)}" style="margin:0 0 12px;padding:12px">
          <div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">
            <img src="${esc(a.cover || '../images/wvwccc-logo-200.png')}" alt="" style="width:104px;height:78px;object-fit:cover;border-radius:8px;border:1px solid var(--line,#ddd);background:var(--forest,#1E5631)">
            <div style="flex:1;min-width:220px">
              <input data-abf="title" value="${esc(a.title)}" style="width:100%;font-weight:700">
              <input data-abf="body" value="${esc(a.body || '')}" placeholder="Description — e.g. Photos by Robyn Richardson, RichardsonPortraits.com" title="Shows under the album name on its page and in link previews. A web address in it becomes a link." style="width:100%;margin-top:6px">
              <p class="sub" style="margin:4px 0 0">${a.count} photo${a.count === 1 ? '' : 's'}${tags ? ' · ' + tags : ''} · drag photos onto this card to add them</p>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
                <label class="btn btn--gold btn--sm" style="cursor:pointer">⬆ Upload photos<input type="file" accept="image/*" multiple hidden data-abup></label>
                <button type="button" class="btn btn--ghost btn--sm" data-ablib>📁 Add from Image Library</button>
                <button type="button" class="btn btn--ghost btn--sm" data-ablr title="Copy photos from a Lightroom share link into this album. Photos already in it are skipped.">🔗 Import from Lightroom</button>
                <button type="button" class="btn btn--ghost btn--sm" data-abmanage>🖼 Manage photos (${a.count})</button>
                <label class="btn btn--ghost btn--sm" style="cursor:pointer" title="${a.music ? 'Change or remove the slideshow soundtrack' : 'Add music that plays when someone hits “Play as a slideshow”. Use a track you have the rights to.'}">${a.music ? '🎵 Music ✓' : '🎵 Add music'}<input type="file" accept="audio/*" hidden data-abmusic></label>
                ${a.music ? `<button type="button" class="btn btn--ghost btn--sm" data-abmusicoff title="Remove the soundtrack">🔇</button>` : ''}
                <a class="btn btn--ghost btn--sm" href="/albums/${encodeURIComponent(a.id)}" target="_blank" rel="noopener">↗ View page</a>
                <button type="button" class="btn btn--ghost btn--sm" data-ablock>${a.locked ? '🔓 Let members add' : '🔒 Close to members'}</button>
                <button type="button" class="btn btn--ghost btn--sm" data-abdel style="color:var(--red,#b00020)">Delete</button>
              </div>
            </div>
          </div>
          <div data-abphotos hidden style="margin-top:12px"></div>
        </div>`;
      }).join('');
      bindRows();
    }

    // One PATCH helper — every edit is "send the album back whole", so the
    // server never has to guess which half of `meta` changed.
    const save = async (id, patch) => {
      const full = await api('/api/albums/' + encodeURIComponent(id));
      const a = full.album;
      const body = {
        title: a.title, body: a.body, cover: a.cover, eventId: a.eventId,
        groupSlug: a.groupSlug, locked: a.locked, photos: a.photos, ...patch,
      };
      return api('/api/admin/albums/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(body) });
    };
    const addPhotos = async (id, urls) => {
      const full = await api('/api/albums/' + encodeURIComponent(id));
      // Accepts either a bare URL (Image Library picks, which are already
      // uploaded and have no separate thumbnail) or {url, thumb} from an upload.
      const photos = full.album.photos.concat(urls.map((u) => (
        typeof u === 'string' ? { url: u } : { url: u.url, thumb: u.thumb || '' })));
      await save(id, { photos });
      say(listMsg, `Added ${urls.length} photo${urls.length === 1 ? '' : 's'} ✓ — live on the album page now.`);
      load();
    };
    // One upload path for the file picker AND drag-and-drop. Diana dragged
    // photos onto this page (Aug 3 2026, her "Drag and drop" video) and the
    // browser just opened the image — nothing here accepted a drop.
    const uploadFiles = async (id, files) => {
      files = files.filter((f) => /^image\//.test(f.type || '')).slice(0, 40);
      if (!files.length) return say(listMsg, 'Those weren’t image files — drop JPG or PNG photos.', true);
      say(listMsg, `Uploading ${files.length} photo${files.length === 1 ? '' : 's'}…`);
      const urls = [];
      for (const f of files) {
        try {
          // Two sizes per photo: the full one for the lightbox, and a 400px
          // thumbnail for the album grid. Without the thumbnail every tile in
          // the grid loads a full-size image — a big album cost a phone tens of
          // megabytes just to scroll (Aug 5 2026).
          const dataUrl = await downscaleImage(f, 1800, 0.85);
          const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ dataUrl }) });
          if (!up || !up.url) continue;
          let thumb = '';
          try {
            const tData = await downscaleImage(f, 400, 0.82);
            const tUp = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ dataUrl: tData }) });
            thumb = (tUp && tUp.url) || '';
          } catch (e) { /* a missing thumb just falls back to the full photo */ }
          urls.push({ url: up.url, thumb });
        } catch (err) { /* skip that one */ }
      }
      if (!urls.length) return say(listMsg, 'None of those uploaded — try smaller files.', true);
      try { await addPhotos(id, urls); } catch (err) { say(listMsg, 'Could not add the photos.', true); }
    };
    /* Lightroom import (Oct 29 2026). The server copies the photos in the
       background; this polls it and says how far along it is. */
    const importLightroom = async (body, el) => {
      say(el, 'Opening the Lightroom album…');
      let start;
      try {
        // apiRaw, so the server's own explanation ("That is not a Lightroom
        // share link…") reaches the office instead of a status code.
        const r = await apiRaw('/api/admin/albums/import', { method: 'POST', body: JSON.stringify(body) });
        if (!r.ok) return say(el, r.body.error || 'Could not open that Lightroom album.', true);
        start = r.body;
      } catch (e) { return say(el, 'Could not reach the website — check the connection and try again.', true); }
      const name = `“${start.title}”`;
      say(el, `Copying ${start.total} photos into ${name}${start.author ? ' (by ' + start.author + ')' : ''}… you can stay on this page or come back later.`);
      load();
      for (;;) {
        await new Promise((r) => setTimeout(r, 3000));
        let j;
        try { j = await api('/api/admin/albums/import/' + encodeURIComponent(start.jobId)); }
        catch (e) { say(el, 'Lost track of the import — reload the page to see how many photos arrived. Running the same link again adds only what is missing.', true); return load(); }
        if (j.state === 'running') { say(el, `Copying photos into ${name}: ${j.done} of ${j.total - j.skipped}…`); continue; }
        if (j.state === 'error') { say(el, `The import stopped after ${j.added} photos: ${j.error} Running the same link again adds only what is missing.`, true); return load(); }
        const notes = [
          j.skipped ? `${j.skipped} were already in the album` : '',
          j.failed ? `${j.failed} could not be copied (run the same link again to retry them)` : '',
          j.overCap ? `${j.overCap} did not fit — an album holds up to 500 photos` : '',
        ].filter(Boolean);
        say(el, `Done ✓ ${j.added} photo${j.added === 1 ? '' : 's'} added to ${name} — live on the album page now.${notes.length ? ' ' + notes.join('; ') + '.' : ''}`, !!(j.failed || j.overCap));
        return load();
      }
    };
    document.getElementById('abLrGo').addEventListener('click', async () => {
      const url = document.getElementById('abLr').value.trim();
      const out = document.getElementById('abLrMsg');
      if (!url) return say(out, 'Paste the Lightroom link first.', true);
      await importLightroom({
        url,
        title: document.getElementById('abTitle').value.trim(),
        eventId: document.getElementById('abEvent').value,
        groupSlug: document.getElementById('abGroup').value,
      }, out);
    });

    // A drop that misses an album card must not navigate the tab to the image.
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => e.preventDefault());

    function bindRows() {
      listEl.querySelectorAll('[data-ab]').forEach((row) => {
        const id = row.dataset.ab;
        row.querySelector('[data-abf="title"]').addEventListener('change', async (e) => {
          try { await save(id, { title: e.target.value }); say(listMsg, 'Renamed ✓'); } catch (err) { say(listMsg, 'Could not rename.', true); }
        });
        // The description could only be set when an album was made (Robyn
        // Richardson, Oct 30 2026, asked for her website after her name).
        row.querySelector('[data-abf="body"]').addEventListener('change', async (e) => {
          try { await save(id, { body: e.target.value.trim() }); say(listMsg, 'Description saved ✓ — live on the album page now.'); }
          catch (err) { say(listMsg, 'Could not save the description.', true); }
        });
        row.querySelector('[data-abup]').addEventListener('change', async (e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = '';
          if (files.length) await uploadFiles(id, files);
        });
        // Drag photos from a folder straight onto the album card.
        ['dragenter', 'dragover'].forEach((t) => row.addEventListener(t, (e) => {
          e.preventDefault();
          row.style.outline = '2px dashed var(--gold,#C9A227)'; row.style.outlineOffset = '-2px';
        }));
        row.addEventListener('dragleave', (e) => {
          if (row.contains(e.relatedTarget)) return;
          row.style.outline = '';
        });
        row.addEventListener('drop', (e) => {
          e.preventDefault(); row.style.outline = '';
          const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
          if (files.length) uploadFiles(id, files);
        });
        // Slideshow soundtrack. Audio is uploaded whole (no canvas step — that
        // is images only), so the 15MB server cap is the real limit.
        row.querySelector('[data-abmusic]').addEventListener('change', async (e) => {
          const f = e.target.files[0]; e.target.value = '';
          if (!f) return;
          if (f.size > 15_000_000) return say(listMsg, 'That track is over 15MB — a 3–4 minute MP3 is usually about 3MB.', true);
          const credit = prompt('Track credit line (shown small under the slideshow).\n\nUse this to record the licence — e.g. "Sunrise by Artist — Pixabay Content Licence".\n\nOnly upload music the Chamber has the rights to use publicly.', '');
          if (credit === null) return;
          say(listMsg, 'Uploading the soundtrack…');
          try {
            const dataUrl = await new Promise((res, rej) => {
              const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(f);
            });
            const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ dataUrl, name: f.name }) });
            await save(id, { music: up.url, musicCredit: credit.trim() });
            say(listMsg, 'Soundtrack added ✓ — it plays when someone hits “Play as a slideshow”.');
            load();
          } catch (err) { say(listMsg, 'Could not add that track: ' + (err.message || 'error'), true); }
        });
        row.querySelector('[data-abmusicoff]')?.addEventListener('click', async () => {
          if (!confirm('Remove the soundtrack? The slideshow still plays, just silently.')) return;
          try { await save(id, { music: '', musicCredit: '' }); load(); }
          catch (e) { say(listMsg, 'Could not remove it.', true); }
        });
        row.querySelector('[data-ablr]').addEventListener('click', async () => {
          const url = prompt('Paste the Lightroom share link (lightroom.adobe.com/shares/… or adobe.ly/…). Photos already in this album are skipped.', '');
          if (url && url.trim()) importLightroom({ url: url.trim(), albumId: id }, listMsg);
        });
        row.querySelector('[data-ablib]').addEventListener('click', async () => {
          const urls = await pickImage({ multiple: true, title: 'Add photos from the Image Library', max: 40 });
          if (urls && urls.length) { try { await addPhotos(id, urls); } catch (e) { say(listMsg, 'Could not add the photos.', true); } }
        });
        row.querySelector('[data-ablock]').addEventListener('click', async () => {
          const a = albums.find((x) => x.id === id);
          try { await save(id, { locked: !a.locked }); load(); } catch (e) { say(listMsg, 'Could not change that.', true); }
        });
        row.querySelector('[data-abdel]').addEventListener('click', async () => {
          const a = albums.find((x) => x.id === id);
          if (!confirm(`Delete "${a.title}" and its ${a.count} photo${a.count === 1 ? '' : 's'}?\n\nThe album page stops working. The images themselves stay in your Image Library.`)) return;
          try { await api('/api/admin/albums/' + encodeURIComponent(id), { method: 'DELETE' }); load(); }
          catch (e) { say(listMsg, 'Could not delete the album.', true); }
        });
        row.querySelector('[data-abmanage]').addEventListener('click', async () => {
          const box = row.querySelector('[data-abphotos]');
          if (!box.hidden) { box.hidden = true; return; }
          box.hidden = false;
          box.innerHTML = '<p class="sub">Loading photos…</p>';
          const a = (await api('/api/albums/' + encodeURIComponent(id))).album;
          if (!a.photos.length) { box.innerHTML = '<p class="sub">No photos in this album yet.</p>'; return; }
          box.innerHTML = `<p class="sub" style="margin:0 0 8px">Captions save when you click out. “Cover” sets the album's thumbnail.</p>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px">
            ${a.photos.map((p, i) => `<div style="border:1px solid var(--line,#ddd);border-radius:8px;padding:7px">
              <img src="${esc(p.thumb || p.url)}" alt="" loading="lazy" decoding="async" style="width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:6px">
              <input data-abcap="${i}" value="${esc(p.caption || '')}" placeholder="Caption (optional)" style="width:100%;margin-top:6px;font-size:.85rem">
              ${p.by ? `<p class="sub" style="margin:3px 0 0">📷 ${esc(p.by)}</p>` : ''}
              <div style="display:flex;gap:5px;margin-top:6px">
                <button type="button" class="btn btn--ghost btn--sm" data-abcover="${i}" style="flex:1">Cover</button>
                <button type="button" class="btn btn--ghost btn--sm" data-abrm="${i}" style="color:var(--red,#b00020)">×</button>
              </div></div>`).join('')}</div>`;
          box.querySelectorAll('[data-abcap]').forEach((inp) => inp.addEventListener('change', async () => {
            const photos = a.photos.map((p, i) => (i === +inp.dataset.abcap ? { ...p, caption: inp.value } : p));
            try { await save(id, { photos }); a.photos = photos; say(listMsg, 'Caption saved ✓'); }
            catch (e) { say(listMsg, 'Could not save the caption.', true); }
          }));
          box.querySelectorAll('[data-abcover]').forEach((b) => b.addEventListener('click', async () => {
            try { await save(id, { cover: a.photos[+b.dataset.abcover].url }); say(listMsg, 'Cover set ✓'); load(); }
            catch (e) { say(listMsg, 'Could not set the cover.', true); }
          }));
          box.querySelectorAll('[data-abrm]').forEach((b) => b.addEventListener('click', async () => {
            if (!confirm('Remove this photo from the album?')) return;
            const photos = a.photos.filter((_, i) => i !== +b.dataset.abrm);
            try { await save(id, { photos }); a.photos = photos; load(); }
            catch (e) { say(listMsg, 'Could not remove the photo.', true); }
          }));
        });
      });
    }

    document.getElementById('abCreate').addEventListener('click', async () => {
      const title = document.getElementById('abTitle').value.trim();
      if (!title) return say(msg, 'Give the album a name.', true);
      try {
        await api('/api/admin/albums', {
          method: 'POST',
          body: JSON.stringify({
            title,
            body: document.getElementById('abBody').value.trim(),
            cover: document.getElementById('abCover').value.trim(),
            eventId: document.getElementById('abEvent').value,
            groupSlug: document.getElementById('abGroup').value,
            photos: [],
          }),
        });
        ['abTitle', 'abBody', 'abCover'].forEach((i) => { document.getElementById(i).value = ''; });
        say(msg, 'Album created ✓ — add photos to it below.');
        load();
      } catch (e) { say(msg, 'Could not create the album.', true); }
    });

    load();
  }

  /* Online card payments, and the office's own way to turn them back on
     (Dec 11 2026). The decline breaker in backend/pay-guard.js shuts this
     route when a card-testing run hits /api/pay. It lifts by itself, but the
     only way to reopen it early was an authenticated POST — which means
     Michael, so the office had no way to do the one thing they would need to
     do at the moment they needed it. `requireAdmin` accepts `staff`, which is
     what Felicia and Diana sign in as, so this works for them.

     Shown even when everything is fine, so the control is findable before an
     incident rather than hunted for during one. */
  async function initPayGuard() {
    const host = document.getElementById('payGuard');
    if (!host) return;
    const draw = (g) => {
      const n = Number(g.declines || 0);
      const attempts = `${n} declined attempt${n === 1 ? '' : 's'}`;
      if (g.open) {
        const lifts = g.until ? new Date(g.until) : null;
        const by = lifts ? lifts.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
        host.innerHTML = `<p class="admin-notice" style="border-left:4px solid #B3261E;margin:0">
            <strong>Online card payments are paused.</strong> The website stopped sending cards to the
            payment gateway after ${attempts} in an hour, which is what a run of stolen cards looks like.
            Nobody was charged. Take payments over the phone meanwhile${by ? `, or wait — they come back on their own at about ${esc(by)}` : ''}.
          </p>
          <button type="button" data-pg-reset class="btn btn--forest btn--sm" style="margin-top:12px">Turn payments back on now</button>
          <p class="sub" style="margin:8px 0 0">Only do that once you know the attempts have stopped. If they have not, it will pause again.</p>`;
      } else {
        host.innerHTML = `<p class="sub" style="margin:0">Working normally — ${attempts} in the last hour.
            If a run of stolen cards starts, the website stops sending cards to the gateway by itself and this
            panel says so, with a button to turn payments back on.</p>`;
      }
      host.querySelector('[data-pg-reset]')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Turning them back on…';
        try {
          const out = await api('/api/admin/pay-guard/reset', { method: 'POST' });
          draw(out.guard || {});
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Turn payments back on now';
        }
      });
    };
    try {
      const out = await api('/api/admin/pay-guard');
      draw(out.guard || {});
    } catch (e) {
      // Never let this panel be why the Pay Log fails to load. A heading with
      // nothing under it is worse than no panel, so hide the whole thing.
      host.innerHTML = '';
      (host.closest('.panel') || host).hidden = true;
    }
  }

  async function initOrders() {
    mountShell('payments');
    initPaymentTools();
    initPayGuard();   // never awaited: the Pay Log must not wait on it
    try {
      const { orders } = await api('/api/admin/orders');
      const rows = document.getElementById('orderRows');
      /* Foundation money (Felicia, Sep 9 2026). `fund` is only on payments
         taken from Sep 2026 on — older rows show nothing rather than claiming
         a Chamber deposit nobody verified. */
      const fundTag = (o) => o.fund === 'foundation'
        ? (o.fundRouted === false
          ? ' <span class="pill pill--pending" title="Meant for the Foundation, but it settled into the Chamber operating account — this one owes a transfer">CBF · needs transfer</span>'
          : ' <span class="pill" title="Deposited to the Community Benefit Foundation">CBF</span>')
        : '';
      // One line the office can act on: what the Chamber is holding for the
      // Foundation, and why. Hidden entirely once nothing is mis-routed.
      const owed = orders.filter((o) => o.fund === 'foundation' && o.fundRouted === false && (o.status || 'paid') === 'paid');
      const owedBox = document.getElementById('fundNotice');
      if (owedBox && owed.length) {
        const total = owed.reduce((t, o) => t + Number(o.amount || 0), 0);
        owedBox.hidden = false;
        owedBox.innerHTML = `<strong>$${total.toFixed(2)} of Foundation money is in the Chamber account.</strong>
          ${owed.length} payment${owed.length === 1 ? '' : 's'} meant for the Community Benefit Foundation were taken before the
          Foundation's own merchant account was connected, so they settled into the operating account and need to be transferred.
          They are tagged <span class="pill pill--pending">CBF · needs transfer</span> below.
          New Foundation payments will go straight to the Foundation once AGMS supplies its processor and it is switched on.`;
      }
      // Quick-search deep link (?q=) from the global search box filters the log.
      const q = (new URLSearchParams(location.search).get('q') || '').toLowerCase();
      const matches = q ? orders.filter((o) =>
        [o.name, o.email, o.phone, o.company, o.memo, o.sku, o.kind, o.transactionId, String(o.amount)].some((v) => String(v || '').toLowerCase().includes(q))) : orders;
      /* Declines are collapsed by default (Dec 10 2026). A card-testing run put
         175 declined $1.00 attempts at the top of this log in fourteen minutes,
         above the day's real payments, and the office opens this page to read
         what came in. A declined row was never charged and has no button on it,
         so there is nothing to act on and nothing is lost by folding them away.
         Deliberately a permanent fold, not a one-time cleanup: the next run
         lands the same way. Totals elsewhere already count `paid` only. */
      const isDeclined = (o) => (o.status || 'paid') === 'declined';
      const toggleHost = document.getElementById('declineToggle');
      let showDeclines = false;
      const draw = () => {
      const hiddenCount = showDeclines ? 0 : matches.filter(isDeclined).length;
      const shown = showDeclines ? matches : matches.filter((o) => !isDeclined(o));
      // Every non-refunded order gets a button: a gateway refund when we have a
      // transaction id, otherwise "Mark refunded" (record-only) so the log can
      // always be squared away — per Felicia, the button must never vanish.
      // The payer's name opens the full receipt view (Felicia, Aug 19 2026 —
      // "Caroline paid… there's nothing here that gives me her phone number").
      rows.innerHTML = shown.length ? shown.map((o) => `
        <tr data-id="${esc(o.id)}" data-txn="${o.transactionId ? '1' : ''}"><td>${esc(new Date(o.created).toLocaleDateString())}</td>
        <td><a href="#" class="name" data-open title="Open the full receipt — contact info and what it was for">${esc(o.name || o.email || '—')}</a><div class="sub">${esc(o.email || '')}${o.phone ? ' · ' + esc(o.phone) : ''}</div></td>
        <td>${o.memo ? esc(o.memo) : esc(o.kind) + (o.sku ? ' · ' + esc(o.sku) : '')}${fundTag(o)}</td>
        <td>$${Number(o.amount || 0).toFixed(2)}</td>
        <td>${statusPill(o.status || 'paid')}</td>
        <td><span class="sub">${esc(o.transactionId || '')}</span></td>
        <td>${(o.status || 'paid') === 'paid' ? `<button class="btn btn--ghost btn--sm" data-refund>${o.transactionId ? 'Refund' : 'Mark refunded'}</button>` : (o.status === 'declined' ? '<span class="sub" title="The card was never charged — any bank hold drops off on its own in a few days.">no charge</span>' : '')}</td></tr>`).join('')
        : `<tr><td colspan="7" class="sub">${hiddenCount
          ? (q ? 'No completed payments match “' + esc(q) + '”. ' + hiddenCount + ' declined attempt' + (hiddenCount === 1 ? '' : 's') + ' did — use the button below to show ' + (hiddenCount === 1 ? 'it' : 'them') + '.'
               : 'No completed payments — ' + hiddenCount + ' declined attempt' + (hiddenCount === 1 ? '' : 's') + ' hidden below.')
          : (q ? 'No payments match “' + esc(q) + '” — <a href="payments.html">show all</a>.' : 'No payments yet. Transactions appear here once AGMS checkout is live.')}</td></tr>`;
      if (toggleHost) {
        const declines = matches.filter(isDeclined).length;
        toggleHost.innerHTML = declines
          ? `<button type="button" class="btn btn--ghost btn--sm" data-declines aria-expanded="${showDeclines}"
              title="A declined card was never charged. Nothing was taken and no money moved; any bank hold drops off on its own.">${
              showDeclines ? 'Hide declined attempts ▴' : `Show ${declines} declined attempt${declines === 1 ? '' : 's'} ▾`}</button>`
          : '';
        toggleHost.querySelector('[data-declines]')?.addEventListener('click', () => { showDeclines = !showDeclines; draw(); });
      }
      bindRows();
      };
      // Receipt view — everything on file for one payment, in one card.
      function openOrder(o) {
        if (document.querySelector('[data-order-view]')) return;
        const ov = document.createElement('div');
        ov.className = 'chat-modal'; ov.setAttribute('data-order-view', '');
        const item = (label, html) => (html ? `<div style="margin:0 0 8px"><span class="sub" style="display:block;font-weight:700">${label}</span>${html}</div>` : '');
        ov.innerHTML = `<div class="chat-modal__box" style="max-width:560px">
          <button class="chat-modal__x" data-x aria-label="Close" type="button">×</button>
          <h2 style="margin:0 0 2px">Payment — $${Number(o.amount || 0).toFixed(2)}</h2>
          <p class="sub" style="margin:0 0 12px">${esc(new Date(o.created).toLocaleString())} · ${statusPill(o.status || 'paid')}</p>
          ${item('Payer', esc(o.name || '—'))}
          ${item('Company', o.company && esc(o.company))}
          ${item('Email', o.email && `<a href="mailto:${esc(o.email)}">${esc(o.email)}</a>`)}
          ${item('Phone', o.phone && `<a href="tel:${esc(o.phone)}">${esc(o.phone)}</a>`)}
          ${item('Billing address', [o.address1, o.city, o.state, o.zip].filter(Boolean).length
            ? esc([o.address1, [o.city, o.state].filter(Boolean).join(', '), o.zip].filter(Boolean).join(', ')) : '')}
          ${item('For', esc(o.memo || [o.kind, o.sku].filter(Boolean).join(' · ') || '—'))}
          ${item('Deposited to', o.fund === 'foundation'
            ? (o.fundRouted === false
              ? 'Community Benefit Foundation <span class="sub">— but this one settled into the Chamber account and still owes a transfer</span>'
              : 'Community Benefit Foundation')
            : (o.fund ? 'Chamber of Commerce' : ''))}
          ${item('Transaction', o.transactionId && `<span class="sub">${esc(o.transactionId)}</span>`)}
          ${(!o.phone && !o.memo) ? '<p class="sub" style="margin-top:6px">Older payments (before Aug 2026) carry no phone or description — those lived only in the receipt email. New payments record both.</p>'
            : (!o.address1 ? '<p class="sub" style="margin-top:6px">Payments from before Aug 25, 2026 don\'t carry a billing address — every new one records it.</p>' : '')}
        </div>`;
        const close = () => ov.remove();
        ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x]')) close(); });
        document.body.appendChild(ov);
      }
      function bindRows() {
      rows.querySelectorAll('tr[data-id]').forEach((tr) => {
        tr.querySelector('[data-open]')?.addEventListener('click', (e) => {
          e.preventDefault();
          const o = orders.find((x) => x.id === tr.dataset.id);
          if (o) openOrder(o);
        });
        tr.querySelector('[data-refund]')?.addEventListener('click', async (e) => {
          const amt = tr.children[3].textContent;
          const who = tr.querySelector('.name')?.textContent || 'this payer';
          const hasTxn = tr.dataset.txn === '1';
          const ask = hasTxn
            ? `Refund ${amt} to ${who}? The money goes back to their card.`
            : `Mark this ${amt} payment from ${who} as refunded? (No gateway transaction on file — no money moves; this only updates the log.)`;
          if (!confirm(ask)) return;
          const label = e.target.textContent;
          e.target.disabled = true; e.target.textContent = 'Working…';
          try {
            await api(`/api/admin/orders/${encodeURIComponent(tr.dataset.id)}/refund`, { method: 'POST' });
            tr.children[4].innerHTML = statusPill('refunded');
            e.target.remove();
          } catch (err) {
            e.target.disabled = false; e.target.textContent = label;
            alert('Refund failed: ' + (err.message || 'gateway declined'));
          }
        });
      });
      }
      draw();
    } catch (e) { showAuthError(e); }
  }

  // (Promo codes removed Jul 2026 — the Chamber won't use them. The backend
  //  /api/admin/coupons routes remain but have no UI.)

  // ── Inquiries / notifications — separate sections per type (Diana/Felicia) ──
  // Emails still go out, but everything is ALSO visible here: membership
  // applications, event RSVPs, job inquiries, group joins, and general messages.
  function leadSection(l) {
    // Screened junk lands in Spam whatever kind the bot claimed.
    if (String(l.status || '') === 'spam') return 'spam';
    const kind = String(l.kind || '').toLowerCase();
    const reason = String(l.reason || '').toLowerCase();
    // Applications ONLY — so the pending-membership list is exactly the
    // applications (Felicia, Jul 31 2026: they were mixed with everything
    // else, and landing-page joins — kind 'membership-lead' — matched no rule
    // at all and sank into General, which is how inquiries got missed).
    if (kind === 'membership-application') return 'membership';
    if (kind === 'membership-lead' || reason.includes('membership') || reason.includes('join inquiry')) return 'interest';
    // Before the l.event check — ribbon requests carry their preferred date in
    // l.event, which used to strand them in the RSVP section with no actions.
    if (kind === 'ribbon-cutting' || reason.includes('ribbon')) return 'ribbon';
    // Referral requests carry the event date, so this also comes before l.event.
    if (kind === 'referral') return 'referral';
    if (l.event || reason.includes('rsvp') || kind === 'rsvp') return 'rsvp';
    if (kind.includes('job') || reason.includes('job')) return 'jobs';
    if (kind === 'group-join') return 'groups';
    return 'general';
  }
  // One implementation, two tabs: Membership (applications + interest — its
  // own top-nav page so pending applications never mix into the inquiry
  // scroll; Felicia, Aug 3 2026) and Inquiries (everything else, incl. Spam).
  async function initLeads(mode) {
    const memberTab = mode === 'membership';
    mountShell(memberTab ? 'membership' : 'leads');
    const host = document.getElementById('leadSections');
    const searchEl = document.getElementById('leadSearch');
    // Deep link from the global quick search: leads.html?q=… / membership.html?q=…
    if (searchEl) searchEl.value = new URLSearchParams(location.search).get('q') || '';
    const SECTIONS = [
      ['membership', '◉ Membership applications', 'Completed applications from the Join page — click a name to read the full application, then ✓ Approve &amp; add sets up the membership. Anyone still here hasn’t been approved yet — if they stalled, this is your call list.'],
      ['interest', '☎ Membership interest', 'People who asked about joining — from an industry page or the contact form — but haven’t filled out the application yet. Call or email them back.'],
      ['ribbon', '🎀 Ribbon cutting requests', 'These now have their own workflow page — <a href="ribbon-cuttings.html">manage them under Ribbon Cuttings</a> (call → set date → flyer → publish). The quick-approve below still works for simple ones.'],
      ['referral', '🤝 Referral requests', 'People asking the Chamber to connect them with member businesses — an event, a party, a team outing, rooms for guests. Each one is also emailed to the office. Reply, or pass their details to the members they asked for if they said that was OK.'],
      ['rsvp', '◆ Event RSVPs', 'RSVPs sent from event pages. Per-event lists (with download) live on the Events page.'],
      ['jobs', '💼 Job inquiries', 'Messages about job postings and the jobs board.'],
      ['groups', '◎ Group join requests', 'Requests to join a group / Connection Circle (also visible on the Groups page).'],
      ['general', '✉ General inquiries', 'Everything else from the contact form.'],
      ['spam', '🚫 Spam', 'Caught by the spam screen — kept here, never deleted. If something real landed here, mark it <strong>New</strong> and it returns to its section.'],
    ].filter(([key]) => (key === 'membership' || key === 'interest') === memberTab);
    let all = [];
    let showAllDone = false;
    let showAllTrash = false;
    const markOptions = (s) => ['new', 'read', 'done', 'spam', 'trash']
      .map((v) => `<option value="${v}"${s === v ? ' selected' : ''}>${v[0].toUpperCase() + v.slice(1)}</option>`).join('');
    // "Send the application link" mailto for interest inquiries — one click
    // opens the office's own mail with the join link already written.
    const appLinkMailto = (l) => `mailto:${esc(l.email)}?subject=${encodeURIComponent('Joining the West Valley · Warner Center Chamber of Commerce')}&body=${encodeURIComponent(
      `Hi ${l.name || 'there'},\n\nThank you for your interest in the West Valley · Warner Center Chamber of Commerce! Here is our membership application — it takes about two minutes, and you can pay your dues online right after you submit:\n\nhttps://woodlandhillscc.net/join.html\n\nQuestions? Call us at (818) 347-4737 — we're happy to help you pick the right level.\n\nWest Valley · Warner Center Chamber of Commerce`)}`;
    async function markLead(l, status) {
      await api(`/api/admin/leads/${encodeURIComponent(l.id)}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      l.status = status;
      render();
      load();   // picks up who completed it and when, as the server recorded it
    }
    // Membership application → live directory member in one click. Shared by
    // the row button and the detail modal.
    async function approveMemberLead(l, btn) {
      const who = l.company || l.name || 'this applicant';
      if (!confirm(`Approve ${who} and add them to the directory?\n\n• Their listing goes live as a New Member.\n${l.email ? `• A login is created for ${l.email} and they get a set-your-password email.` : '• No email on the application — add one later in Members to create their login.'}`)) return;
      const label = btn ? btn.textContent : '';
      if (btn) { btn.disabled = true; btn.textContent = 'Adding…'; }
      try {
        const r = await api(`/api/admin/leads/${encodeURIComponent(l.id)}/approve-member`, { method: 'POST' });
        alert(`✓ ${who} is in the directory.\n${r.login || ''}\n\nOpening their row in Members so you can add category, address, and photos.`);
        location.href = 'members.html?focus=' + encodeURIComponent(r.member.id);
      } catch (err) {
        if (btn) { btn.disabled = false; btn.textContent = label; }
        alert('Could not approve: ' + (err.message || 'error'));
      }
    }
    // Ribbon-cutting request → calendar event in one click.
    async function approveEventLead(l, btn) {
      const who = l.company || l.name || 'this request';
      if (!confirm(`Schedule the ribbon cutting for ${who}?\n\n• A calendar event is created from the request.\n• With a date on the request it goes live immediately; without one it waits as Pending on the Events page.`)) return;
      const label = btn ? btn.textContent : '';
      if (btn) { btn.disabled = true; btn.textContent = 'Adding…'; }
      try {
        const r = await api(`/api/admin/leads/${encodeURIComponent(l.id)}/approve-event`, { method: 'POST' });
        alert(`✓ On the calendar: ${r.event.title}\n${r.event.status === 'approved' ? 'It is live on the website now.' : 'It is Pending — confirm the date on the Events page, then hit ✓ Publish.'}`);
        location.href = 'events.html';
      } catch (err) {
        if (btn) { btn.disabled = false; btn.textContent = label; }
        alert('Could not approve: ' + (err.message || 'error'));
      }
    }
    // Full detail view — Felicia, Jul 31 2026: "we are unable to click on the
    // The applicant's payments, joined in by email (Felicia, Aug 25 2026: "a
    // full page on a prospective member that includes their company address
    // and billing address"). The billing address lives on the ORDER, not the
    // application — the Aug 19 call established they are often different — so
    // the modal fetches the Pay Log once and matches on email. "No payment on
    // file" is shown too: an approved-but-unpaid applicant is her call list.
    let _ordersCache = null;
    async function ordersFor(addr) {
      if (!addr) return [];
      if (!_ordersCache) {
        try { _ordersCache = (await api('/api/admin/orders')).orders || []; }
        catch (e) { _ordersCache = []; }
      }
      const a = String(addr).trim().toLowerCase();
      return _ordersCache.filter((o) => String(o.email || '').trim().toLowerCase() === a);
    }
    // name to fully open the application." Clicking any name opens everything
    // the inquiry carries, with the same actions as the row.
    function openLead(l) {
      const key = leadSection(l);
      const ov = document.createElement('div');
      ov.style.cssText = 'position:fixed;inset:0;background:rgba(14,42,22,.55);display:flex;align-items:flex-start;justify-content:center;padding:6vh 16px;z-index:9999;overflow-y:auto';
      const item = (label, html) => (html ? `<div><div class="sub" style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em">${label}</div><div style="margin-top:2px">${html}</div></div>` : '');
      let recvd = String(l.received || '').slice(0, 10);
      try { const d = new Date(l.received); if (!isNaN(d)) recvd = d.toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' }); } catch (e) { /* keep the date slice */ }
      const heading = key === 'membership' ? 'Membership application'
        : key === 'interest' ? 'Membership interest'
        : (l.reason || l.kind || 'Inquiry');
      ov.innerHTML = `<div class="panel" role="dialog" aria-modal="true" style="max-width:680px;width:100%;background:#fff;border-radius:12px;padding:22px 26px">
        <div style="display:flex;justify-content:space-between;gap:12px;align-items:baseline">
          <h3 style="margin:0">${esc(heading)}</h3>
          <button type="button" class="btn btn--ghost btn--sm" data-x aria-label="Close">✕ Close</button>
        </div>
        <p class="sub" style="margin:4px 0 14px">Received ${esc(recvd)} · ${statusPill(l.status)}</p>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;overflow-wrap:anywhere">
          ${item('Name', esc(l.name || '—'))}
          ${item('Company', l.company && esc(l.company))}
          ${item('Email', l.email && `<a href="mailto:${esc(l.email)}">${esc(l.email)}</a>`)}
          ${item('Phone', l.phone && `<a href="tel:${esc(l.phone)}">${esc(l.phone)}</a>`)}
          ${item('Website', l.website ? (l.website === 'No website' ? 'No website' : `<a href="${esc(l.website)}" target="_blank" rel="noopener">${esc(l.website)}</a>`) : '')}
          ${item('Business address', [l.address, l.city, l.zip].filter(Boolean).length ? esc([l.address, l.city, l.zip].filter(Boolean).join(', ')) : '')}
          ${item('Representatives', Array.isArray(l.reps) && l.reps.length
            ? l.reps.map((r) => `${esc(r.name || '—')}${r.email ? ` — <a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ''}`).join('<br>') : '')}
          ${item('Reason', l.reason && l.reason !== l.kind && esc(l.reason))}
          ${item('Event', l.event && esc(l.event))}
        </div>
        ${l.chosePassword ? '<p class="sub" style="margin:12px 0 0">🔐 They chose their website password on the application — it activates when you approve.</p>' : ''}
        ${key === 'membership' ? '<div data-lead-payments style="margin-top:14px"><div class="sub" style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em">Payments &amp; billing address</div><p class="sub" style="margin:6px 0 0">Checking the Pay Log…</p></div>' : ''}
        ${l.message ? `<div style="margin-top:14px"><div class="sub" style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em">${key === 'membership' ? 'Application details' : 'Message'}</div><div style="white-space:pre-wrap;margin-top:6px;border-left:3px solid var(--gold-soft,#e6dcbf);padding-left:12px">${esc(l.message)}</div></div>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:18px">
          ${key === 'membership' && l.status !== 'done' ? '<button type="button" class="btn btn--forest btn--sm" data-m-approve>✓ Approve &amp; add to directory</button>' : ''}
          ${key === 'ribbon' && l.status !== 'done' ? '<button type="button" class="btn btn--forest btn--sm" data-m-event>📅 Schedule on calendar</button>' : ''}
          ${key === 'interest' && l.email ? `<a class="btn btn--sm" href="${appLinkMailto(l)}">✉ Send the application link</a>` : ''}
          ${key === 'spam' ? '<button type="button" class="btn btn--sm" data-m-notspam>↩ Not spam — move it back</button>' : ''}
          <label class="sub" style="margin-left:auto;display:flex;gap:6px;align-items:center">Mark:
            <select class="admin-select" data-m-mark>${markOptions(l.status)}</select></label>
        </div>
      </div>`;
      const close = () => ov.remove();
      ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
      ov.querySelector('[data-x]').addEventListener('click', close);
      document.addEventListener('keydown', function onEsc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onEsc); } });
      ov.querySelector('[data-m-mark]')?.addEventListener('change', async (e) => { await markLead(l, e.target.value); close(); });
      ov.querySelector('[data-m-notspam]')?.addEventListener('click', async () => { await markLead(l, 'new'); close(); });
      ov.querySelector('[data-m-approve]')?.addEventListener('click', (e) => approveMemberLead(l, e.target));
      ov.querySelector('[data-m-event]')?.addEventListener('click', (e) => approveEventLead(l, e.target));
      document.body.appendChild(ov);
      // Fill the payments block after the modal is up — one Pay Log fetch,
      // matched on the applicant's email.
      const payBox = ov.querySelector('[data-lead-payments]');
      if (payBox) ordersFor(l.email).then((list) => {
        if (!ov.isConnected) return;
        if (!list.length) {
          payBox.innerHTML = payBox.firstElementChild.outerHTML
            + '<p class="sub" style="margin:6px 0 0">💳 No payment on file yet' + (l.email ? ` for ${esc(l.email)}` : '') + ' — if they were approved, this is a dues follow-up.</p>';
          return;
        }
        payBox.innerHTML = payBox.firstElementChild.outerHTML + list.slice(0, 5).map((o) => {
          const when = o.created ? new Date(o.created).toLocaleDateString('en-US', { dateStyle: 'medium' }) : '';
          const addr = [o.address1, [o.city, o.state].filter(Boolean).join(', '), o.zip].filter(Boolean).join(', ');
          return `<div style="margin-top:8px;border-left:3px solid var(--gold-soft,#e6dcbf);padding-left:12px">
            <strong>$${Number(o.amount || 0).toFixed(2)}</strong> · ${esc(o.memo || [o.kind, o.sku].filter(Boolean).join(' · ') || 'payment')} ${statusPill(o.status || 'paid')}
            <div class="sub">${esc(when)}${addr ? ' · Billing: ' + esc(addr) : ' · <em>paid before Aug 25 — no billing address recorded</em>'}</div>
          </div>`;
        }).join('') + (list.length > 5 ? `<p class="sub" style="margin:6px 0 0"><a href="payments.html?q=${encodeURIComponent(l.email || '')}">All ${list.length} payments in the Pay Log →</a></p>` : '');
      });
    }
    function render() {
      const q = (searchEl?.value || '').trim().toLowerCase();
      const match = (l) => !q || [l.name, l.email, l.phone, l.company, l.reason, l.kind, l.message, l.event]
        .some((v) => String(v || '').toLowerCase().includes(q));
      // "Complete" (Felicia and Diana, Nov 7 2026): tick it once an inquiry is
      // taken care of. It is the Done status, so the Mark list and the box
      // always agree. Completed ones leave their section for ONE "✓ Completed"
      // panel at the very bottom (Felicia, Nov 9: she looked for it there; a
      // folded list under each section only appeared once something in that
      // section was ticked, so on the first day there was nothing to find).
      const whoDone = (l) => {
        const by = String(l.doneBy || '').split('@')[0];
        const when = l.doneAt ? new Date(l.doneAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
        return [when, by ? by[0].toUpperCase() + by.slice(1) : ''].filter(Boolean).join(' · ');
      };
      const rowHtml = (l, key, where = '') => `
          <tr data-id="${esc(l.id)}"${l.status === 'done' ? ' style="opacity:.75"' : ''}>
            <td style="text-align:center">${key === 'spam' || l.status === 'trash' ? '' : `<input type="checkbox" data-complete ${l.status === 'done' ? 'checked' : ''} title="Taken care of" style="width:18px;height:18px;cursor:pointer">${l.status === 'done' && whoDone(l) ? `<div class="sub" style="font-size:.7rem;white-space:nowrap">${esc(whoDone(l))}</div>` : ''}`}</td>
            <td style="text-align:center">${key === 'spam' ? '' : `<input type="checkbox" data-trash ${l.status === 'trash' ? 'checked' : ''} title="${l.status === 'trash' ? 'Untick to bring it back' : 'Move to Trash'}" style="width:18px;height:18px;cursor:pointer">`}</td>
            <td class="sub" style="white-space:nowrap">${esc(String(l.received || '').slice(0, 10))}</td>
            <td><a href="#" class="name" data-open title="Open the full ${key === 'membership' ? 'application' : 'inquiry'}" style="color:inherit;text-decoration:underline;text-decoration-color:var(--gold,#c9a227);text-underline-offset:3px">${esc(l.name || l.company || '(no name)')}</a><div class="sub">${esc(l.email || '')}${l.phone ? ' · ' + esc(l.phone) : ''}</div></td>
            <td>${where ? `<div class="sub" style="font-weight:600">${where}</div>` : ''}${esc(l.reason || l.kind || '')}${l.event ? `<div class="sub">Event: ${esc(l.event)}</div>` : ''}${l.company ? '<div class="sub">' + esc(l.company) + '</div>' : ''}</td>
            <td class="sub">${(l.message || '').length > 90 ? `<details><summary style="cursor:pointer">${esc(l.message.slice(0, 90))}…</summary><div style="white-space:pre-wrap;margin-top:6px">${esc(l.message)}</div></details>` : esc(l.message || '')}</td>
            <td>${statusPill(l.status)}</td>
            <td style="white-space:nowrap">${key === 'membership' && l.status !== 'done' ? `<button class="btn btn--forest btn--sm" data-approve-member title="Creates their directory listing and emails them a set-your-password link — no manual re-entry">✓ Approve &amp; add</button> ` : ''}${key === 'ribbon' && l.status !== 'done' ? `<button class="btn btn--forest btn--sm" data-approve-event title="Creates the calendar event — dated requests go live immediately">📅 Schedule on calendar</button> ` : ''}${key === 'interest' && l.email ? `<a class="btn btn--sm" href="${appLinkMailto(l)}" title="Opens an email to them with the membership application link already written">✉ Application link</a> ` : ''}<select class="admin-select" data-mark>${markOptions(l.status)}</select></td>
          </tr>`;
      const head = '<thead><tr><th style="width:84px;text-align:center">Complete</th><th style="width:60px;text-align:center">Trash</th><th>Date</th><th>From</th><th>Reason</th><th>Message</th><th>Status</th><th>Mark</th></tr></thead>';
      const titleOf = Object.fromEntries(SECTIONS.map(([key, title]) => [key, title]));
      const sectionsHtml = SECTIONS.map(([key, title, sub]) => {
        const list = all.filter((l) => leadSection(l) === key && match(l));
        const fresh = list.filter((l) => l.status === 'new').length;
        const open = key === 'spam' ? list : list.filter((l) => l.status !== 'done' && l.status !== 'trash');
        const doneHere = key === 'spam' ? 0 : list.filter((l) => l.status === 'done').length;
        const rows = open.length ? open.map((l) => rowHtml(l, key)).join('')
          : `<tr><td colspan="8" class="sub">${q ? 'No matches in this section.' : (doneHere ? 'All taken care of — see ✓ Completed at the bottom.' : 'Nothing here yet.')}</td></tr>`;
        return `
          <div class="panel" style="margin-bottom:16px">
            <div class="panel__head"><h3>${title} ${fresh ? `<span class="pill pill--pending" style="margin-left:6px">${fresh} new</span>` : ''}</h3></div>
            <p class="sub" style="margin:4px 0 10px">${sub}</p>
            <div style="overflow-x:auto">
              <table class="admin-table">${head}<tbody>${rows}</tbody></table>
            </div>
          </div>`;
      }).join('');
      // Every completed inquiry on this tab, most recently completed first.
      const done = all.filter((l) => l.status === 'done' && titleOf[leadSection(l)] && leadSection(l) !== 'spam' && match(l))
        .sort((a, b) => String(b.doneAt || b.received || '').localeCompare(String(a.doneAt || a.received || '')));
      const shown = showAllDone ? done : done.slice(0, 50);
      const doneHtml = `
          <div class="panel" id="leadsCompleted" style="margin-bottom:16px;border-color:var(--green,#1E5631)">
            <div class="panel__head"><h3>✓ Completed <span class="sub">(${done.length})</span></h3></div>
            <p class="sub" style="margin:4px 0 10px">Inquiries someone ticked <strong>Complete</strong> on, with the date and who. Untick one and it goes back to its section above.</p>
            ${done.length ? `<div style="overflow-x:auto"><table class="admin-table">${head}<tbody>${shown.map((l) => rowHtml(l, leadSection(l), titleOf[leadSection(l)])).join('')}</tbody></table></div>
              ${done.length > shown.length ? `<button type="button" class="btn btn--ghost btn--sm" data-done-all style="margin-top:10px">Show all ${done.length}</button>` : ''}`
            : `<p class="sub" style="margin:0 0 6px">${q ? 'No completed inquiries match.' : 'Nothing completed yet. Tick Complete on an inquiry above and it moves here.'}</p>`}
          </div>`;
      // 🗑 Trash (Diana, via Felicia, Nov 10 2026): last of all. Nothing in it
      // is deleted; untick Trash on a row and it returns to its section.
      const trashed = all.filter((l) => l.status === 'trash' && titleOf[leadSection(l)] && match(l))
        .sort((a, b) => String(b.received || '').localeCompare(String(a.received || '')));
      const trashShown = showAllTrash ? trashed : trashed.slice(0, 50);
      const trashHtml = `
          <div class="panel" id="leadsTrash" style="margin-bottom:16px">
            <div class="panel__head"><h3>🗑 Trash <span class="sub">(${trashed.length})</span></h3></div>
            <p class="sub" style="margin:4px 0 10px">Inquiries someone put in the trash. Nothing here is deleted; untick <strong>Trash</strong> on a row and it goes back to its section.</p>
            ${trashed.length ? `<div style="overflow-x:auto"><table class="admin-table">${head}<tbody>${trashShown.map((l) => rowHtml(l, leadSection(l), titleOf[leadSection(l)])).join('')}</tbody></table></div>
              ${trashed.length > trashShown.length ? `<button type="button" class="btn btn--ghost btn--sm" data-trash-all style="margin-top:10px">Show all ${trashed.length}</button>` : ''}`
            : `<p class="sub" style="margin:0 0 6px">${q ? 'Nothing in the trash matches.' : 'The trash is empty.'}</p>`}
          </div>`;
      host.innerHTML = sectionsHtml + doneHtml + trashHtml;
      host.querySelector('[data-trash-all]')?.addEventListener('click', () => { showAllTrash = true; render(); });
      host.querySelector('[data-done-all]')?.addEventListener('click', () => { showAllDone = true; render(); });
      host.querySelectorAll('tr[data-id]').forEach((tr) => {
        const leadOf = () => all.find((x) => x.id === tr.dataset.id);
        tr.querySelector('[data-open]')?.addEventListener('click', (e) => {
          e.preventDefault();
          const l = leadOf(); if (l) openLead(l);
        });
        tr.querySelector('[data-mark]')?.addEventListener('change', async (e) => {
          const l = leadOf(); if (l) await markLead(l, e.target.value);
        });
        tr.querySelector('[data-trash]')?.addEventListener('change', async (e) => {
          const l = leadOf(); if (!l) return;
          e.target.disabled = true;
          try { await markLead(l, e.target.checked ? 'trash' : 'read'); }
          catch (err) { e.target.checked = !e.target.checked; e.target.disabled = false; alert('Could not save — please try again.'); }
        });
        tr.querySelector('[data-complete]')?.addEventListener('change', async (e) => {
          const l = leadOf(); if (!l) return;
          e.target.disabled = true;
          try { await markLead(l, e.target.checked ? 'done' : 'read'); }
          catch (err) { e.target.checked = !e.target.checked; e.target.disabled = false; alert('Could not save — please try again.'); }
        });
        tr.querySelector('[data-approve-event]')?.addEventListener('click', (e) => {
          const l = leadOf(); if (l) approveEventLead(l, e.target);
        });
        tr.querySelector('[data-approve-member]')?.addEventListener('click', (e) => {
          const l = leadOf(); if (l) approveMemberLead(l, e.target);
        });
      });
    }
    async function load() {
      try {
        all = (await api('/api/admin/leads')).leads || [];
        render();
      } catch (e) { showAuthError(e); }
    }
    let deb;
    searchEl?.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(render, 150); });
    load();
  }

  // ── Ribbon Cuttings (office workflow, Jul 13 2026) ──
  // Call the member FIRST (dates are never auto-scheduled) → record the agreed
  // date/time → the flyer arrives (610px-wide JPG per the office template) →
  // upload it → Publish creates the calendar event. Nothing public until then.
  async function initRibbon() {
    mountShell('ribbon');
    const wrap = document.getElementById('rcSections');
    let all = [];
    const isRibbonLead = (l) => String(l.kind || '').toLowerCase() === 'ribbon-cutting' || String(l.reason || '').toLowerCase().includes('ribbon');
    const stageOf = (l) => l.rcStage || (l.status === 'done' ? 'published' : (l.rcFlyer ? 'flyer-received' : l.rcDate ? 'date-set' : 'new'));
    const STAGES = [
      ['new', '📞 New requests', 'Call the member to agree on a date (check the office calendar first), then record it below.'],
      ['date-set', '🗓 Date confirmed — waiting on the flyer', 'The member is preparing their flyer: 610px-wide high-res JPG, no PDFs, must mention the Chamber officiating.'],
      ['flyer-received', '🖼 Flyer in — ready to publish', 'Give the flyer a final look. Publish puts the ribbon cutting on the public calendar.'],
      ['published', '✓ Published', 'Live on the calendar. Edit details (or unpublish) on the Events page.'],
      ['declined', '✕ Declined / archived', 'Requests the office passed on.'],
    ];
    const fmtReceived = (r) => { try { return new Date(r).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); } catch (e) { return ''; } };
    function card(l) {
      const stage = stageOf(l);
      const done = stage === 'published' || stage === 'declined';
      return `
        <div class="panel" data-rc-id="${esc(l.id)}" style="padding:14px 16px;margin-bottom:12px">
          <div style="display:flex;gap:10px;align-items:baseline;flex-wrap:wrap">
            <b style="font-size:1.02rem">${esc(l.company || l.name || 'Unknown business')}</b>
            <span class="sub">${esc(l.name || '')}</span>
            <span class="sub" style="margin-left:auto">received ${fmtReceived(l.received)}</span>
          </div>
          <div class="sub" style="margin-top:4px">
            ${l.email ? `✉ <a href="mailto:${esc(l.email)}">${esc(l.email)}</a>` : ''}
            ${l.phone ? ` · ☎ <a href="tel:${esc(l.phone)}">${esc(l.phone)}</a>` : ''}
          </div>
          ${l.message ? `<details style="margin-top:8px"><summary class="sub" style="cursor:pointer">Full request (dates they suggested, location, details)</summary><div class="sub" style="white-space:pre-wrap;margin-top:6px;border-left:3px solid var(--gold-soft,#e6dcbf);padding-left:10px">${esc(l.message)}</div></details>` : ''}
          ${done ? (stage === 'published'
              ? `<p class="sub" style="margin:10px 0 0">🗓 ${esc(l.rcDate || '')} ${esc(l.rcTime || '')} ${l.rcVenue ? '· ' + esc(l.rcVenue) : ''} — <a href="events.html">manage on the Events page</a></p>`
              : `<p class="sub" style="margin:10px 0 0">Declined. <button type="button" class="btn btn--ghost btn--sm" data-rc-reopen>Reopen</button></p>`)
          : `
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-top:12px">
            <div class="field" style="margin:0"><label>Confirmed date <span class="sub">(after the phone call)</span></label><input type="date" data-rc-date value="${esc(l.rcDate || '')}"></div>
            <div class="field" style="margin:0"><label>Time</label><input type="text" data-rc-time placeholder="10:30 AM" value="${esc(l.rcTime || '')}"></div>
            <div class="field" style="margin:0;grid-column:span 2"><label>Location</label><input type="text" data-rc-venue placeholder="Business address / venue" value="${esc(l.rcVenue || '')}"></div>
          </div>
          <div style="display:flex;gap:14px;align-items:center;margin-top:10px;flex-wrap:wrap">
            <div data-rc-flyer-prev style="flex:none;width:64px;height:84px;border:1px solid var(--line,#e4dcc8);border-radius:8px;overflow:hidden;display:grid;place-items:center;background:#f6f3ea;font-size:.65rem;color:#8a8264">${l.rcFlyer ? `<img src="${esc(l.rcFlyer)}" alt="flyer" style="width:100%;height:100%;object-fit:cover">` : 'no flyer'}</div>
            <div style="flex:1;min-width:220px">
              <label class="sub" style="display:block;margin-bottom:4px">Flyer <b>(610px-wide high-res JPG — no PDFs; must mention the Chamber officiating)</b></label>
              <input type="file" data-rc-flyer-file accept="image/jpeg,image/png,image/webp">
            </div>
          </div>
          <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
            <button type="button" class="btn btn--sm" data-rc-save>💾 Save details</button>
            <button type="button" class="btn btn--gold btn--sm" data-rc-publish title="Creates the calendar event — live right away when a confirmed date is set">📅 Publish to calendar</button>
            <button type="button" class="btn btn--ghost btn--sm" data-rc-decline style="margin-left:auto">✕ Decline</button>
          </div>
          <p class="sub" data-rc-msg hidden style="margin:8px 0 0"></p>`}
        </div>`;
    }
    function render() {
      const ribbons = all.filter((l) => isRibbonLead(l) && l.status !== 'trash' && l.status !== 'spam');
      wrap.innerHTML = STAGES.map(([key, title, blurb]) => {
        const list = ribbons.filter((l) => stageOf(l) === key);
        return `
          <div class="panel" style="padding:16px 18px;margin-bottom:16px">
            <h3 style="margin:0">${title} <span class="sub" style="font-weight:400">(${list.length})</span></h3>
            <p class="sub" style="margin:4px 0 12px">${blurb}</p>
            ${list.length ? list.map(card).join('') : '<p class="sub" style="margin:0">Nothing here right now.</p>'}
          </div>`;
      }).join('');
      wrap.querySelectorAll('[data-rc-id]').forEach((el) => {
        const l = all.find((x) => x.id === el.dataset.rcId); if (!l) return;
        const msg = el.querySelector('[data-rc-msg]');
        const note = (t) => { if (msg) { msg.hidden = false; msg.textContent = t; } };
        let flyerUrl = l.rcFlyer || '';
        el.querySelector('[data-rc-flyer-file]')?.addEventListener('change', (e) => {
          const f = e.target.files && e.target.files[0]; if (!f) return;
          if (f.size > 2_400_000) return note('That image is over ~2.4MB — export a smaller JPG and try again.');
          const r = new FileReader();
          r.onload = async () => {
            try {
              const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl: r.result }) });
              flyerUrl = up.url;
              const prev = el.querySelector('[data-rc-flyer-prev]');
              if (prev) prev.innerHTML = `<img src="${esc(flyerUrl)}" alt="flyer" style="width:100%;height:100%;object-fit:cover">`;
              note('Flyer uploaded — click Save details to keep it.');
            } catch (err) { note('Upload failed (JPG/PNG/WebP, ≤2.5MB).'); }
          };
          r.readAsDataURL(f);
        });
        async function save(extra = {}) {
          const rcDate = el.querySelector('[data-rc-date]')?.value || '';
          const rcTime = el.querySelector('[data-rc-time]')?.value || '';
          const rcVenue = el.querySelector('[data-rc-venue]')?.value || '';
          const rcStage = extra.rcStage || (flyerUrl ? 'flyer-received' : rcDate ? 'date-set' : 'new');
          await api(`/api/admin/leads/${encodeURIComponent(l.id)}/ribbon`, {
            method: 'PATCH',
            body: JSON.stringify({ rcDate, rcTime, rcVenue, rcFlyer: flyerUrl, rcStage, ...extra }),
          });
          Object.assign(l, { rcDate, rcTime, rcVenue, rcFlyer: flyerUrl, rcStage: extra.rcStage || rcStage });
        }
        el.querySelector('[data-rc-save]')?.addEventListener('click', async (e) => {
          e.target.disabled = true;
          try { await save(); render(); } catch (err) { e.target.disabled = false; note('Could not save: ' + (err.message || 'error')); }
        });
        el.querySelector('[data-rc-publish]')?.addEventListener('click', async (e) => {
          const rcDate = el.querySelector('[data-rc-date]')?.value || '';
          const who = l.company || l.name || 'this request';
          if (!confirm(`Publish the ribbon cutting for ${who}?\n\n${rcDate ? `• Goes LIVE on the public calendar for ${rcDate}.` : '• No confirmed date yet — it will sit as Pending on the Events page until you set one.'}${flyerUrl ? '\n• The flyer you uploaded is attached.' : '\n• No flyer attached yet — you can add it later on the Events page.'}`)) return;
          e.target.disabled = true; e.target.textContent = 'Publishing…';
          try {
            await save();
            const r = await api(`/api/admin/leads/${encodeURIComponent(l.id)}/approve-event`, { method: 'POST' });
            l.rcStage = 'published'; l.status = 'done'; l.rcEventId = r.event && r.event.id;
            render();
          } catch (err) { e.target.disabled = false; e.target.textContent = '📅 Publish to calendar'; note('Could not publish: ' + (err.message || 'error')); }
        });
        el.querySelector('[data-rc-decline]')?.addEventListener('click', async (e) => {
          if (!confirm(`Decline the ribbon-cutting request from ${l.company || l.name || 'this member'}? You can reopen it later.`)) return;
          e.target.disabled = true;
          try { await save({ rcStage: 'declined' }); await api(`/api/admin/leads/${encodeURIComponent(l.id)}`, { method: 'PATCH', body: JSON.stringify({ status: 'done' }) }); l.status = 'done'; render(); }
          catch (err) { e.target.disabled = false; note('Could not decline: ' + (err.message || 'error')); }
        });
        el.querySelector('[data-rc-reopen]')?.addEventListener('click', async (e) => {
          e.target.disabled = true;
          try {
            await api(`/api/admin/leads/${encodeURIComponent(l.id)}/ribbon`, { method: 'PATCH', body: JSON.stringify({ rcStage: l.rcDate ? 'date-set' : 'new' }) });
            await api(`/api/admin/leads/${encodeURIComponent(l.id)}`, { method: 'PATCH', body: JSON.stringify({ status: 'read' }) });
            l.rcStage = l.rcDate ? 'date-set' : 'new'; l.status = 'read'; render();
          } catch (err) { e.target.disabled = false; }
        });
      });
    }
    try { all = (await api('/api/admin/leads')).leads || []; render(); }
    catch (e) { showAuthError(e); }
  }

  // ── Events (full CRUD: create / edit / delete, rich text, flyers, sponsor logos, per-event RSVPs & payments) ──
  async function initEvents() {
    mountShell('events');
    const form = document.getElementById('eventForm');
    const msg = document.getElementById('eventMsg');
    const rowsEl = document.getElementById('eventRows');
    const imgWrap = document.getElementById('evImages');
    const linkWrap = document.getElementById('evLinks');
    const docWrap = document.getElementById('evDocs');
    const tixWrap = document.getElementById('evTickets');
    const flyersWrap = document.getElementById('evFlyers');
    const sponsorWrap = document.getElementById('evSponsors');
    const volWrap = document.getElementById('evVolunteers');
    const rich = document.getElementById('evRich');
    let editingId = null;
    let images = [];       // strings or {src, href, label}
    let links = [];
    let documents = [];
    let ticketTypes = [];
    // The link keys as SAVED on the server, so an unsaved row cannot hand out
    // a link. Refreshed from the event on open and from the body on save.
    let savedLinkKeys = new Set();
    let flyers = [];       // extra full-size flyers
    let sponsorLogos = []; // {src, href, label}
    let volunteerRoles = []; // {role, points, needed}
    let volunteerRolesOff = false; // "No Ambassador jobs at this event"
    let flyerUrl = '';
    let thumbnail = '';

    /* Every picture and PDF on this form uploads in the background, and nothing
       used to stop a save landing in the middle of one. The row has no src yet,
       the payload filters it out, the save succeeds, "Saved ✓" appears — and the
       logo she just picked is simply not on the event. Save again a few seconds
       later and it sticks, which is exactly what Felicia reported on Sep 15
       2026: "I have to hit the save button twice for it to save." The server log
       shows the shape of it — two successful PATCHes to the same event 34
       seconds apart, both hers, neither of them refused.

       So the form now knows what is still in flight. Save goes quiet while an
       upload runs and comes back on its own; it is never a dead end. */
    const saveBtn = form.querySelector('button[type="submit"]');
    const saveLabel = saveBtn ? saveBtn.textContent : 'Save event';
    let uploading = 0;
    let saving = false;
    function syncSaveBtn() {
      if (!saveBtn) return;
      saveBtn.disabled = uploading > 0 || saving;
      saveBtn.textContent = saving ? 'Saving…'
        : uploading > 0 ? (uploading === 1 ? 'Uploading…' : `Uploading ${uploading} files…`)
        : saveLabel;
    }
    // Wrap an upload that is already under way, so the button tracks it. The
    // finally is the whole point: a failed upload must not leave Save disabled.
    async function tracked(promise) {
      uploading += 1; syncSaveBtn();
      try { return await promise; } finally { uploading -= 1; syncSaveBtn(); }
    }

    // ── The Diana switch (Aug 20 2026): leader events wait for approval
    // unless the office flips this on. Saves on change, right on the page.
    const liToggle = document.getElementById('evLeaderInstant');
    // ── The line at the top of the public events page. It used to be typed
    // into events/index.html, which is why Felicia went looking for the edit
    // box in September and found none while the page still advertised July.
    const introEl = document.getElementById('evIntro');
    const introMsg = document.getElementById('evIntroMsg');
    const introBtn = document.getElementById('evIntroSave');
    if (introEl && introBtn) {
      introBtn.addEventListener('click', async () => {
        introBtn.disabled = true; const was = introBtn.textContent; introBtn.textContent = 'Saving…';
        try {
          const r = await api('/api/admin/event-settings', { method: 'POST', body: JSON.stringify({ intro: introEl.value }) });
          introEl.value = r.intro || '';
          if (introMsg) { introMsg.style.color = 'var(--green)'; introMsg.textContent = 'Saved — the events page says this now.'; }
        } catch (e) {
          if (introMsg) { introMsg.style.color = 'var(--red)'; introMsg.textContent = 'Could not save that line.'; }
        } finally { introBtn.disabled = false; introBtn.textContent = was; }
      });
    }
    if (liToggle || introEl) {
      api('/api/admin/event-settings').then((s) => {
        if (liToggle) liToggle.checked = !!s.leaderInstantPublish;
        if (introEl) introEl.value = s.intro || '';
      }).catch(() => {});
    }
    if (liToggle) {
      liToggle.addEventListener('change', async () => {
        const on = liToggle.checked;
        if (on && !confirm('Let group leaders publish events instantly, with no office review?\n\nOK — leaders skip the Needs publish queue\nCancel — keep approval required')) { liToggle.checked = false; return; }
        try { await api('/api/admin/event-settings', { method: 'POST', body: JSON.stringify({ leaderInstantPublish: on }) }); }
        catch (e) { liToggle.checked = !on; alert('Could not save that setting.'); }
      });
    }

    // ── Host group (Felicia call, Aug 19 2026): the office can create an
    // event on a leader's behalf and associate it with their group — it shows
    // "Hosted by <group>" and lands on that group's page, exactly like a
    // leader posting "as the group" from the member portal.
    const hostSel = form.hostGroup;
    let hostLoaded = '';        // what fillForm loaded — untouched select never rewrites attribution
    let hostCurrentEv = null;
    let evGroups = [];
    function syncHostGroup(ev) {
      hostCurrentEv = ev;
      if (!hostSel) return;
      // A member- or community-hosted event keeps its own attribution unless
      // the office actively changes it — shown as its own locked-in option.
      const keep = !!(ev && (ev.hostKind === 'business' || ev.hostKind === 'community') && !ev.groupSlug);
      hostLoaded = keep ? '__keep' : ((ev && ev.groupSlug) || '');
      hostSel.innerHTML = (keep ? `<option value="__keep">Hosted by ${esc(ev.hostName || 'the poster')} (as posted)</option>` : '')
        + '<option value="">— Chamber event (no group)</option>'
        + evGroups.map((g) => `<option value="${esc(g.slug)}">${esc(g.name)}</option>`).join('');
      hostSel.value = [...hostSel.options].some((o) => o.value === hostLoaded) ? hostLoaded : '';
    }
    (async () => {
      try { evGroups = (await api('/api/admin/groups')).groups || []; } catch (e) { evGroups = []; }
      syncHostGroup(hostCurrentEv);
    })();

    // ── Rich-text toolbar (Full details) — font / size / color / align / links ──
    // Shared with the member event form — see js/rich-editor.js.
    const richBar = document.getElementById('evRichBar');
    RichEditor.mount(rich, richBar, {
      esc,
      uploadImage: async (dataUrl) => (await tracked(api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl }) }))).url,
      pickImages: pickImage,
    });
    const plainFromRich = () => (rich ? rich.innerText.replace(/ /g, ' ').trim() : '');

    /* Home-page blurb — the same editor, cut down (Felicia, Sep 28). The
       toolbar in events.html carries only the marks she named; mount() hides
       the picture buttons on its own when they are not there. */
    const blurb = document.getElementById('evBlurb');
    const blurbCount = document.getElementById('evBlurbCount');
    const BLURB_MAX = 400;
    RichEditor.mount(blurb, document.getElementById('evBlurbBar'), { esc });
    const blurbPlain = () => (blurb ? blurb.innerText.replace(/ /g, ' ').replace(/\s+/g, ' ').trim() : '');
    const paintBlurbCount = () => {
      if (!blurbCount) return;
      const n = blurbPlain().length;
      blurbCount.textContent = n ? `${n} of ${BLURB_MAX} characters.` : '';
      blurbCount.style.color = n > BLURB_MAX ? 'var(--red,#b3261e)' : '';
      blurbCount.style.fontWeight = n > BLURB_MAX ? '600' : '';
    };
    /* Enter starts a new line, never a new paragraph (Felicia, Oct 28 2026:
       the Nov 4 breakfast as five lines — name, date, club, street, city —
       with no gap between them). Enter used to be off altogether, Shift+Enter
       too, so a line could only arrive by pasting; deleting the gap the paste
       left joined the lines into one. */
    blurb?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (!document.execCommand('insertLineBreak')) document.execCommand('insertHTML', false, '<br>');
    });
    blurb?.addEventListener('input', paintBlurbCount);
    blurb?.addEventListener('paste', () => setTimeout(paintBlurbCount, 0));

    // Single-image uploader factory (flyer, thumbnail).
    function bindSingleImage(inputId, prevId, set, get, after) {
      const inp = document.getElementById(inputId);
      const prev = document.getElementById(prevId);
      // Library picker sits right beside the upload box (Felicia, Jul 29) —
      // injected here so every single-image field gets it without touching HTML.
      if (inp && !inp._libAdded) {
        inp._libAdded = true;
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'btn btn--ghost btn--sm';
        b.style.marginTop = '6px';
        b.textContent = '📁 Choose from library';
        b.title = 'Pick an image you have already uploaded';
        b.addEventListener('click', async () => {
          const urls = await pickImage({ title: 'Choose an image' });
          if (urls && urls[0]) { set(urls[0]); draw(); if (after) after(); }
        });
        inp.insertAdjacentElement('afterend', b);
      }
      const draw = () => { if (prev) prev.innerHTML = get() ? `<img src="${esc(adminSrc(get()))}" alt="" style="max-width:140px;border-radius:8px"> <button type="button" data-clr class="btn btn--gold btn--sm" title="Delete this image — the upload box then sets a fresh one">✕ Delete</button>` : ''; if (prev) { const c = prev.querySelector('[data-clr]'); if (c) c.addEventListener('click', () => { set(''); draw(); }); } };
      if (inp) inp.addEventListener('change', async (e) => {
        const f = e.target.files[0]; if (!f) return;
        // Big Canva exports were silently bouncing off the ~2.5MB upload cap
        // (per Felicia, Jul 15 — 'the flyer will not replace') — downscale
        // first, exactly like the AI flyer reader does, and say so if it
        // still fails instead of failing quietly.
        try {
          const dataUrl = await downscaleImage(f, 1800, 0.85);
          const up = await tracked(api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl }) }));
          set(up.url); draw();
          if (after) after();
        } catch (err) { alert('That image could not be uploaded (PNG/JPG/WebP). Try exporting it a bit smaller and upload again.'); }
        e.target.value = ''; // picking the SAME file again must re-fire
      });
      draw._draw = draw; return draw;
    }
    const drawFlyer = bindSingleImage('evFlyerImg', 'evFlyerPrev', (v) => { flyerUrl = v; }, () => flyerUrl, () => {
      // Legacy events carry their old flyer as the first entry under Images —
      // it would keep showing under the new flyer, which reads as "did not
      // replace" (Felicia, Jul 15). Offer to swap it out in the same motion.
      if (images.length && confirm('New flyer set ✓\n\nThis event also has an older image attached under “Images” (usually the previous flyer) — remove it so only the new flyer shows?')) {
        images.shift(); renderImages();
      }
    });
    const drawThumb = bindSingleImage('evThumb', 'evThumbPrev', (v) => { thumbnail = v; }, () => thumbnail);

    function renderDocs() {
      docWrap.innerHTML = documents.map((dme, i) => `<div style="display:flex;gap:6px;margin-bottom:6px;align-items:center;flex-wrap:wrap">
        <a href="${esc(dme.url)}" target="_blank" rel="noopener">📄</a>
        <input data-dlbl="${i}" placeholder="Label (e.g. Sponsorship levels)" value="${esc(dme.label || '')}" style="flex:1;min-width:160px">
        <button type="button" data-rmdoc="${i}" class="btn btn--ghost btn--sm">×</button>
      </div>`).join('') + (documents.length < 6
        ? `<label class="btn btn--ghost btn--sm" style="cursor:pointer">+ PDF<input type="file" accept="application/pdf,.pdf" hidden id="evDocInput"></label>`
        : '<span class="sub">Max 6 PDFs.</span>');
      const inp = document.getElementById('evDocInput');
      if (inp) inp.addEventListener('change', (e) => {
        const f = e.target.files[0]; if (!f) return;
        const r = new FileReader();
        r.onload = async () => { try { const up = await tracked(api('/api/me/asset', { method: 'POST', body: JSON.stringify({ dataUrl: r.result }) })); documents.push({ label: (f.name || 'Document').replace(/\.pdf$/i, ''), url: up.url }); renderDocs(); } catch (err) { msg.hidden = false; msg.textContent = 'PDF upload failed (max ~6MB).'; } };
        r.readAsDataURL(f);
      });
      docWrap.querySelectorAll('[data-dlbl]').forEach((el) => el.addEventListener('input', () => { documents[+el.dataset.dlbl].label = el.value; }));
      docWrap.querySelectorAll('[data-rmdoc]').forEach((b) => b.addEventListener('click', () => { documents.splice(+b.dataset.rmdoc, 1); renderDocs(); }));
    }
    /* ── Do the name and the amount agree? ────────────────────────────────
       The office writes the price into the NAME, because that is how it reads
       on the flyer ("Guests $15 with Pre-registration"). The Amount box is a
       separate field, and leaving it blank quietly turned that $15 ticket into
       a free RSVP — Felicia, Jul 30 2026: "In the drop down it says the word
       Free after Guests $15 with Pre-registration. It is not free." Nothing on
       the admin screen said so. Now it does, live, as she types. */
    const tkNamedPrice = (name) => {
      const m = String(name || '').match(/\$\s*(\d[\d,]*(?:\.\d{1,2})?)/);
      return m ? Number(m[1].replace(/,/g, '')) : null;
    };
    const tkSaysFree = (name) => /\bfree\b/i.test(String(name || ''));
    /* The office types prices the way they write them: "1,500", "$1,500.00"
       (Diana, Dec 28 2026). The box is text, not number, so a comma is
       allowed; tkAmount reads it, and something that is not a number is
       flagged on the row rather than saved as free. The server refuses it too
       (badTicketPrice). */
    const tkAmount = (v) => {
      if (typeof v === 'number') return v;
      const x = String(v == null ? '' : v).replace(/\s/g, '').replace(/^\$/, '');
      if (x === '') return 0;
      // Same rule as backend/display-format.js parseAmount: "1.500,00" is not $1.50.
      if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d{1,2})?$/.test(x) || !/\d/.test(x)) return NaN;
      return Number(x.replace(/,/g, ''));
    };
    const tkPrice = (t) => tkAmount(t.price) || 0;
    const tkMoney = (n) => {
      const v = Number(n);
      const cents = Math.round(v * 100) % 100 !== 0;
      return '$' + v.toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 });
    };
    const tkBlank = (t) => t.price === '' || t.price == null;
    function tkProblem(t) {
      const name = String(t.name || '').trim();
      if (!name) return '';
      if (!tkBlank(t) && Number.isNaN(tkAmount(t.price))) return 'That amount is not a number. Type it like <b>1,500</b> or <b>1500</b>.';
      const p = tkPrice(t);
      const named = tkNamedPrice(name);
      if (tkBlank(t) && !tkSaysFree(name)) {
        return 'No amount — visitors see this as <b>Free</b> and are never asked to pay. Enter <b>0</b> if it really is free.';
      }
      if (named != null && Math.abs(named - p) >= 0.005) {
        return `The name promises <b>${tkMoney(named)}</b> but this charges <b>${p > 0 ? tkMoney(p) : 'nothing'}</b>.`;
      }
      /* Only when the name makes no price claim of its own. "Party Pack - Buy
         5 get 1 Ticket Free! Early Bird $325" says free AND says $325, and
         charges $325 — the word belongs to the offer, not to the ticket. That
         false positive put a confirm dialog in front of every save of the Food
         & Wine event, and a cancelled confirm saves nothing (Diana, Sep 2026). */
      if (tkSaysFree(name) && p > 0 && named == null) return `The name says <b>free</b> but this charges <b>${tkMoney(p)}</b>.`;
      return '';
    }
    // Exactly what the checkout dropdown renders for this row — kept in step
    // with js/chamber.js, so the office proofreads the visitor's screen rather
    // than a form full of boxes.
    function tkPreviewLabel(t) {
      const p = tkPrice(t);
      const txt = t.soldOut ? 'SOLD OUT' : (p > 0 ? tkMoney(p) : 'Free');
      const spellsItOut = p <= 0 && tkSaysFree(t.name);
      return String(t.name || '').trim() + (spellsItOut && !t.soldOut ? '' : ' — ' + txt);
    }
    const tkAudience = (g) => ({ member: 'Members', guest: 'Guests' }[String(g || '').toLowerCase()] || '');
    // Live warnings + the visitor preview, refreshed on every keystroke without
    // re-rendering the rows (that would steal focus mid-edit).
    function refreshTicketHints() {
      ticketTypes.forEach((t, i) => {
        const el = tixWrap.querySelector(`[data-tkwarn="${i}"]`);
        if (!el) return;
        const p = tkProblem(t);
        el.innerHTML = p ? `⚠ ${p}` : '';
        el.hidden = !p;
      });
      const prev = document.getElementById('evTixPreview');
      if (!prev) return;
      const rows = ticketTypes.filter((t) => String(t.name || '').trim() && t.available !== false);
      if (!rows.length) {
        prev.innerHTML = '<p class="sub" style="margin:0">Add a price above and this will show exactly what a visitor sees.</p>';
        return;
      }
      const groups = [];
      rows.forEach((t) => {
        const g = tkAudience(t.group);
        let b = groups.find((x) => x.g === g);
        if (!b) { b = { g, items: [] }; groups.push(b); }
        b.items.push(t);
      });
      const paid = rows.filter((t) => tkPrice(t) > 0 && !t.soldOut).length;
      const free = rows.filter((t) => tkPrice(t) <= 0 && !t.soldOut).length;
      // No visitor can reach that drop-down while the Action button is "RSVP"
      // (Felicia + Diana, Aug 3 2026: the Food & Wine's four prices were saved
      // but the button never changed, so the office proofread a screen the
      // public couldn't get to).
      const ctaNow = form.ctaKind ? form.ctaKind.value : 'rsvp';
      const ctaTyped = form.ctaLabel ? form.ctaLabel.value.trim() : '';
      const unreachable = ctaNow === 'rsvp' && rows.some((t) => tkPrice(t) > 0 && !t.soldOut);
      prev.innerHTML = (unreachable
        ? `<p style="margin:0 0 8px;color:var(--red,#b00020);font-weight:600">⚠ These prices are not for sale yet — the Action button above is set to “RSVP (free)”, so visitors only get a free RSVP button and never see this drop-down${ctaTyped ? `, and the button reads “RSVP”, not “${esc(ctaTyped)}”` : ''}. Switch it to “Buy tickets” (or “Both”).</p>`
        : '')
        + `<p class="sub" style="margin:0 0 6px"><strong>What a visitor sees in the checkout drop-down</strong></p>
        <div style="border:1px solid var(--line,#ddd);border-radius:8px;padding:8px 11px;background:#fff;font-size:.92rem">
          ${groups.map((b) => `${b.g ? `<div style="font-weight:700;margin:3px 0 1px">${esc(b.g)}</div>` : ''}${b.items.map((t) => `<div style="padding:1px 0 1px ${b.g ? '15px' : '0'}">${esc(tkPreviewLabel(t))}</div>`).join('')}`).join('')}
        </div>
        <p class="sub" style="margin:6px 0 0">${paid && free
          ? `Choosing a <b>free</b> option confirms an RSVP with no card. Choosing a <b>paid</b> option asks for a card and charges it.`
          : (paid ? 'Every option asks for a card and charges it.' : 'Every option is free — the checkout confirms an RSVP and never asks for a card.')}</p>`;
    }
    function renderTickets() {
      // Audience → the checkout groups prices, and buyers pick from a dropdown
      // when an event has several (Member price / Guest price / early bird…).
      const AUD = [['', 'Anyone'], ['member', 'Members'], ['guest', 'Guests']];
      tixWrap.innerHTML = `<p class="sub" style="margin:0 0 6px">One row per choice in the checkout drop-down:
        <b>who it's for</b> · <b>what it's called</b> · <b>the amount to charge</b> · how many are available ·
        secret link key · status.</p>`
        + ticketTypes.map((t, i) => `<div style="margin-bottom:8px">
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        <select data-tk="${i}" data-f="group" class="admin-select" title="Who this price is for" style="max-width:110px">
          ${AUD.map(([v, l]) => `<option value="${v}" ${String(t.group || '') === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <input data-tk="${i}" data-f="name" placeholder="Price name (e.g. Member breakfast)" value="${esc(t.name || '')}" style="flex:2;min-width:140px">
        <span style="display:inline-flex;align-items:center;gap:3px" title="What the card is actually charged. Blank or 0 = free."><b style="color:var(--slate-mid,#667)">$</b><input data-tk="${i}" data-f="price" type="text" inputmode="decimal" placeholder="0 = free" value="${t.price != null ? esc(t.price) : ''}" style="width:82px"></span>
        <input data-tk="${i}" data-f="qty" type="number" min="0" placeholder="Qty" value="${t.qty != null ? esc(t.qty) : ''}" style="width:70px" title="Leave blank for unlimited">
        <input data-tk="${i}" data-f="linkKey" placeholder="Link key" value="${esc(t.linkKey || '')}" style="width:90px" title="Secret price: only shows at checkout when the shared link ends with &key=THIS. Example: put 'board' here, then give board members the event's Buy Tickets link with &key=board added — everyone else never sees this price.">
        <select data-tk="${i}" data-f="status" class="admin-select" style="max-width:110px" title="Available = buyable · Sold out = still listed at checkout but greyed out as SOLD OUT · Hidden = not shown at all">
          ${[['available', 'Available'], ['soldout', 'Sold out'], ['hidden', 'Hidden']].map(([v, l]) => `<option value="${v}" ${(t.available === false ? 'hidden' : (t.soldOut ? 'soldout' : 'available')) === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <button type="button" data-rmtk="${i}" class="btn btn--ghost btn--sm">×</button>
        </div>
        <p class="sub" data-tkwarn="${i}" hidden style="margin:3px 0 0;color:var(--red,#b00020);font-weight:600"></p>
        <div data-tklink="${i}" hidden style="margin:4px 0 0"></div>
      </div>`).join('')
        + `<button type="button" id="evAddTix" class="btn btn--ghost btn--sm">+ Add a price</button>
           <button type="button" id="evAddMG" class="btn btn--ghost btn--sm" title="Adds a Member price and a Guest price in one click">+ Member &amp; Guest prices</button>
           <div id="evTixPreview" style="margin-top:12px;padding:10px 12px;border:1px solid var(--line,#ddd);border-left:3px solid var(--gold,#C9A227);border-radius:8px;background:#faf8f3"></div>`;
      tixWrap.querySelector('#evAddTix').addEventListener('click', () => { ticketTypes.push({ name: '', price: 0, qty: null, available: true }); renderTickets(); });
      tixWrap.querySelector('#evAddMG').addEventListener('click', () => {
        ticketTypes.push({ name: 'Member', group: 'member', price: 0, qty: null, available: true });
        ticketTypes.push({ name: 'Guest', group: 'guest', price: 0, qty: null, available: true });
        renderTickets();
      });
      tixWrap.querySelectorAll('[data-tk]').forEach((el) => el.addEventListener('input', () => {
        const t = ticketTypes[+el.dataset.tk]; const f = el.dataset.f;
        if (f === 'status') { t.available = el.value !== 'hidden'; t.soldOut = el.value === 'soldout'; }
        else t[f] = (f === 'price' ? el.value : (f === 'qty' ? (el.value === '' ? null : el.value) : el.value));
        refreshTicketHints();
        if (f === 'linkKey' || f === 'name') refreshTicketLinks();
      }));
      tixWrap.querySelectorAll('[data-rmtk]').forEach((b) => b.addEventListener('click', () => { ticketTypes.splice(+b.dataset.rmtk, 1); renderTickets(); }));
      refreshTicketHints();
      refreshTicketLinks();
    }

    /* The link for a secret price, built for them (Diana, Sep 10 2026). She
       set out to share a hidden $50 Ambassador rate, and hand-typed
       ...&tier=paid&key+discount — a + where the = goes, on an event where
       she had not added the priced row yet. Nothing on screen had ever shown
       her what the link should look like, so the only way to get one was to
       assemble it from an email. Now the row builds its own. */
    function refreshTicketLinks() {
      tixWrap.querySelectorAll('[data-tklink]').forEach((box) => {
        const t = ticketTypes[+box.dataset.tklink];
        const key = t && String(t.linkKey || '').trim();
        if (!key) { box.hidden = true; box.innerHTML = ''; return; }
        box.hidden = false;
        /* Only ever offer a link for a key the SERVER already has (Diana,
           Sep 10 2026). The first version built the link the moment she typed
           the key, so she copied a perfectly formed link to a price the site
           had never been told about, opened it, saw the ordinary prices, and
           reasonably concluded the feature was broken. A link that does not
           work yet is worse than no link. */
        if (!editingId || !savedLinkKeys.has(key.toLowerCase())) {
          /* This text sent Diana to the wrong end of the form (Sep 11 2026).
             It said the confirmation was "at the top"; #eventMsg actually sits
             at the BOTTOM, immediately above the Save event button. She looked
             up, found nothing, and reported the link missing. Name the place
             she has to go, and the button she has to press to get there. */
          box.innerHTML = '<span class="sub">Not live yet. Scroll to the bottom of this form and click the green '
            + '<b>Save event</b> button — the link appears there straight away, with a Copy button.</span>';
          return;
        }
        const url = `${location.origin}/checkout.html?type=ticket&event=${encodeURIComponent(editingId)}&key=${encodeURIComponent(key.toLowerCase())}`;
        box.innerHTML = `<span class="sub">Share this link to reveal “${esc(t.name || 'this price')}” — it is the only way to see or buy it:</span>
          <span style="display:flex;gap:6px;align-items:center;margin-top:3px;flex-wrap:wrap">
            <input readonly value="${esc(url)}" data-tklinkurl style="flex:1;min-width:260px;font-size:.85em;background:#faf8f3">
            <button type="button" class="btn btn--ghost btn--sm" data-tkcopy>Copy</button>
          </span>`;
        const input = box.querySelector('[data-tklinkurl]');
        input.addEventListener('focus', () => input.select());
        box.querySelector('[data-tkcopy]').addEventListener('click', async (e) => {
          input.select();
          try { await navigator.clipboard.writeText(url); }
          catch (err) { document.execCommand('copy'); }   // older browsers / no permission
          const b = e.target; const was = b.textContent;
          b.textContent = 'Copied'; setTimeout(() => { b.textContent = was; }, 1400);
        });
      });
    }
    // The unreachable-prices warning depends on the Action button and the
    // custom wording too, so those also refresh the hints.
    if (form.ctaKind) form.ctaKind.addEventListener('change', refreshTicketHints);
    if (form.ctaLabel) form.ctaLabel.addEventListener('input', refreshTicketHints);
    // "Email RSVPs to" only means something while an RSVP button is offered
    // (Felicia, Aug 12 2026) — hide it for buy/soldout/none so the row stays
    // readable. The saved address survives a temporary switch away and back.
    const syncRsvpEmail = () => {
      const wrap = document.getElementById('rsvpEmailWrap');
      if (wrap && form.ctaKind) wrap.hidden = !/^(rsvp|both)$/.test(form.ctaKind.value);
    };
    if (form.ctaKind) form.ctaKind.addEventListener('change', syncRsvpEmail);
    syncRsvpEmail();

    // Images may carry a click-through link (e.g. a sponsor logo → their site).
    const imgSrcOf = (it) => (typeof it === 'string' ? it : (it && it.src) || '');
    const imgHrefOf = (it) => (it && typeof it === 'object' && it.href) || '';
    function renderImages() {
      imgWrap.innerHTML = images.map((it, i) => `<div style="display:flex;gap:8px;margin-bottom:8px;align-items:center;flex-wrap:wrap">
        <img src="${esc(adminSrc(imgSrcOf(it)))}" style="width:88px;height:64px;object-fit:cover;border-radius:8px;border:1px solid var(--line,#ddd)">
        <input data-imghref="${i}" placeholder="Link (optional — makes the image clickable)" value="${esc(imgHrefOf(it))}" style="flex:1;min-width:200px">
        <button type="button" data-rmimg="${i}" title="Remove" class="btn btn--ghost btn--sm">×</button>
      </div>`).join('') + (images.length < 6
        ? `<label class="btn btn--ghost btn--sm" style="cursor:pointer">+ Image<input type="file" accept="image/*" hidden id="evImgInput"></label> ${libraryBtn('evImg')}`
        : '<span class="sub">Max 6 images.</span>');
      const inp = document.getElementById('evImgInput');
      if (inp) inp.addEventListener('change', onImg);
      bindLibraryBtn(imgWrap, 'evImg', (urls) => {
        urls.slice(0, 6 - images.length).forEach((u) => images.push(u));
        renderImages();
      }, { multiple: true, title: 'Add images to this event', max: 6 });
      imgWrap.querySelectorAll('[data-imghref]').forEach((el) => el.addEventListener('input', () => {
        const i = +el.dataset.imghref; const src = imgSrcOf(images[i]);
        images[i] = el.value.trim() ? { src, href: el.value.trim() } : src;
      }));
      imgWrap.querySelectorAll('[data-rmimg]').forEach((b) => b.addEventListener('click', () => { images.splice(+b.dataset.rmimg, 1); renderImages(); }));
    }
    function onImg(e) {
      const f = e.target.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = async () => {
        try { const up = await tracked(api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl: r.result }) })); images.push(up.url); renderImages(); }
        catch (err) { msg.hidden = false; msg.textContent = 'Image upload failed (PNG/JPG/GIF/WebP, ≤2.5MB).'; }
      };
      r.readAsDataURL(f);
    }

    // ── More flyers (full-size, shown under the main flyer on the detail view) ──
    function renderFlyers() {
      flyersWrap.innerHTML = flyers.map((u, i) => `<span style="position:relative;display:inline-block;margin:0 8px 8px 0">
        <img src="${esc(adminSrc(u))}" style="width:88px;height:110px;object-fit:cover;border-radius:8px;border:1px solid var(--line,#ddd)">
        <button type="button" data-rmfly="${i}" title="Remove" style="position:absolute;top:-7px;right:-7px;border:none;background:#b00020;color:#fff;border-radius:50%;width:20px;height:20px;line-height:18px;cursor:pointer">×</button>
      </span>`).join('') + (flyers.length < 5
        ? `<label class="btn btn--ghost btn--sm" style="cursor:pointer">+ Flyer<input type="file" accept="image/*" hidden id="evFlyerAdd"></label> ${libraryBtn('evFly')}`
        : '<span class="sub">Max 5 extra flyers.</span>');
      bindLibraryBtn(flyersWrap, 'evFly', (urls) => {
        urls.slice(0, 5 - flyers.length).forEach((u) => flyers.push(u));
        renderFlyers();
      }, { multiple: true, title: 'Add more flyers', max: 5 });
      const inp = document.getElementById('evFlyerAdd');
      if (inp) inp.addEventListener('change', (e) => {
        const f = e.target.files[0]; if (!f) return;
        const r = new FileReader();
        r.onload = async () => {
          try { const up = await tracked(api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl: r.result }) })); flyers.push(up.url); renderFlyers(); }
          catch (err) { msg.hidden = false; msg.textContent = 'Flyer upload failed (PNG/JPG, ≤2.5MB).'; }
        };
        r.readAsDataURL(f);
      });
      flyersWrap.querySelectorAll('[data-rmfly]').forEach((b) => b.addEventListener('click', () => { flyers.splice(+b.dataset.rmfly, 1); renderFlyers(); }));
    }

    // ── Sponsor logos (upload several; each can link to the sponsor's site) ──
    function renderSponsors() {
      sponsorWrap.innerHTML = sponsorLogos.map((s, i) => `<div style="display:flex;gap:8px;margin-bottom:8px;align-items:center;flex-wrap:wrap">
        <img src="${esc(adminSrc(s.src))}" style="width:88px;height:52px;object-fit:contain;border-radius:8px;border:1px solid var(--line,#ddd);background:#fff">
        <input data-splbl="${i}" placeholder="Sponsor name" value="${esc(s.label || '')}" style="flex:1;min-width:130px">
        <input data-sphref="${i}" placeholder="Sponsor website (optional — makes the logo clickable)" value="${esc(s.href || '')}" style="flex:2;min-width:200px">
        <button type="button" data-rmsp="${i}" class="btn btn--ghost btn--sm">×</button>
      </div>`).join('') + (sponsorLogos.length < 8
        ? `<label class="btn btn--ghost btn--sm" style="cursor:pointer">+ Sponsor logo<input type="file" accept="image/*" hidden id="evSpAdd"></label> ${libraryBtn('evSp')}`
        : '<span class="sub">Max 8 sponsor logos.</span>');
      // Sponsor logos repeat event after event — the library is the whole point.
      bindLibraryBtn(sponsorWrap, 'evSp', (urls) => {
        urls.slice(0, 8 - sponsorLogos.length).forEach((u) => sponsorLogos.push({ src: u, href: '', label: '' }));
        renderSponsors();
      }, { multiple: true, kind: 'logo', title: 'Choose sponsor logos', max: 8 });
      const inp = document.getElementById('evSpAdd');
      if (inp) inp.addEventListener('change', (e) => {
        const f = e.target.files[0]; if (!f) return;
        const r = new FileReader();
        r.onload = async () => {
          try { const up = await tracked(api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl: r.result }) })); sponsorLogos.push({ src: up.url, href: '', label: '' }); renderSponsors(); }
          catch (err) { msg.hidden = false; msg.textContent = 'Logo upload failed (PNG/JPG, ≤2.5MB).'; }
        };
        r.readAsDataURL(f);
      });
      sponsorWrap.querySelectorAll('[data-splbl]').forEach((el) => el.addEventListener('input', () => { sponsorLogos[+el.dataset.splbl].label = el.value; }));
      sponsorWrap.querySelectorAll('[data-sphref]').forEach((el) => el.addEventListener('input', () => { sponsorLogos[+el.dataset.sphref].href = el.value.trim(); }));
      sponsorWrap.querySelectorAll('[data-rmsp]').forEach((b) => b.addEventListener('click', () => { sponsorLogos.splice(+b.dataset.rmsp, 1); renderSponsors(); }));
    }
    // ── Volunteer roles (ambassador tracker, Felicia Jul 29 2026) ──
    // The breakfast/mixer jobs, two people each (Felicia, Nov 5 2026). Same
    // list as BREAKFAST_MIXER_ROLES in backend/chamber-routes.js.
    const BREAKFAST_JOBS = [
      { role: 'Greeter', points: 8, needed: 2 },
      { role: 'Name Tags', points: 6, needed: 2 },
      { role: 'Check In', points: 10, needed: 2 },
      { role: 'Floater', points: 8, needed: 2 },
      { role: 'Packing Items Up', points: 8, needed: 2 },
    ];
    const VOL_PRESETS = BREAKFAST_JOBS.concat([
      { role: 'Setup', points: 8, needed: 2 },
      { role: 'Raffle / prizes', points: 6, needed: 1 },
      { role: 'Photographer', points: 6, needed: 1 },
    ]);
    function renderVolunteers() {
      if (!volWrap) return;
      // Visible column names (Felicia, Nov 19 2026: she could not find where
      // to ask for more Ambassadors — "how many" was only a tooltip).
      volWrap.innerHTML = (volunteerRoles.length ? `<div class="sub" style="display:flex;gap:6px;margin-bottom:2px;font-weight:600">
          <span style="flex:2;min-width:180px">Job</span><span style="width:90px">Points</span><span style="width:95px">People needed</span></div>` : '')
        + volunteerRoles.map((r, i) => `<div style="display:flex;gap:6px;margin-bottom:6px;flex-wrap:wrap;align-items:center">
        <input data-vr="${i}" data-f="role" list="evVolIdeas" placeholder="Task (e.g. Greeter)" value="${esc(r.role || '')}" style="flex:2;min-width:180px">
        <input data-vr="${i}" data-f="points" type="number" min="0" max="100" placeholder="Points" value="${esc(r.points != null ? r.points : '')}" style="width:90px" title="Points an ambassador earns for this shift">
        <input data-vr="${i}" data-f="needed" type="number" min="1" max="50" placeholder="How many" value="${esc(r.needed != null ? r.needed : 1)}" style="width:95px" title="How many Ambassadors you need for this job. Raise it and the extra places open on their dashboards straight away.">
        <button type="button" data-rmvr="${i}" class="btn btn--ghost btn--sm">×</button>
      </div>`).join('')
        + `<datalist id="evVolIdeas">${VOL_PRESETS.map((p) => `<option value="${esc(p.role)}"></option>`).join('')}</datalist>
           <button type="button" id="evAddVr" class="btn btn--ghost btn--sm">+ Add a role</button>
           <button type="button" id="evVrPreset" class="btn btn--ghost btn--sm" title="Greeter, Name Tags, Check In, Floater and Packing Items Up, two people each. Remove any you don't need.">+ Add the breakfast/mixer jobs</button>
           ${volunteerRoles.length ? '<span class="sub" style="margin-left:8px">Ambassadors see these in their member portal.</span>' : ''}
           <p class="sub" style="margin:8px 0 0">Chamber breakfasts and mixers get Greeter, Name Tags, Check In, Floater and Packing Items Up automatically when you save them. Change or remove any job above; it stays the way you leave it.</p>
           <label style="display:inline-flex;gap:6px;align-items:center;margin-top:6px;font-weight:600"><input type="checkbox" id="evVrOff" ${volunteerRolesOff ? 'checked' : ''}> No Ambassador jobs at this event</label>`;
      volWrap.querySelector('#evVrOff').addEventListener('change', (e) => {
        volunteerRolesOff = e.target.checked;
        if (volunteerRolesOff) volunteerRoles = [];
        renderVolunteers();
      });
      volWrap.querySelector('#evAddVr').addEventListener('click', () => { volunteerRolesOff = false; volunteerRoles.push({ role: '', points: 8, needed: 1 }); renderVolunteers(); });
      volWrap.querySelector('#evVrPreset').addEventListener('click', () => {
        volunteerRolesOff = false;
        for (const p of BREAKFAST_JOBS) if (!volunteerRoles.some((r) => r.role === p.role)) volunteerRoles.push({ ...p });
        renderVolunteers();
      });
      volWrap.querySelectorAll('[data-vr]').forEach((el) => el.addEventListener('input', () => {
        const r = volunteerRoles[+el.dataset.vr]; const f = el.dataset.f;
        r[f] = f === 'role' ? el.value : (el.value === '' ? '' : Number(el.value));
      }));
      volWrap.querySelectorAll('[data-rmvr]').forEach((b) => b.addEventListener('click', () => { volunteerRoles.splice(+b.dataset.rmvr, 1); renderVolunteers(); }));
    }

    function renderLinks() {
      linkWrap.innerHTML = links.map((l, i) => `<div style="display:flex;gap:6px;margin-bottom:6px;flex-wrap:wrap;align-items:center">
        <select data-lk="${i}" data-f="type" class="admin-select">
          ${['tickets', 'register', 'sponsors', 'info', 'featured'].map((t) => `<option value="${t}" ${l.type === t ? 'selected' : ''}>${t === 'info' ? 'Details' : (t === 'featured' ? '★ Featured (top of page)' : t[0].toUpperCase() + t.slice(1))}</option>`).join('')}
        </select>
        <input data-lk="${i}" data-f="label" placeholder="Button label" value="${esc(l.label)}" style="flex:1;min-width:120px">
        <input data-lk="${i}" data-f="url" placeholder="https://…" value="${esc(l.url)}" style="flex:2;min-width:180px">
        <button type="button" data-rmlk="${i}" class="btn btn--ghost btn--sm">×</button>
      </div>`).join('') + `<button type="button" id="evAddLink" class="btn btn--ghost btn--sm">+ Add link</button>`;
      linkWrap.querySelector('#evAddLink').addEventListener('click', () => { links.push({ label: '', url: '', type: 'tickets' }); renderLinks(); });
      linkWrap.querySelectorAll('[data-lk]').forEach((el) => el.addEventListener('input', () => { links[+el.dataset.lk][el.dataset.f] = el.value; }));
      linkWrap.querySelectorAll('[data-rmlk]').forEach((b) => b.addEventListener('click', () => { links.splice(+b.dataset.rmlk, 1); renderLinks(); }));
    }
    // ── QR code for this event (per Diana, Jul 24 2026) — download for flyers
    //    or add straight to the event's images. Full maker in Admin → Tools. ──
    const qrWrap = document.getElementById('evQr');
    function renderQr() {
      if (!qrWrap) return;
      if (!editingId) { qrWrap.innerHTML = '<span class="sub">Save the event first — then edit it and create its QR code here.</span>'; return; }
      qrWrap.innerHTML = `
        <button type="button" class="btn btn--ghost btn--sm" data-qr="page">⌗ QR code → event page</button>
        <button type="button" class="btn btn--ghost btn--sm" data-qr="tickets">⌗ QR code → Get-tickets checkout</button>
        <span class="sub" style="margin-left:6px">More options (custom links, AI images) in Admin → Tools.</span>
        <div data-qr-out style="margin-top:8px"></div>`;
      qrWrap.querySelectorAll('[data-qr]').forEach((b) => b.addEventListener('click', async () => {
        const target = location.origin + (b.dataset.qr === 'tickets' ? '/checkout.html?type=ticket&event=' : '/events/view.html?id=') + encodeURIComponent(editingId);
        const out2 = qrWrap.querySelector('[data-qr-out]');
        out2.innerHTML = '<span class="sub">Creating…</span>';
        try {
          const out = await api('/api/admin/tools/qr?data=' + encodeURIComponent(target));
          out2.innerHTML = `<div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">
            <img src="${out.png}" alt="QR code" style="width:130px;height:130px;border:1px solid var(--line,#ddd);border-radius:8px;background:#fff">
            <div style="display:flex;flex-direction:column;gap:6px">
              <span class="sub">Opens: ${esc(target)}</span>
              <a class="btn btn--forest btn--sm" download="qr-${esc(b.dataset.qr)}-${esc(editingId)}.png" href="${out.png}">⬇ Download PNG</a>
              <a class="btn btn--ghost btn--sm" download="qr-${esc(b.dataset.qr)}-${esc(editingId)}.svg" href="data:image/svg+xml;charset=utf-8,${encodeURIComponent(out.svg)}">⬇ Download SVG (crisp for print)</a>
              <button type="button" class="btn btn--ghost btn--sm" data-qr-add>＋ Add to event images</button>
              <span class="sub" data-qr-add-msg></span>
            </div></div>`;
          out2.querySelector('[data-qr-add]').addEventListener('click', async (e3) => {
            e3.target.disabled = true;
            const m3 = out2.querySelector('[data-qr-add-msg]');
            try {
              const up = await tracked(api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl: out.png }) }));
              images.push(up.url); renderImages();
              m3.textContent = '✓ Added under Images below — hit Save event to keep it.';
            } catch (err) { e3.target.disabled = false; m3.textContent = 'Could not add it — try again.'; }
          });
        } catch (err) { out2.innerHTML = '<span class="sub">Could not create the QR code — try again.</span>'; }
      }));
    }

    function fillForm(ev) {
      editingId = ev ? ev.id : null;
      const v = (k, d = '') => (ev && ev[k] != null ? ev[k] : d);
      form.title.value = v('title'); form.category.value = v('category'); form.date.value = v('date');
      form.time.value = v('time'); form.endDate.value = v('endDate'); form.endTime.value = v('endTime');
      form.venue.value = v('venue'); form.address.value = v('address'); form.neighborhood.value = v('neighborhood');
      form.summary.value = v('summary');
      // Rich details: prefer the saved HTML; otherwise show the plain text.
      if (rich) {
        if (ev && ev.descriptionHtml) rich.innerHTML = ev.descriptionHtml;
        else rich.textContent = v('description');
      }
      form.ticketCap.value = ev && ev.ticketCap != null ? ev.ticketCap : '';
      form.rsvpCutoff.value = v('rsvpCutoff'); form.status.value = v('status', 'approved');
      // A NEW event starts with no button (Felicia, Aug 12 2026): RSVP used to be
      // the default, so a host who never touched this menu published an RSVP
      // button that collected nothing. The office picks a button on purpose now.
      // Editing an existing event still shows whatever that event already has.
      form.ctaKind.value = (!ev || ev.hideCta) ? 'none'
        : (ev.soldOut ? 'soldout' : (ev.ticketed ? (ev.alsoRsvp ? 'both' : 'buy') : 'rsvp'));
      if (form.fund) form.fund.value = v('fund', 'chamber') === 'foundation' ? 'foundation' : 'chamber';
      if (form.ctaLabel) form.ctaLabel.value = v('ctaLabel');
      if (form.rsvpEmail) form.rsvpEmail.value = v('rsvpEmail');
      syncRsvpEmail();
      if (form.imageMode) form.imageMode.value = (ev && ev.imageMode) || 'auto';
      syncHostGroup(ev);
      form.featured.checked = !!(ev && ev.featured);
      form.showOnCalendar.checked = ev ? (ev.showOnCalendar !== false) : true;
      form.homeOrder.value = ev && ev.homeOrder != null ? ev.homeOrder : '';
      if (blurb) {
        if (ev && ev.homeBlurbHtml) blurb.innerHTML = ev.homeBlurbHtml;
        else blurb.textContent = v('homeBlurb');
        paintBlurbCount();
      }
      flyerUrl = ev && ev.flyer ? ev.flyer : '';
      thumbnail = ev && ev.thumbnail ? ev.thumbnail : '';
      images = ev && ev.images ? ev.images.map((it) => (typeof it === 'string' ? it : { ...it })) : [];
      // Legacy events (e.g. the imported gala) carry their flyer as the first
      // Images entry, not in the Main flyer slot — so the flyer box looked empty
      // and couldn't be replaced (Felicia, Jul 16). Promote it into the Main
      // flyer field so it shows with a Delete button and a new upload replaces
      // it cleanly, with no leftover copy in Images.
      if (!flyerUrl && images.length && typeof images[0] === 'string') { flyerUrl = images.shift(); }
      flyers = ev && ev.flyers ? ev.flyers.slice() : [];
      sponsorLogos = ev && ev.sponsorLogos ? ev.sponsorLogos.map((s) => ({ ...s })) : [];
      links = ev && ev.links ? ev.links.map((l) => ({ ...l })) : [];
      documents = ev && ev.documents ? ev.documents.map((d) => ({ ...d })) : [];
      ticketTypes = ev && ev.ticketTypes ? ev.ticketTypes.map((t) => ({ ...t })) : [];
      savedLinkKeys = new Set((ev && ev.ticketTypes ? ev.ticketTypes : [])
        .map((t) => String(t.linkKey || '').trim().toLowerCase()).filter(Boolean));
      volunteerRoles = ev && ev.volunteerRoles ? ev.volunteerRoles.map((r) => ({ ...r })) : [];
      volunteerRolesOff = !!(ev && ev.volunteerRolesOff);
      renderImages(); renderLinks(); renderDocs(); renderTickets(); renderFlyers(); renderSponsors(); renderVolunteers(); renderQr(); drawFlyer(); drawThumb();
      // The AI "start a new event from a flyer" tool only applies to new events —
      // hide it while editing so it isn't mistaken for "replace this flyer".
      const autofill = document.getElementById('evAutofillBlock'); if (autofill) autofill.style.display = editingId ? 'none' : '';
      document.getElementById('evFormTitle').textContent = editingId ? 'Edit event' : 'New event';
      document.getElementById('evCancel').hidden = !editingId;
      msg.hidden = true;
      document.querySelectorAll('[data-sharebox]').forEach((n) => n.remove());
    }
    // The form panel starts collapsed (per Felicia, Jul 2026 — the list comes
    // first; "Add Event" opens the form). Editing a row opens it too.
    const formPanel = document.getElementById('evFormPanel');
    const showEvForm = () => {
      if (!formPanel) return;
      formPanel.style.display = '';
      formPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    document.getElementById('evAddBtn')?.addEventListener('click', () => { fillForm(null); showEvForm(); form.title.focus(); });
    // ── Events list: Upcoming by default; past events live in their own tab
    //    (searchable) so the page isn't cluttered with history (per Diana). ──
    let allEvents = [];
    let evTab = 'upcoming';
    const evSearch = document.getElementById('evSearch');
    const evTabs = document.getElementById('evTabs');
    const evNote = document.getElementById('evListNote');
    evTabs?.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      evTab = b.dataset.tab;
      evTabs.querySelectorAll('[data-tab]').forEach((x) => { x.className = 'btn btn--sm ' + (x.dataset.tab === evTab ? 'btn--forest' : 'btn--ghost'); });
      renderList();
    }));
    let evDeb;
    evSearch?.addEventListener('input', () => { clearTimeout(evDeb); evDeb = setTimeout(renderList, 180); });

    // ⇪ One-click import of old-website events (with sponsor acknowledgments).
    // Add-only: anything the office created or edited is never touched.
    document.getElementById('evSeedMerge')?.addEventListener('click', async (e) => {
      if (!confirm('Import old-website events?\n\n• Only adds events that are missing from the calendar (with their sponsor acknowledgments).\n• Events you created or edited are never changed.')) return;
      e.target.disabled = true; e.target.textContent = 'Importing…';
      try {
        const r = await api('/api/admin/events/seed-merge', { method: 'POST' });
        alert(r.added ? `✓ Imported ${r.added} event${r.added === 1 ? '' : 's'} from the old website.` : 'Nothing to import — every old-site event on file is already on the calendar. If specific events are still missing, send the office list to Michael and we will load them.');
        load();
      } catch (err) { alert('Import failed: ' + (err.message || 'error')); }
      e.target.disabled = false; e.target.textContent = '⇪ Import old-site events';
    });

    // ── Per-event RSVPs & payments (with CSV download) ──
    function dlCsv(name, rows) {
      const csv = rows.map((r) => r.map((c) => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
      const a = document.createElement('a');
      a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent('﻿' + csv);
      a.download = name; a.click();
    }
    /* ⟳ Repeat (Michael, Nov 17 2026: "The events need the ability to make
       meeting times recurring without having to add it every time"). Copies
       this event — flyer, prices, links, everything — onto each date picked,
       through the same Duplicate the server already does one date at a time.
       The picker is js/group-tools.js: how often, which week, which day, and
       a calendar of every date before anything is added. */
    function openRepeat(ev) {
      if (!ev || !window.WVRecur) return;
      if (document.querySelector('[data-repeat-modal]')) return;
      const ov = document.createElement('div');
      ov.className = 'chat-modal'; ov.setAttribute('data-repeat-modal', '');
      ov.innerHTML = `<div class="chat-modal__box" style="max-width:780px;max-height:90vh;overflow:auto">
        <button class="chat-modal__x" data-x aria-label="Close" type="button">×</button>
        <h2 style="margin:0 0 4px">Repeat “${esc(ev.title)}”</h2>
        <p class="sub" style="margin:0 0 12px">Each date becomes its own copy of this event, with everything on it. You can still change one date later without touching the others.</p>
        <div class="field" style="max-width:260px;margin:0"><label>Start from <span class="sub">(click for a calendar)</span></label><input type="date" data-start></div>
        <div data-recur></div>
        <p class="sub" data-out style="margin:10px 0 0"></p>
        <div style="display:flex;gap:10px;margin-top:12px">
          <button type="button" class="btn btn--forest" data-go>Add these dates</button>
          <button type="button" class="btn btn--ghost" data-x>Cancel</button>
        </div>
      </div>`;
      document.body.appendChild(ov);
      const close = () => ov.remove();
      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x]')) close(); });
      const start = ov.querySelector('[data-start]');
      start.value = ev.date || '';
      const picker = WVRecur.mount(ov.querySelector('[data-recur]'), { dateInput: start, how: 'monthly' });
      const out = ov.querySelector('[data-out]');
      ov.querySelector('[data-go]').addEventListener('click', async (e) => {
        const dates = picker.getDates().filter((d) => d !== ev.date);
        if (!dates.length) { out.textContent = 'No new dates are picked yet.'; return; }
        if (!confirm(`Add ${dates.length} more date${dates.length === 1 ? '' : 's'} for "${ev.title}" (${picker.describe()})?`)) return;
        e.target.disabled = true;
        let made = 0, failed = 0;
        for (const d of dates) {
          out.textContent = `Adding ${made + failed + 1} of ${dates.length}…`;
          try { await api(`/api/admin/events/${encodeURIComponent(ev.id)}/duplicate`, { method: 'POST', body: JSON.stringify({ date: d }) }); made++; }
          catch (err) { failed++; }
        }
        close();
        alert(`✓ ${made} date${made === 1 ? '' : 's'} added to the calendar${failed ? ` — ${failed} could not be added` : ''}.`);
        load();
      });
    }
    async function openEventActivity(ev) {
      if (document.querySelector('[data-ev-activity]')) return;
      const ov = document.createElement('div');
      ov.className = 'chat-modal'; ov.setAttribute('data-ev-activity', '');
      ov.innerHTML = `<div class="chat-modal__box" style="max-width:820px">
        <button class="chat-modal__x" data-x aria-label="Close" type="button">×</button>
        <h2 style="margin:0 0 4px">${esc(ev.title)}</h2>
        <p class="sub" style="margin:0 0 12px">${esc(ev.date || 'no date')} · RSVPs and payments for this event.</p>
        <div data-body><p class="sub">Loading…</p></div>
      </div>`;
      const close = () => ov.remove();
      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x]')) close(); });
      document.body.appendChild(ov);
      try {
        const [ordersR, leadsR] = await Promise.all([api('/api/admin/orders'), api('/api/admin/leads')]);
        // Ticket orders carry the event id inside the sku: ticket:<eventId>:<type>.
        const orders = (ordersR.orders || []).filter((o) => String(o.sku || '').startsWith('ticket:' + ev.id));
        // RSVPs land as leads with the event field (raw id or resolved title).
        const title = String(ev.title || '').toLowerCase();
        const rsvps = (leadsR.leads || []).filter((l) => {
          if (l.status === 'spam' || l.status === 'trash') return false;
          const le = String(l.event || '').toLowerCase();
          return le && (le === String(ev.id).toLowerCase() || le === title || le.includes(title.slice(0, 40)));
        });
        const paidTotal = orders.filter((o) => (o.status || 'paid') === 'paid').reduce((t, o) => t + Number(o.amount || 0), 0);
        // Head count per RSVP (Felicia, Aug 19 2026 — "Martin RSVP'd for two
        // people but it doesn't show"): the public form writes "Attending: N"
        // into the message; no line = one person.
        const qtyOf = (l) => { const m = /attending:\s*(\d+)/i.exec(String(l.message || '')); return m ? Math.max(1, Math.min(50, parseInt(m[1], 10))) : 1; };
        const attending = rsvps.reduce((t, l) => t + qtyOf(l), 0);
        ov.querySelector('[data-body]').innerHTML = `
          <div style="display:flex;gap:10px;align-items:center;margin-bottom:10px;flex-wrap:wrap">
            <h3 style="margin:0">RSVPs (${rsvps.length})${attending > rsvps.length ? ` · <span style="color:var(--green,#1E5631)">${attending} attending</span>` : ''}</h3>
            <button type="button" class="btn btn--ghost btn--sm" data-dl-rsvp ${rsvps.length ? '' : 'disabled'}>⬇ Download RSVP list</button>
          </div>
          <div style="overflow-x:auto;max-height:30vh;overflow-y:auto">
          <table class="admin-table"><thead><tr><th>Date</th><th>Name</th><th title="How many people this RSVP covers">Attending</th><th>Email / phone</th><th>Details</th></tr></thead><tbody>
            ${rsvps.length ? rsvps.map((l) => `<tr><td class="sub" style="white-space:nowrap">${esc(String(l.received || '').slice(0, 10))}</td><td><span class="name">${esc(l.name || '—')}</span>${l.company ? `<div class="sub">${esc(l.company)}</div>` : ''}</td><td><strong>${qtyOf(l)}</strong></td><td class="sub">${esc(l.email || '')}${l.phone ? ' · ' + esc(l.phone) : ''}</td><td class="sub">${(l.message || '').length > 90 ? `<details><summary style="cursor:pointer">${esc((l.message || '').slice(0, 90))}…</summary><div style="white-space:pre-wrap;margin-top:4px">${esc(l.message || '')}</div></details>` : esc(l.message || '')}</td></tr>`).join('') : '<tr><td colspan="5" class="sub">No RSVPs yet.</td></tr>'}
          </tbody></table></div>
          <div style="display:flex;gap:10px;align-items:center;margin:16px 0 10px;flex-wrap:wrap">
            <h3 style="margin:0">Payments (${orders.length}) — $${paidTotal.toFixed(2)}</h3>
            <button type="button" class="btn btn--ghost btn--sm" data-dl-pay ${orders.length ? '' : 'disabled'}>⬇ Download payments</button>
          </div>
          <div style="overflow-x:auto;max-height:30vh;overflow-y:auto">
          <table class="admin-table"><thead><tr><th>Date</th><th>Payer</th><th>Tickets</th><th>Amount</th><th>Status</th></tr></thead><tbody>
            ${orders.length ? orders.map((o) => `<tr><td class="sub" style="white-space:nowrap">${esc(new Date(o.created).toLocaleDateString())}</td><td><span class="name">${esc(o.name || o.email || '—')}</span><div class="sub">${esc(o.email || '')}</div></td><td class="sub">${esc(String(o.sku || '').split(':').slice(2).join(':') || 'ticket')}</td><td>$${Number(o.amount || 0).toFixed(2)}</td><td>${statusPill(o.status || 'paid')}</td></tr>`).join('') : '<tr><td colspan="5" class="sub">No ticket payments yet.</td></tr>'}
          </tbody></table></div>`;
        const slug = String(ev.title || ev.id).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
        ov.querySelector('[data-dl-rsvp]')?.addEventListener('click', () =>
          dlCsv(`rsvps-${slug}.csv`, [['Date', 'Name', 'Attending', 'Email', 'Phone', 'Company', 'Message']]
            .concat(rsvps.map((l) => [String(l.received || '').slice(0, 10), l.name, qtyOf(l), l.email, l.phone, l.company, l.message]))));
        ov.querySelector('[data-dl-pay]')?.addEventListener('click', () =>
          dlCsv(`payments-${slug}.csv`, [['Date', 'Name', 'Email', 'Tickets', 'Amount', 'Status', 'Transaction']]
            .concat(orders.map((o) => [new Date(o.created).toLocaleDateString(), o.name, o.email, String(o.sku || '').split(':').slice(2).join(':'), Number(o.amount || 0).toFixed(2), o.status || 'paid', o.transactionId]))));
      } catch (e) { ov.querySelector('[data-body]').innerHTML = '<p class="sub">Could not load activity for this event.</p>'; }
    }

    function renderList() {
      const todayISO = new Date().toISOString().slice(0, 10);
      const q = (evSearch?.value || '').trim().toLowerCase();
      let events = allEvents.slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      // Pending/draft events get their own tab (per Felicia, Jul 2026 — no
      // more scrolling the whole list to find what needs attention).
      const pendingCount = allEvents.filter((e) => (e.status || 'approved') !== 'approved').length;
      const pendTabBtn = evTabs?.querySelector('[data-tab="pending"]');
      if (pendTabBtn) pendTabBtn.textContent = `Needs publish${pendingCount ? ` (${pendingCount})` : ''}`;
      if (q) {
        // A search looks across ALL events (upcoming + past) — that's the lookup.
        events = events.filter((e) => [e.title, e.venue, e.category, e.date].some((v) => String(v || '').toLowerCase().includes(q)));
        if (evNote) evNote.innerHTML = `Showing all events (upcoming + past) matching “<strong>${esc(q)}</strong>”.`;
      } else if (evTab === 'pending') {
        events = events.filter((e) => (e.status || 'approved') !== 'approved');
        if (evNote) evNote.innerHTML = 'Pending and draft events only — hit <strong>✓ Publish</strong> on a row to put it live on the website.';
      } else {
        events = events.filter((e) => (evTab === 'past') === !!(e.date && e.date < todayISO));
        if (evTab === 'past') events.reverse(); // most recent past first
        if (evNote) evNote.innerHTML = evTab === 'past'
          ? 'Past events, most recent first. They stay off the main view but are always here.'
          : 'Upcoming events only — past events are tucked away under <strong>Past events</strong> (or search for one by name).';
      }
      // Open the event's real page in a new tab. For anything not published yet
      // the page says so and stays invisible to the public — Felicia asked to
      // see a pending event in full before publishing it (Sep 14 2026), and the
      // edit form is not the same as looking at the page.
      const evPreviewLink = (e) => {
        const pending = (e.status || 'approved') !== 'approved';
        return `<a class="btn btn--ghost btn--sm" href="../events/view.html?id=${encodeURIComponent(e.id)}" target="_blank" rel="noopener" title="${pending
          ? 'See the whole event exactly as it will look — it stays off the website until you press ✓ Publish'
          : 'Open this event on the website in a new tab'}">👁 ${pending ? 'Preview' : 'View'}</a> `;
      };
      rowsEl.innerHTML = events.length ? events.map((e) => `<tr data-id="${esc(e.id)}">
        <td><span class="name">${esc(e.title)}</span><div class="sub">${esc(e.category || '')}${e.images && e.images.length ? ' · ' + e.images.length + ' img' : ''}${e.links && e.links.length ? ' · ' + e.links.length + ' link' + (e.links.length > 1 ? 's' : '') : ''}</div></td>
        <td>${e.date ? esc((e.month || '') + ' ' + (e.day || '') + (e.date.slice(0, 4) !== String(new Date().getFullYear()) ? ' ' + e.date.slice(0, 4) : '')) : '<span class="pill pill--pending">TBA</span>'}<div class="sub">${esc(e.time || '')}</div></td>
        <td>${esc(e.venue || e.neighborhood || '')}</td>
        <td>${statusPill(e.status || 'approved')}${e.featured ? ` <span class="pill pill--approved">home${Number.isFinite(Number(e.homeOrder)) && e.homeOrder ? ' #' + e.homeOrder : ''}</span>` : ''}${e.ticketed ? ' 🎟' : ''}${e.fund === 'foundation' ? ' <span class="pill" title="Ticket money from this event is deposited to the Community Benefit Foundation">CBF</span>' : ''}${e.soldOut ? ' <span class="pill pill--pending" title="Ticket sales closed — visitors see a Sold Out notice">SOLD OUT</span>' : ''}</td>
        <td style="white-space:nowrap">${(e.status || 'approved') !== 'approved' ? '<button class="btn btn--forest btn--sm" data-publish title="Make this event live on the website right now">✓ Publish</button> ' : ''}${evPreviewLink(e)}<button class="btn btn--ghost btn--sm" data-activity title="RSVPs and payments for this event">RSVPs / $</button> <button class="btn btn--ghost btn--sm" data-edit>Edit</button> <button class="btn btn--ghost btn--sm" data-repeat title="Copy this event onto more dates — every week, or the first Wednesday of every month">⟳ Repeat</button> <button class="btn btn--ghost btn--sm" data-del>Delete</button></td>
      </tr>`).join('') : `<tr><td colspan="5" class="sub">${q ? 'No events match that search.' : (evTab === 'past' ? 'No past events.' : 'No upcoming events. Create one above.')}</td></tr>`;
      rowsEl.querySelectorAll('tr[data-id]').forEach((tr) => {
        const id = tr.dataset.id;
        // One-click approve for pending/draft events (per Felicia — her ribbon
        // cutting sat in pending with no obvious way to approve it).
        tr.querySelector('[data-publish]')?.addEventListener('click', async (e2) => {
          e2.target.disabled = true; e2.target.textContent = 'Publishing…';
          // Publish = approved AND (for a dated event) confirmed, so it actually
          // shows on the public calendar. The calendar hides unconfirmed events,
          // so approving alone left published events invisible (Felicia, Jul 17).
          const ev = allEvents.find((x) => x.id === id);
          const body = (ev && ev.date) ? { status: 'approved', confirmed: true } : { status: 'approved' };
          try { await api('/api/admin/events/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(body) }); load(); }
          catch (err) { e2.target.disabled = false; e2.target.textContent = '✓ Publish'; alert('Could not publish: ' + (err.message || 'error')); }
        });
        tr.querySelector('[data-activity]').addEventListener('click', () => openEventActivity(allEvents.find((x) => x.id === id)));
        tr.querySelector('[data-repeat]')?.addEventListener('click', () => openRepeat(allEvents.find((x) => x.id === id)));
        tr.querySelector('[data-edit]').addEventListener('click', () => { fillForm(allEvents.find((x) => x.id === id)); showEvForm(); });
        tr.querySelector('[data-del]').addEventListener('click', async () => { if (!confirm('Delete this event?')) return; await api('/api/admin/events/' + encodeURIComponent(id), { method: 'DELETE' }); load(); });
      });
    }
    async function load() {
      try {
        allEvents = (await api('/api/admin/events')).events || [];
        renderList();
        // Deep link from the global quick search: events.html?focus=<id>
        const focusId = new URLSearchParams(location.search).get('focus');
        if (focusId && !load._focused) {
          load._focused = true;
          const ev = allEvents.find((x) => x.id === focusId);
          if (ev) {
            fillForm(ev); showEvForm();
            // From Admin → Ambassadors, "Change jobs or how many": land on the jobs.
            if (new URLSearchParams(location.search).get('jobs')) {
              setTimeout(() => {
                const box = document.getElementById('evVolunteers');
                const field = box && box.closest('.field');
                if (!field) return;
                field.scrollIntoView({ behavior: 'smooth', block: 'center' });
                field.style.outline = '3px solid var(--gold,#b8893c)'; field.style.borderRadius = '8px';
                setTimeout(() => { field.style.outline = ''; }, 4000);
              }, 300);
            }
          }
        }
      } catch (e) { showAuthError(e); }
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      // The Save button is disabled while a picture is uploading, but Enter in
      // any text box still submits the form — and a save that lands mid-upload
      // is the one that silently drops what she just added.
      if (uploading > 0) {
        msg.hidden = false;
        msg.textContent = uploading === 1
          ? 'Not saved yet — a picture is still uploading. Save comes back on its own the moment it lands.'
          : `Not saved yet — ${uploading} files are still uploading. Save comes back on its own the moment they land.`;
        return;
      }
      // The blurb box has no maxlength to enforce — it is a contenteditable, not
      // a textarea. Say so here rather than letting the server quietly cut the
      // end off a line she just wrote.
      if (blurbPlain().length > BLURB_MAX) {
        msg.hidden = false;
        msg.textContent = `Not saved — the home-page blurb is ${blurbPlain().length} characters and the card holds ${BLURB_MAX}. Shorten it and save again.`;
        blurb?.focus();
        return;
      }
      const body = {
        title: form.title.value.trim(), category: form.category.value.trim(), date: form.date.value,
        time: form.time.value.trim(), endDate: form.endDate.value, endTime: form.endTime.value.trim(),
        venue: form.venue.value.trim(), address: form.address.value.trim(), neighborhood: form.neighborhood.value.trim(),
        summary: form.summary.value.trim(),
        // Plain text (cards/receipts/AI) + formatted HTML (public detail view).
        description: plainFromRich().slice(0, 8000),
        descriptionHtml: rich ? rich.innerHTML : '',
        ticketed: form.ctaKind.value === 'buy' || form.ctaKind.value === 'both',
        // Chamber event or Foundation event (Felicia, Sep 9 2026) — decides
        // which of the two bank accounts this event's ticket money lands in.
        fund: form.fund ? form.fund.value : 'chamber',
        alsoRsvp: form.ctaKind.value === 'both',
        soldOut: form.ctaKind.value === 'soldout',
        // "None" = no button anywhere (Felicia, Jul 30 2026). Some events take
        // neither RSVPs nor payments, and until now the only way to save was to
        // pick one — she had to set the Oct 21 Food & Wine to RSVP, which they
        // are not collecting, just to get past the form.
        hideCta: form.ctaKind.value === 'none',
        // Custom wording for the action button (Felicia, Jul 29) — "Purchase",
        // "Buy an ad", "Order a name badge"… blank keeps the standard label.
        ctaLabel: form.ctaLabel ? form.ctaLabel.value.trim() : '',
        // Where this event's RSVPs are emailed (Felicia, Aug 12) — the host or
        // their assistant. Blank = the Chamber office only.
        rsvpEmail: form.rsvpEmail ? form.rsvpEmail.value.trim() : '',
        imageMode: form.imageMode ? form.imageMode.value : 'auto',
        ticketCap: form.ticketCap.value ? Number(form.ticketCap.value) : null,
        rsvpCutoff: form.rsvpCutoff.value || null, featured: form.featured.checked, status: form.status.value,
        showOnCalendar: form.showOnCalendar.checked,
        homeOrder: form.homeOrder.value === '' ? null : Number(form.homeOrder.value),
        // The server derives the plain homeBlurb from this, so there is one
        // source of truth for what the home page says.
        homeBlurbHtml: blurb ? blurb.innerHTML : '',
        flyer: flyerUrl, thumbnail, flyers,
        sponsorLogos: sponsorLogos.filter((s) => s.src),
        documents: documents.filter((d) => d.url),
        ticketTypes: ticketTypes.filter((t) => (t.name || '').trim()),
        volunteerRoles: volunteerRolesOff ? [] : volunteerRoles.filter((r) => (r.role || '').trim())
          .map((r) => ({ role: r.role, points: Number(r.points) || 0, needed: Number(r.needed) || 1 })),
        volunteerRolesOff,
        images, links: links.filter((l) => l.url),
      };
      // Host group — only written when the office actually changed the
      // dropdown, so an ordinary edit never strips a member's "Hosted by" line.
      if (hostSel && hostSel.value !== hostLoaded && hostSel.value !== '__keep') {
        if (hostSel.value === '') {
          Object.assign(body, { hostKind: '', hostName: '', hostSlug: '', groupName: '', groupSlug: '' });
        } else {
          const hg = evGroups.find((x) => x.slug === hostSel.value);
          if (hg) Object.assign(body, { hostKind: 'group', hostName: hg.name, hostSlug: hg.slug, groupName: hg.name, groupSlug: hg.slug });
        }
      }
      // Felicia, Jul 29 2026 ("Event Fix Please"): this used to be a hard block,
      // which stranded her on the Oct 21 Food & Wine event — she was selling
      // tickets but did not have the prices yet, so she could not save the rest
      // of her edits at all. Warn, say exactly what a visitor gets meanwhile,
      // and let her save.
      if (body.ticketed && !body.ticketTypes.length && !confirm(
        'This event has a ticket button but no prices yet.\n\n'
        + 'Until you add one under "Ticket prices", anyone clicking it sees '
        + '"Registration for this event isn\'t set up online yet" and is asked to call the office.\n\n'
        + 'Save anyway and add the prices later?')) return;
      // The mirror image of the check above (Felicia + Diana, Aug 3 2026): the
      // Oct 21 Food & Wine had four priced rows and the label
      // "Sponsor/Exhibit/Purchase" typed in, but the Action button was still
      // "RSVP" — so the public page kept a plain RSVP button, the prices were
      // unreachable, and re-saving changed nothing. Offer the switch instead of
      // silently saving a form that hides its own prices.
      const pricedRows = body.ticketTypes.filter((t) => (Number(t.price) || 0) > 0 && t.available !== false);
      if (!body.ticketed && !body.soldOut && !body.hideCta && pricedRows.length) {
        if (confirm(
          `You entered ${pricedRows.length === 1 ? 'a ticket price' : pricedRows.length + ' ticket prices'}, but the Action button is set to "RSVP (free)" — `
          + 'visitors would only see a free RSVP button and could never reach the prices.'
          + (body.ctaLabel ? `\n(The button would also say "RSVP", not "${body.ctaLabel}" — custom wording only applies to the ticket button.)` : '')
          + '\n\nOK — switch the button to "Buy tickets" and save'
          + '\nCancel — save as-is, RSVP only')) {
          form.ctaKind.value = 'buy';
          body.ticketed = true; body.alsoRsvp = false;
        }
      }
      if (!body.title) { msg.hidden = false; msg.textContent = 'Title is required.'; return; }
      // A price whose name and amount disagree is the costliest mistake on this
      // form: it either charges nothing for a $15 ticket or charges for
      // something the flyer calls free. Never let one save unnoticed.
      const badPrices = body.ticketTypes.map((t) => ({ t, why: tkProblem(t) })).filter((x) => x.why);
      if (badPrices.length && !confirm(
        `Check ${badPrices.length === 1 ? 'this price' : 'these prices'} before saving:\n\n`
        + badPrices.map((x) => `• ${x.t.name}\n   ${x.why.replace(/<\/?b>/g, '')}`).join('\n\n')
        + '\n\nSave anyway?')) {
        msg.hidden = false;
        msg.textContent = 'Nothing was saved — your changes are still on screen. Fix the price, or hit Save event and choose OK.';
        return;
      }
      // One owner of the button's state, so "Saving…" and "Uploading…" cannot
      // fight over it and leave it stuck.
      saving = true; syncSaveBtn();
      try {
        const savedId = editingId
          ? (await api('/api/admin/events/' + encodeURIComponent(editingId), { method: 'PATCH', body: JSON.stringify(body) }), editingId)
          : ((await api('/api/admin/events', { method: 'POST', body: JSON.stringify(body) })).event || {}).id;
        /* Hand over the secret-price links HERE, on the save, rather than only
           on the row. Saving clears the form, so a link that lives only in the
           row is gone at the moment she has finally earned it — and the row's
           copy is deliberately withheld until the key is saved. */
        const keyed = (body.ticketTypes || []).filter((t) => String(t.linkKey || '').trim());
        const wasEditing = !!editingId;
        fillForm(null);
        msg.hidden = false;
        msg.textContent = wasEditing ? 'Saved ✓' : 'Event created ✓';
        if (keyed.length && savedId) {
          showShareLinks(savedId, keyed);
          // Saving resets the form, so the page reflows under her. Put the
          // links on screen rather than trusting where the scroll landed.
          msg.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        load();
      } catch (err) { msg.hidden = false; msg.textContent = 'Could not save event.'; }
      finally { saving = false; syncSaveBtn(); }
    });
    /* One block under the Saved ✓ line, listing the link for every secret
       price on the event just saved, each with a Copy button. */
    const clearShareLinks = () => document.querySelectorAll('[data-sharebox]').forEach((n) => n.remove());
    function showShareLinks(evId, rows) {
      clearShareLinks();          // one panel, not one per save
      const box = document.createElement('div');
      box.setAttribute('data-sharebox', '');
      box.style.cssText = 'margin-top:10px;padding:10px 12px;border:1px solid var(--line,#ddd);border-left:3px solid var(--gold,#C9A227);border-radius:8px;background:#faf8f3';
      box.innerHTML = `<p class="sub" style="margin:0 0 6px"><b>${rows.length === 1 ? 'Link' : 'Links'} to share.</b>
        ${rows.length === 1 ? 'This price is' : 'These prices are'} hidden from everyone who opens the event normally — this is the only way to see or buy ${rows.length === 1 ? 'it' : 'them'}.</p>`
        + rows.map((t) => {
          const url = `${location.origin}/checkout.html?type=ticket&event=${encodeURIComponent(evId)}&key=${encodeURIComponent(String(t.linkKey).trim().toLowerCase())}`;
          return `<div style="margin-top:6px">
            <span class="sub">${esc(t.name || 'Price')}${t.price != null && t.price !== '' ? ' — $' + Number(t.price).toFixed(2) : ''}</span>
            <span style="display:flex;gap:6px;align-items:center;margin-top:3px;flex-wrap:wrap">
              <input readonly value="${esc(url)}" data-shareurl style="flex:1;min-width:260px;font-size:.85em;background:#fff">
              <button type="button" class="btn btn--ghost btn--sm" data-sharecopy>Copy</button>
            </span></div>`;
        }).join('');
      msg.insertAdjacentElement('afterend', box);
      box.querySelectorAll('[data-sharecopy]').forEach((b) => b.addEventListener('click', async (e) => {
        const input = e.target.closest('span').querySelector('[data-shareurl]');
        input.select();
        try { await navigator.clipboard.writeText(input.value); } catch (err) { document.execCommand('copy'); }
        const was = e.target.textContent; e.target.textContent = 'Copied';
        setTimeout(() => { e.target.textContent = was; }, 1400);
      }));
      box.querySelectorAll('[data-shareurl]').forEach((i) => i.addEventListener('focus', () => i.select()));
    }

    /* A save the browser refuses must say so (Diana, Sep 9-15 2026).

       This event carried homeOrder 5, and the Home order box was capped at
       max="4". The browser blocks the submit event outright when a control is
       out of range — our handler never runs, no request is sent, and the only
       hint is a bubble on a field she was not looking at. She pressed Save
       event for six days: no ticket row, no homepage blurb, not even a
       spelling correction. The server logs show not one PATCH for that event
       in the whole period, while other events saved fine.

       The cap was the real mistake — homeOrder is a running order, not a slot,
       and the homepage simply takes the top four — so it is gone. This is the
       backstop: whatever the browser objects to in future, it gets named here
       instead of failing in silence. `invalid` fires per control and does not
       bubble, so it is caught on the way down. */
    const FIELD_LABELS = {
      title: 'Title', date: 'Date', endDate: 'End date', homeOrder: 'Home order',
      ticketCap: 'Ticket cap', rsvpCutoff: 'RSVP / ticket cutoff', rsvpEmail: 'Email RSVPs to',
      ctaLabel: 'Button says', summary: 'Summary',
    };
    let invalidSeen = [];
    form.addEventListener('invalid', (e) => {
      const el = e.target;
      const label = FIELD_LABELS[el.name] || el.name || 'a field';
      if (!invalidSeen.some((x) => x.el === el)) invalidSeen.push({ el, label, why: el.validationMessage });
      // The browser is about to abandon the submit. Say which box and why,
      // and put it on screen — it is often well above where she is working.
      clearTimeout(form._invalidTimer);
      form._invalidTimer = setTimeout(() => {
        const first = invalidSeen[0];
        msg.hidden = false;
        msg.textContent = invalidSeen.length === 1
          ? `Not saved — ${first.label} needs fixing: ${first.why}`
          : `Not saved — ${invalidSeen.length} boxes need fixing, starting with ${first.label}: ${first.why}`;
        try { first.el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (err) { /* older browsers */ }
        invalidSeen = [];
      }, 0);
    }, true);

    document.getElementById('evCancel').addEventListener('click', () => fillForm(null));

    // Flyer → event (AI vision prefill)
    const flyer = document.getElementById('evFlyer');
    const flyerMsg = document.getElementById('evFlyerMsg');
    if (flyer) flyer.addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      // PDFs can't go through the canvas downscaler (image-only) — read them raw.
      const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');
      flyerMsg.textContent = 'Reading flyer with AI…';
      try {
        const dataUrl = isPdf
          ? await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(f); })
          : await downscaleImage(f, 1600, 0.85);
        const out = await api('/api/admin/events/from-flyer', { method: 'POST', body: JSON.stringify({ dataUrl }) });
        const d = out.draft || {};
        // Attach the flyer as the event image only when it's an actual image —
        // a PDF isn't a usable display image, so the admin adds a square one below.
        let imgs = [];
        if (!isPdf) { try { const up = await tracked(api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl }) })); imgs = [up.url]; } catch (_) {} }
        fillForm({ ...d, images: imgs, links: Array.isArray(d.links) ? d.links : [], status: 'pending' });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        flyerMsg.textContent = isPdf
          ? 'Filled from PDF — review the fields, add a square image, and click Save.'
          : 'Filled from flyer — review the fields and click Save.';
      } catch (err) { flyerMsg.textContent = 'Could not read the flyer (' + (err.message || 'error') + ').'; }
      finally { flyer.value = ''; }
    });

    fillForm(null);
    load();
  }

  // ── Board & Officers manager — one place to run the public leadership page ──
  async function initBoardManager() {
    mountShell('board');
    const host = document.getElementById('bmSections');
    const TITLE_PRESETS = ['', 'President of the Board', 'Board President Elect', 'VP Operations/Economic Development Chair', 'Chief Financial Officer · Past President', 'Corporate Secretary · Past President', 'Past President', 'Media Chair', 'Membership Chair/YPN', 'Honorary Mayor · Appointed 2011'];
    let all = [];
    function row(m) {
      const face = m.pageImage || m.logo;
      const thumb = face
        ? `<img src="${esc(face)}" alt="" style="width:56px;height:56px;border-radius:50%;object-fit:cover;box-shadow:0 0 0 2px var(--gold,#C9A227);flex:none" onerror="this.style.visibility='hidden'">`
        : `<div style="width:56px;height:56px;border-radius:50%;background:var(--green-deep,#1E5631);color:var(--gold-bright,#e3c55f);display:flex;align-items:center;justify-content:center;font-weight:700;flex:none">${esc((m.contactName || m.name || '?')[0].toUpperCase())}</div>`;
      return `<div data-id="${esc(m.id)}" style="display:flex;gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line,#eee);flex-wrap:wrap">
        ${thumb}
        <div style="flex:1;min-width:180px">
          <div class="name">${esc(m.contactName || m.name)}</div>
          <div class="sub">${esc(m.name)}${m.pageImage ? '' : ' · <span title="Using the company logo — upload a headshot for a nicer card">no headshot yet</span>'}</div>
        </div>
        <select class="admin-select" data-desig title="Staff = Chamber Staff row (top); Officer = Executive Officers row; Board Member = the main grid">
          ${['Staff', 'Leader', 'Board Member'].map((o) => `<option value="${o}" ${m.leaderStatus === o ? 'selected' : ''}>${o === 'Leader' ? 'Officer' : o}</option>`).join('')}
        </select>
        <input data-title list="bmTitles" placeholder="Office / title (e.g. Past President)" value="${esc(m.boardTitle || '')}" style="flex:1;min-width:200px" title="Shown in gold under their name on the public page" />
        <label class="btn btn--ghost btn--sm" style="cursor:pointer" title="Upload their headshot (Page Image)">📷 Photo<input type="file" accept="image/*" hidden data-photo></label>
        <button type="button" class="btn btn--gold btn--sm" data-save disabled style="opacity:.5">Save</button>
        <button type="button" class="btn btn--ghost btn--sm" data-off style="color:var(--red)" title="Take them off the board page (they stay in the directory)">Remove</button>
        <span class="saved-flash" data-flash>saved ✓</span>
      </div>`;
    }
    function render() {
      const staff = all.filter((m) => m.leaderStatus === 'Staff');
      const officers = all.filter((m) => m.leaderStatus === 'Leader');
      const board = all.filter((m) => m.leaderStatus === 'Board Member');
      const lastName = (m) => { const p = String(m.contactName || m.name).trim().split(/\s+/); return p[p.length - 1]; };
      // Staff order mirrors the public page: the CEO leads, everyone else A–Z.
      const isCeo = (m) => /chief executive|\bceo\b/i.test(m.boardTitle || '');
      staff.sort((a, b) => (Number(isCeo(b)) - Number(isCeo(a))) || lastName(a).localeCompare(lastName(b)));
      board.sort((a, b) => lastName(a).localeCompare(lastName(b)));
      host.innerHTML = `
        <datalist id="bmTitles">${TITLE_PRESETS.filter(Boolean).map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
        <div class="panel"><div class="panel__head"><h3>Chamber Staff <span class="sub">(${staff.length})</span></h3></div><div style="padding:0 16px 10px" data-sec="staff">${staff.map(row).join('') || '<p class="sub">No staff designated. Use the search above (or a member row) and set them to “Staff”. Staff appear on the public Board &amp; Leadership page but not in the business directory.</p>'}</div></div>
        <div class="panel"><div class="panel__head"><h3>Executive Officers <span class="sub">(${officers.length})</span></h3></div><div style="padding:0 16px 10px" data-sec="officers">${officers.map(row).join('') || '<p class="sub">No officers designated.</p>'}</div></div>
        <div class="panel"><div class="panel__head"><h3>Board of Directors <span class="sub">(${board.length})</span></h3></div><div style="padding:0 16px 10px" data-sec="board">${board.map(row).join('') || '<p class="sub">No board members designated.</p>'}</div></div>`;
      host.querySelectorAll('[data-id]').forEach((div) => {
        const m = all.find((x) => x.id === div.dataset.id);
        const saveBtn = div.querySelector('[data-save]');
        const flash = div.querySelector('[data-flash]');
        const pending = {};
        const dirty = () => { saveBtn.disabled = false; saveBtn.style.opacity = '1'; saveBtn.textContent = 'Save'; };
        div.querySelector('[data-desig]').addEventListener('change', (e) => { pending.leaderStatus = e.target.value; dirty(); });
        div.querySelector('[data-title]').addEventListener('input', (e) => { pending.boardTitle = e.target.value; dirty(); });
        div.querySelector('[data-photo]').addEventListener('change', (e) => {
          const f = e.target.files[0]; if (!f) return;
          const r = new FileReader();
          r.onload = async () => {
            try {
              const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'headshot', dataUrl: r.result }) });
              pending.pageImage = up.url; dirty();
              const img = div.querySelector('img, div');
              flash.textContent = 'photo ready — click Save'; flash.classList.add('show');
            } catch (err) { alert('Photo upload failed (PNG/JPG, ≤2.5 MB).'); }
          };
          r.readAsDataURL(f);
        });
        saveBtn.addEventListener('click', async () => {
          saveBtn.disabled = true; saveBtn.textContent = 'Saving…';
          try {
            if (pending.leaderStatus !== undefined) await api(`/api/admin/members/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: JSON.stringify({ leaderStatus: pending.leaderStatus }) });
            const prof = {};
            if (pending.boardTitle !== undefined) prof.boardTitle = pending.boardTitle;
            if (pending.pageImage !== undefined) prof.pageImage = pending.pageImage;
            if (Object.keys(prof).length) await api(`/api/admin/members/${encodeURIComponent(m.id)}/profile`, { method: 'PATCH', body: JSON.stringify(prof) });
            load();
          } catch (err) { saveBtn.disabled = false; saveBtn.textContent = 'Save'; alert('Could not save: ' + (err.message || 'error')); }
        });
        div.querySelector('[data-off]').addEventListener('click', async () => {
          if (!confirm(`Take ${m.contactName || m.name} off the board page? They stay in the directory — only the designation is cleared.`)) return;
          try { await api(`/api/admin/members/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: JSON.stringify({ leaderStatus: '' }) }); load(); }
          catch (err) { alert('Could not remove: ' + (err.message || 'error')); }
        });
      });
    }
    async function load() {
      try {
        const { members } = await api('/api/admin/members');
        all = members.filter((m) => ['Staff', 'Leader', 'Board Member'].includes(m.leaderStatus));
        render();
      } catch (e) { showAuthError(e); }
    }
    // Add-to-board search
    const s = document.getElementById('bmSearch');
    const sg = document.getElementById('bmSuggest');
    let dirCache = null;
    s?.addEventListener('input', async () => {
      const q = s.value.trim().toLowerCase();
      if (q.length < 2) { sg.hidden = true; return; }
      if (!dirCache) { try { dirCache = (await api('/api/admin/members')).members || []; } catch (e) { dirCache = []; } }
      const list = dirCache.filter((m) => ![ 'Staff', 'Leader', 'Board Member' ].includes(m.leaderStatus) && [m.name, m.contactName, m.category].filter(Boolean).join(' ').toLowerCase().includes(q)).slice(0, 8);
      sg.innerHTML = list.length ? list.map((m) => `<button type="button" data-add="${esc(m.id)}"><b>${esc(m.contactName || m.name)}</b><span>${esc(m.name)}</span></button>`).join('') : '<button type="button" disabled><span>No matches</span></button>';
      sg.hidden = false;
      sg.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', async () => {
        try {
          await api(`/api/admin/members/${encodeURIComponent(b.dataset.add)}`, { method: 'PATCH', body: JSON.stringify({ leaderStatus: 'Board Member' }) });
          s.value = ''; sg.hidden = true; dirCache = null; load();
        } catch (err) { alert('Could not add: ' + (err.message || 'error')); }
      }));
    });
    document.addEventListener('click', (e) => { if (!e.target.closest('#bmSearch,#bmSuggest')) sg.hidden = true; });
    load();
  }

  // ── Content & approvals (posts) ──
  /* ── Ambassador tracker (Felicia, Jul 29 2026) ─────────────
     Who volunteered for what, running points, and the tier that follows from
     them. The office keeps this in Excel today; this replaces it. */
  async function initAmbassadors() {
    mountShell('ambassadors');
    const leaderRows = document.getElementById('leaderRows');
    const volRows = document.getElementById('volRows');
    if (!leaderRows) return;

    // Who's signed up for the next events (Felicia, Nov 7 2026).
    const volSheet = document.getElementById('volSheet');
    async function paintSheet() {
      if (!volSheet) return;
      try {
        const evs = (await api('/api/admin/volunteer-sheet')).events || [];
        volSheet.innerHTML = evs.length ? evs.map((ev) => `<div style="border:1px solid var(--line,#eee);border-radius:10px;padding:10px 14px;margin-top:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
            <span><strong>${esc(ev.title)}</strong> <span class="sub">${esc(ev.date)}${ev.time ? ' · ' + esc(ev.time) : ''}${ev.venue ? ' · ' + esc(ev.venue) : ''}</span></span>
            <span style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" class="btn btn--gold btn--sm" data-askamb="${esc(ev.id)}" data-asktitle="${esc(ev.title)}">📣 Ask Ambassadors to sign up</button>
              <a class="btn btn--ghost btn--sm" href="events.html?focus=${encodeURIComponent(ev.id)}&amp;jobs=1">✏️ Change jobs or how many</a>
            </span>
          </div>
          ${ev.lastAsked ? `<div class="sub" style="margin-top:4px">Last asked ${esc(new Date(ev.lastAsked.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}${ev.lastAsked.by ? ` by ${esc(ev.lastAsked.by)}` : ''} — ${ev.lastAsked.sent} emailed.</div>` : ''}
          <table class="admin-table" style="margin-top:6px">
            <thead><tr><th style="width:170px">Job</th><th>Who</th><th style="width:90px">Taken</th><th style="width:90px">Open</th></tr></thead>
            <tbody>${ev.jobs.map((j) => `<tr><td><strong>${esc(j.role)}</strong></td>
              <td>${j.people.length ? j.people.map((p) => `${esc(p.name)}${p.phone ? ` <span class="sub">${esc(p.phone)}</span>` : ''}${p.email ? ` <span class="sub">${esc(p.email)}</span>` : ''}`).join('<br>') : '<span class="sub">Nobody yet</span>'}</td>
              <td>${j.people.length} of ${j.needed}</td>
              <td>${j.open ? `<strong style="color:var(--gold,#b8893c)">${j.open}</strong>` : `<span style="color:var(--green,#1E5631)">✓ covered${j.extra ? ` (+${j.extra})` : ''}</span>`}</td></tr>`).join('')}</tbody>
          </table></div>`).join('')
          : '<p class="sub">No upcoming event has Ambassador jobs yet.</p>';
        // 📣 Ask Ambassadors to sign up (Diana, via Felicia, Nov 24 2026:
        // nobody had signed up for the Dec 2 breakfast — nothing told them).
        volSheet.querySelectorAll('[data-askamb]').forEach((b) => b.addEventListener('click', async () => {
          if (!confirm(`Email every Ambassador the open jobs at “${b.dataset.asktitle}”?\n\nAnyone already doing a job there is left out. Each gets their own email with a button to their dashboard.`)) return;
          b.disabled = true; b.textContent = 'Sending…';
          try {
            const res = await fetch(apiBase + `/api/admin/events/${encodeURIComponent(b.dataset.askamb)}/ask-ambassadors`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' });
            const r = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(r.error || 'Could not send — please try again.');
            alert(`✓ Emailed ${r.sent} Ambassador${r.sent === 1 ? '' : 's'}.${r.alreadySignedUp ? ` ${r.alreadySignedUp} already signed up, so not asked.` : ''}${r.noEmail && r.noEmail.length ? `\n\nNo email on file, so not asked: ${r.noEmail.join(', ')}. Add one under Members.` : ''}`);
            paintSheet();
          } catch (e) { alert(e.message || 'Could not send — please try again.'); b.disabled = false; b.textContent = '📣 Ask Ambassadors to sign up'; }
        }));
      } catch (e) { volSheet.innerHTML = '<p class="sub">Could not load the sign-ups.</p>'; }
    }

    /* ── Current ambassadors (Felicia, Aug 19 2026 call): the roster itself,
       board-manager style — photo, name, view profile, remove — plus
       add-from-directory. An ambassador is anyone whose primary designation
       is Ambassador OR who carries it as an extra designation (a board member
       can be both). Removing clears only the Ambassador designation; the
       member stays in the directory and keeps any other designation. ── */
    const ambRows = document.getElementById('ambRows');
    const ambCount = document.getElementById('ambCount');
    let ambAll = [];
    const isAmb = (m) => m.leaderStatus === 'Ambassador' || (Array.isArray(m.designations) && m.designations.includes('Ambassador'));
    function ambRow(m) {
      const face = m.pageImage || m.logo;
      const thumb = face
        ? `<img src="${esc(face)}" alt="" style="width:56px;height:56px;border-radius:50%;object-fit:cover;box-shadow:0 0 0 2px var(--gold,#C9A227);flex:none" onerror="this.style.visibility='hidden'">`
        : `<div style="width:56px;height:56px;border-radius:50%;background:var(--green-deep,#1E5631);color:var(--gold-bright,#e3c55f);display:flex;align-items:center;justify-content:center;font-weight:700;flex:none">${esc((m.contactName || m.name || '?')[0].toUpperCase())}</div>`;
      return `<div data-amb="${esc(m.id)}" style="display:flex;gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line,#eee);flex-wrap:wrap">
        ${thumb}
        <div style="flex:1;min-width:180px">
          <div class="name">${esc(m.contactName || m.name)}</div>
          <div class="sub">${esc(m.name)}${m.leaderStatus && m.leaderStatus !== 'Ambassador' ? ` · also ${esc(m.leaderStatus)}` : ''}${m.pageImage ? '' : ' · <span title="Using the company logo — upload a square headshot for a nicer card">no headshot yet</span>'}</div>
        </div>
        <a class="btn btn--ghost btn--sm" href="../members/profile.html?id=${encodeURIComponent(m.id)}" target="_blank">View profile ↗</a>
        <label class="btn btn--ghost btn--sm" style="cursor:pointer" title="Upload their photo — square, at least 400×400px">📷 Photo<input type="file" accept="image/*" hidden data-amb-photo></label>
        <button type="button" class="btn btn--ghost btn--sm" data-amb-off style="color:var(--red)" title="Take them off the Ambassadors page (they stay in the directory)">Remove</button>
      </div>`;
    }
    async function ambPatch(m, body) {
      await api(`/api/admin/members/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: JSON.stringify(body) });
    }
    function ambRender() {
      if (!ambRows) return;
      const list = ambAll.filter(isAmb);
      const lastName = (m) => { const p = String(m.contactName || m.name).trim().split(/\s+/); return p[p.length - 1]; };
      list.sort((a, b) => lastName(a).localeCompare(lastName(b)));
      if (ambCount) ambCount.textContent = `(${list.length})`;
      ambRows.innerHTML = list.length ? list.map(ambRow).join('')
        : '<p class="sub">Nobody carries the Ambassador designation yet — use the search above to add the first one.</p>';
      ambRows.querySelectorAll('[data-amb]').forEach((div) => {
        const m = ambAll.find((x) => x.id === div.dataset.amb);
        div.querySelector('[data-amb-off]')?.addEventListener('click', async () => {
          if (!confirm(`Take ${m.contactName || m.name} off the Ambassadors page?\n\nThey stay in the directory — only the Ambassador designation is cleared.`)) return;
          try {
            if (m.leaderStatus === 'Ambassador') await ambPatch(m, { leaderStatus: '' });
            if (Array.isArray(m.designations) && m.designations.includes('Ambassador')) {
              await ambPatch(m, { designations: m.designations.filter((d) => d !== 'Ambassador') });
            }
            await ambLoad();
          } catch (e) { alert('Could not remove: ' + (e.message || 'error')); }
        });
        div.querySelector('[data-amb-photo]')?.addEventListener('change', (e) => {
          const f = e.target.files[0]; if (!f) return;
          const r = new FileReader();
          r.onload = async () => {
            try {
              const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'headshot', dataUrl: r.result }) });
              await api(`/api/admin/members/${encodeURIComponent(m.id)}/profile`, { method: 'PATCH', body: JSON.stringify({ pageImage: up.url }) });
              await ambLoad();
            } catch (err) { alert('Photo upload failed (PNG/JPG, ≤2.5 MB).'); }
          };
          r.readAsDataURL(f);
        });
      });
    }
    async function ambLoad() {
      try { ambAll = (await api('/api/admin/members')).members || []; ambRender(); }
      catch (e) { showAuthError(e); }
    }
    const ambSearch = document.getElementById('ambSearch');
    const ambSuggest = document.getElementById('ambSuggest');
    ambSearch?.addEventListener('input', () => {
      const q = ambSearch.value.trim().toLowerCase();
      if (q.length < 2) { ambSuggest.hidden = true; return; }
      const list = ambAll.filter((m) => !isAmb(m) && [m.name, m.contactName, m.category].filter(Boolean).join(' ').toLowerCase().includes(q)).slice(0, 8);
      ambSuggest.innerHTML = list.length ? list.map((m) => `<button type="button" data-add="${esc(m.id)}"><b>${esc(m.contactName || m.name)}</b><span>${esc(m.name)}</span></button>`).join('') : '<button type="button" disabled><span>No matches</span></button>';
      ambSuggest.hidden = false;
      ambSuggest.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', async () => {
        const m = ambAll.find((x) => x.id === b.dataset.add); if (!m) return;
        try {
          // A member with another primary designation (say Board Member) keeps
          // it and gains Ambassador as an extra; otherwise it becomes primary.
          if (m.leaderStatus) await ambPatch(m, { designations: [...new Set([...(m.designations || []), 'Ambassador'])] });
          else await ambPatch(m, { leaderStatus: 'Ambassador' });
          ambSearch.value = ''; ambSuggest.hidden = true;
          await ambLoad();
        } catch (e) { alert('Could not add: ' + (e.message || 'error')); }
      }));
    });
    document.addEventListener('click', (e) => { if (!e.target.closest('#ambSearch,#ambSuggest')) ambSuggest && (ambSuggest.hidden = true); });
    ambLoad();
    const volMsg = document.getElementById('volMsg');
    const say = (el, t, bad) => { if (!el) return; el.hidden = !t; el.textContent = t || ''; el.style.color = bad ? 'var(--red,#b00020)' : 'var(--green,#2b6b3f)'; };
    // 'logged' is an ambassador's own entry for something that did not happen at
    // an event (a post, a review, a Buddy check-in, a referral). It arrives worth
    // 0 points on purpose — what it is worth is the office's call, set right here.
    const STATUS = [['signed-up', 'Signed up'], ['confirmed', 'Confirmed'], ['logged', 'Logged by them'], ['no-show', 'No-show']];
    let data = { volunteers: [], leaderboard: [], tiers: [], roleSuggestions: [] };
    let events = [];

    const paintLeader = () => {
      leaderRows.innerHTML = data.leaderboard.length ? data.leaderboard.map((p, i) => `<tr>
        <td>${i < 3 ? ['🥇', '🥈', '🥉'][i] + ' ' : ''}<strong>${esc(p.name)}</strong>${p.email ? `<div class="sub">${esc(p.email)}</div>` : ''}</td>
        <td><span class="badge badge--gold">${esc(p.tier)}</span></td>
        <td><strong>${esc(p.points)}</strong></td>
        <td>${esc(p.shifts)}</td>
        <td>${esc(p.lastDate || '—')}</td>
      </tr>`).join('') : '<tr><td colspan="5" class="sub">No volunteer shifts recorded yet.</td></tr>';
    };

    const paintShifts = () => {
      const evFilter = document.getElementById('volEventFilter').value;
      const q = (document.getElementById('volSearch').value || '').toLowerCase();
      const rows = data.volunteers
        .filter((v) => (evFilter === '__logged__') ? !v.eventId : (!evFilter || v.eventId === evFilter))
        .filter((v) => !q || [v.name, v.role, v.eventTitle, v.email].filter(Boolean).join(' ').toLowerCase().includes(q));
      volRows.innerHTML = rows.length ? rows.map((v) => `<tr data-vol="${esc(v.id)}">
        <td style="white-space:nowrap">${esc(v.eventDate || '—')}</td>
        <td>${esc(v.eventTitle || '—')}</td>
        <td><strong>${esc(v.name)}</strong>${v.email ? `<div class="sub">${esc(v.email)}</div>` : ''}</td>
        <td>${esc(v.role || '—')}${v.note ? `<div class="sub">${esc(v.note)}</div>` : ''}</td>
        <td><input data-vpoints type="number" min="0" max="100" value="${esc(v.points || 0)}" style="width:70px"></td>
        <td><select data-vstatus class="admin-select" style="min-width:120px">
          ${STATUS.map(([val, lbl]) => `<option value="${val}" ${v.status === val ? 'selected' : ''}>${lbl}</option>`).join('')}
        </select></td>
        <td><button type="button" data-vdel class="btn btn--ghost btn--sm" style="color:var(--red,#b00020)">×</button></td>
      </tr>`).join('') : '<tr><td colspan="7" class="sub">Nothing matches.</td></tr>';

      volRows.querySelectorAll('[data-vol]').forEach((tr) => {
        const id = tr.dataset.vol;
        const patch = async (body) => {
          try { await api('/api/admin/volunteers/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(body) }); say(volMsg, 'Saved ✓'); await load(); }
          catch (e) { say(volMsg, 'Could not save that change.', true); }
        };
        tr.querySelector('[data-vstatus]')?.addEventListener('change', (e) => patch({ status: e.target.value }));
        tr.querySelector('[data-vpoints]')?.addEventListener('change', (e) => patch({ points: e.target.value }));
        tr.querySelector('[data-vdel]')?.addEventListener('click', async () => {
          const v = data.volunteers.find((x) => x.id === id) || {};
          if (!confirm(`Remove ${v.name}'s "${v.role}" shift?\n\nTheir points for it come off the leaderboard.`)) return;
          try { await api('/api/admin/volunteers/' + encodeURIComponent(id), { method: 'DELETE' }); say(volMsg, 'Removed ✓'); await load(); }
          catch (e) { say(volMsg, 'Could not remove that shift.', true); }
        });
      });
    };

    // ── Tiers ──
    let tiers = [];
    const tierRows = document.getElementById('tierRows');
    const tierMsg = document.getElementById('tierMsg');
    const paintTiers = () => {
      if (!tierRows) return;
      tierRows.innerHTML = tiers.map((t, i) => `<div style="display:grid;grid-template-columns:1.6fr 130px 34px;gap:8px;margin-bottom:8px;align-items:center">
        <input data-tier="${i}" data-f="name" value="${esc(t.name || '')}" placeholder="Gold Ambassador" />
        <input data-tier="${i}" data-f="min" type="number" min="0" value="${esc(t.min || 0)}" title="Points needed to reach this tier" />
        <button type="button" data-tierrm="${i}" class="btn btn--ghost btn--sm" style="color:var(--red,#b00020)">×</button>
      </div>`).join('') || '<p class="sub">No tiers yet.</p>';
      tierRows.querySelectorAll('[data-tier]').forEach((el) => el.addEventListener('input', () => {
        const t = tiers[+el.dataset.tier];
        t[el.dataset.f] = el.dataset.f === 'min' ? Number(el.value) || 0 : el.value;
      }));
      tierRows.querySelectorAll('[data-tierrm]').forEach((b) => b.addEventListener('click', () => { tiers.splice(+b.dataset.tierrm, 1); paintTiers(); }));
    };
    // The points switch (Felicia, Jul 30 2026 — they have no scoring scheme yet).
    // With it off, the tier rows are irrelevant, so grey them out rather than
    // leaving the office editing thresholds nobody will ever see.
    const ptsOn = document.getElementById('tierPointsOn');
    const ptsBlock = document.getElementById('tierPointsBlock');
    const syncPtsBlock = () => {
      if (!ptsBlock || !ptsOn) return;
      ptsBlock.style.opacity = ptsOn.checked ? '' : '.45';
      ptsBlock.style.pointerEvents = ptsOn.checked ? '' : 'none';
    };
    ptsOn?.addEventListener('change', syncPtsBlock);
    document.getElementById('tierAdd')?.addEventListener('click', () => { tiers.push({ name: '', min: 0 }); paintTiers(); });
    document.getElementById('tierSave')?.addEventListener('click', async () => {
      try {
        const r = await api('/api/admin/volunteer-tiers', { method: 'POST', body: JSON.stringify({
          tiers: tiers.filter((t) => (t.name || '').trim()),
          pointsOn: !!(ptsOn && ptsOn.checked),
        }) });
        tiers = r.tiers || tiers; paintTiers();
        if (ptsOn) { ptsOn.checked = !!r.pointsOn; syncPtsBlock(); }
        say(tierMsg, r.pointsOn
          ? 'Saved ✓ — ambassadors now see their points and tier.'
          : 'Saved ✓ — points are off, so ambassadors see a plain sign-up sheet.');
        await load();
      } catch (e) { say(tierMsg, 'Could not save the tiers.', true); }
    });

    // ── Add by hand ──
    const vaMsg = document.getElementById('vaMsg');
    document.getElementById('vaAdd')?.addEventListener('click', async () => {
      const body = {
        eventId: document.getElementById('vaEvent').value,
        role: document.getElementById('vaRole').value.trim(),
        name: document.getElementById('vaName').value.trim(),
        email: document.getElementById('vaEmail').value.trim(),
        points: document.getElementById('vaPoints').value,
        status: document.getElementById('vaStatus').value,
        note: document.getElementById('vaNote').value.trim(),
      };
      if (!body.name) return say(vaMsg, 'Whose name should go on the shift?', true);
      const r = await apiRaw('/api/admin/volunteers', { method: 'POST', body: JSON.stringify(body) });
      if (!r.ok) return say(vaMsg, r.body.error || 'Could not add that volunteer.', true);
      say(vaMsg, `${body.name} added ✓`);
      ['vaName', 'vaEmail', 'vaPoints', 'vaNote'].forEach((id) => { document.getElementById(id).value = ''; });
      await load();
    });

    document.getElementById('volEventFilter').addEventListener('change', paintShifts);
    document.getElementById('volSearch').addEventListener('input', paintShifts);

    async function load() {
      try { data = await api('/api/admin/volunteers'); }
      catch (e) { showAuthError(e); return; }
      tiers = (data.tiers || []).slice();
      // Reflect the saved points switch, so reopening the page shows the truth.
      try {
        const t = await api('/api/admin/volunteer-tiers');
        if (ptsOn) { ptsOn.checked = !!t.pointsOn; syncPtsBlock(); }
      } catch (e) { /* leave the checkbox as-is */ }
      // Event pickers: anything with volunteer roles, plus anything already used.
      try { events = (await api('/api/admin/events')).events || []; } catch (e) { events = []; }
      const withRoles = events.filter((e) => Array.isArray(e.volunteerRoles) && e.volunteerRoles.length);
      const used = [...new Set(data.volunteers.map((v) => v.eventId).filter(Boolean))];
      const opts = [...withRoles, ...events.filter((e) => used.includes(e.id) && !withRoles.some((w) => w.id === e.id))]
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
      const optHtml = opts.map((e) => `<option value="${esc(e.id)}">${esc(e.date || '—')} · ${esc(e.title || e.id)}</option>`).join('');
      const f = document.getElementById('volEventFilter');
      const keep = f.value;
      // Self-logged contributions have no event, so they need their own row in
      // this filter or there is no way to see just those.
      const anyLogged = data.volunteers.some((v) => !v.eventId);
      f.innerHTML = '<option value="">All events &amp; contributions</option>'
        + (anyLogged ? '<option value="__logged__">Logged by ambassadors (not an event)</option>' : '')
        + optHtml;
      f.value = keep;
      document.getElementById('vaEvent').innerHTML = '<option value="">— pick an event —</option>' + optHtml;
      // Role suggestions in the datalist: the roles on the chosen event, plus defaults.
      const roleNames = [...new Set([
        ...opts.flatMap((e) => (e.volunteerRoles || []).map((r) => r.role)),
        ...(data.roleSuggestions || []).map((r) => r.role),
      ])].filter(Boolean);
      document.getElementById('vaRoleIdeas').innerHTML = roleNames.map((r) => `<option value="${esc(r)}"></option>`).join('');
      paintLeader(); paintShifts(); paintTiers(); paintSheet();
    }
    await load();
  }

  /* Donation projects editor — the restored "choose a donation project" list
     from the legacy Community Benefit Foundation page (Felicia, Jul 29 2026). */
  function initDonationProjects() {
    const rows = document.getElementById('dpRows');
    if (!rows) return;
    const msg = document.getElementById('dpMsg');
    const say = (t, bad) => { msg.hidden = !t; msg.textContent = t || ''; msg.style.color = bad ? 'var(--red,#b00020)' : 'var(--green,#2b6b3f)'; };
    let projects = [];
    const draw = () => {
      rows.innerHTML = projects.map((p, i) => `<div style="display:grid;grid-template-columns:1.2fr 2fr auto auto 34px;gap:8px;margin-bottom:8px;align-items:center">
        <input data-dp="${i}" data-f="key" value="${esc(p.key || '')}" placeholder="Earth Day & Tree Planting" title="Shown as the project name and printed on the receipt" />
        <input data-dp="${i}" data-f="blurb" value="${esc(p.blurb || '')}" placeholder="One line on what the gift pays for" />
        <label style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap" title="Show this on the Community Benefit Foundation page">
          <input type="checkbox" data-dp="${i}" data-f="cbf" ${p.cbf ? 'checked' : ''}> CBF</label>
        <label style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap" title="Untick to retire it from both public pages">
          <input type="checkbox" data-dp="${i}" data-f="active" ${p.active !== false ? 'checked' : ''}> Show</label>
        <button type="button" data-dprm="${i}" class="btn btn--ghost btn--sm" style="color:var(--red,#b00020)">×</button>
      </div>`).join('') || '<p class="sub">No projects yet — click “Add a project”.</p>';
      rows.querySelectorAll('[data-dp]').forEach((el) => el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => {
        const p = projects[+el.dataset.dp];
        p[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value;
      }));
      rows.querySelectorAll('[data-dprm]').forEach((b) => b.addEventListener('click', () => { projects.splice(+b.dataset.dprm, 1); draw(); }));
    };
    document.getElementById('dpAdd')?.addEventListener('click', () => { projects.push({ key: '', blurb: '', cbf: true, active: true }); draw(); });
    document.getElementById('dpSave')?.addEventListener('click', async () => {
      const clean = projects.filter((p) => (p.key || '').trim());
      try {
        const r = await api('/api/admin/donation-projects', { method: 'POST', body: JSON.stringify({ projects: clean }) });
        projects = r.projects || clean; draw();
        const live = projects.filter((p) => p.active !== false).length;
        say(`Saved ✓ — ${live} project${live === 1 ? '' : 's'} showing to donors.`);
      } catch (e) { say('Could not save the projects.', true); }
    });
    api('/api/admin/donation-projects').then((r) => { projects = r.projects || []; draw(); }).catch(() => { projects = []; draw(); });
  }

  /* The welcome letter every new member receives (Felicia, Sep 8 2026).
     Editing it here changes what the NEXT welcome email says; sending still
     happens per member under Members, and still shows the letter first. */
  async function initWelcomeLetter() {
    const subj = document.getElementById('wlSubject');
    const body = document.getElementById('wlBody');
    if (!subj || !body) return;
    const msg = document.getElementById('wlMsg');
    const flash = document.getElementById('wlFlash');
    const state = document.getElementById('wlState');
    const say = (t, bad) => { if (!msg) return; msg.textContent = t || ''; msg.style.color = bad ? 'var(--red,#b00020)' : 'var(--green,#2b6b3f)'; };
    const paint = (d) => {
      subj.value = d.subject || '';
      body.value = d.body || '';
      if (state) state.textContent = d.isDefault
        ? 'This is the original letter, unchanged. Edit it and it becomes yours.'
        : 'You have edited this letter. “Put the original back” restores the one the site shipped with.';
      const fl = document.getElementById('wlFields');
      if (fl) fl.innerHTML = (d.fields || []).map((f) => `<li><code>${esc(f.tag)}</code> — ${esc(f.what)}</li>`).join('');
    };
    try { paint(await api('/api/admin/welcome-letter')); }
    catch (e) { say('Could not load the welcome letter.', true); return; }

    document.getElementById('wlSave')?.addEventListener('click', async () => {
      say('');
      const r = await apiRaw('/api/admin/welcome-letter', {
        method: 'POST', body: JSON.stringify({ subject: subj.value, body: body.value }),
      });
      // The {{link}} guard comes back as a plain sentence — show it, do not
      // swallow it, because it is the one mistake that breaks the letter.
      if (!r.ok) return say((r.body && r.body.error) || 'Could not save.', true);
      paint(r.body);
      if (flash) { flash.classList.add('is-on'); setTimeout(() => flash.classList.remove('is-on'), 1600); }
      say('Saved — the next welcome email uses this.');
    });

    document.getElementById('wlReset')?.addEventListener('click', async () => {
      if (!confirm('Put the original welcome letter back? Your edits are replaced.')) return;
      try { paint(await api('/api/admin/welcome-letter', { method: 'POST', body: JSON.stringify({ reset: true }) })); say('The original letter is back.'); }
      catch (e) { say('Could not reset.', true); }
    });

    // Fill it in against a real member so they see the finished thing.
    document.getElementById('wlPreview')?.addEventListener('click', async () => {
      say('');
      let m = null;
      try { m = ((await api('/api/admin/members')).members || []).find((x) => x.email); }
      catch (e) {}
      if (!m) return say('No member with an email on file to preview against.', true);
      try {
        const p = await api(`/api/admin/members/${encodeURIComponent(m.id)}/send-welcome`, { method: 'POST', body: JSON.stringify({ preview: true }) });
        const ov = document.createElement('div');
        ov.style.cssText = 'position:fixed;inset:0;background:rgba(14,42,22,.55);display:flex;align-items:flex-start;justify-content:center;padding:6vh 16px;z-index:9999;overflow-y:auto';
        ov.innerHTML = `<div role="dialog" aria-modal="true" style="max-width:640px;width:100%;background:#fff;border-radius:12px;padding:22px 26px">
            <h3 style="margin:0 0 4px">This is how it will read</h3>
            <p class="sub" style="margin:0 0 12px">Filled in for <strong>${esc(m.name || '')}</strong> as an example · Subject: ${esc(p.subject)}</p>
            <pre style="white-space:pre-wrap;font:inherit;background:var(--cream,#faf6ea);border:1px solid var(--line,#e4dcc8);border-radius:10px;padding:14px 16px;max-height:52vh;overflow:auto">${esc(p.text)}</pre>
            <div class="btn-row" style="margin-top:14px"><button class="btn btn--ghost btn--sm" data-x>Close</button></div>
          </div>`;
        ov.addEventListener('click', (ev) => { if (ev.target === ov || ev.target.closest('[data-x]')) ov.remove(); });
        document.body.appendChild(ov);
      } catch (e) { say('Could not build a preview.', true); }
    });
  }

  async function initContent() {
    mountShell('content');
    initDonationProjects();
    initWelcomeLetter();
    const TYPES = ['news', 'announcement', 'discount', 'member_post', 'event'];
    const form = document.getElementById('postForm');
    const msg = document.getElementById('postMsg');
    const postById = {};

    // 📰 Newsletters — upload a PDF here and it lists on the public Valley
    // Biz Connect page instantly (per the office, Jul 2026: "Where do we
    // upload the newsletters in admin?").

    // ── Biz Buzz page (Community → Biz Buzz), Oct 2026 ──────────
    const bbForm = document.getElementById('bbForm');
    async function loadBizBuzzPanel() {
      if (!bbForm) return;
      try {
        const { page } = await api('/api/admin/bizbuzz-page');
        bbForm.takeDown.checked = !!page.hidden;
        bbForm.tagline.value = page.tagline || '';
        bbForm.showStories.checked = page.showStories !== false;
        bbForm.storyMonths.value = String(page.storyMonths || 0);
        bbForm.showPodcast.checked = page.showPodcast !== false;
        bbForm.podcastBlurb.value = page.podcastBlurb || '';
        bbForm.showNewsletter.checked = page.showNewsletter !== false;
        bbForm.newsletterBlurb.value = page.newsletterBlurb || '';
      } catch (e) { document.getElementById('bbMsg').textContent = 'Could not load the page settings.'; }
      loadBizBuzzStories();
    }
    async function loadBizBuzzStories() {
      const rows = document.getElementById('bbRows'); if (!rows) return;
      try {
        const { posts } = await api('/api/admin/posts');
        posts.forEach((p) => { postById[p.id] = p; });
        const stories = posts.filter((p) => p.type === 'news' && p.status !== 'pending' && p.status !== 'rejected')
          .sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')));
        document.getElementById('bbCount').textContent = stories.length ? `(${stories.length} on the page)` : '';
        rows.innerHTML = stories.length ? stories.map((p) => `<tr data-id="${esc(p.id)}">
            <td><button type="button" data-bbedit title="Change this story" style="background:none;border:none;padding:0;font:inherit;font-weight:600;color:var(--green-deep);cursor:pointer;text-align:left">${esc(p.title)}</button></td>
            <td class="sub" style="white-space:nowrap">${p.created ? esc(new Date(p.created).toLocaleDateString()) : ''}</td>
            <td style="white-space:nowrap"><button type="button" class="btn btn--ghost btn--sm" data-bbdel>Delete</button></td>
          </tr>`).join('') : '<tr><td colspan="3" class="sub">No stories yet. Use “+ Add a story”.</td></tr>';
        rows.querySelectorAll('tr[data-id]').forEach((tr) => {
          const id = tr.getAttribute('data-id');
          tr.querySelector('[data-bbedit]').addEventListener('click', () => openPostEditor(postById[id]));
          tr.querySelector('[data-bbdel]').addEventListener('click', async () => {
            if (!confirm(`Take “${postById[id].title}” off the Biz Buzz page? This deletes the story.`)) return;
            await api('/api/admin/posts/' + encodeURIComponent(id), { method: 'DELETE' });
            loadBizBuzzStories(); load();
          });
        });
      } catch (e) { rows.innerHTML = '<tr><td colspan="3" class="sub">Could not load the stories.</td></tr>'; }
    }
    bbForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const m = document.getElementById('bbMsg');
      const btn = bbForm.querySelector('[type="submit"]'); btn.disabled = true; m.textContent = 'Saving…';
      try {
        const { page } = await api('/api/admin/bizbuzz-page', { method: 'POST', body: JSON.stringify({
          hidden: bbForm.takeDown.checked, tagline: bbForm.tagline.value,
          showStories: bbForm.showStories.checked, storyMonths: Number(bbForm.storyMonths.value),
          showPodcast: bbForm.showPodcast.checked, podcastBlurb: bbForm.podcastBlurb.value,
          showNewsletter: bbForm.showNewsletter.checked, newsletterBlurb: bbForm.newsletterBlurb.value,
        }) });
        m.textContent = page.hidden
          ? '✓ Saved. The Biz Buzz page is down; its address now opens the podcast page.'
          : '✓ Saved. The Biz Buzz page shows your changes now.';
      } catch (err) { m.textContent = '✗ Could not save. Try again.'; }
      btn.disabled = false;
    });
    document.getElementById('bbAdd')?.addEventListener('click', () => {
      form.querySelector('[name="type"]').value = 'news';
      form.scrollIntoView({ behavior: 'smooth', block: 'start' });
      form.querySelector('[name="title"]')?.focus();
    });
    loadBizBuzzPanel();
    const nlRows = document.getElementById('nlRows');
    async function loadNewsletters() {
      if (!nlRows) return;
      try {
        const { posts } = await api('/api/admin/posts?type=newsletter');
        nlRows.innerHTML = posts.length ? posts.map((p) => `
          <tr data-id="${esc(p.id)}">
            <td><a class="name" href="${esc(p.linkUrl)}" target="_blank" rel="noopener">${esc(p.title)} ↗</a></td>
            <td class="sub">${esc(String(p.created || '').slice(0, 10))}</td>
            <td style="white-space:nowrap"><button class="btn btn--ghost btn--sm" data-nl-rename>✏️ Rename</button> <button class="btn btn--ghost btn--sm" data-nl-del>Remove</button></td>
          </tr>`).join('') : '<tr><td colspan="3" class="sub">No newsletters uploaded yet — pick a title and upload the PDF above.</td></tr>';
        /* Rename in place (Felicia, Dec 16 2026: "How do we edit a title of a
           newsletter we have added?"). It changes the title only: the general
           editor under Published content also shows the PDF's link, and a slip
           there breaks the issue on the public page. */
        nlRows.querySelectorAll('[data-nl-rename]').forEach((b) => b.addEventListener('click', (e) => {
          const tr = e.target.closest('tr');
          const p = posts.find((x) => x.id === tr.dataset.id);
          if (!p || tr.querySelector('[data-nl-title]')) return;
          const cell = tr.cells[0];
          cell.innerHTML = `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <input data-nl-title maxlength="120" value="${esc(p.title)}" style="flex:1;min-width:220px" />
              <button class="btn btn--forest btn--sm" data-nl-save>Save</button>
              <button class="btn btn--ghost btn--sm" data-nl-cancel>Cancel</button></div>
            <p class="sub" data-nl-note style="margin:4px 0 0" hidden></p>`;
          const input = cell.querySelector('[data-nl-title]');
          const note = cell.querySelector('[data-nl-note]');
          const save = async () => {
            const title = input.value.trim();
            if (!title) { note.hidden = false; note.textContent = 'Give the issue a title.'; return; }
            try {
              await api('/api/admin/posts/' + encodeURIComponent(p.id), { method: 'PATCH', body: JSON.stringify({ title }) });
              loadNewsletters();
              if (typeof load === 'function') load();
            } catch (err) { note.hidden = false; note.textContent = 'Could not save the new title. Try again.'; }
          };
          cell.querySelector('[data-nl-save]').addEventListener('click', save);
          cell.querySelector('[data-nl-cancel]').addEventListener('click', () => loadNewsletters());
          input.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); save(); }
            if (ev.key === 'Escape') loadNewsletters();
          });
          input.focus(); input.select();
        }));
        nlRows.querySelectorAll('[data-nl-del]').forEach((b) => b.addEventListener('click', async (e) => {
          const tr = e.target.closest('tr');
          if (!confirm('Remove this newsletter from the public page? (The PDF file itself is kept.)')) return;
          await api('/api/admin/posts/' + encodeURIComponent(tr.dataset.id), { method: 'DELETE' });
          loadNewsletters();
        }));
      } catch (e) { nlRows.innerHTML = '<tr><td colspan="3" class="sub">Could not load newsletters.</td></tr>'; }
    }
    // Paste-a-link import (Aug 2026): the office's Canva exports run 40-50MB —
    // far past any upload cap — so they paste the Drive/Dropbox share link and
    // the server downloads, shrinks, and publishes it. Long job → poll status.
    // Newsletter calls show the server's own message ("That link opens the
    // newsletter in Canva…") instead of a bare status code.
    async function nlApi(pathname, opts = {}) {
      const res = await fetch(apiBase + pathname, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opts });
      if (res.status === 401 || res.status === 403) { location.href = '../auth/staff-login.html'; throw new Error('auth required'); }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { const e = new Error(body.error || `Something went wrong (${res.status}). Try again.`); e.body = body; throw e; }
      return body;
    }
    // Both ways in end in the same server job: shrink, cover, publish. Poll it.
    async function pollNewsletterJob(jobId, out) {
      let misses = 0;
      for (;;) {
        await new Promise((r) => setTimeout(r, 2500));
        let j;
        try { j = await nlApi('/api/admin/newsletters/import/' + encodeURIComponent(jobId)); misses = 0; }
        catch (err) {
          // The job lives in the server's memory; a restart mid-import loses it.
          if (err.body && err.body.error === 'unknown job') throw new Error('The website restarted while this was processing. Please try again.');
          // A big PDF keeps the server busy for a while, and a check can drop.
          // Keep asking; only give up after a minute of silence.
          if (++misses >= 24) throw new Error('Lost touch with the website. Refresh the page — if the issue is not listed, try again.');
          continue;
        }
        if (j.status === 'done') {
          out.textContent = `✓ Published — ${j.result.pages} pages, shrunk ${j.result.originalMB}MB → ${j.result.finalMB}MB. It is live on the Valley Biz Connect page.`;
          document.getElementById('nlTitle').value = ''; document.getElementById('nlUrl').value = '';
          loadNewsletters();
          return;
        }
        if (j.status === 'error') throw new Error(j.error);
        out.textContent = j.step + '…';
      }
    }
    // Paste-a-link import (Aug 2026): the office's Canva exports run 40-200MB —
    // far past any upload cap — so they paste the Drive/Dropbox share link and
    // the server downloads, shrinks, and publishes it. Long job → poll status.
    document.getElementById('nlImport')?.addEventListener('click', async () => {
      const title = (document.getElementById('nlTitle').value || '').trim();
      const url = (document.getElementById('nlUrl').value || '').trim();
      const out = document.getElementById('nlMsg');
      const btn = document.getElementById('nlImport');
      if (!title) { out.textContent = 'Give the issue a title first (e.g. "Valley Biz Connect — October 2026").'; return; }
      if (!url) { out.textContent = 'Paste the newsletter link first.'; return; }
      btn.disabled = true;
      out.textContent = 'Starting…';
      try {
        const { jobId } = await nlApi('/api/admin/newsletters/import', { method: 'POST', body: JSON.stringify({ title, url }) });
        await pollNewsletterJob(jobId, out);
      } catch (err) { out.textContent = '✗ ' + (err.message || 'Import failed.'); }
      btn.disabled = false;
    });
    // Direct upload, any size up to 400MB (200MB until Dec 16 2026; Oct 13 2026). Felicia's October
    // issue was a 194MB Canva export and the old one-shot upload stopped at
    // ~6MB. The file now goes up in 8MB pieces and through the same shrink job.
    document.getElementById('nlFile')?.addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const title = (document.getElementById('nlTitle').value || '').trim() || f.name.replace(/\.pdf$/i, '');
      const out = document.getElementById('nlMsg');
      const btn = document.getElementById('nlImport');
      if (btn) btn.disabled = true;
      out.textContent = 'Uploading… 0%';
      try {
        const { uploadId, chunkSize } = await nlApi('/api/admin/newsletters/upload', { method: 'POST', body: JSON.stringify({ title, size: f.size }) });
        for (let off = 0; off < f.size; off += chunkSize) {
          const piece = f.slice(off, off + chunkSize);
          const send = () => nlApi(`/api/admin/newsletters/upload/${encodeURIComponent(uploadId)}?offset=${off}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: piece,
          });
          try { await send(); }
          catch (err) {
            // One retry for a dropped connection; a real refusal (not a PDF,
            // expired upload) has a message and stops here.
            if (err.body && err.body.error) throw err;
            await new Promise((r) => setTimeout(r, 1500));
            await send();
          }
          out.textContent = `Uploading… ${Math.round(Math.min(f.size, off + chunkSize) / f.size * 100)}%`;
        }
        const { jobId } = await nlApi(`/api/admin/newsletters/upload/${encodeURIComponent(uploadId)}/finish`, { method: 'POST', body: '{}' });
        out.textContent = 'Reading the PDF…';
        await pollNewsletterJob(jobId, out);
      } catch (err) { out.textContent = '✗ ' + (err.message || 'Upload failed.'); }
      if (btn) btn.disabled = false;
      e.target.value = '';
    });
    loadNewsletters();

    // Click a content title to open it for review/edit.
    function openPostEditor(p) {
      if (!p) return;
      const ov = document.createElement('div');
      ov.style.cssText = 'position:fixed;inset:0;background:rgba(14,42,22,.5);z-index:600;display:flex;align-items:flex-start;justify-content:center;padding:5vh 16px;overflow-y:auto';
      ov.innerHTML = `
        <form class="panel" style="max-width:620px;width:100%;padding:var(--s-6);margin:0" role="dialog" aria-modal="true">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--s-4)">
            <h3 style="margin:0">Edit content <span class="sub">(${esc(p.type)})</span></h3>
            <button type="button" data-x style="background:none;border:none;font-size:1.5rem;cursor:pointer;color:var(--muted)">×</button>
          </div>
          ${p.imageUrl ? `<img src="${esc(p.imageUrl)}" alt="" style="max-width:100%;max-height:200px;border-radius:8px;margin-bottom:12px">` : ''}
          <div class="field"><label>Title</label><input name="title" value="${esc(p.title || '')}" /></div>
          <div class="field"><label>Body</label><textarea name="body" rows="5">${esc(p.body || '')}</textarea></div>
          <div class="field"><label>Link (optional)</label><input name="linkUrl" type="url" value="${esc(p.linkUrl || '')}" placeholder="https://" /></div>
          <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" name="featuredHome" ${p.featuredHome ? 'checked' : ''}> Feature on the home page</label>
          <p data-msg class="sub" style="margin:8px 0 0" hidden></p>
          <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:var(--s-4)">
            <button type="button" data-x class="btn btn--ghost btn--sm">Cancel</button>
            <button type="submit" class="btn btn--forest btn--sm">Save</button>
          </div>
        </form>`;
      const close = () => ov.remove();
      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x]')) close(); });
      ov.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const btn = e.target.querySelector('[type="submit"]'); btn.disabled = true; btn.textContent = 'Saving…';
        try {
          await api('/api/admin/posts/' + encodeURIComponent(p.id), { method: 'PATCH', body: JSON.stringify({ title: fd.get('title'), body: fd.get('body'), linkUrl: fd.get('linkUrl'), featuredHome: fd.get('featuredHome') === 'on' }) });
          close(); load();
        } catch (err) { const m = ov.querySelector('[data-msg]'); m.hidden = false; m.textContent = 'Save failed — try again.'; btn.disabled = false; btn.textContent = 'Save'; }
      });
      document.body.appendChild(ov);
      ov.querySelector('input[name="title"]').focus();
    }

    async function load() {
      try {
        const { posts } = await api('/api/admin/posts');
        posts.forEach((p) => { postById[p.id] = p; });
        const pending = posts.filter((p) => p.status === 'pending');
        const live = posts.filter((p) => p.status !== 'pending');
        document.getElementById('pendingWrap').innerHTML = pending.length
          ? pending.map((p) => rowFor(p, true)).join('')
          : '<tr><td colspan="4" class="sub">Nothing waiting for review. 🎉</td></tr>';
        document.getElementById('liveWrap').innerHTML = live.length
          ? live.map((p) => rowFor(p, false)).join('')
          : '<tr><td colspan="4" class="sub">No published content yet.</td></tr>';
        bind();
      } catch (e) { showAuthError(e); }
    }
    function rowFor(p, isPending) {
      const id = esc(p.id);
      return `<tr data-id="${id}">
        <td><button type="button" class="name" data-editpost title="Open / edit" style="background:none;border:none;padding:0;font:inherit;font-weight:600;color:var(--green-deep);cursor:pointer;text-align:left">${esc(p.title)}</button><div class="sub">${esc(p.authorName || '')}</div></td>
        <td>${esc(p.type)}</td>
        <td>${statusPill(p.status)}${p.featuredHome ? ' <span class="pill pill--approved">home</span>' : ''}</td>
        <td>
          ${isPending ? `<button class="btn btn--forest btn--sm" data-approve>Approve</button> <button class="btn btn--ghost btn--sm" data-reject>Reject</button>`
            : `<button class="btn btn--ghost btn--sm" data-feature>${p.featuredHome ? 'Unfeature' : 'Feature'}</button> <button class="btn btn--ghost btn--sm" data-del>Delete</button>`}
        </td></tr>`;
    }
    function bind() {
      document.querySelectorAll('#pendingWrap tr[data-id], #liveWrap tr[data-id]').forEach((tr) => {
        const id = tr.dataset.id;
        const patch = async (body) => { await api('/api/admin/posts/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(body) }); load(); };
        tr.querySelector('[data-approve]')?.addEventListener('click', () => patch({ status: 'approved' }));
        tr.querySelector('[data-reject]')?.addEventListener('click', () => patch({ status: 'rejected' }));
        tr.querySelector('[data-feature]')?.addEventListener('click', () => patch({ featuredHome: !tr.querySelector('.pill--approved') }));
        tr.querySelector('[data-del]')?.addEventListener('click', async () => { await api('/api/admin/posts/' + encodeURIComponent(id), { method: 'DELETE' }); load(); });
        tr.querySelector('[data-editpost]')?.addEventListener('click', () => openPostEditor(postById[id]));
      });
    }
    // image upload (event photos for slider, or any post image)
    let imageUrl = '';
    const imgInput = document.getElementById('postImage');
    if (imgInput) imgInput.addEventListener('change', (e) => {
      const f = e.target.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = async () => {
        try {
          const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl: r.result }) });
          imageUrl = up.url;
          document.getElementById('postImgPrev').innerHTML = `<img src="${imageUrl}" style="max-width:220px;border-radius:8px">`;
        } catch (err) { msg.hidden = false; msg.textContent = 'Image upload failed.'; }
      };
      r.readAsDataURL(f);
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      if (fd.get('type') === 'slide' && !imageUrl) { msg.hidden = false; msg.textContent = 'A slider photo needs an image.'; return; }
      const body = { type: fd.get('type'), title: fd.get('title'), body: fd.get('body'), linkUrl: fd.get('linkUrl'), imageUrl, featuredHome: fd.get('featuredHome') === 'on' };
      const btn = form.querySelector('button[type="submit"]'); btn.disabled = true;
      try { await api('/api/admin/posts', { method: 'POST', body: JSON.stringify(body) }); form.reset(); document.getElementById('postImgPrev').innerHTML = ''; imageUrl = ''; msg.hidden = false; msg.textContent = 'Published.'; load(); }
      catch (err) { msg.hidden = false; msg.textContent = 'Could not publish (title required).'; }
      finally { btn.disabled = false; }
    });
    load();

    // ── Site pages: hide outdated migrated pages / restore them ──
    const pageRows = document.getElementById('pageRows');
    if (pageRows) {
      let allPages = [];
      const renderPages = (q = '') => {
        const list = !q ? allPages : allPages.filter((p) =>
          (p.title + ' ' + p.slug + ' ' + (p.group || '')).toLowerCase().includes(q.toLowerCase()));
        pageRows.innerHTML = list.length ? list.map((p) => `
          <tr data-slug="${esc(p.slug)}">
            <td><span class="name" ${p.hidden ? 'style="opacity:.55;text-decoration:line-through"' : ''}>${esc(p.title)}</span>
              <div class="sub"><a href="../p/${encodeURIComponent(p.slug)}" target="_blank" rel="noopener">/p/${esc(p.slug)}</a></div></td>
            <td>${esc(p.group || '—')}</td>
            <td>${p.hidden ? '<span class="pill pill--suspended">hidden</span>' : '<span class="pill pill--approved">live</span>'}</td>
            <td>${p.hidden
              ? '<button class="btn btn--forest btn--sm" data-pg-restore>Restore</button>'
              : '<button class="btn btn--ghost btn--sm" data-pg-hide>Remove from site</button>'}
              <span class="saved-flash" data-flash>done ✓</span></td>
          </tr>`).join('') : '<tr><td colspan="4" class="sub">No pages match.</td></tr>';
        pageRows.querySelectorAll('tr[data-slug]').forEach((tr) => {
          const slug = tr.dataset.slug;
          const set = async (hidden) => {
            await api('/api/admin/pages/' + encodeURIComponent(slug), { method: 'PATCH', body: JSON.stringify({ hidden }) });
            const pg = allPages.find((x) => x.slug === slug); if (pg) pg.hidden = hidden;
            renderPages(document.getElementById('pageSearch').value.trim());
          };
          tr.querySelector('[data-pg-hide]')?.addEventListener('click', () => set(true));
          tr.querySelector('[data-pg-restore]')?.addEventListener('click', () => set(false));
        });
      };
      api('/api/admin/pages').then((d) => { allPages = d.pages || []; renderPages(); })
        .catch(() => { pageRows.innerHTML = '<tr><td colspan="4" class="sub">Could not load pages.</td></tr>'; });
      const ps = document.getElementById('pageSearch');
      if (ps) ps.addEventListener('input', () => renderPages(ps.value.trim()));
    }
  }

  // ── Sponsorships: featured-member placements per page/guide ──
  /* ── Leader level banner ──────────────────────────────────────────────
     Felicia, Sep 16 2026: "I was trying to update a Logo that resides on the
     static leader banner at the bottom of the website but not seeing where to
     do that. I went in to the Marriott profile and updated it there thinking it
     would populate it but it didn't. Can you please create a Leader Level
     Banner page in admin so we can make updates there?"

     She did everything right. The banner renders leaderLogo || logo (see
     initLeaderBanner in js/chamber.js), and 36 of the 37 members on it carry a
     leaderLogo left over from the build — so the profile logo she replaced was
     never going to be read, and no screen anywhere showed the field that was
     winning. This is that screen: what the banner is actually using, where it
     came from, and a way to replace or remove it.

     Removing the override is the important half. It hands the banner back to
     the member's own logo, which is the one the member keeps up to date. */
  async function initLeaderBanner() {
    mountShell('leader-banner');
    const rowsEl = document.getElementById('lbRows');
    if (!rowsEl) return;
    const msg = document.getElementById('lbMsg');
    const search = document.getElementById('lbSearch');
    // Same ranks and labels the public banner sorts by, so this page lists the
    // logos in the order they actually appear down there.
    const RANK = { platinum: 1, gold: 2, silver: 3, bronze: 4, supporter: 5, friend: 6 };
    const LABEL = { platinum: 'Platinum', gold: 'Gold', silver: 'Silver', bronze: 'Bronze', supporter: 'Supporter', friend: 'Friend Leader' };
    let leaders = [];
    /* How much of each logo file is the logo, keyed by member id. Diana asked
       for the logos on the banner to be the same size; they cannot be made so
       from the files we have, because a third of them are old 100x60 exports
       holding ten or twenty pixels of artwork. Rather than blow those up into
       a smear, say which ones they are so the office can ask those members for
       a better picture. Measuring means decoding every logo, so it arrives
       after the table rather than holding it up. */
    let health = {};
    let minInk = 60;
    let goodInk = 300;
    // The height the banner draws every logo at. The server owns the number
    // (images.LOGO_BANNER_H, which css/chamber.css matches); this is only the
    // value to show before the measurements land.
    let BANNER_H = 44;

    async function load() {
      let members = [];
      try { members = (await api('/api/admin/members')).members || []; }
      catch (e) { rowsEl.textContent = 'Could not load the roster.'; return; }
      leaders = members
        .filter((m) => RANK[String(m.tier || '').toLowerCase()])
        .sort((a, b) => RANK[a.tier.toLowerCase()] - RANK[b.tier.toLowerCase()]
          || String(a.name).localeCompare(String(b.name)));
      render();
      loadHealth();
    }

    function render() {
      const q = (search && search.value || '').trim().toLowerCase();
      const list = q ? leaders.filter((m) => String(m.name || '').toLowerCase().includes(q)) : leaders;
      if (!list.length) {
        rowsEl.innerHTML = `<p class="sub">${q ? 'Nobody on the banner matches that.' : 'Nobody has a Leader level set, so the banner is hidden.'}</p>`;
        return;
      }
      rowsEl.innerHTML = `<table class="admin-table">
        <thead><tr><th>On the banner</th><th>Member</th><th>Where it comes from</th><th>Size on the page</th><th></th></tr></thead>
        <tbody>${list.map(rowHtml).join('')}</tbody></table>`;
      list.forEach((m) => bindRow(m));
      paintHealth();
    }

    // Write each measurement into its row once it lands. Silent on failure:
    // an unmeasured logo shows nothing rather than a false all-clear.
    function paintHealth() {
      rowsEl.querySelectorAll('[data-lb-size]').forEach((cell) => {
        const h = health[cell.getAttribute('data-lb-size')];
        if (!h) return;
        const ask = `Ask this member for the logo at ${goodInk}px tall or more &mdash; a PNG with a transparent background is ideal, and they do not need to crop or resize it.`;
        // Every logo is drawn BANNER_H tall now (see .leader-cell__logo img), so
        // the question the office needs answering is no longer "is this one
        // smaller than the rest" — it is "how far is this one being stretched".
        const times = h.inkH ? Math.round((BANNER_H / h.inkH) * 10) / 10 : 0;
        cell.innerHTML = h.ok
          ? `<span class="sub">${h.inkH}px of logo in a ${h.frameH}px file &mdash; fills ${h.fills}%.${h.inkH < goodInk ? ` Drawn ${BANNER_H}px tall; ${goodInk}px would be sharper.` : ''}</span>`
          : `<span class="pill pill--pending">looks soft</span>
             <div class="sub">Only ${h.inkH}px of this ${h.frameH}px file is the logo &mdash; it fills ${h.fills}% of its own frame. The banner draws it ${BANNER_H}px tall like every other, which is ${times}&times; bigger than the file holds, so it looks soft. ${ask}</div>`;
      });
    }

    async function loadHealth() {
      try {
        const r = await api('/api/admin/leader-logo-health');
        health = r.health || {};
        if (r.minInkHeight) minInk = r.minInkHeight;
        if (r.goodInkHeight) goodInk = r.goodInkHeight;
        if (r.bannerHeight) BANNER_H = r.bannerHeight;
        paintHealth();
      } catch (e) { /* leave the column blank rather than guess */ }
    }

    /* The same URL the public banner loads: cropped to the artwork by
       /api/logo-trim, or the file itself when it is not a path we serve. */
    const lbShownSrc = (u) => {
      const v = adminSrc(u);
      return /^\//.test(v) ? '/api/logo-trim?src=' + encodeURIComponent(v) : v;
    };

    // What the banner shows for this member, and which field it came from.
    const shown = (m) => m.leaderLogo || m.logo || (m.photos && m.photos[0]) || '';
    /* What the banner would fall back to if the override went away. Nothing
       here means clearing takes the member OFF the banner rather than handing
       it to their own logo, and the button has to say so — found in a browser:
       Bob Blumenfield has a banner logo and no profile logo, so "Use profile
       logo" would have quietly removed him from the wall. */
    const fallbackOf = (m) => m.logo || (m.photos && m.photos[0]) || '';
    const source = (m) => (m.leaderLogo ? 'banner' : m.logo ? 'profile' : (m.photos && m.photos[0]) ? 'photo' : 'none');

    function rowHtml(m) {
      const src = shown(m);
      const from = source(m);
      const tier = String(m.tier || '').toLowerCase();
      const note = {
        banner: 'A banner logo set here. It overrides the member’s profile logo.',
        profile: 'The member’s own profile logo.',
        photo: 'The first photo on the member’s profile — no logo uploaded.',
        none: 'Nothing to show, so this member is left off the banner.',
      }[from];
      return `<tr data-lb="${esc(m.id)}">
        <td style="width:120px">${src
          // Cropped exactly as the banner crops it, at the height the banner
          // draws it, so this column is what a visitor sees rather than what
          // the file happens to look like.
          ? `<img src="${esc(lbShownSrc(src))}" alt="" style="height:44px;width:auto;max-width:160px;object-fit:contain;border-radius:6px;border:1px solid var(--line,#ddd);background:#fff;padding:6px 8px">`
          : '<span class="pill pill--pending">no logo</span>'}</td>
        <td><span class="name">${esc(m.name)}</span><div class="sub">${esc(LABEL[tier] || tier)}</div></td>
        <td class="sub">${from === 'banner' ? '<span class="pill pill--approved">banner logo</span> ' : ''}${esc(note)}</td>
        <td class="sub" data-lb-size="${esc(m.id)}" style="max-width:26ch">${src ? '<span class="sub">measuring…</span>' : ''}</td>
        <td style="white-space:nowrap">
          <label class="btn btn--gold btn--sm" style="cursor:pointer">Replace<input type="file" accept="image/png,image/jpeg,image/webp" hidden data-lb-file></label>
          ${m.leaderLogo ? ` <button type="button" class="btn btn--ghost btn--sm" data-lb-clear title="${fallbackOf(m)
            ? 'Remove the banner logo so this member’s own profile logo is used instead'
            : 'This member has no profile logo, so removing the banner logo takes them off the banner'}">${fallbackOf(m) ? 'Use profile logo' : 'Remove from banner'}</button>` : ''}
        </td>
      </tr>`;
    }

    async function save(id, leaderLogo, saying) {
      msg.textContent = saying;
      try {
        await api(`/api/admin/members/${encodeURIComponent(id)}/profile`, {
          method: 'PATCH', body: JSON.stringify({ leaderLogo }),
        });
        msg.textContent = 'Saved ✓ — the banner updates on the next page load.';
        await load();
      } catch (e) { msg.textContent = 'Could not save that — try again.'; }
    }

    function bindRow(m) {
      const tr = rowsEl.querySelector(`tr[data-lb="${CSS.escape(m.id)}"]`);
      if (!tr) return;
      // Same fallback the public banner has: if the crop cannot be served,
      // show the file rather than a broken picture.
      const pic = tr.querySelector('td img');
      if (pic) pic.addEventListener('error', () => { pic.src = adminSrc(shown(m)); }, { once: true });
      tr.querySelector('[data-lb-file]')?.addEventListener('change', async (e) => {
        const f = e.target.files[0]; if (!f) return;
        msg.textContent = 'Uploading…';
        try {
          const dataUrl = await new Promise((res, rej) => {
            const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f);
          });
          const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'logo', dataUrl }) });
          await save(m.id, up.url, 'Saving…');
        } catch (err) { msg.textContent = 'That picture would not upload (PNG/JPG, up to about 2.5MB).'; }
      });
      tr.querySelector('[data-lb-clear]')?.addEventListener('click', () => {
        const ask = fallbackOf(m)
          ? `Remove ${m.name}'s banner logo?\n\nThe banner will use their own profile logo instead, and will follow it whenever they change it.`
          : `Remove ${m.name} from the banner?\n\nThey have no logo on their profile, so there is nothing for the banner to fall back to — they will disappear from it until a logo is uploaded to their profile.`;
        if (!confirm(ask)) return;
        save(m.id, '', 'Removing…');
      });
    }

    search?.addEventListener('input', render);
    load();
  }

  async function initSponsorships() {
    mountShell('sponsorships');
    const tbody = document.getElementById('placementRows');
    let members = [];
    try { members = (await api('/api/admin/members')).members || []; } catch (e) { showAuthError(e); return; }
    const findMembers = (q) => {
      q = q.toLowerCase();
      return members.filter((m) => (m.status || 'approved') === 'approved'
        && [m.name, m.category, m.contactName].filter(Boolean).join(' ').toLowerCase().includes(q)).slice(0, 8);
    };
    async function load() {
      let placements = [];
      try { placements = (await api('/api/admin/placements')).placements || []; } catch (e) { showAuthError(e); return; }
      tbody.innerHTML = placements.map((p) => `
        <tr data-slot="${esc(p.slot)}">
          <td><span class="name">${esc(p.label)}</span><div class="sub"><a href="..${esc(p.page)}" target="_blank" rel="noopener">${esc(p.page)}</a></div></td>
          <td>${p.memberName
            ? `<span class="name">★ ${esc(p.memberName)}</span>`
            : '<span class="sub">— open —</span>'}</td>
          <td style="position:relative">
            <input class="admin-select" data-search placeholder="Search members…" autocomplete="off" style="min-width:220px" />
            <div class="sp-suggest" data-suggest hidden></div>
          </td>
          <td>${p.memberId ? '<button class="btn btn--ghost btn--sm" data-clear>Remove</button>' : ''}
            <span class="saved-flash" data-flash>saved ✓</span></td>
        </tr>`).join('');
      tbody.querySelectorAll('tr[data-slot]').forEach((tr) => {
        const slot = tr.dataset.slot;
        const input = tr.querySelector('[data-search]');
        const sug = tr.querySelector('[data-suggest]');
        const flash = tr.querySelector('[data-flash]');
        const assign = async (memberId) => {
          await api('/api/admin/placements', { method: 'POST', body: JSON.stringify({ slot, memberId }) });
          flash.classList.add('show'); setTimeout(() => load(), 450);
        };
        input.addEventListener('input', () => {
          const q = input.value.trim();
          if (q.length < 2) { sug.hidden = true; return; }
          const hits = findMembers(q);
          sug.innerHTML = hits.length
            ? hits.map((m) => `<button type="button" data-pick="${esc(m.id)}"><b>${esc(m.name)}</b><span>${esc(m.category || '')}</span></button>`).join('')
            : '<div class="sub" style="padding:8px 10px">No matches</div>';
          sug.hidden = false;
          sug.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => assign(b.dataset.pick)));
        });
        input.addEventListener('blur', () => setTimeout(() => { sug.hidden = true; }, 250));
        tr.querySelector('[data-clear]')?.addEventListener('click', () => assign(null));
      });
    }
    load();
    initHomeSpotlight(members);
  }

  // ── "Featured this week" homepage spotlight: a member OR an uploaded image ──
  async function initHomeSpotlight(members) {
    const cur = document.getElementById('spotCurrent');
    if (!cur) return;
    const flash = document.getElementById('spotFlash');
    const msg = document.getElementById('spotMsg');
    const search = document.getElementById('spotSearch');
    const sug = document.getElementById('spotSuggest');
    const imgInput = document.getElementById('spotImage');
    const capInput = document.getElementById('spotCaption');
    const hrefInput = document.getElementById('spotHref');
    const imgSaveBtn = document.getElementById('spotImageSave');
    const clearBtn = document.getElementById('spotClear');
    let pendingImageUrl = '';
    async function refresh() {
      try {
        const d = await api('/api/admin/home-spotlight');
        if (!d.spotlight) cur.innerHTML = '<span class="pill pill--suspended">blank</span> No spotlight set — the homepage card is hidden.';
        else if (d.spotlight.type === 'image') cur.innerHTML = `<span class="pill pill--approved">image</span> <img src="${esc(d.spotlight.image)}" alt="" style="height:46px;border-radius:6px;vertical-align:middle;margin-left:6px">${d.spotlight.caption ? ' <span class="sub">' + esc(d.spotlight.caption) + '</span>' : ''}`;
        else cur.innerHTML = `<span class="pill pill--approved">member</span> <span class="name">★ ${esc(d.memberName || d.spotlight.memberId)}</span>`;
      } catch (e) { cur.textContent = 'Could not load the current spotlight.'; }
    }
    const save = async (payload) => {
      try {
        await api('/api/admin/home-spotlight', { method: 'POST', body: JSON.stringify(payload) });
        if (msg) msg.textContent = ''; flash.classList.add('show'); setTimeout(() => flash.classList.remove('show'), 1200); refresh();
      } catch (e) { if (msg) msg.textContent = 'Save failed.'; }
    };
    const findMembers = (q) => { q = q.toLowerCase(); return members.filter((m) => (m.status || 'approved') === 'approved' && [m.name, m.category, m.contactName].filter(Boolean).join(' ').toLowerCase().includes(q)).slice(0, 8); };
    search?.addEventListener('input', () => {
      const q = search.value.trim();
      if (q.length < 2) { sug.hidden = true; return; }
      const hits = findMembers(q);
      sug.innerHTML = hits.length
        ? hits.map((m) => `<button type="button" data-pick="${esc(m.id)}"><b>${esc(m.name)}</b><span>${esc(m.category || '')}</span></button>`).join('')
        : '<div class="sub" style="padding:8px 10px">No matches</div>';
      sug.hidden = false;
      sug.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => { search.value = ''; sug.hidden = true; save({ memberId: b.dataset.pick }); }));
    });
    search?.addEventListener('blur', () => setTimeout(() => { sug.hidden = true; }, 250));
    imgInput?.addEventListener('change', async () => {
      const f = imgInput.files[0]; if (!f) return;
      if (msg) msg.textContent = 'Uploading…';
      try {
        const dataUrl = await downscaleImage(f, 1600, 0.85);
        const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl }) });
        pendingImageUrl = up.url; if (imgSaveBtn) imgSaveBtn.disabled = false;
        if (msg) msg.textContent = 'Image ready — click “Use this image”.';
      } catch (e) { if (msg) msg.textContent = 'Image upload failed (JPG/PNG/WebP, ≤2.5 MB).'; }
    });
    imgSaveBtn?.addEventListener('click', () => { if (!pendingImageUrl) return; save({ image: pendingImageUrl, caption: capInput.value.trim(), href: hrefInput.value.trim() }); });
    clearBtn?.addEventListener('click', () => save({}));
    refresh();
  }

  // ── Homepage popup editor (image + text + link) — Admin → Sponsorships ──
  async function initHomePopup() {
    const enabled = document.getElementById('popEnabled');
    if (!enabled) return; // panel not on this page
    const prev = document.getElementById('popImgPrev');
    const imgInput = document.getElementById('popImage');
    const title = document.getElementById('popTitle');
    const sub = document.getElementById('popSub');
    const btn = document.getElementById('popBtn');
    const href = document.getElementById('popHref');
    const video = document.getElementById('popVideo');
    const retire = document.getElementById('popRetire');
    const saveBtn = document.getElementById('popSave');
    const flash = document.getElementById('popFlash');
    const msg = document.getElementById('popMsg');
    let imageUrl = '';
    const drawImg = () => { prev.innerHTML = imageUrl ? `<img src="${esc(imageUrl)}" alt="" style="width:100%;height:100%;object-fit:cover">` : '<span class="sub" style="padding:8px">No image yet</span>'; };
    try {
      const { popup } = await api('/api/admin/home-popup');
      enabled.checked = !!popup.enabled;
      imageUrl = popup.image || ''; drawImg();
      title.value = popup.title || ''; sub.value = popup.subtitle || '';
      btn.value = popup.buttonLabel || ''; href.value = popup.href || '';
      if (video) video.value = popup.video || '';
      retire.value = /^\d{4}-\d{2}-\d{2}/.test(popup.retireAt || '') ? popup.retireAt.slice(0, 10) : '';
    } catch (e) { if (msg) msg.textContent = 'Could not load the current popup.'; }
    imgInput?.addEventListener('change', async () => {
      const f = imgInput.files[0]; if (!f) return;
      if (msg) msg.textContent = 'Uploading…';
      try {
        const dataUrl = await downscaleImage(f, 1600, 0.85);
        const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl, name: f.name || '' }) });
        imageUrl = up.url; drawImg(); if (msg) msg.textContent = 'Image ready — click “Save popup”.';
      } catch (e) { if (msg) msg.textContent = 'Image upload failed (JPG/PNG/WebP).'; }
    });
    // Reuse a flyer already in the library instead of re-uploading it.
    if (imgInput && !imgInput._libAdded) {
      imgInput._libAdded = true;
      const lb = document.createElement('button');
      lb.type = 'button'; lb.className = 'btn btn--ghost btn--sm'; lb.style.marginTop = '6px';
      lb.textContent = '📁 Choose from library';
      lb.addEventListener('click', async () => {
        const urls = await pickImage({ title: 'Choose the popup image' });
        if (urls && urls[0]) { imageUrl = urls[0]; drawImg(); if (msg) msg.textContent = 'Image ready — click “Save popup”.'; }
      });
      imgInput.insertAdjacentElement('afterend', lb);
    }
    saveBtn?.addEventListener('click', async () => {
      // An enabled popup with no end date runs forever. That is exactly how the
      // July 25 Gala program was still interrupting visitors on Jul 30 — nobody
      // remembers to come back and switch a popup off (Felicia, Jul 30 2026).
      if (enabled.checked && !retire.value && !confirm(
        'This popup has no end date, so it keeps showing to every visitor until someone turns it off by hand.\n\n'
        + 'That is how the Gala popup was still running five days after the Gala.\n\n'
        + 'Set a "Stop showing after" date, or click OK to run it indefinitely.')) {
        retire.focus();
        return;
      }
      saveBtn.disabled = true;
      try {
        await api('/api/admin/home-popup', { method: 'POST', body: JSON.stringify({
          enabled: enabled.checked, image: imageUrl, video: video ? video.value.trim() : '',
          title: title.value.trim(), subtitle: sub.value.trim(),
          buttonLabel: btn.value.trim(), href: href.value.trim(), retireAt: retire.value || '',
        }) });
        if (msg) msg.textContent = ''; flash.classList.add('show'); setTimeout(() => flash.classList.remove('show'), 1400);
      } catch (e) { if (msg) msg.textContent = 'Save failed: ' + (e.message || 'error'); }
      finally { saveBtn.disabled = false; }
    });
  }

  // ── Renewals (manual date override, else join-date + term) ──
  async function initRenewals() {
    mountShell('renewals');
    const tbody = document.getElementById('renewRows');
    const summary = document.getElementById('renewSummary');
    let windowDays = 30, all = [];
    const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
    const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    function nextRenewal(m) {
      if (m.expireDate) { const e = new Date(m.expireDate + 'T12:00:00'); if (!isNaN(e)) return { date: e, manual: true }; }
      if (!m.joinDate) return null;
      const jd = new Date(m.joinDate + 'T12:00:00'); if (isNaN(jd)) return null;
      const term = Number(m.termMonths) || 12;
      const today = startOfToday();
      let r = new Date(jd);
      let guard = 0;
      while (r < today && guard++ < 200) r.setMonth(r.getMonth() + term);
      return { date: r, manual: false };
    }
    const daysUntil = (d) => Math.round((d - startOfToday()) / 86400000);
    function tenure(joinDate) {
      const jd = new Date(joinDate + 'T12:00:00'); if (isNaN(jd)) return '';
      const y = Math.floor((Date.now() - jd) / (365.25 * 86400000));
      return y >= 1 ? y + ' yr' + (y > 1 ? 's' : '') : '<1 yr';
    }
    function render() {
      const rows = all.map((m) => ({ m, nr: nextRenewal(m) })).filter((x) => x.nr)
        .map((x) => ({ ...x, days: daysUntil(x.nr.date) })).sort((a, b) => a.days - b.days);
      const c30 = rows.filter((x) => x.days <= 30).length, c60 = rows.filter((x) => x.days <= 60).length, c90 = rows.filter((x) => x.days <= 90).length;
      summary.innerHTML = `<strong>${c30}</strong> renewing within 30 days · <strong>${c60}</strong> within 60 · <strong>${c90}</strong> within 90 · ${rows.length} dated members`;
      const list = windowDays >= 9999 ? rows : rows.filter((x) => x.days <= windowDays);
      tbody.innerHTML = list.length ? list.map(({ m, nr, days }) => {
        const terms = [12, 24, 36, 48, 60];
        const termSel = `<select data-f="termMonths" class="admin-select" style="width:auto">${terms.map((t) => `<option value="${t}" ${(Number(m.termMonths) || 12) === t ? 'selected' : ''}>${t / 12} yr</option>`).join('')}</select>`;
        return `<tr data-id="${esc(m.id)}">
          <td><span class="name">${esc(m.name)}</span><div class="sub">${esc(m.category || '')}${m.neighborhood ? ' · ' + esc(m.neighborhood) : ''}</div></td>
          <td>${esc(m.joinDate || '—')}<div class="sub">${tenure(m.joinDate)} member</div></td>
          <td>${nr.date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} ${nr.manual ? '<span class="pill pill--approved">set</span>' : '<span class="sub">est.</span>'}<div class="sub">${days === 0 ? 'today' : days + ' days'}</div></td>
          <td>
            <input type="date" data-f="expireDate" value="${nr.manual ? esc(ymd(nr.date)) : ''}" class="admin-select" style="width:auto">
            ${termSel}
            <button class="btn btn--forest btn--sm" data-save>Save</button>
            ${nr.manual ? '<button class="btn btn--ghost btn--sm" data-clear>Clear</button>' : ''}
            <span class="saved-flash" data-flash>saved ✓</span>
          </td>
        </tr>`;
      }).join('') : '<tr><td colspan="4" class="sub">No members renewing in this window.</td></tr>';
      tbody.querySelectorAll('tr[data-id]').forEach((tr) => {
        const id = tr.dataset.id, flash = tr.querySelector('[data-flash]');
        const patch = async (body) => {
          try {
            await api('/api/admin/members/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(body) });
            const m = all.find((x) => x.id === id);
            if (m) { if ('expireDate' in body) m.expireDate = body.expireDate || undefined; if (body.termMonths) m.termMonths = body.termMonths; }
            flash.classList.add('show'); setTimeout(() => { flash.classList.remove('show'); render(); }, 700);
          } catch (e) { showAuthError(e); }
        };
        tr.querySelector('[data-save]').addEventListener('click', () => patch({
          expireDate: tr.querySelector('[data-f="expireDate"]').value || null,
          termMonths: Number(tr.querySelector('[data-f="termMonths"]').value) || 12,
        }));
        tr.querySelector('[data-clear]')?.addEventListener('click', () => patch({ expireDate: null }));
      });
    }
    document.querySelectorAll('[data-win]').forEach((b) => b.addEventListener('click', () => {
      windowDays = +b.dataset.win;
      document.querySelectorAll('[data-win]').forEach((x) => x.classList.toggle('active', x === b));
      render();
    }));
    try { all = (await api('/api/admin/members')).members; render(); } catch (e) { showAuthError(e); }
  }

  // ── Minimal, safe Markdown → HTML (assistant output only) ──
  // Escapes first, then renders headings, lists, tables, bold/italic/code, links, hr.
  function mdToHtml(src) {
    const e = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const inline = (t) => e(t)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    const lines = String(src == null ? '' : src).replace(/\r\n/g, '\n').split('\n');
    const isSep = (s) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(s);
    const cells = (s) => s.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());
    let out = '', i = 0, para = [];
    const flush = () => { if (para.length) { out += '<p>' + para.map(inline).join('<br>') + '</p>'; para = []; } };
    while (i < lines.length) {
      const ln = lines[i];
      if (!ln.trim()) { flush(); i++; continue; }
      let m;
      if ((m = /^(#{1,6})\s+(.*)$/.exec(ln))) { flush(); const lvl = Math.min(Math.max(m[1].length, 2), 4); out += `<h${lvl}>${inline(m[2])}</h${lvl}>`; i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(ln)) { flush(); out += '<hr>'; i++; continue; }
      if (/^\s*\|.*\|/.test(ln) && i + 1 < lines.length && isSep(lines[i + 1])) {
        flush(); const head = cells(ln); i += 2; const rows = [];
        while (i < lines.length && /^\s*\|.*\|/.test(lines[i])) { rows.push(cells(lines[i])); i++; }
        out += '<table><thead><tr>' + head.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>'
          + rows.map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
        continue;
      }
      if (/^\s*[-*]\s+/.test(ln)) { flush(); out += '<ul>'; while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { out += `<li>${inline(lines[i].replace(/^\s*[-*]\s+/, ''))}</li>`; i++; } out += '</ul>'; continue; }
      if (/^\s*\d+\.\s+/.test(ln)) { flush(); out += '<ol>'; while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) { out += `<li>${inline(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`; i++; } out += '</ol>'; continue; }
      para.push(ln); i++;
    }
    flush();
    return out;
  }

  // ── Internal AI assistant (Claude) ──
  async function initAssistant() {
    mountShell('assistant');
    const log = document.getElementById('chatLog');
    const form = document.getElementById('chatForm');
    const input = document.getElementById('chatInput');
    const filesBar = document.getElementById('chatFiles');
    const attachInput = document.getElementById('chatAttach');
    let messages = [];
    let attachments = [];      // { name, dataUrl }
    let currentThreadId = null;

    function bubble(role, text, opts) {
      opts = opts || {};
      const wrap = document.createElement('div');
      wrap.style.cssText = 'margin:0 0 14px;display:flex;' + (role === 'user' ? 'justify-content:flex-end' : '');
      const who = role === 'user' ? 'You' : 'Claude';
      const inner = role === 'assistant' && !opts.plain
        ? `<div class="md" style="background:#fff;border:1px solid var(--line,#e4e0d6);border-radius:12px;padding:12px 14px">${mdToHtml(text)}</div>`
        : `<div style="white-space:pre-wrap;line-height:1.55;background:${role === 'user' ? 'var(--forest,#1f4d3a)' : '#fff'};color:${role === 'user' ? '#fff' : 'inherit'};border:1px solid var(--line,#e4e0d6);border-radius:12px;padding:12px 14px">${esc(text)}</div>`;
      const fileNote = (opts.files && opts.files.length)
        ? `<div class="sub" style="margin-top:5px;${role === 'user' ? 'text-align:right' : ''}">📎 ${opts.files.map((f) => esc(f)).join(', ')}</div>` : '';
      wrap.innerHTML = `<div style="max-width:760px;width:fit-content">
        <div class="sub" style="margin-bottom:3px;${role === 'user' ? 'text-align:right' : ''}">${who}</div>
        ${inner}${fileNote}
        ${role === 'assistant' && !opts.plain ? '<button class="btn btn--ghost btn--sm" data-copy style="margin-top:6px">Copy</button>' : ''}</div>`;
      if (role === 'assistant' && !opts.plain) {
        const cp = wrap.querySelector('[data-copy]');
        if (cp) cp.addEventListener('click', () => { if (navigator.clipboard) navigator.clipboard.writeText(text); cp.textContent = 'Copied ✓'; setTimeout(() => cp.textContent = 'Copy', 1400); });
      }
      log.appendChild(wrap); log.scrollTop = log.scrollHeight;
      return wrap;
    }

    function renderFiles() {
      if (!filesBar) return;
      filesBar.hidden = !attachments.length;
      filesBar.innerHTML = attachments.map((a, idx) => `<span class="chat-file">📎 ${esc(a.name)} <button type="button" data-rmfile="${idx}" aria-label="Remove">×</button></span>`).join('');
      filesBar.querySelectorAll('[data-rmfile]').forEach((b) => b.addEventListener('click', () => { attachments.splice(+b.dataset.rmfile, 1); renderFiles(); }));
    }
    const readFile = (file) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
    if (attachInput) attachInput.addEventListener('change', async () => {
      for (const f of Array.from(attachInput.files || [])) {
        if (attachments.length >= 4) { alert('Up to 4 files per message.'); break; }
        if (f.size > 8 * 1024 * 1024) { alert(`"${f.name}" is over 8MB — please attach a smaller file.`); continue; }
        try { attachments.push({ name: f.name, dataUrl: await readFile(f) }); } catch (e) {}
      }
      attachInput.value = ''; renderFiles();
    });

    async function send(text) {
      text = (text || '').trim();
      if (!text && !attachments.length) return;
      if (!text) text = 'Please review the attached file(s).';
      const empty = document.getElementById('chatEmpty'); if (empty) empty.hidden = true;
      const sentFiles = attachments.map((a) => a.name);
      const payloadAtt = attachments.map((a) => a.dataUrl);
      messages.push({ role: 'user', content: text });
      bubble('user', text, { files: sentFiles });
      input.value = ''; input.style.height = 'auto';
      attachments = []; renderFiles();
      const thinking = bubble('assistant', '…thinking', { plain: true });
      try {
        const r = await api('/api/staff-assistant', { method: 'POST', body: JSON.stringify({ messages, attachments: payloadAtt }) });
        thinking.remove();
        messages.push({ role: 'assistant', content: r.answer });
        bubble('assistant', r.answer);
      } catch (e) { thinking.remove(); bubble('assistant', 'Sorry — I could not reach the assistant (' + (e.message || 'error') + ').', { plain: true }); }
    }
    form.addEventListener('submit', (e) => { e.preventDefault(); send(input.value); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input.value); } });
    input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 180) + 'px'; });
    document.querySelectorAll('[data-suggest]').forEach((b) => b.addEventListener('click', () => { input.value = b.textContent; input.focus(); }));

    // ── New chat / Save / History ──
    function clearBubbles() { Array.from(log.children).forEach((n) => { if (n.id !== 'chatEmpty') n.remove(); }); }
    function resetChat() {
      messages = []; attachments = []; currentThreadId = null; renderFiles();
      clearBubbles();
      const empty = document.getElementById('chatEmpty'); if (empty) empty.hidden = false;
    }
    function rebuild() {
      clearBubbles();
      const empty = document.getElementById('chatEmpty'); if (empty) empty.hidden = true;
      messages.forEach((m) => bubble(m.role, m.content));
    }
    const newBtn = document.getElementById('chatNew');
    if (newBtn) newBtn.addEventListener('click', resetChat);
    const saveBtn = document.getElementById('chatSave');
    if (saveBtn) saveBtn.addEventListener('click', async () => {
      if (!messages.length) { alert('Nothing to save yet — start a conversation first.'); return; }
      const def = (messages.find((m) => m.role === 'user') || {}).content || 'Conversation';
      const title = prompt('Name this saved conversation:', def.slice(0, 80));
      if (title === null) return;
      saveBtn.disabled = true;
      try {
        const r = await api('/api/admin/assistant/threads', { method: 'POST', body: JSON.stringify({ id: currentThreadId, title, messages }) });
        currentThreadId = r.thread.id; saveBtn.textContent = '✓ Saved'; setTimeout(() => saveBtn.textContent = '⭑ Save conversation', 1600);
      } catch (e) { alert('Could not save: ' + (e.message || 'error')); }
      finally { saveBtn.disabled = false; }
    });

    const histBtn = document.getElementById('chatHistoryBtn');
    const histPop = document.getElementById('chatHistoryPop');
    async function loadHistory() {
      histPop.innerHTML = '<div class="sub" style="padding:8px 10px">Loading…</div>';
      try {
        const r = await api('/api/admin/assistant/threads');
        const list = r.threads || [];
        if (!list.length) { histPop.innerHTML = '<div class="sub" style="padding:8px 10px">No saved conversations yet.</div>'; return; }
        histPop.innerHTML = list.map((t) => `<div class="chat-pop__item" data-open="${esc(t.id)}">
          <span class="grow"><b>${esc(t.title || 'Conversation')}</b><span class="sub">${esc((t.savedBy || '').split('@')[0])} · ${esc(String(t.updated || '').slice(0, 10))}</span></span>
          <button data-del="${esc(t.id)}" title="Delete">🗑</button></div>`).join('');
        histPop.querySelectorAll('[data-open]').forEach((el) => el.addEventListener('click', (ev) => {
          if (ev.target.closest('[data-del]')) return;
          const t = list.find((x) => x.id === el.dataset.open); if (!t) return;
          messages = (t.messages || []).map((m) => ({ role: m.role, content: m.content }));
          currentThreadId = t.id; rebuild(); histPop.hidden = true;
        }));
        histPop.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          if (!confirm('Delete this saved conversation?')) return;
          try { await api('/api/admin/assistant/threads/' + encodeURIComponent(b.dataset.del), { method: 'DELETE' }); loadHistory(); } catch (e) { alert('Could not delete.'); }
        }));
      } catch (e) { histPop.innerHTML = '<div class="sub" style="padding:8px 10px">Could not load.</div>'; }
    }
    if (histBtn) histBtn.addEventListener('click', (e) => { e.stopPropagation(); const show = histPop.hidden; histPop.hidden = !show; if (show) loadHistory(); });
    document.addEventListener('click', (e) => { if (histPop && !histPop.hidden && !e.target.closest('.chat-menu')) histPop.hidden = true; });

    initTemplates({ insertToChat: (text) => { input.value = text; input.focus(); input.dispatchEvent(new Event('input')); } });

    // Deep link from the "Email Templates" nav item → open the templates modal.
    if (new URLSearchParams(location.search).get('tpl')) {
      const t = document.getElementById('tplOpen'); if (t) t.click();
    }
  }

  // ── Message-template library + AI redraft ──
  async function initTemplates({ insertToChat }) {
    const modal = document.getElementById('tplModal');
    if (!modal) return;
    const listEl = document.getElementById('tplList');
    const form = document.getElementById('tplForm');
    const msg = document.getElementById('tplMsg');
    const draftWrap = document.getElementById('tplDraft');
    let active = null;

    const open = () => { modal.hidden = false; load(); };
    const close = () => { modal.hidden = true; draftWrap.hidden = true; };
    document.getElementById('tplOpen').addEventListener('click', open);
    document.getElementById('tplClose').addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

    async function load() {
      listEl.innerHTML = '<p class="sub">Loading…</p>';
      try {
        const r = await api('/api/admin/templates');
        const list = r.templates || [];
        listEl.innerHTML = list.length ? '' : '<p class="sub">No templates yet. Add one below — paste an email Felicia reuses.</p>';
        list.forEach((t) => {
          const row = document.createElement('div'); row.className = 'tpl-row';
          row.innerHTML = `<span class="grow"><b>${esc(t.name)}</b><span class="sub">${esc(t.category || '')}${t.subject ? ' · ' + esc(t.subject) : ''}</span></span>
            <span class="actions"><button class="btn btn--gold btn--sm" data-use>Use</button>
            <button class="btn btn--ghost btn--sm" data-edit>Edit</button>
            <button class="btn btn--ghost btn--sm" data-del title="Delete">🗑</button></span>`;
          row.querySelector('[data-use]').addEventListener('click', () => startDraft(t));
          row.querySelector('[data-edit]').addEventListener('click', () => {
            form.id.value = t.id; form.name.value = t.name; form.category.value = t.category || '';
            form.subject.value = t.subject || ''; form.body.value = t.body || '';
            document.getElementById('tplNewWrap').open = true; form.scrollIntoView({ behavior: 'smooth' });
          });
          row.querySelector('[data-del]').addEventListener('click', async () => {
            if (!confirm('Delete template “' + t.name + '”?')) return;
            try { await api('/api/admin/templates/' + encodeURIComponent(t.id), { method: 'DELETE' }); load(); } catch (e) { alert('Could not delete.'); }
          });
          listEl.appendChild(row);
        });
      } catch (e) { listEl.innerHTML = '<p class="notice">Could not load templates.</p>'; }
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      msg.hidden = true;
      const body = { id: form.id.value || undefined, name: form.name.value, category: form.category.value, subject: form.subject.value, body: form.body.value };
      try {
        await api('/api/admin/templates', { method: 'POST', body: JSON.stringify(body) });
        form.reset(); form.id.value = ''; document.getElementById('tplNewWrap').open = false; load();
      } catch (err) { msg.hidden = false; msg.textContent = err.message || 'Could not save.'; }
    });

    function startDraft(t) {
      active = t;
      draftWrap.hidden = false;
      document.getElementById('tplDraftName').textContent = t.name;
      document.getElementById('tplDraftInstr').value = '';
      document.getElementById('tplDraftOut').hidden = true;
      document.getElementById('tplDraftStatus').textContent = '';
      draftWrap.scrollIntoView({ behavior: 'smooth' });
    }
    document.getElementById('tplDraftCancel').addEventListener('click', () => { draftWrap.hidden = true; });
    document.getElementById('tplDraftGo').addEventListener('click', async () => {
      if (!active) return;
      const status = document.getElementById('tplDraftStatus');
      status.textContent = 'Drafting…';
      try {
        const r = await api('/api/admin/template-draft', { method: 'POST', body: JSON.stringify({ templateId: active.id, instructions: document.getElementById('tplDraftInstr').value }) });
        document.getElementById('tplDraftText').textContent = r.draft || '';
        document.getElementById('tplDraftOut').hidden = false; status.textContent = '';
      } catch (e) { status.textContent = 'Could not draft: ' + (e.message || 'error'); }
    });
    document.getElementById('tplDraftCopy').addEventListener('click', () => {
      const txt = document.getElementById('tplDraftText').textContent;
      if (navigator.clipboard) navigator.clipboard.writeText(txt);
      const b = document.getElementById('tplDraftCopy'); b.textContent = 'Copied ✓'; setTimeout(() => b.textContent = 'Copy', 1400);
    });
    document.getElementById('tplDraftToChat').addEventListener('click', () => {
      const txt = document.getElementById('tplDraftText').textContent;
      if (insertToChat) insertToChat('Here is a draft — help me refine it:\n\n' + txt);
      close();
    });
  }

  // ── Users & Roles (super-admin can grant/revoke admin) ──
  async function initUsers() {
    mountShell('users');
    const tbody = document.getElementById('userRows');
    const note = document.getElementById('superNote');
    const ROLES = ['member', 'staff', 'admin'];
    async function load() {
      try {
        const [r, mres] = await Promise.all([api('/api/admin/users'), api('/api/admin/members').catch(() => ({ members: [] }))]);
        const byId = {}; (mres.members || []).forEach((m) => { byId[m.id] = m; });
        const isSuper = !!r.isSuper;
        if (note) note.textContent = isSuper
          ? 'You are a Super Admin — change roles, and set membership expiration per account below.'
          : 'Only a Super Admin can change roles. You can view accounts, set expirations, and create logins.';
        tbody.innerHTML = (r.users || []).map((u) => {
          const fixed = u.source === 'bootstrap' || u.role === 'super_admin' || !isSuper;
          const roleCell = fixed
            ? `<span class="pill ${u.role === 'member' ? '' : 'pill--approved'}">${esc(u.role)}</span>${u.source === 'bootstrap' ? ' <span class="sub">(env)</span>' : ''}`
            : `<select class="admin-select" data-role data-email="${esc(u.email)}">${ROLES.map((x) => `<option ${u.role === x ? 'selected' : ''}>${x}</option>`).join('')}</select>`;
          const m = u.memberId ? byId[u.memberId] : null;
          const biz = m ? `<span class="name">${esc(m.name)}</span><div class="sub">${esc(m.category || '')}${m.neighborhood ? ' · ' + esc(m.neighborhood) : ''}</div>` : '<span class="sub">—</span>';
          const level = m ? esc(m.tier || 'member') : '<span class="sub">—</span>';
          const contact = m ? (esc(m.contactName || '') || '<span class="sub">—</span>') : '<span class="sub">—</span>';
          const exp = m ? `<input type="date" data-exp data-id="${esc(m.id)}" value="${esc(m.expireDate || '')}" class="admin-select" style="width:auto"> <span class="saved-flash" data-flash>✓</span>` : '<span class="sub">—</span>';
          const pwCell = `<button type="button" class="btn btn--forest btn--sm" data-setpw="${esc(u.email)}">Set password</button>
            <button type="button" class="btn btn--ghost btn--sm" data-resetlink="${esc(u.email)}" title="Copy a reset link to send the member">Reset link</button>`;
          return `<tr>
            <td><span class="name">${esc(u.username || u.email)}</span><div class="sub">${esc(u.email)}</div></td>
            <td>${biz}</td><td>${level}</td><td>${contact}</td><td>${exp}</td><td>${roleCell}</td><td style="white-space:nowrap">${pwCell}</td></tr>`;
        }).join('') || '<tr><td colspan="7" class="sub">No accounts yet.</td></tr>';
        tbody.querySelectorAll('[data-role]').forEach((sel) => sel.addEventListener('change', async () => {
          try { await api('/api/admin/users/' + encodeURIComponent(sel.dataset.email) + '/role', { method: 'PATCH', body: JSON.stringify({ role: sel.value }) }); }
          catch (e) { alert('Could not change role: ' + (e.message || '')); load(); }
        }));
        // Set a password directly (office sets it for a member over the phone).
        tbody.querySelectorAll('[data-setpw]').forEach((b) => b.addEventListener('click', async () => {
          const email = b.dataset.setpw;
          const pw = prompt(`Set a new password for ${email} (minimum 8 characters).\nThe member can sign in with it immediately.`);
          if (pw === null) return;
          if (pw.length < 8) { alert('Password must be at least 8 characters.'); return; }
          b.disabled = true; const old = b.textContent; b.textContent = 'Saving…';
          try { await api('/api/admin/users/' + encodeURIComponent(email) + '/set-password', { method: 'POST', body: JSON.stringify({ password: pw }) });
            b.textContent = 'Set ✓'; setTimeout(() => { b.textContent = old; b.disabled = false; }, 1600); }
          catch (e) { alert('Could not set password: ' + (e.message || '')); b.textContent = old; b.disabled = false; }
        }));
        // Generate a reset link to copy/send (works even before email is configured).
        tbody.querySelectorAll('[data-resetlink]').forEach((b) => b.addEventListener('click', async () => {
          try {
            const r = await api('/api/admin/users/' + encodeURIComponent(b.dataset.resetlink) + '/reset-link');
            const copied = navigator.clipboard ? await navigator.clipboard.writeText(r.link).then(() => true).catch(() => false) : false;
            window.prompt(copied ? 'Reset link copied — paste it to the member (expires in 1 hour):' : 'Copy this reset link and send it to the member (expires in 1 hour):', r.link);
          } catch (e) { alert('Could not generate a reset link: ' + (e.message || '')); }
        }));
        tbody.querySelectorAll('[data-exp]').forEach((inp) => inp.addEventListener('change', async () => {
          const flash = inp.parentElement.querySelector('[data-flash]');
          try { await api('/api/admin/members/' + encodeURIComponent(inp.dataset.id), { method: 'PATCH', body: JSON.stringify({ expireDate: inp.value || null }) }); if (flash) { flash.classList.add('show'); setTimeout(() => flash.classList.remove('show'), 1000); } }
          catch (e) { alert('Could not set expiration.'); }
        }));
      } catch (e) { showAuthError(e); }
    }
    const cf = document.getElementById('createUserForm');
    if (cf) cf.addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = document.getElementById('cuMsg');
      const b = Object.fromEntries(new FormData(cf).entries());
      const btn = cf.querySelector('button[type="submit"]'); btn.disabled = true;
      try { await api('/api/admin/users', { method: 'POST', body: JSON.stringify(b) }); msg.hidden = false; msg.textContent = 'Account created.'; cf.reset(); load(); }
      catch (err) { msg.hidden = false; msg.textContent = 'Could not create (need email + 8+ char password).'; }
      finally { btn.disabled = false; }
    });
    load();
  }

  function showAuthError(e) {
    const m = document.getElementById('adminError');
    if (m) { m.hidden = false; m.textContent = 'Could not load admin data (' + e.message + '). If a token is required, set it via the console.'; }
    console.error(e);
  }

  // ── Groups & networks manager ──
  async function initGroups() {
    mountShell('groups');
    const form = document.getElementById('groupForm');
    const tbody = document.getElementById('groupRows');
    const msg = document.getElementById('grpMsg');
    const title = document.getElementById('grpFormTitle');
    let heroUrl = '', logoUrl = '', photos = [];

    const note = (t, ok) => { msg.hidden = false; msg.textContent = t; msg.style.color = ok ? 'var(--green)' : 'inherit'; };
    /* One job at a time (Michael, Nov 17 2026): big buttons across the top,
       one pane underneath. All panes stay inside #groupForm. */
    const tabsEl = document.getElementById('grpTabs');
    let curTab = 'meetings';
    function showTab(name) {
      curTab = name;
      document.querySelectorAll('#groupForm [data-tabpane]').forEach((p) => { p.hidden = p.dataset.tabpane !== name; });
      tabsEl?.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === name ? 'true' : 'false'));
      if (name === 'email') renderCompose();
      if (name === 'photos') renderMeetingPhotos();
    }
    tabsEl?.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
    // A required box on a hidden pane would block Save with no visible reason.
    form.addEventListener('invalid', () => showTab('page'), true);
    const groupId = () => form.querySelector('[name="id"]')?.value || '';
    /* Roster edits save on the spot once the group exists (Nov 17 2026), the
       way approvals already did. "Changes are saved when you click Save group
       below" was one more thing to remember, three screens away. */
    async function persistRoster(label) {
      const gid = groupId();
      if (!gid) { note(`${label} — click Save group to keep it.`, true); return true; }
      try {
        const r = await api(`/api/admin/groups/${encodeURIComponent(gid)}/members`, { method: 'POST', body: JSON.stringify({ members }) });
        if (r && Array.isArray(r.members)) members = r.members;
        note(`${label} ✓ Saved.`, true);
        return true;
      } catch (err) { note('Could not save that — please try again.'); return false; }
    }
    const upload = async (file) => {
      const dataUrl = await downscaleImage(file, 1600, 0.85);
      const r = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl }) });
      return r.url;
    };
    /* Group logo (Marcia Israel, VSRN, Oct 2026). Shown whole on white on the
       group card and the group page, unlike the banner photo, which is cropped
       and darkened. A small PNG goes up as it is, so a transparent logo stays
       transparent; anything big is shrunk first. */
    const drawLogo = () => {
      const el = document.getElementById('grpLogoPrev');
      if (!el) return;
      el.innerHTML = logoUrl
        ? `<img src="${esc(logoUrl)}" alt="" style="height:32px;vertical-align:middle;background:#fff;border:1px solid var(--line,#ddd);border-radius:4px;padding:2px 4px"> <button type="button" class="btn btn--ghost btn--sm" id="grpLogoRemove" style="color:var(--red,#b00020)">Remove</button>`
        : '';
      document.getElementById('grpLogoRemove')?.addEventListener('click', () => { logoUrl = ''; drawLogo(); note('Logo removed — remember to Save.', true); });
    };
    document.getElementById('grpLogo')?.addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      e.target.value = '';
      note('Uploading logo…');
      try {
        const asIs = /^image\/(png|jpe?g|webp|gif)$/i.test(f.type) && f.size <= 2400000;
        const dataUrl = asIs
          ? await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); })
          : await downscaleImage(f, 1200, 0.9);
        logoUrl = (await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'logo', dataUrl }) })).url;
        drawLogo(); note('Logo uploaded — remember to Save.', true);
      } catch (err) { note('Logo upload failed (PNG or JPG, max ~2.5MB).'); }
    });
    document.getElementById('grpHero').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      note('Uploading hero…');
      try { heroUrl = await upload(f); document.getElementById('grpHeroPrev').textContent = '✓ hero set'; note('Hero uploaded — remember to Save.', true); }
      catch (err) { note('Hero upload failed (max ~2.5MB).'); }
    });
    document.getElementById('grpPhotos').addEventListener('change', async (e) => {
      note('Uploading photos…');
      for (const f of [...e.target.files].slice(0, 24 - photos.length)) {
        try { photos.push({ url: await upload(f), date: '', event: '' }); } catch (err) {}
      }
      renderPhotos();
      note('Photos uploaded — add a date/event if you like, then Save.', true);
    });
    function renderPhotos() {
      const wrap = document.getElementById('grpPhotoList');
      const prev = document.getElementById('grpPhotosPrev');
      if (prev) prev.textContent = photos.length ? `${photos.length} photo${photos.length === 1 ? '' : 's'}` : '';
      if (!wrap) return;
      wrap.innerHTML = photos.map((p, i) => `<div data-pi="${i}" style="display:flex;gap:10px;align-items:center;border:1px solid var(--line,#eee);border-radius:10px;padding:8px">
        <img src="${esc(p.url)}" alt="" style="width:64px;height:48px;object-fit:cover;border-radius:6px;flex-shrink:0">
        <div class="field" style="margin:0;flex:0 0 150px"><label class="sub">Date</label><input type="date" data-pdate value="${esc(p.date || '')}" class="admin-select" style="width:100%"></div>
        <div class="field" style="margin:0;flex:1"><label class="sub">Event / caption</label><input data-pevent maxlength="160" value="${esc(p.event || '')}" placeholder="e.g. June Mixer at the Country Club"></div>
        <button type="button" class="btn btn--ghost btn--sm" data-premove style="color:var(--red)">Remove</button>
      </div>`).join('');
      wrap.querySelectorAll('[data-pi]').forEach((row) => {
        const i = +row.dataset.pi;
        row.querySelector('[data-pdate]')?.addEventListener('change', (e) => { photos[i].date = e.target.value; });
        row.querySelector('[data-pevent]')?.addEventListener('input', (e) => { photos[i].event = e.target.value; });
        row.querySelector('[data-premove]')?.addEventListener('click', () => { photos.splice(i, 1); renderPhotos(); });
      });
    }

    // ── Members roster: existing directory members + manual entries + pending approvals ──
    let members = [];
    let _dir = null;
    async function directory() { if (!_dir) { try { _dir = (await api('/api/admin/members')).members || []; } catch (e) { _dir = []; } } return _dir; }
    const roleOpts = (sel) => ['Member', 'Leader', 'Co-Chair', 'Chair', 'Ambassador'].map((r) => `<option ${r === sel ? 'selected' : ''}>${r}</option>`).join('');
    function renderRoster() {
      const pendEl = document.getElementById('grpPending');
      const rosEl = document.getElementById('grpRoster');
      const cnt = document.getElementById('grpMemberCount');
      const active = members.filter((m) => m.status !== 'pending');
      const pending = members.filter((m) => m.status === 'pending');
      if (cnt) cnt.textContent = `${active.length ? `· ${active.length} active` : ''}${pending.length ? `${active.length ? ', ' : '· '}${pending.length} pending` : ''}`;
      if (pendEl) {
        pendEl.innerHTML = pending.length ? `<div style="background:var(--gold-soft,#f7efd5);border-radius:8px;padding:10px 12px;margin-bottom:10px">
          <div class="sub" style="font-weight:700;margin-bottom:6px">Pending join requests</div>
          ${pending.map((m) => `<div data-mid="${esc(m.id)}" style="display:flex;align-items:flex-start;gap:8px;padding:5px 0">
            <span style="flex:1"><strong>${esc(m.name)}</strong>${m.business ? ` · ${esc(m.business)}` : ''}${m.email ? `<div class="sub">${esc(m.email)}</div>` : ''}${m.message ? `<div class="sub">“${esc(m.message)}”</div>` : ''}</span>
            <button type="button" class="btn btn--forest btn--sm" data-approve>Approve</button>
            <button type="button" class="btn btn--ghost btn--sm" data-decline style="color:var(--red)">Decline</button>
          </div>`).join('')}</div>` : '';
        pendEl.querySelectorAll('[data-mid]').forEach((row) => {
          const m = members.find((x) => x.id === row.dataset.mid);
          // Approve/Decline saves on the spot (Felicia, Jul 29) — the old
          // behaviour only updated the screen and silently needed Save group.
          const persist = async (label) => {
            const gid = form.querySelector('[name="id"]')?.value || '';
            if (!gid) { note('Save the group once first, then approve join requests.'); return false; }
            try {
              await api(`/api/admin/groups/${encodeURIComponent(gid)}/members`, { method: 'POST', body: JSON.stringify({ members }) });
              note(label, true);
              return true;
            } catch (err) { note('Could not save that — please try again.'); return false; }
          };
          row.querySelector('[data-approve]')?.addEventListener('click', async (e) => {
            e.preventDefault();
            const prev = m.status;
            m.status = 'active'; renderRoster();
            if (!await persist(`${m.name} approved ✓`)) { m.status = prev; renderRoster(); }
          });
          row.querySelector('[data-decline]')?.addEventListener('click', async (e) => {
            e.preventDefault();
            if (!confirm(`Decline ${m.name}'s request to join this group?`)) return;
            const before = members.slice();
            members = members.filter((x) => x.id !== m.id); renderRoster();
            if (!await persist(`${m.name}'s request declined`)) { members = before; renderRoster(); }
          });
        });
      }
      if (rosEl) {
        /* Diana, Sep 24 2026, via Felicia: "If there are 2 co-leaders, Diana
           would like them to both be able to sign in with their own email
           address." Any number of them always could — groupsLedBy() takes
           every roster Leader/Chair/Co-Chair, and normalizeGroupMembers has
           always stored an email on each one. This row was simply the only
           place that never asked for it, so a leader typed in by hand had no
           address anywhere and was locked out. Valley Senior Resource Network
           is the case in point: Marcia and Sandy both sit on it as Leaders
           with nothing to sign in with.

           The box appears only on the leader roles, because a group of sixty
           members does not need sixty email boxes. Somebody added from the
           directory already signs in with their own member login, so their
           row says so rather than asking for an address it does not need. */
        const LEADS = (role) => /^(leader|chair|co-chair)$/i.test(String(role || ''));
        /* A row no group email can reach (Felicia, Nov 17 2026: she and Diana
           were added from listings with no address, so Sheryl's invite skipped
           them). Known once the directory has loaded; a box on the row fixes
           it there and then. */
        const dirEmail = new Map((_dir || []).map((d) => [d.id, d.email || '']));
        const unreachable = (m) => !!_dir && !String(m.email || '').includes('@') && !String(dirEmail.get(m.memberId) || '').includes('@');
        if (!_dir && active.some((m) => m.memberId)) directory().then(() => renderRoster());
        rosEl.innerHTML = active.length ? active.map((m) => `<div data-mid="${esc(m.id)}" style="padding:6px 0;border-bottom:1px solid var(--line,#eee)">
          <div style="display:flex;align-items:center;gap:8px">
            <span style="flex:1"><strong>${esc(m.name)}</strong>${m.business ? ` <span class="sub">· ${esc(m.business)}</span>` : ''}${m.memberId ? '' : ' <span class="sub">(manual)</span>'}</span>
            <select class="admin-select" data-role style="padding:3px 6px">${roleOpts(m.role)}</select>
            <button type="button" class="btn btn--ghost btn--sm" data-remove style="color:var(--red)">Remove</button>
          </div>
          ${LEADS(m.role) ? (m.memberId
            ? `<div class="sub" style="margin:4px 0 2px 2px">Signs in with their own member login — nothing to add here.</div>`
            : `<div style="display:flex;align-items:center;gap:8px;margin:4px 0 2px 2px">
                 <label class="sub" for="gmEmail-${esc(m.id)}" style="flex:none">Sign-in email</label>
                 <input id="gmEmail-${esc(m.id)}" class="admin-select" data-email type="email" maxlength="160"
                        style="flex:1;max-width:320px;padding:3px 6px" placeholder="name@example.com"
                        value="${esc(m.email || '')}">
                 ${m.email ? '' : '<span class="sub" style="color:var(--red)">No address — they cannot open their Manage group page.</span>'}
               </div>`) : (unreachable(m) ? `<div style="display:flex;align-items:center;gap:8px;margin:4px 0 2px 2px;flex-wrap:wrap">
                 <span class="sub" style="color:var(--red)">No email on file — group emails skip them.</span>
                 <input class="admin-select" data-email type="email" maxlength="160" style="flex:1;max-width:280px;padding:3px 6px" placeholder="Add their email">
               </div>` : '')}
        </div>`).join('') : '<p class="sub" style="margin:4px 0">No members yet — add from the directory or manually below.</p>';
        rosEl.querySelectorAll('[data-mid]').forEach((row) => {
          const m = members.find((x) => x.id === row.dataset.mid);
          // Re-render on a role change so the email box appears the moment
          // somebody is made a leader, and goes away when they are not.
          row.querySelector('[data-role]')?.addEventListener('change', async (e) => { m.role = e.target.value; renderRoster(); await persistRoster(`${m.name} is now ${m.role}`); renderRoster(); });
          row.querySelector('[data-email]')?.addEventListener('input', (e) => { m.email = e.target.value.trim(); });
          row.querySelector('[data-email]')?.addEventListener('change', async () => { await persistRoster(`${LEADS(m.role) ? 'Sign-in email' : 'Email'} for ${m.name}`); renderRoster(); });
          row.querySelector('[data-remove]')?.addEventListener('click', async () => {
            if (!confirm(`Take ${m.name} off this group?`)) return;
            const before = members.slice();
            members = members.filter((x) => x.id !== m.id); renderRoster();
            if (!await persistRoster(`${m.name} removed`)) { members = before; }
            renderRoster();
          });
        });
      }
    }
    async function addMember(entry) {
      // The same person from the same listing is already there; a second
      // person from that business is not (Nov 17 2026 — people, not companies).
      const same = (m) => String(m.name || '').trim().toLowerCase() === String(entry.name || '').trim().toLowerCase()
        && (entry.memberId ? m.memberId === entry.memberId : !m.memberId);
      if (members.some(same)) { note(`${entry.name} is already in the group.`); return; }
      const row = Object.assign({ id: 'gm-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36), role: 'Member', status: 'active', source: entry.memberId ? 'admin' : 'manual' }, entry);
      members.push(row);
      renderRoster();
      if (!await persistRoster(`${entry.name} added`)) { members = members.filter((x) => x.id !== row.id); }
      renderRoster();
    }
    const searchEl = document.getElementById('grpMemberSearch');
    const suggEl = document.getElementById('grpMemberSuggest');
    if (searchEl && suggEl) {
      // People by name (Michael, Nov 17 2026: "add people to the groups by
      // name, not just company"): the listing's contact and its "Meet the
      // team" people each come up on their own, with the business beside them.
      searchEl.addEventListener('input', async () => {
        if (searchEl.value.trim().length < 2) { suggEl.hidden = true; return; }
        const list = WVPeople.searchPeople(await directory(), searchEl.value, 10);
        suggEl.innerHTML = list.length ? list.map((p, i) => `<button type="button" data-pick="${i}">${WVPeople.suggestionHtml(p)}</button>`).join('')
          : '<button type="button" disabled><span>Nobody by that name in the directory — use “Add someone who isn\'t in the directory” below.</span></button>';
        suggEl.hidden = false;
        suggEl.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => {
          const p = list[+b.dataset.pick]; if (!p) return;
          searchEl.value = ''; suggEl.hidden = true;
          addMember(WVPeople.rowFor(p));
        }));
      });
      document.addEventListener('click', (e) => { if (!e.target.closest('#grpMemberSearch,#grpMemberSuggest')) suggEl.hidden = true; });
    }
    const manualBtn = document.getElementById('grpManualAdd');
    if (manualBtn) manualBtn.addEventListener('click', () => {
      const nm = document.getElementById('grpManualName');
      if (!nm.value.trim()) { note('Enter a name to add.'); return; }
      addMember({ memberId: null, name: nm.value.trim(), business: document.getElementById('grpManualBiz').value.trim(), email: document.getElementById('grpManualEmail').value.trim() });
      nm.value = ''; document.getElementById('grpManualBiz').value = ''; document.getElementById('grpManualEmail').value = '';
    });

    // ── Group manager picker (optional autofill from the directory) ──
    let managerMemberId = null;
    const mgrSearch = document.getElementById('grpMgrSearch');
    const mgrSugg = document.getElementById('grpMgrSuggest');
    if (mgrSearch && mgrSugg) {
      mgrSearch.addEventListener('input', async () => {
        if (mgrSearch.value.trim().length < 2) { mgrSugg.hidden = true; return; }
        const list = WVPeople.searchPeople(await directory(), mgrSearch.value, 10);
        mgrSugg.innerHTML = list.length ? list.map((p, i) => `<button type="button" data-mgr="${i}">${WVPeople.suggestionHtml(p)}</button>`).join('') : '<button type="button" disabled><span>No matches</span></button>';
        mgrSugg.hidden = false;
        mgrSugg.querySelectorAll('[data-mgr]').forEach((b) => b.addEventListener('click', () => {
          const p = list[+b.dataset.mgr]; if (!p) return;
          const m = (_dir || []).find((x) => x.id === p.memberId); if (!m) return;
          managerMemberId = m.id;
          document.getElementById('grpMgrName').value = p.person || m.contactName || m.name || '';
          document.getElementById('grpMgrEmail').value = m.email || '';
          const mgrPh = document.getElementById('grpMgrPhone');
          if (mgrPh && !mgrPh.value) mgrPh.value = m.phone || '';
          mgrSearch.value = ''; mgrSugg.hidden = true;
        }));
      });
      document.addEventListener('click', (e) => { if (!e.target.closest('#grpMgrSearch,#grpMgrSuggest')) mgrSugg.hidden = true; });
    }

    /* ── Meetings & events for the open group (Felicia, Aug 24 2026) ───────
       "I should be able to go into groups and click Manage… so I can add items
       to the group like meetings and messages." Messages already lived here
       (📣 Email group members). Meetings meant leaving for Admin → Events and
       remembering to set the Host group — or borrowing the leader's own view.
       Everything below writes an ordinary event with this group's host fields
       already filled in, and carries the monthly generator that until now
       existed ONLY on the leader's side of the site. */
    let currentGroup = null;
    let gmLastCreated = [];               // ids from the last save, for Undo
    let gEvents = { upcoming: [], past: [] };
    let showPast = false, showAllUp = false;
    let albumsByEvent = new Map();        // eventId → album (id, count)
    let compose = { subject: '', body: '', eventId: null };

    const gmEl = (id) => document.getElementById(id);
    const fmtD = (s) => { const d = s ? new Date(s + 'T12:00:00') : null; return d && !isNaN(d) ? d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : (s || 'no date'); };
    function gmSay(html, ok) {
      const m = gmEl('gmMsg'); if (!m) return;
      m.hidden = false; m.innerHTML = html;
      m.style.color = ok ? 'var(--green-deep,#1E5631)' : 'var(--red,#b3261e)';
    }
    /* How often (Michael, Nov 17 2026: "If it's the first Wednesday of the
       month, they need to be able to select that as an option with a popup
       calendar and visible options"). js/group-tools.js draws the choices and
       a month calendar of every date it will add. */
    const gmRecur = gmEl('gmRecur') && window.WVRecur ? WVRecur.mount(gmEl('gmRecur'), { dateInput: gmEl('gmDate') }) : null;
    function closeMeetingBox() {
      const box = gmEl('grpMeetingBox'); if (box) box.hidden = true;
      const m = gmEl('gmMsg'); if (m) m.hidden = true;
      gmLastCreated = [];
    }
    function openMeetingBox() {
      if (!currentGroup) return;
      ['gmTitle', 'gmDate', 'gmTime', 'gmEndTime', 'gmVenue', 'gmAddress', 'gmSummary', 'gmRsvpEmail']
        .forEach((id) => { const el = gmEl(id); if (el) el.value = ''; });
      gmEl('gmTitle').value = currentGroup.name || '';
      gmEl('gmCategory').value = 'Networking';
      gmEl('gmRsvp').checked = false;
      gmEl('gmRsvpEmailWrap').hidden = true;
      if (gmRecur) gmRecur.reset();
      const m = gmEl('gmMsg'); if (m) m.hidden = true;
      gmLastCreated = [];
      const box = gmEl('grpMeetingBox');
      if (box) { box.hidden = false; box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
      gmEl('gmTitle').focus();
    }
    // This group's events, from the same list the Events page reads.
    async function loadGroupEvents() {
      gEvents = { upcoming: [], past: [] };
      if (!currentGroup) return false;
      let all = [];
      try { all = (await api('/api/admin/events')).events || []; } catch (err) { return false; }
      const slug = currentGroup.slug;
      const mine = all.filter((e) => e.groupSlug === slug || e.hostSlug === slug);
      const today = new Date().toLocaleDateString('en-CA');
      gEvents.upcoming = mine.filter((e) => (e.date || '') >= today).sort((x, y) => String(x.date).localeCompare(String(y.date)));
      gEvents.past = mine.filter((e) => (e.date || '') < today).sort((x, y) => String(y.date).localeCompare(String(x.date)));
      try {
        const albums = (await api('/api/albums')).albums || [];
        albumsByEvent = new Map(albums.filter((al) => al.eventId).map((al) => [al.eventId, al]));
      } catch (err) { albumsByEvent = new Map(); }
      return true;
    }
    const photoBtn = (e) => {
      const al = albumsByEvent.get(e.id);
      return `<label class="btn btn--ghost btn--sm" style="cursor:pointer" title="Add as many photos as you like — they go into this meeting's album">📷 Add photos${al && al.count ? ` (${al.count})` : ''}<input type="file" accept="image/*" multiple hidden data-evphotos="${esc(e.id)}"></label>`;
    };
    const evRow = (e, isPast) => {
      const pend = (e.status || 'approved') !== 'approved'
        ? ` <span class="pill pill--pending" title="Not on the public calendar yet">${esc(e.status || '')}</span>` : '';
      return `<div class="grp-ev" data-gev="${esc(e.id)}">
        <span style="flex:1;min-width:220px"><strong>${esc(e.title)}</strong>${pend}<div class="sub">${esc(fmtD(e.date))}${e.time ? ' · ' + esc(e.time) : ''}${e.venue ? ' · ' + esc(e.venue) : ''}</div></span>
        ${isPast ? '' : `<button type="button" class="btn btn--ghost btn--sm" data-gmail title="Email the group about this meeting — with Add to calendar buttons">✉️ Email the group about it</button>`}
        ${photoBtn(e)}
        <a class="btn btn--ghost btn--sm" href="events.html?focus=${encodeURIComponent(e.id)}">Edit</a>
        <button type="button" class="btn btn--ghost btn--sm" data-gdel style="color:var(--red)">Remove</button>
      </div>`;
    };
    function drawGroupEvents() {
      const host = gmEl('grpEventList'); if (!host || !currentGroup) return;
      const { upcoming, past } = gEvents;
      const LIMIT = 8;
      const shownUp = showAllUp ? upcoming : upcoming.slice(0, LIMIT);
      host.innerHTML = `<h5 style="margin:6px 0 4px;font-size:1rem">Coming up${upcoming.length ? ` (${upcoming.length})` : ''}</h5>`
        + (upcoming.length ? shownUp.map((e) => evRow(e, false)).join('')
          : '<p class="sub" style="margin:4px 0">Nothing coming up — use <strong>＋ Add a meeting</strong>.</p>')
        + (upcoming.length > LIMIT ? `<button type="button" class="btn btn--ghost btn--sm" data-allup style="margin-top:8px">${showAllUp ? 'Show fewer' : `Show all ${upcoming.length} coming up ▾`}</button>` : '')
        // "If there are future meetings set, it should show them or at least
        // provide an expansion option and not just '13 past meetings not
        // shown.'" (Michael, Nov 17 2026)
        + (past.length ? `<div style="margin-top:14px"><button type="button" class="btn btn--ghost btn--sm" data-past aria-expanded="${showPast}">${showPast ? 'Hide past meetings ▴' : `Show ${past.length} past meeting${past.length === 1 ? '' : 's'} ▾`}</button></div>`
          + (showPast ? `<h5 style="margin:10px 0 4px;font-size:1rem">Past meetings (newest first)</h5>${past.map((e) => evRow(e, true)).join('')}` : '') : '');
      host.querySelector('[data-allup]')?.addEventListener('click', () => { showAllUp = !showAllUp; drawGroupEvents(); });
      host.querySelector('[data-past]')?.addEventListener('click', () => { showPast = !showPast; drawGroupEvents(); });
      bindEventRows(host);
    }
    function bindEventRows(host) {
      host.querySelectorAll('[data-gev]').forEach((row) => {
        const ev = [...gEvents.upcoming, ...gEvents.past].find((x) => x.id === row.dataset.gev); if (!ev) return;
        row.querySelector('[data-gdel]')?.addEventListener('click', async () => {
          if (!confirm(`Remove "${ev.title}" on ${fmtD(ev.date)} from the calendar?\n\nThis deletes that one date. Other dates stay.`)) return;
          try { await api('/api/admin/events/' + encodeURIComponent(ev.id), { method: 'DELETE' }); renderGroupEvents(); }
          catch (err) { alert('Could not remove that meeting.'); }
        });
        row.querySelector('[data-gmail]')?.addEventListener('click', () => { compose.eventId = ev.id; showTab('email'); });
      });
      host.querySelectorAll('[data-evphotos]').forEach((inp) => inp.addEventListener('change', async (e) => {
        const files = [...e.target.files]; e.target.value = '';
        const ev = [...gEvents.upcoming, ...gEvents.past].find((x) => x.id === inp.dataset.evphotos);
        if (ev && files.length) await addMeetingPhotos(ev, files);
      }));
    }
    async function renderGroupEvents() {
      const host = gmEl('grpEventList'); if (!host || !currentGroup) return;
      host.innerHTML = '<p class="sub" style="margin:4px 0">Loading meetings…</p>';
      if (!await loadGroupEvents()) { host.innerHTML = '<p class="sub" style="margin:4px 0">Could not load this group\'s meetings.</p>'; return; }
      drawGroupEvents();
      if (curTab === 'photos') renderMeetingPhotos();
    }

    /* 📷 Photos for one meeting, many at once (Michael, Nov 17 2026: "the
       ability to add multiple photos to create meeting galleries / photos
       from the events"). The album is made the first time, named after the
       meeting and tied to it, so it shows on that meeting's page and on the
       group's page. Each photo goes up in two sizes, like Admin → Photo Albums. */
    async function addMeetingPhotos(ev, files) {
      files = files.filter((f) => /^image\//.test(f.type || '')).slice(0, 60);
      if (!files.length) { note('Those weren’t photos — pick JPG or PNG files.'); return; }
      note(`Uploading ${files.length} photo${files.length === 1 ? '' : 's'} for “${ev.title}”… keep this page open.`, true);
      try {
        let al = albumsByEvent.get(ev.id);
        if (!al) {
          al = (await api('/api/admin/albums', { method: 'POST', body: JSON.stringify({ title: `${ev.title} — ${fmtD(ev.date)}`, eventId: ev.id, groupSlug: currentGroup.slug, photos: [] }) })).album;
        }
        const urls = [];
        let n = 0;
        for (const f of files) {
          n++; note(`Uploading photo ${n} of ${files.length}…`, true);
          try {
            const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ dataUrl: await downscaleImage(f, 1800, 0.85) }) });
            if (!up || !up.url) continue;
            let thumb = '';
            try { thumb = (await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ dataUrl: await downscaleImage(f, 400, 0.82) }) })).url || ''; } catch (e2) {}
            urls.push({ url: up.url, thumb });
          } catch (e2) { /* skip that one */ }
        }
        if (!urls.length) { note('None of those uploaded — try smaller photos.'); return; }
        const full = (await api('/api/albums/' + encodeURIComponent(al.id))).album;
        await api('/api/admin/albums/' + encodeURIComponent(al.id), { method: 'PATCH', body: JSON.stringify({
          title: full.title, body: full.body, cover: full.cover, eventId: full.eventId || ev.id,
          groupSlug: full.groupSlug || currentGroup.slug, locked: full.locked, photos: full.photos.concat(urls),
        }) });
        note(`✓ ${urls.length} photo${urls.length === 1 ? '' : 's'} added to “${full.title}”${urls.length < files.length ? ` (${files.length - urls.length} could not be uploaded)` : ''}. They show on the meeting's page now.`, true);
        await renderGroupEvents();
      } catch (err) { note('Could not add the photos — please try again.'); }
    }
    function renderMeetingPhotos() {
      const host = gmEl('grpMeetingPhotos'); if (!host) return;
      if (!currentGroup || !currentGroup.slug) { host.innerHTML = '<p class="sub">Save the group first, then add photos to its meetings.</p>'; return; }
      const list = [...gEvents.past.slice(0, 12), ...gEvents.upcoming.slice(0, 3)];
      host.innerHTML = list.length ? list.map((e) => {
        const al = albumsByEvent.get(e.id);
        return `<div class="grp-ev" data-gev="${esc(e.id)}">
          <span style="flex:1;min-width:220px"><strong>${esc(e.title)}</strong><div class="sub">${esc(fmtD(e.date))}${al ? ` · ${al.count} photo${al.count === 1 ? '' : 's'} · <a href="../albums/${encodeURIComponent(al.id)}" target="_blank">see the album ↗</a>` : ' · no photos yet'}</div></span>
          ${photoBtn(e)}
        </div>`;
      }).join('') : '<p class="sub">No meetings yet — add one under 📅 Meetings, then come back for its photos.</p>';
      bindEventRows(host);
    }

    /* ✉️ Email the group, laid out like an email (Michael, Nov 17 2026: "it
       needs to load like an email, not just in steps, it's too confusing").
       It replaced three pop-up boxes in a row. A meeting can be attached: its
       date, place and Add to calendar buttons go under the message. */
    function renderCompose() {
      const host = gmEl('grpCompose'); const need = gmEl('grpEmailNeedSave');
      if (!host) return;
      if (!groupId()) { if (need) need.hidden = false; host.innerHTML = ''; return; }
      if (need) need.hidden = true;
      const active = members.filter((m) => m.status !== 'pending');
      const dirEmail = new Map((_dir || []).map((m) => [m.id, m.email || '']));
      const hasEmail = (m) => !!(m.email || dirEmail.get(m.memberId));
      if (compose.eventId === null) compose.eventId = (gEvents.upcoming[0] || {}).id || '';
      const evOpts = [...gEvents.upcoming.slice(0, 12), ...gEvents.past.slice(0, 4)];
      host.innerHTML = `<div class="grp-mail">
        <div class="grp-mail__row"><label>To</label>
          <span style="flex:1">All <strong>${active.length}</strong> member${active.length === 1 ? '' : 's'} of ${esc(currentGroup ? currentGroup.name : 'this group')}
          ${active.length ? '<button type="button" class="btn btn--ghost btn--sm" data-who style="margin-left:6px">See who</button>' : ''}</span></div>
        <div data-wholist hidden class="sub" style="padding:8px 14px 10px 94px;border-bottom:1px solid var(--line,#eee)">
          ${active.map((m) => `${esc(m.name)}${m.business ? ' · ' + esc(m.business) : ''}${hasEmail(m) ? '' : ' <span style="color:var(--red)">(no email on file — skipped)</span>'}`).join('<br>')}
        </div>
        <div class="grp-mail__row"><label for="gcSubject">Subject</label><input id="gcSubject" maxlength="160" placeholder="e.g. Our meeting this month" value="${esc(compose.subject)}"></div>
        <div class="grp-mail__row"><label for="gcEvent">Meeting</label>
          <select id="gcEvent"><option value="">No meeting attached</option>
            ${evOpts.map((e) => `<option value="${esc(e.id)}"${e.id === compose.eventId ? ' selected' : ''}>${esc(e.title)} — ${esc(fmtD(e.date))}${e.time ? ' · ' + esc(e.time) : ''}</option>`).join('')}
          </select></div>
        <textarea id="gcBody" class="grp-mail__body" maxlength="5000" placeholder="Hi everyone,&#10;&#10;Write your message here.">${esc(compose.body)}</textarea>
        <div class="grp-mail__foot">
          <button type="button" class="btn btn--forest" id="gcSend"${active.length ? '' : ' disabled'}>Send to ${active.length} member${active.length === 1 ? '' : 's'}</button>
          <span class="sub" id="gcHint"></span>
        </div>
      </div>
      <p id="gcMsg" class="sub" style="margin:10px 0 0" hidden></p>`;
      const hint = () => { gmEl('gcHint').textContent = gmEl('gcEvent').value ? 'The meeting’s date, place and “Add to calendar” buttons go under your message.' : 'Each member gets their own copy — addresses are never shared.'; };
      hint();
      host.querySelector('[data-who]')?.addEventListener('click', () => { const w = host.querySelector('[data-wholist]'); w.hidden = !w.hidden; });
      gmEl('gcSubject').addEventListener('input', (e) => { compose.subject = e.target.value; });
      gmEl('gcBody').addEventListener('input', (e) => { compose.body = e.target.value; });
      gmEl('gcEvent').addEventListener('change', (e) => { compose.eventId = e.target.value; hint(); });
      gmEl('gcSend').addEventListener('click', async (e) => {
        const out = gmEl('gcMsg');
        const say2 = (t, ok) => { out.hidden = false; out.textContent = t; out.style.color = ok ? 'var(--green)' : 'var(--red,#b3261e)'; };
        const subject = compose.subject.trim(); const message = compose.body.trim();
        if (!subject) { say2('Add a subject first.'); gmEl('gcSubject').focus(); return; }
        if (!message) { say2('Write the message first.'); gmEl('gcBody').focus(); return; }
        if (!confirm(`Send “${subject}” to the ${active.length} member${active.length === 1 ? '' : 's'} of ${currentGroup ? currentGroup.name : 'this group'} now?`)) return;
        e.target.disabled = true; const lbl = e.target.textContent; e.target.textContent = 'Sending…';
        try {
          const r = await api(`/api/admin/groups/${encodeURIComponent(groupId())}/announce`, { method: 'POST', body: JSON.stringify({ subject, message, eventId: compose.eventId || '' }) });
          compose = { subject: '', body: '', eventId: null };
          renderCompose();
          const out2 = gmEl('gcMsg'); out2.hidden = false; out2.style.color = 'var(--green)';
          out2.textContent = `✓ Sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}.`
            + ((r.sharedNames || []).length ? ` ${r.sharedNames.map((n) => n.join(' and ')).join('; ')} share one email address, so each got one copy.` : '')
            + (r.skipped ? ` Not sent to ${(r.skippedNames || []).join(', ') || r.skipped}: no email on file. Add one under Members, then send again.` : '');
        } catch (err) { say2('Could not send — please try again.'); e.target.disabled = false; e.target.textContent = lbl; }
      });
    }

    gmEl('grpAddMeeting')?.addEventListener('click', openMeetingBox);
    gmEl('gmCancel')?.addEventListener('click', closeMeetingBox);
    gmEl('gmRsvp')?.addEventListener('change', (e) => { gmEl('gmRsvpEmailWrap').hidden = !e.target.checked; });
    // This block sits INSIDE #groupForm (one form per page). Enter in a meeting
    // field would otherwise submit the group form and quietly close the panel.
    gmEl('grpMeetingBox')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); }
    });

    gmEl('gmSave')?.addEventListener('click', async (e) => {
      if (!currentGroup || !currentGroup.slug) { gmSay('Save the group first, then add its meetings.'); return; }
      const title_ = (gmEl('gmTitle').value || '').trim();
      if (!title_) { gmSay('Give the meeting a name.'); return; }
      const dates = gmRecur ? gmRecur.getDates() : (gmEl('gmDate').value ? [gmEl('gmDate').value] : []);
      if (!dates.length) { gmSay(gmRecur && gmRecur.repeating() ? 'No dates are picked — choose the first date above, or click a date in the calendar back on.' : 'Pick a date for the meeting — click the date box for a calendar.'); return; }
      const rsvp = gmEl('gmRsvp').checked;
      if (dates.length > 1 && !confirm(`Add ${dates.length} dates for "${title_}" to the Chamber calendar (${gmRecur.describe()})?`)) return;
      const base = {
        title: title_,
        category: gmEl('gmCategory').value || 'Networking',
        time: (gmEl('gmTime').value || '').trim(),
        endTime: (gmEl('gmEndTime').value || '').trim(),
        venue: (gmEl('gmVenue').value || '').trim(),
        address: (gmEl('gmAddress').value || '').trim(),
        summary: (gmEl('gmSummary').value || '').trim(),
        description: (gmEl('gmSummary').value || '').trim(),
        // The office IS the approver, so what it posts is published.
        status: 'approved', showOnCalendar: true, featured: false, homeOrder: null,
        // Same opt-in RSVP rule as the leader form (Felicia, Aug 12 2026).
        hideCta: !rsvp, ticketed: false, alsoRsvp: false, soldOut: false,
        rsvpEmail: rsvp ? ((gmEl('gmRsvpEmail').value || '').trim()
          || (gmEl('grpMgrEmail').value || '').trim()) : '',
        hostKind: 'group', hostName: currentGroup.name, hostSlug: currentGroup.slug,
        groupName: currentGroup.name, groupSlug: currentGroup.slug,
      };
      const seriesId = dates.length > 1 ? ('ser-' + Date.now().toString(36)) : null;
      const btn = e.target; btn.disabled = true; const lbl = btn.textContent; btn.textContent = 'Adding…';
      const made = []; let failed = 0;
      for (const dt of dates) {
        try {
          const r = await api('/api/admin/events', {
            method: 'POST',
            body: JSON.stringify(seriesId ? { ...base, date: dt, seriesId } : { ...base, date: dt }),
          });
          if (r && r.event && r.event.id) made.push(r.event.id);
        } catch (err) { failed++; }
      }
      btn.disabled = false; btn.textContent = lbl;
      gmLastCreated = made;
      if (!made.length) { gmSay('Could not add the meeting — please try again.'); return; }
      gmSay(`✓ ${made.length === 1 ? 'Meeting added' : made.length + ' dates added'} to the calendar under <strong>${esc(currentGroup.name)}</strong>${failed ? ` — ${failed} could not be saved` : ''}.
        <button type="button" id="gmTell" class="btn btn--gold btn--sm" style="margin-left:8px">✉️ Email the group about it</button>
        <button type="button" id="gmUndo" class="btn btn--ghost btn--sm" style="margin-left:4px">Undo</button>`, true);
      gmEl('gmTell')?.addEventListener('click', () => { compose.eventId = made[0]; showTab('email'); });
      gmEl('gmUndo')?.addEventListener('click', async (e2) => {
        if (!gmLastCreated.length) return;
        if (!confirm(`Remove the ${gmLastCreated.length} meeting${gmLastCreated.length === 1 ? '' : 's'} you just added?`)) return;
        e2.target.disabled = true;
        for (const id of gmLastCreated) { try { await api('/api/admin/events/' + encodeURIComponent(id), { method: 'DELETE' }); } catch (err) {} }
        gmLastCreated = [];
        gmSay('Removed — nothing was added to the calendar.', true);
        renderGroupEvents();
      });
      renderGroupEvents();
      // The panel stays open for Undo; only the date and the repeat reset.
      gmEl('gmDate').value = '';
      if (gmRecur) gmRecur.reset();
    });

    const fill = (g, tab) => {
      title.textContent = g ? `Manage — ${g.name}` : 'New group';
      // The open group, for the meetings builder below — it needs the slug to
      // attribute an event, which a brand-new unsaved group does not have yet.
      currentGroup = g || null;
      form.id_ = g ? g.id : '';
      form.querySelector('[name="id"]').value = g ? g.id : '';
      ['name', 'tagline', 'meetingSchedule', 'contactEmail', 'eventMatch', 'status', 'description', 'meetingNotes']
        .forEach((k) => { const el = form.querySelector(`[name="${k}"]`); if (el) el.value = g ? (g[k] || '') : (k === 'status' ? 'approved' : ''); });
      heroUrl = g ? (g.heroImage || '') : '';
      logoUrl = g ? (g.logo || '') : '';
      drawLogo();
      photos = g ? (g.photos || []).map((p) => (typeof p === 'string') ? { url: p, date: '', event: '' } : { url: p.url, date: p.date || '', event: p.event || '' }) : [];
      members = g ? (g.members || []).slice() : [];
      managerMemberId = g && g.manager ? (g.manager.memberId || null) : null;
      document.getElementById('grpMgrName').value = g && g.manager ? (g.manager.name || '') : '';
      document.getElementById('grpMgrEmail').value = g && g.manager ? (g.manager.email || '') : '';
      const grpMgrPhoneEl = document.getElementById('grpMgrPhone');
      if (grpMgrPhoneEl) grpMgrPhoneEl.value = g && g.manager ? (g.manager.phone || '') : '';
      showLeaderAccess(g);
      renderRoster();
      renderPhotos();
      // Meetings need a saved group to hang off (slug + attribution).
      const meetSec = document.getElementById('grpMeetingsSection');
      if (meetSec) meetSec.hidden = !(g && g.slug);
      const needSave = document.getElementById('grpMeetingsNeedSave');
      if (needSave) needSave.hidden = !!(g && g.slug);
      closeMeetingBox();
      compose = { subject: '', body: '', eventId: null };
      showPast = false; showAllUp = false; gEvents = { upcoming: [], past: [] };
      showTab(tab || (g && g.slug ? 'meetings' : 'page'));
      if (g && g.slug) renderGroupEvents();
      document.getElementById('grpHeroPrev').textContent = heroUrl ? '✓ hero set' : '';
      // Managing ONE group: the all-groups list hides and the management panel
      // takes the top of the page (Michael, Aug 19 call — "bring the
      // management to the very top… no need to list the other groups").
      const listPanel = document.getElementById('grpListPanel');
      const editor = document.getElementById('grpEditorPanel');
      if (listPanel) listPanel.hidden = true;
      if (editor) { editor.hidden = false; editor.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    };
    const backToList = () => {
      const listPanel = document.getElementById('grpListPanel');
      const editor = document.getElementById('grpEditorPanel');
      if (editor) editor.hidden = true;
      if (listPanel) { listPanel.hidden = false; listPanel.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      loadList();
    };
    document.getElementById('grpBackBtn')?.addEventListener('click', backToList);
    document.getElementById('grpReset').addEventListener('click', () => fill(null));
    document.getElementById('grpNewBtn')?.addEventListener('click', () => fill(null));

    // ✉ Locked-out group leader → email them a password-reset link. Uses the
    // public forgot-password flow, so it works whether or not their login was
    // ever set up ("no account" is reported instead of silently doing nothing).
    // 👁 See the leader's view — same dialog as Members, reachable from where
    // the office actually starts (Groups → Manage). Resolves the manager's
    // email to their member record; falls back to any roster Leader who has one.
    document.getElementById('grpLeaderView')?.addEventListener('click', async (e) => {
      const out = document.getElementById('grpMgrResetMsg');
      const addr = (document.getElementById('grpMgrEmail').value || '').trim().toLowerCase();
      const mgrName = (document.getElementById('grpMgrName').value || '').trim();
      if (!addr) { if (out) out.textContent = 'Add the manager email above first (or use Members → 👁 See their view).'; return; }
      e.target.disabled = true; const lbl = e.target.textContent; e.target.textContent = 'Opening…';
      try {
        if (out) out.textContent = '';
        await openMemberView(addr, mgrName || addr);
      } catch (err) {
        if (out) {
          out.innerHTML = /no-login|404/.test(err.message || '')
            ? `<strong>${esc(addr)}</strong> has no website login yet, so there's no view to open. Use <strong>✉ Send password-reset email</strong> above (or Members → ➕ Create login) to set one up first.`
            : 'Could not open that view — please try again.';
        }
      }
      e.target.disabled = false; e.target.textContent = lbl;
    });

    document.getElementById('grpMgrReset')?.addEventListener('click', async (e) => {
      const addr = (document.getElementById('grpMgrEmail').value || '').trim();
      const out = document.getElementById('grpMgrResetMsg');
      if (!addr) { out.textContent = 'Enter the manager email first.'; return; }
      if (!confirm(`Email a password-reset link to ${addr}?\n\nThe link lets them set a new password and expires in 1 hour.`)) return;
      e.target.disabled = true;
      try {
        await api('/api/auth/forgot', { method: 'POST', body: JSON.stringify({ email: addr }) });
        out.textContent = `✓ Reset link sent to ${addr} (tell them to check spam too).`;
      } catch (err) { out.textContent = 'Could not send: ' + (err.message || 'error'); }
      e.target.disabled = false;
    });

    /* Whether the group's own leader can run it without the office (Diana,
       Sep 4 2026). The leader portal is already built — this only reports
       whether THIS group's leader reaches it, because the manager email is
       what decides that and nothing here ever said so. */
    function leaderCell(a) {
      if (!a || !a.email) return '<span class="sub" title="Add a Manager email below and the leader gets their own Manage group page">— no leader email</span>';
      if (a.canManage === false) return `<span class="pill pill--pending" title="${esc(a.email)} has no sign-in yet — Members → find them → 🔑 Logins → Give them access">no sign-in yet</span>`;
      if (a.canManage === null) return `<span class="sub">${esc(a.email)}</span>`;
      return `<span class="pill pill--approved" title="${esc(a.email)} signs in and manages this group themselves">yes</span>`;
    }
    function showLeaderAccess(g) {
      const el = document.getElementById('grpLeaderAccess'); if (!el) return;
      const a = (g && g.leaderAccess) || null;
      if (!g || !g.id) { el.textContent = ''; return; }

      /* With co-leaders, naming only the first one is worse than saying
         nothing: the office sets the second address and the panel keeps
         reporting the first, so there is no way to tell it took. List them. */
      const leaders = (a && Array.isArray(a.leaders)) ? a.leaders : [];
      if (leaders.length > 1) {
        const line = (l) => {
          const who = esc(l.name || l.email || 'This leader');
          const how = l.via === 'listing' ? 'their own member login' : esc(l.email);
          if (l.canManage === false) {
            return `<li><strong>${who}</strong> — ${how} has no sign-in yet. `
              + 'Give them one under <strong>Members</strong> → their business → <strong>🔑 Logins</strong>.</li>';
          }
          if (l.canManage === null) return `<li><strong>${who}</strong> — ${how}.</li>`;
          return `<li><strong>${who}</strong> manages this group with ${how}. ✓</li>`;
        };
        el.innerHTML = `<strong>${leaders.length} people can manage this group.</strong>`
          + `<ul style="margin:6px 0 0 18px">${leaders.map(line).join('')}</ul>`;
        return;
      }

      if (!a || !a.email) {
        el.innerHTML = `<strong>${esc(a && a.name ? a.name : 'This group\u2019s leader')} cannot manage this group yet.</strong> `
          + 'Put their email address in <strong>Manager email</strong> above and save — they can then add and remove members, '
          + 'email the roster, post the group\u2019s meetings and see RSVPs, all from their own sign-in. '
          // Manager email holds one person. Co-leaders go on the roster, which
          // is the route the office reaches for when there are two of them.
          + 'For a second or third leader, set their role to <strong>Leader</strong>, <strong>Chair</strong> or '
          + '<strong>Co-Chair</strong> in <strong>Members</strong> below and fill in the <strong>Sign-in email</strong> '
          + 'box that appears on their row.';
      } else if (a.canManage === false) {
        el.innerHTML = `<strong>${esc(a.email)} has no sign-in yet.</strong> Give them one under `
          + '<strong>Members</strong> → find their business → <strong>🔑 Logins</strong> → <strong>Give them access</strong>. '
          + 'Until then they cannot reach their Manage group page.';
      } else {
        el.innerHTML = `<strong>${esc(a.name || a.email)} manages this group themselves.</strong> `
          + 'They sign in at <strong>Member sign-in</strong> and get <em>Manage group</em> on their dashboard — roster, '
          + 'group email, meetings and RSVPs. You do not have to do it for them.';
      }
    }

    async function loadList() {
      try {
        const { groups } = await api('/api/admin/groups');
        tbody.innerHTML = groups.length ? groups.map((g) => {
          const roster = Array.isArray(g.members) ? g.members : [];
          const active = roster.filter((m) => m.status !== 'pending').length;
          const pending = roster.filter((m) => m.status === 'pending').length;
          return `
          <tr data-id="${esc(g.id)}">
            <td><a class="name" href="#" data-open>${esc(g.name)}</a><div class="sub">/groups/${esc(g.slug)}</div></td>
            <td><strong>${active}</strong>${pending ? ` <span class="pill pill--pending" title="Join requests waiting for approval — click Manage">${pending} pending</span>` : ''}</td>
            <td>${leaderCell(g.leaderAccess)}</td>
            <td class="sub">${esc(g.meetingSchedule || '—')}</td>
            <td>${g.status === 'approved' ? '<span class="pill pill--approved">live</span>' : '<span class="pill pill--pending">draft</span>'}</td>
            <td style="white-space:nowrap">
              <button type="button" data-edit class="btn btn--forest btn--sm">Manage</button>
              <a class="btn btn--ghost btn--sm" href="../groups/${esc(g.slug)}" target="_blank">View ↗</a>
              <button type="button" data-del class="btn btn--ghost btn--sm" style="color:var(--red)">Delete</button>
            </td>
          </tr>`;
        }).join('') : '<tr><td colspan="6" class="sub">No groups yet — click “+ New group”.</td></tr>';
        tbody.querySelectorAll('tr[data-id]').forEach((tr) => {
          const g = groups.find((x) => x.id === tr.dataset.id);
          tr.querySelector('[data-open]')?.addEventListener('click', (e) => { e.preventDefault(); fill(g); });
          tr.querySelector('[data-edit]')?.addEventListener('click', () => fill(g));
          tr.querySelector('[data-del]')?.addEventListener('click', async () => {
            if (!confirm(`Delete "${g.name}"? The public page goes away immediately.`)) return;
            try { await api('/api/admin/groups/' + encodeURIComponent(g.id), { method: 'DELETE' }); loadList(); }
            catch (e) { showAuthError(e); }
          });
        });
      } catch (e) { showAuthError(e); }
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const body = Object.fromEntries(fd.entries());
      if (!body.id) delete body.id;
      body.heroImage = heroUrl; body.logo = logoUrl; body.photos = photos; body.members = members;
      // phone included deliberately: normalizeGroupManager() defaults a missing
      // phone to '', so leaving it out of this payload silently wiped the
      // leader's number on every single group save.
      body.manager = {
        name: document.getElementById('grpMgrName').value.trim(),
        email: document.getElementById('grpMgrEmail').value.trim(),
        phone: (document.getElementById('grpMgrPhone')?.value || '').trim(),
        memberId: managerMemberId,
      };
      // Both Save buttons: the one at the foot of the form and the one in the
      // panel header, which lives OUTSIDE the form and reaches it via `form=`,
      // so form.querySelector would miss it and leave it live during the save.
      const btns = [...document.querySelectorAll('[type="submit"][form="groupForm"], #groupForm [type="submit"]')];
      btns.forEach((b) => { b.disabled = true; });
      try {
        const r = await api('/api/admin/groups', { method: 'POST', body: JSON.stringify(body) });
        // Stay on the group, on the same job (a new group opens on Meetings,
        // which is what is usually next). ← All groups goes back to the list.
        if (r && r.group) { fill(r.group, body.id ? curTab : 'meetings'); note('Saved ✓', true); }
        else { note('Saved ✓', true); backToList(); }
      } catch (err) { note('Save failed — check required fields.'); }
      finally { btns.forEach((b) => { b.disabled = false; }); }
    });

    loadList();
  }

  // ── Hero slider manager (add / delete / reorder) ──
  /* ── Featured events on the homepage (Felicia, Aug 19 2026 call) ──
     The homepage shows ONLY the events featured here, in this order (up to 4).
     Rendered on the Homepage Management page under the banner slides. Order
     writes homeOrder 1..n via partial PATCHes; the checkbox flips `featured`. */
  async function initFeaturedEvents() {
    const tbody = document.getElementById('feRows');
    if (!tbody) return;
    const msg = document.getElementById('feMsg');
    const cnt = document.getElementById('feCount');
    const say2 = (t) => { if (msg) msg.textContent = t || ''; };
    let events = [];
    const todayISO = new Date().toISOString().slice(0, 10);
    async function load() {
      try { events = ((await api('/api/admin/events')).events || []).filter((e) => (e.status || 'approved') === 'approved' && e.date && e.date >= todayISO); }
      catch (e) { showAuthError(e); return; }
      render();
    }
    const ord = (e) => { const n = Number(e.homeOrder); return Number.isFinite(n) && n > 0 ? n : 1e9; };
    async function persistOrder(list) {
      for (let i = 0; i < list.length; i++) {
        try { await api('/api/admin/events/' + encodeURIComponent(list[i].id), { method: 'PATCH', body: JSON.stringify({ homeOrder: i + 1 }) }); }
        catch (e) { say2('Could not save the order — please try again.'); return; }
        list[i].homeOrder = i + 1;
      }
      say2('Order saved ✓');
    }
    function render() {
      const feat = events.filter((e) => e.featured).sort((a, b) => ord(a) - ord(b) || a.date.localeCompare(b.date));
      const rest = events.filter((e) => !e.featured).sort((a, b) => a.date.localeCompare(b.date));
      if (cnt) cnt.textContent = feat.length ? `(${Math.min(feat.length, 4)} showing${feat.length > 4 ? ` of ${feat.length} featured` : ''})` : '(none — the homepage section is hidden)';
      const row = (e, i, isFeat) => `
        <tr data-id="${esc(e.id)}">
          <td style="white-space:nowrap">${isFeat ? `
            <button type="button" class="btn btn--ghost btn--sm" data-up ${i === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="btn btn--ghost btn--sm" data-down ${i === feat.length - 1 ? 'disabled' : ''}>↓</button>
            ${i < 4 ? `<strong style="margin-left:6px">#${i + 1}</strong>` : '<span class="sub" style="margin-left:6px" title="Only the top 4 show on the homepage">—</span>'}` : ''}</td>
          <td><span class="name">${esc(e.title)}</span></td>
          <td class="sub" style="white-space:nowrap">${esc(e.date)}${e.time ? ' · ' + esc(e.time) : ''}</td>
          <td><label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" data-feat ${isFeat ? 'checked' : ''}> ${isFeat ? 'Featured' : 'Add to homepage'}</label></td>
        </tr>`;
      tbody.innerHTML = (feat.length || rest.length)
        ? feat.map((e, i) => row(e, i, true)).join('')
          + (rest.length ? `<tr><td colspan="4" class="sub" style="padding-top:14px">All other upcoming events — tick one to feature it:</td></tr>` + rest.map((e) => row(e, 0, false)).join('') : '')
        : '<tr><td colspan="4" class="sub">No upcoming events on the calendar yet — create one under Events first.</td></tr>';
      tbody.querySelectorAll('tr[data-id]').forEach((tr) => {
        const e = events.find((x) => x.id === tr.dataset.id);
        const i = feat.indexOf(e);
        tr.querySelector('[data-feat]')?.addEventListener('change', async (ev2) => {
          const on = ev2.target.checked;
          ev2.target.disabled = true; // one write at a time — a double-click raced to duplicate orders
          try {
            if (on) {
              // Append after the HIGHEST existing order, not feat.length+1 —
              // gaps left by earlier unchecks made new picks collide with or
              // jump above the office's chosen order (Aug 20 2026 review).
              const nextOrd = feat.reduce((mx, x) => { const n = Number(x.homeOrder); return Math.max(mx, Number.isFinite(n) && n > 0 && n < 1e9 ? n : 0); }, 0) + 1;
              await api('/api/admin/events/' + encodeURIComponent(e.id), { method: 'PATCH', body: JSON.stringify({ featured: true, homeOrder: nextOrd }) });
              e.featured = true; e.homeOrder = nextOrd;
              say2(`"${e.title}" is on the homepage ✓`);
            } else {
              await api('/api/admin/events/' + encodeURIComponent(e.id), { method: 'PATCH', body: JSON.stringify({ featured: false, homeOrder: null }) });
              e.featured = false; e.homeOrder = null;
              // Close the gap so the survivors stay a clean 1..n.
              await persistOrder(feat.filter((x) => x !== e));
              say2(`"${e.title}" removed from the homepage.`);
            }
            render();
          } catch (err) { ev2.target.checked = !on; ev2.target.disabled = false; say2('Could not save that — please try again.'); }
        });
        tr.querySelector('[data-up]')?.addEventListener('click', async () => {
          if (i <= 0) return; [feat[i - 1], feat[i]] = [feat[i], feat[i - 1]]; await persistOrder(feat); render();
        });
        tr.querySelector('[data-down]')?.addEventListener('click', async () => {
          if (i < 0 || i >= feat.length - 1) return; [feat[i + 1], feat[i]] = [feat[i], feat[i + 1]]; await persistOrder(feat); render();
        });
      });
    }
    load();
  }

  async function initSlides() {
    mountShell('slides');
    initHomePopup(); // the homepage popup editor lives on this page now (per Diana, Jul 16)
    initFeaturedEvents(); // featured-events picker (Felicia, Aug 19 2026)
    const form = document.getElementById('slideForm');
    const msg = document.getElementById('slideMsg');
    const tbody = document.getElementById('slideRows');
    const prev = document.getElementById('slideImgPrev');
    let imageUrl = '';
    let slides = [];
    let editingId = null;                         // null = add mode; id = editing that slide
    const fTitle = document.getElementById('slideFormTitle');
    const fSubmit = document.getElementById('slideSubmit');
    const fCancel = document.getElementById('slideCancel');
    const fImgLabel = document.getElementById('slideImageLabel');
    // Seed slides store relative paths (assets/hero/…); resolve root-absolute
    // so thumbnails/previews load from /admin/ (not /admin/assets/…).
    const heroSrc = (u) => { u = String(u || ''); return /^(https?:|data:|\/)/i.test(u) ? u : '/' + u.replace(/^\.?\//, ''); };

    const imgInput = document.getElementById('slideImage');
    const showSlideImg = () => {
      if (prev) prev.innerHTML = `<img src="${esc(imageUrl)}" alt="" style="max-width:260px;border-radius:8px;margin-top:8px">`;
      msg.hidden = false;
      msg.textContent = editingId ? 'New image ready — click Save changes.' : 'Image ready — add an optional title, then click Add slide.';
    };
    if (imgInput) imgInput.addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      msg.hidden = false; msg.textContent = 'Uploading image…';
      try {
        const dataUrl = await downscaleImage(f, 1800, 0.85);
        const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl, name: f.name || '' }) });
        imageUrl = up.url;
        showSlideImg();
      } catch (err) { msg.textContent = 'Image upload failed (PNG/JPG, ≤2.5MB).'; }
    });
    if (imgInput && !imgInput._libAdded) {
      imgInput._libAdded = true;
      const lb = document.createElement('button');
      lb.type = 'button'; lb.className = 'btn btn--ghost btn--sm'; lb.style.marginTop = '6px';
      lb.textContent = '📁 Choose from library';
      lb.addEventListener('click', async () => {
        const urls = await pickImage({ title: 'Choose a banner image' });
        if (urls && urls[0]) { imageUrl = urls[0]; showSlideImg(); }
      });
      imgInput.insertAdjacentElement('afterend', lb);
    }

    // Switch the form between "add" and "edit" modes.
    function startEdit(s) {
      editingId = s.id;
      imageUrl = '';                              // empty = keep current image unless a new one is uploaded
      if (form) { form.title.value = (s.title && s.title !== 'Hero slide') ? s.title : ''; form.linkUrl.value = s.linkUrl || ''; }
      if (imgInput) imgInput.value = '';
      if (prev) prev.innerHTML = `<img src="${esc(heroSrc(s.imageUrl))}" alt="" style="max-width:260px;border-radius:8px;margin-top:8px"><div class="sub" style="margin-top:4px">Current image — upload a new one only if you want to replace it.</div>`;
      if (fTitle) fTitle.textContent = 'Edit slide';
      if (fSubmit) fSubmit.textContent = 'Save changes';
      if (fCancel) fCancel.hidden = false;
      if (fImgLabel) fImgLabel.innerHTML = 'Replace image <span class="sub">(optional — leave blank to keep the current image)</span>';
      msg.hidden = true; msg.textContent = '';
      form?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    function resetForm() {
      editingId = null; imageUrl = '';
      if (form) form.reset();
      if (prev) prev.innerHTML = '';
      if (fTitle) fTitle.textContent = 'Add a slide';
      if (fSubmit) fSubmit.textContent = 'Add slide';
      if (fCancel) fCancel.hidden = true;
      if (fImgLabel) fImgLabel.innerHTML = 'Slide image <span class="sub">(required — for best results, upload a wide landscape photo)</span>';
    }
    if (fCancel) fCancel.addEventListener('click', () => { resetForm(); msg.hidden = true; });

    async function persistOrder() {
      try { await api('/api/admin/slides/reorder', { method: 'POST', body: JSON.stringify({ order: slides.map((s) => s.id) }) }); }
      catch (e) { showAuthError(e); }
    }
    async function load() {
      try { slides = (await api('/api/admin/slides')).slides || []; render(); }
      catch (e) { showAuthError(e); }
    }
    function render() {
      if (!slides.length) {
        tbody.innerHTML = '<tr><td colspan="4" class="sub">No slides yet — the homepage banner stays solid green until you add one above.</td></tr>';
        return;
      }
      tbody.innerHTML = slides.map((s, i) => `
        <tr data-id="${esc(s.id)}">
          <td style="white-space:nowrap">
            <button type="button" class="btn btn--ghost btn--sm" data-up ${i === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="btn btn--ghost btn--sm" data-down ${i === slides.length - 1 ? 'disabled' : ''}>↓</button>
          </td>
          <td>${s.imageUrl ? `<img src="${esc(heroSrc(s.imageUrl))}" alt="" style="width:120px;height:64px;object-fit:cover;border-radius:6px;border:1px solid var(--line,#ddd)">` : '<span class="sub">no image</span>'}</td>
          <td><span class="name">${esc(s.title || 'Banner slide')}</span>${s.linkUrl ? `<div class="sub">${esc(s.linkUrl)}</div>` : ''}${s.status !== 'approved' ? ' <span class="pill pill--pending">draft</span>' : ''}</td>
          <td style="white-space:nowrap">
            <button type="button" class="btn btn--ghost btn--sm" data-edit>Edit</button>
            <button type="button" class="btn btn--ghost btn--sm" data-del style="color:var(--red)">Delete</button>
          </td>
        </tr>`).join('');
      tbody.querySelectorAll('tr[data-id]').forEach((tr, i) => {
        const id = tr.dataset.id;
        tr.querySelector('[data-up]')?.addEventListener('click', async () => {
          if (i <= 0) return; [slides[i - 1], slides[i]] = [slides[i], slides[i - 1]]; render(); await persistOrder();
        });
        tr.querySelector('[data-down]')?.addEventListener('click', async () => {
          if (i >= slides.length - 1) return; [slides[i + 1], slides[i]] = [slides[i], slides[i + 1]]; render(); await persistOrder();
        });
        tr.querySelector('[data-edit]')?.addEventListener('click', () => startEdit(slides[i]));
        tr.querySelector('[data-del]')?.addEventListener('click', async () => {
          if (!confirm('Delete this slide from the homepage hero?')) return;
          if (editingId === id) resetForm();
          try { await api('/api/admin/posts/' + encodeURIComponent(id), { method: 'DELETE' }); load(); }
          catch (e) { showAuthError(e); }
        });
      });
    }

    if (form) form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const title = (fd.get('title') || '').trim() || 'Hero slide';
      const linkUrl = fd.get('linkUrl') || '';
      const btn = fSubmit || form.querySelector('button[type="submit"]'); btn.disabled = true;
      try {
        if (editingId) {
          // Edit existing slide: only replace the image if a new one was uploaded.
          const patch = { title, linkUrl };
          if (imageUrl) patch.imageUrl = imageUrl;
          await api('/api/admin/posts/' + encodeURIComponent(editingId), { method: 'PATCH', body: JSON.stringify(patch) });
          resetForm();
          await load();
          msg.hidden = false; msg.textContent = 'Slide updated ✓';
        } else {
          if (!imageUrl) { msg.hidden = false; msg.textContent = 'Upload a slide image first.'; return; }
          await api('/api/admin/posts', { method: 'POST', body: JSON.stringify({ type: 'slide', title, linkUrl, imageUrl, status: 'approved' }) });
          resetForm();
          await load();           // new slide sorts to the end (no sortOrder yet)
          await persistOrder();   // lock in 0..n so its order is explicit
          msg.hidden = false; msg.textContent = 'Slide added ✓';
        }
      } catch (err) { msg.hidden = false; msg.textContent = editingId ? 'Could not update slide.' : 'Could not add slide.'; }
      finally { btn.disabled = false; }
    });

    load();
  }

  // ── About / Support (tech, version, support ticket to Heed via Formspree) ──
  // ── Tools: QR code maker + AI image creator (per Diana, Jul 24 2026) ──
  async function initTools() {
    mountShell('tools');
    // Like api(), but surfaces the server's friendly error message (api() only
    // reports the status code — Tools needs "not configured yet" etc. verbatim).
    async function apiMsg(pathname, opts = {}) {
      const res = await fetch(apiBase + pathname, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opts });
      if (res.status === 401 || res.status === 403) { location.href = '../auth/staff-login.html'; throw new Error('auth required'); }
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `Request failed (${res.status}).`);
      return out;
    }
    let events = [];
    try { events = (await api('/api/admin/events')).events || []; } catch (e) { showAuthError(e); return; }
    const todayISO = new Date().toISOString().slice(0, 10);
    const sorted = events.slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const upcoming = sorted.filter((e) => e.date && e.date >= todayISO);
    const past = sorted.filter((e) => !e.date || e.date < todayISO).reverse();
    const optOf = (e) => `<option value="${esc(e.id)}">${esc((e.date || 'TBA') + ' — ' + e.title)}</option>`;
    const evOptions = `<optgroup label="Upcoming">${upcoming.map(optOf).join('')}</optgroup>`
      + (past.length ? `<optgroup label="Past">${past.slice(0, 40).map(optOf).join('')}</optgroup>` : '');

    // ── QR code maker ──
    const qrEvent = document.getElementById('qrEvent');
    const qrKindWrap = document.getElementById('qrKindWrap');
    const qrKind = document.getElementById('qrKind');
    const qrCustomWrap = document.getElementById('qrCustomWrap');
    const qrUrl = document.getElementById('qrUrl');
    const qrNote = document.getElementById('qrLinkNote');
    const qrMsg = document.getElementById('qrMsg');
    const qrOut = document.getElementById('qrOut');
    qrEvent.insertAdjacentHTML('beforeend', evOptions);
    const qrTarget = () => {
      const id = qrEvent.value;
      if (!id) return (qrUrl.value || '').trim();
      return location.origin + (qrKind.value === 'tickets' ? '/checkout.html?type=ticket&event=' : '/events/view.html?id=') + encodeURIComponent(id);
    };
    const syncQrUi = () => {
      const custom = !qrEvent.value;
      qrCustomWrap.style.display = custom ? '' : 'none';
      qrKindWrap.style.display = custom ? 'none' : '';
      const t = qrTarget();
      qrNote.innerHTML = t ? `The QR code will open: <strong>${esc(t)}</strong>` : '';
    };
    [qrEvent, qrKind, qrUrl].forEach((el) => { el.addEventListener('change', syncQrUi); el.addEventListener('input', syncQrUi); });
    syncQrUi();
    document.getElementById('qrMake').addEventListener('click', async (e) => {
      const target = qrTarget();
      qrMsg.hidden = true;
      if (!target || !/^https?:\/\//i.test(target)) { qrMsg.hidden = false; qrMsg.textContent = 'Pick an event, or type a full link starting with https://'; return; }
      e.target.disabled = true; e.target.textContent = 'Creating…';
      try {
        const out = await apiMsg('/api/admin/tools/qr?data=' + encodeURIComponent(target));
        const src = qrEvent.value ? (events.find((x) => x.id === qrEvent.value) || {}).title : 'link';
        const slug = String(src || 'qr').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'qr';
        qrOut.innerHTML = `
          <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start">
            <img src="${out.png}" alt="QR code" style="width:180px;height:180px;border:1px solid var(--line,#ddd);border-radius:8px;background:#fff">
            <div style="display:flex;flex-direction:column;gap:8px">
              <a class="btn btn--forest btn--sm" download="qr-${slug}.png" href="${out.png}">⬇ Download PNG</a>
              <a class="btn btn--ghost btn--sm" download="qr-${slug}.svg" href="data:image/svg+xml;charset=utf-8,${encodeURIComponent(out.svg)}">⬇ Download SVG (crisp at any print size)</a>
              ${qrEvent.value ? '<button type="button" class="btn btn--ghost btn--sm" data-qr-attach>＋ Add to this event&#39;s images</button>' : ''}
              <span class="sub" data-qr-attach-msg></span>
            </div>
          </div>`;
        qrOut.querySelector('[data-qr-attach]')?.addEventListener('click', async (e2) => {
          e2.target.disabled = true;
          const m2 = qrOut.querySelector('[data-qr-attach-msg]');
          try {
            const up = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl: out.png }) });
            const ev2 = events.find((x) => x.id === qrEvent.value);
            const imgs = (ev2.images || []).concat(up.url);
            await api('/api/admin/events/' + encodeURIComponent(ev2.id), { method: 'PATCH', body: JSON.stringify({ images: imgs }) });
            ev2.images = imgs;
            m2.textContent = '✓ Added to the event images.';
          } catch (err) { e2.target.disabled = false; m2.textContent = 'Could not add it — try again.'; }
        });
      } catch (err) { qrMsg.hidden = false; qrMsg.textContent = err.message || 'Could not create the QR code.'; }
      finally { e.target.disabled = false; e.target.textContent = 'Create QR code'; }
    });

    // ── AI image creator (Higgsfield via the backend) ──
    const imgPromptEl = document.getElementById('imgPrompt');
    const imgAspect = document.getElementById('imgAspect');
    const imgMakeBtn = document.getElementById('imgMake');
    const imgStatus = document.getElementById('imgStatus');
    const imgMsg = document.getElementById('imgMsg');
    const imgOut = document.getElementById('imgOut');
    function renderImgResult(url) {
      imgOut.innerHTML = `
        <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start">
          <img src="${esc(url)}" alt="AI image" style="max-width:280px;max-height:340px;border-radius:8px;border:1px solid var(--line,#ddd)">
          <div style="display:flex;flex-direction:column;gap:8px;min-width:260px">
            <a class="btn btn--forest btn--sm" target="_blank" rel="noopener" href="${esc(url)}">⬇ Open full size / save</a>
            <label class="sub" style="margin:4px 0 0"><strong>Attach it to an event</strong></label>
            <select data-img-ev class="admin-select"><option value="">Choose an event…</option>${evOptions}</select>
            <select data-img-slot class="admin-select">
              <option value="images">Add to the event&#39;s images</option>
              <option value="flyer">Set as the main flyer</option>
              <option value="thumbnail">Set as the thumbnail</option>
            </select>
            <button type="button" class="btn btn--gold btn--sm" data-img-attach>＋ Attach</button>
            <span class="sub" data-img-attach-msg></span>
          </div>
        </div>`;
      imgOut.querySelector('[data-img-attach]').addEventListener('click', async (e2) => {
        const m2 = imgOut.querySelector('[data-img-attach-msg]');
        const ev2 = events.find((x) => x.id === imgOut.querySelector('[data-img-ev]').value);
        if (!ev2) { m2.textContent = 'Choose an event first.'; return; }
        e2.target.disabled = true;
        const slot = imgOut.querySelector('[data-img-slot]').value;
        const body = slot === 'images' ? { images: (ev2.images || []).concat(url) } : { [slot]: url };
        try {
          await api('/api/admin/events/' + encodeURIComponent(ev2.id), { method: 'PATCH', body: JSON.stringify(body) });
          if (slot === 'images') ev2.images = body.images; else ev2[slot] = url;
          m2.textContent = '✓ Attached — open the event to see it.';
        } catch (err) { m2.textContent = 'Could not attach — try again.'; }
        finally { e2.target.disabled = false; }
      });
    }
    imgMakeBtn.addEventListener('click', async () => {
      const prompt = imgPromptEl.value.trim();
      imgMsg.hidden = true;
      if (!prompt) { imgMsg.hidden = false; imgMsg.textContent = 'Describe the image first.'; return; }
      imgMakeBtn.disabled = true; imgStatus.textContent = 'Sending…'; imgOut.innerHTML = '';
      const done = (errText) => {
        imgMakeBtn.disabled = false; imgStatus.textContent = '';
        if (errText) { imgMsg.hidden = false; imgMsg.textContent = errText; }
      };
      try {
        const sub = await apiMsg('/api/admin/tools/image', { method: 'POST', body: JSON.stringify({ prompt, aspect: imgAspect.value }) });
        const started = Date.now();
        const poll = async () => {
          if (Date.now() - started > 240000) return done('This is taking longer than expected — please try again in a minute.');
          let st;
          try { st = await apiMsg('/api/admin/tools/image/' + encodeURIComponent(sub.requestId)); }
          catch (err) { return done(err.message || 'Could not check on the image.'); }
          if (st.status === 'completed' && st.url) { done(); renderImgResult(st.url); return; }
          if (st.ok === false) return done(st.error || 'The image could not be created.');
          imgStatus.textContent = st.status === 'queued' ? 'Waiting in line…' : 'Creating your image… (usually 30–60 seconds)';
          setTimeout(poll, 3500);
        };
        poll();
      } catch (err) { done(err.message || 'Could not start the image.'); }
    });
  }

  async function initAbout() {
    mountShell('about');
    const form = document.getElementById('supportForm');
    if (!form) return;
    const msg = document.getElementById('supportMsg');
    const endpoint = form.getAttribute('data-endpoint') || '';
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (msg) { msg.hidden = true; }
      if (!endpoint || /YOUR_FORM_ID/.test(endpoint)) {
        if (msg) { msg.hidden = false; msg.style.color = 'var(--red)'; msg.textContent = 'Support form isn’t connected yet — add your Formspree form ID (data-endpoint on the form).'; }
        return;
      }
      const btn = form.querySelector('[type="submit"]'); btn.disabled = true; const lbl = btn.textContent; btn.textContent = 'Sending…';
      try {
        const r = await fetch(endpoint, { method: 'POST', headers: { Accept: 'application/json' }, body: new FormData(form) });
        if (r.ok) { form.reset(); if (msg) { msg.hidden = false; msg.style.color = 'var(--green)'; msg.textContent = '✓ Sent — thank you! Heed will follow up by email.'; } }
        else { const d = await r.json().catch(() => ({})); throw new Error((d.errors && d.errors[0] && d.errors[0].message) || ('error ' + r.status)); }
      } catch (err) { if (msg) { msg.hidden = false; msg.style.color = 'var(--red)'; msg.textContent = 'Could not send: ' + (err.message || 'error') + '. You can also email mbowers@heedconsulting.ai.'; } }
      finally { btn.disabled = false; btn.textContent = lbl; }
    });
  }

  return { mountShell, initDashboard, initMembers, initBoardManager, initApprovals, initOrders, initLeads, initRibbon, initEvents, initContent, initAssistant, initRenewals, initUsers, initGroups, initSponsorships, initLeaderBanner, initSlides, initTools, initImages, initAlbums, initAmbassadors, initAbout, openHelp, pickImage, libraryBtn, bindLibraryBtn, api, esc, adminSrc };
})();

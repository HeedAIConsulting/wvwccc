/* ============================================================
   WVWCCC — Member portal logic (signed-in members)
   ============================================================ */
window.MemberPortal = (function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const base = (window.ChamberAPI ? ChamberAPI.url('') : '');

  async function api(pathname, opts = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    const res = await fetch(base + pathname, { credentials: 'same-origin', ...opts, headers });
    if (res.status === 401 || res.status === 403) { location.href = '../auth/member-login.html'; throw new Error('auth'); }
    if (!res.ok) throw new Error(`${pathname} → ${res.status}`);
    return res.json();
  }

  /* Take an address the way a member actually types it. Mirrors normalizeUrl
     in backend/profile-helpers.js; the server normalises again on save, this
     copy is here so the member watches the https:// appear and never wonders
     whether the box took it. See that function for what went wrong on Sep 22. */
  function tidyUrl(s) {
    const raw = String(s == null ? '' : s).trim();
    if (!raw) return '';
    if (/^\/\//.test(raw)) return 'https:' + raw;
    if (/^\//.test(raw)) return raw;
    if (/^https?:\/\//i.test(raw)) return raw;
    if (/^(mailto|tel):/i.test(raw)) return raw;
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw;   // leave it; the server drops it
    if (/^[^\s/]+\.[^\s/]+/.test(raw)) return 'https://' + raw;
    return raw;
  }

  /* Fix link boxes up as soon as the member leaves them, and again on the way
     out, so Save is never the first place they find out something was wrong. */
  function wireUrlFields(form) {
    form.querySelectorAll('[inputmode="url"]').forEach((el) => {
      el.addEventListener('blur', () => { const v = tidyUrl(el.value); if (v !== el.value) el.value = v; });
    });
  }

  async function logout() { try { await api('/api/auth/logout', { method: 'POST' }); } catch (e) {} location.href = '../index.html'; }

  const TIER_LABEL = (t) => (t || 'member').charAt(0).toUpperCase() + (t || 'member').slice(1);

  // ── Dashboard ──
  async function initDashboard() {
    let data;
    try { data = await api('/api/me'); } catch (e) { return; }
    const { user, member } = data;
    // canPost = any member with a listing may add events (leaders publish
    // immediately; others go to the office queue) — restores member self-serve.
    let isLeader = false;
    let myGroups = [];
    try { const il = await api('/api/me/is-leader'); isLeader = !!(il.canSubmit || il.leader); } catch (e) {}
    try { myGroups = (await api('/api/me/my-groups')).groups || []; } catch (e) {}
    const bindLogout = () => document.querySelectorAll('[data-logout]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); logout(); }));

    document.getElementById('welcome').textContent = member ? member.name : user.email;
    const wrap = document.getElementById('memberBody');

    if (!member) {
      wrap.innerHTML = `<div class="notice">Your login isn't linked to a directory listing yet. Contact the Chamber office at (818) 347-4737 and we'll connect it.</div>`;
      bindLogout(); return;
    }
    const status = member.status || 'approved';
    // Welcome + getting-started guide — a checklist that reflects what's actually
    // filled in, so new members know exactly how to complete their listing.
    const steps = [
      { done: !!member.logo, label: 'Add your business logo', href: 'profile.html#logo' },
      { done: !!member.tagline, label: 'Write a one-line tagline', href: 'profile.html' },
      { done: !!(member.services || member.description), label: 'Describe your services', href: 'profile.html' },
      { done: !!(member.accomplishments || member.associations), label: 'Add accomplishments & associations', href: 'profile.html' },
      { done: !!(member.social && Object.keys(member.social).length), label: 'Add your social media links', href: 'profile.html' },
      { done: !!(member.photos && member.photos.length), label: 'Upload photos to your gallery', href: 'profile.html' },
    ];
    const doneCount = steps.filter((s) => s.done).length;
    const allDone = doneCount === steps.length;
    const firstName = (member.contactName || member.name || '').split(' ')[0] || member.name;
    const gettingStarted = `
      <div class="card" style="border-left:4px solid var(--gold,#c8a24a);margin-bottom:var(--s-6)">
        <span class="kicker">Welcome to the Chamber</span>
        <h2 style="margin:4px 0 2px">Welcome, ${esc(firstName)}! 🌿</h2>
        <p class="member-tile__meta">${allDone
          ? "Your listing is complete — you're all set. You can update it anytime below."
          : `Let's get your business listing looking its best. You've completed <strong>${doneCount} of ${steps.length}</strong> steps.`}</p>
        ${allDone ? '' : `
        <div style="height:8px;background:var(--cream-deep,#f0e9d6);border-radius:99px;overflow:hidden;margin:12px 0 16px" role="progressbar" aria-valuenow="${doneCount}" aria-valuemax="${steps.length}">
          <div style="height:100%;width:${Math.round((doneCount / steps.length) * 100)}%;background:var(--green,#1E5631)"></div>
        </div>
        <ul style="list-style:none;display:grid;gap:9px;margin:0;padding:0">
          ${steps.map((s) => `<li style="display:flex;align-items:center;gap:10px">
            <span aria-hidden="true" style="flex:none;width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font-size:.78rem;${s.done ? 'background:var(--green,#1E5631);color:#fff' : 'background:var(--cream-deep,#f0e9d6);color:var(--slate-mid,#6b7a72)'}">${s.done ? '✓' : '○'}</span>
            ${s.done
              ? `<span style="color:var(--slate-mid,#6b7a72);text-decoration:line-through">${esc(s.label)}</span>`
              : `<a href="${s.href}" style="color:var(--green-ink,#12241a);font-weight:600;text-decoration:none">${esc(s.label)} →</a>`}
          </li>`).join('')}
        </ul>`}
        <div class="btn-row mt-4">
          <a class="btn btn--forest btn--sm" href="profile.html">${allDone ? 'Edit my profile' : 'Complete my profile'}</a>
          ${isLeader ? '<a class="btn btn--gold btn--sm" href="event.html">＋ Add an event to the calendar</a>' : ''}
          <button type="button" class="btn btn--ghost btn--sm" onclick="if(window.WVTour)WVTour.start('member')">Take a quick tour</button>
          <span class="member-tile__meta" style="align-self:center">Need help? Use the <strong>🛟 Support</strong> button (bottom-left).</span>
        </div>
      </div>`;
    // Groups this login leads — management sits at the VERY TOP at login
    // (Felicia call, Aug 19 2026: "they could see the events they have posted…
    // edit, delete" without hunting for an events page).
    const groupsLead = myGroups.length ? `
      <div class="card" style="border-left:4px solid var(--green,#1E5631);margin-bottom:var(--s-6)">
        <span class="kicker">Your group${myGroups.length === 1 ? '' : 's'}</span>
        <h2 style="margin:4px 0 2px">Group management</h2>
        <p class="member-tile__meta">Post and edit your group's events, see RSVPs, and manage the member list.</p>
        <div style="display:flex;flex-direction:column;gap:10px;margin-top:var(--s-4)">
          ${myGroups.map((g) => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:var(--s-3);flex-wrap:wrap;border:1px solid var(--line,#eee);border-radius:var(--r-md,10px);padding:12px 14px">
            <div>
              <strong>${esc(g.name)}</strong>
              <div class="member-tile__meta">${g.memberCount} member${g.memberCount === 1 ? '' : 's'}${g.pendingCount ? ` · <strong style="color:var(--gold,#b8893c)">${g.pendingCount} join request${g.pendingCount === 1 ? '' : 's'} waiting</strong>` : ''}</div>
            </div>
            <a class="btn btn--forest btn--sm" href="group.html?g=${encodeURIComponent(g.slug)}">Manage group →</a>
          </div>`).join('')}
        </div>
      </div>` : '';
    wrap.innerHTML = `
      ${groupsLead}
      ${gettingStarted}
      <div class="grid member-cols" style="grid-template-columns:1.4fr .9fr;gap:var(--s-6);align-items:start">
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:start;gap:var(--s-4);flex-wrap:wrap">
            <div>
              <span class="kicker">Your listing</span>
              <h2 style="margin:4px 0">${esc(member.name)}</h2>
              <div class="member-tile__meta">${esc(member.category || '')}${member.neighborhood ? ' · ' + esc(member.neighborhood) : ''}</div>
            </div>
            <span class="badge badge--${(member.tier || 'member')}">${esc(TIER_LABEL(member.tier) === 'Member' ? 'Member' : TIER_LABEL(member.tier) + ' Member')}</span>
          </div>
          <p class="mt-4">${esc(member.tagline || 'Add a tagline so neighbors know what you do.')}</p>
          ${member.description ? `<p class="member-tile__meta">${esc(member.description)}</p>` : ''}
          <div class="btn-row mt-5">
            <a class="btn btn--forest" href="profile.html">Edit my profile</a>
            <a class="btn btn--ghost" href="../members/profile.html?id=${encodeURIComponent(member.id)}" target="_blank">View public page ↗</a>
            ${isLeader ? '<a class="btn btn--gold" href="event.html">＋ Add an event</a>' : ''}
          </div>
        </div>
        <aside class="card bg-forest" style="color:#fff">
          <span class="hero__feature-label">Membership</span>
          <h3 style="color:#fff;margin-top:8px">${esc(TIER_LABEL(member.tier))}</h3>
          <p style="color:rgba(255,255,255,.85)">Status: <strong style="text-transform:capitalize">${esc(status)}</strong></p>
          <ul style="list-style:none;display:flex;flex-direction:column;gap:8px;margin-top:var(--s-3)">
            <li><a style="color:var(--gold-bright)" href="profile.html">› Update profile</a></li>
            <li><a style="color:var(--gold-bright)" href="post.html">› Post an offer / community</a></li>
            ${isLeader ? '<li><a style="color:var(--gold-bright)" href="event.html">› Add an event to the calendar</a></li>' : ''}
            <li><a style="color:var(--gold-bright)" href="../gallery.html">› Add photos to an album</a></li>
            <li><a style="color:var(--gold-bright)" href="account.html">› Change password</a></li>
            <li><a style="color:var(--gold-bright)" href="../events/index.html">› Upcoming events</a></li>
            <li><a style="color:var(--gold-bright)" href="../donate.html">› Sponsor / donate</a></li>
          </ul>
        </aside>
      </div>
      <div id="myEventsBlock" class="mt-6"></div>
      <div id="volunteerBlock" class="mt-6"></div>`;
    bindLogout();
    mountMyEvents();
    mountVolunteer();
  }

  /* ── Your events, on the dashboard ──
     The list of a member's own events lived ONLY on event.html, behind a button
     labelled "Add an event" — so the way to EDIT an event you had already
     posted was hidden behind the word "Add". Felicia hunted for the Mayors
     Luncheon twice and could not find it (Sep 1 and Sep 2 2026). It belongs
     where people look for it. */
  async function mountMyEvents() {
    const host = document.getElementById('myEventsBlock');
    if (!host) return;
    let d;
    try { d = await api('/api/me/events'); } catch (e) { return; }
    const evs = d.events || [];
    if (!evs.length && !d.canSubmit) return;          // staff / unlinked: event.html explains it
    const who = (d.identities || []).find((i) => i.kind === 'business');
    const seen = new Set();
    const rows = evs.filter((ev) => {
      const key = ev.seriesId || ev.id;
      if (seen.has(key)) return false; seen.add(key); return true;
    }).map((ev) => {
      const pending = (ev.status || 'approved') !== 'approved';
      return `<div style="display:flex;justify-content:space-between;align-items:center;gap:var(--s-3);flex-wrap:wrap;padding:10px 0;border-bottom:1px solid var(--line,#eee)">
        <div><strong>${esc(ev.title)}</strong>${pending ? ' <span class="badge badge--gold" style="font-size:.62rem;vertical-align:middle">awaiting the office</span>' : ''}
          <div class="member-tile__meta">${esc(ev.date || '')}${ev.time ? ' · ' + esc(ev.time) : ''}${ev.venue ? ' · ' + esc(ev.venue) : ''}</div></div>
        <span style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn btn--gold btn--sm" data-mydup="${esc(ev.id)}" title="Run this again on a new date — the original stays put">Duplicate</button>
          <a class="btn btn--ghost btn--sm" href="event.html?edit=${encodeURIComponent(ev.id)}">Edit</a>
        </span>
      </div>`;
    }).join('');
    host.innerHTML = `<div class="card">
      <h3 style="margin:0 0 2px">Your events on the calendar</h3>
      <p class="member-tile__meta" style="margin:0 0 10px">${who ? `Signed in as <strong>${esc(who.name)}</strong>. ` : ''}${
        evs.length ? 'Press Edit to change one.' : 'Nothing on the calendar yet.'}</p>
      ${rows}
      <div class="btn-row mt-4"><a class="btn btn--gold btn--sm" href="event.html">＋ Add an event</a>
        <a class="btn btn--ghost btn--sm" href="event-guide.html" style="align-self:center">📖 How to post an event</a></div>
    </div>`;
    // Duplicate, from the dashboard list. Same rule as the leader page: this
    // COPIES onto a new date, it does not move the original.
    host.querySelectorAll('[data-mydup]').forEach((b) => b.addEventListener('click', async () => {
      const name = (b.closest('div').querySelector('strong') || {}).textContent || 'this event';
      const date = prompt(`Copy "${name}" to which date?\n\nUse YYYY-MM-DD, e.g. ${new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)}`, '');
      if (!date) return;
      b.disabled = true; const was = b.textContent; b.textContent = 'Copying…';
      try {
        const r = await api(`/api/me/event/${encodeURIComponent(b.dataset.mydup)}/duplicate`, {
          method: 'POST', body: JSON.stringify({ date: date.trim() }),
        });
        alert(r.event && r.event.status === 'approved'
          ? `Copied to ${r.event.date} — it is on the calendar now.`
          : `Copied to ${(r.event || {}).date || date} — it is with the Chamber office for review.`);
        mountMyEvents();
      } catch (e) { alert(e.message || 'Could not copy that event.'); b.disabled = false; b.textContent = was; }
    }));
  }

  /* ── Volunteer sign-up (ambassador tracker, Felicia Jul 29 2026) ──
     "There's a way for me to sign in and say I'm volunteering for this event."
     Shows the open jobs on upcoming events, what each is worth, and the
     member's own running total and tier. */
  async function mountVolunteer() {
    const host = document.getElementById('volunteerBlock');
    if (!host) return;
    let openings = { events: [] };
    let me = { mine: [], points: 0, tier: '' };
    try {
      [openings, me] = await Promise.all([
        api('/api/me/volunteer/openings').catch(() => ({ events: [] })),
        api('/api/me/volunteer').catch(() => ({ mine: [], points: 0, tier: '' })),
      ]);
    } catch (e) { return; }
    const evs = openings.events || [];
    const mine = me.mine || [];
    // Nothing to volunteer for and no history → don't clutter the dashboard —
    // UNLESS this member is an Ambassador, in which case the tracker IS their
    // dashboard and hiding it is why Diana said (Sep 4 2026) that "the
    // Ambassadors need to access the tracker". No event has carried volunteer
    // roles yet, so until now this returned for every single person.
    if (!evs.length && !mine.length && !me.ambassador) return;
    // Points/tiers only render once the Chamber turns them on (Felicia, Jul 30
    // 2026 — "we do not have a point system at this moment"). Until then this
    // is a plain "who is covering what" sign-up sheet.
    const showPoints = !!(me.pointsOn || openings.pointsOn);

    const claimed = new Set(mine.map((m) => `${m.eventId}|${m.role}`));
    const logged = mine.filter((m) => m.status === 'logged')
      .sort((a, b) => String(b.eventDate || '').localeCompare(String(a.eventDate || '')));
    const upcomingMine = mine.filter((m) => m.status !== 'logged'
      && (!m.eventDate || m.eventDate >= new Date().toISOString().slice(0, 10)));
    const cTiers = me.contributionTiers || [];
    const presets = me.challengePresets || [];

    host.innerHTML = `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:start;gap:var(--s-4);flex-wrap:wrap">
          <div>
            <span class="kicker">Ambassadors</span>
            <h2 style="margin:4px 0">Volunteer at an event</h2>
            <p class="member-tile__meta">Pick a job and we'll put you down for it. The Chamber office sees exactly who's covering what.</p>
            <a class="btn btn--ghost btn--sm mt-2" href="ambassador-guide.html">📖 Ambassador guide</a>
          </div>
          ${showPoints ? `<div style="text-align:right">
            <div style="font-size:2rem;font-weight:700;color:var(--green-ink,#12241a);line-height:1">${esc(me.points || 0)}</div>
            <div class="member-tile__meta">points${me.tier ? ` · <strong>${esc(me.tier)}</strong>` : ''}</div>
          </div>` : ''}
        </div>

        ${upcomingMine.length ? `<div class="notice mt-4" style="border-color:var(--green)">
          <strong>You're signed up for:</strong>
          <ul style="margin:6px 0 0;padding-left:18px">
            ${upcomingMine.map((m) => `<li>${esc(m.role)} — ${esc(m.eventTitle)}${m.eventDate ? ` (${esc(m.eventDate)})` : ''}
              <button type="button" data-vcancel="${esc(m.id)}" class="btn btn--ghost btn--sm" style="margin-left:6px;color:var(--red)">Cancel</button></li>`).join('')}
          </ul></div>` : ''}

        ${evs.length ? `<div class="mt-5" style="display:flex;flex-direction:column;gap:var(--s-4)">
          ${evs.map((e) => `<div style="border:1px solid var(--line);border-radius:var(--r-md);padding:var(--s-4)">
            <strong>${esc(e.title)}</strong>
            <div class="member-tile__meta">${esc(e.date)}${e.time ? ' · ' + esc(e.time) : ''}${e.venue ? ' · ' + esc(e.venue) : ''}</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
              ${e.roles.map((r) => {
                const isMine = claimed.has(`${e.id}|${r.role}`);
                // A covered job still takes more (Sheryl, Nov 24 2026: every
                // Ambassador should be able to say they will help).
                const full = r.open <= 0;
                return `<button type="button" class="chip" ${isMine ? 'disabled' : ''}
                  data-vsign="${esc(e.id)}" data-vrole="${esc(r.role)}"
                  style="${isMine ? 'background:var(--green);color:#fff;border-color:var(--green)' : 'cursor:pointer'}"
                  title="${isMine ? "You're signed up for this" : full ? 'Covered, but more help is welcome' : (showPoints ? `${r.points} points` : 'Sign up for this job')}">
                  ${isMine ? '✓ ' : ''}${esc(r.role)}${showPoints ? ` · ${esc(r.points)} pts` : ''}${isMine ? '' : full ? ' · covered, join in' : ` · ${esc(r.open)} needed`}
                </button>`;
              }).join('')}
            </div>
          </div>`).join('')}
        </div>` : '<p class="member-tile__meta mt-4">No events need volunteers right now — check back soon.</p>'}

        ${cTiers.length ? `
        <div class="mt-6" style="border-top:1px solid var(--line,#eee);padding-top:var(--s-4)">
          <h3 style="margin:0 0 4px">Log something you did</h3>
          <p class="member-tile__meta" style="margin:0 0 12px">Not everything happens at an event. A social post, a review for a member, a Buddy check-in, a business you referred — record it here and the office sees it in the tracker.</p>
          <div class="grid grid-2" style="gap:10px">
            <div class="field" style="margin:0"><label>What kind of contribution</label>
              <select id="volTier" style="width:100%">
                <option value="">Choose one…</option>
                ${cTiers.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}
              </select>
              <p class="member-tile__meta" id="volTrack" style="margin:4px 0 0"></p>
            </div>
            <div class="field" style="margin:0"><label>When</label>
              <input id="volDate" type="date" max="${esc(new Date().toISOString().slice(0, 10))}" value="${esc(new Date().toISOString().slice(0, 10))}" style="width:100%"></div>
            ${presets.length ? `<div class="field" style="margin:0;grid-column:1/-1"><label>Start from the 30-Day Challenge <span class="member-tile__meta">(optional — fills the box below, and you can edit it)</span></label>
              <select id="volPreset" style="width:100%">
                <option value="">Or just type it yourself…</option>
                ${presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('')}
              </select></div>` : ''}
            <div class="field" style="margin:0;grid-column:1/-1"><label>What you did</label>
              <input id="volWhat" maxlength="120" placeholder="e.g. Shared the Chamber breakfast post and tagged three members" style="width:100%"></div>
            <div class="field" style="margin:0;grid-column:1/-1"><label>Anything else <span class="member-tile__meta">(optional)</span></label>
              <input id="volNote" maxlength="300" placeholder="Names, numbers, how it went" style="width:100%"></div>
          </div>
          <div class="btn-row mt-3"><button type="button" class="btn btn--forest btn--sm" id="volLog">Add to my tracker</button></div>
        </div>

        ${logged.length ? `<div class="mt-5">
          <h3 style="margin:0 0 4px">What you've logged <span class="member-tile__meta">(${logged.length})</span></h3>
          ${logged.slice(0, 20).map((m) => `<div data-logrow="${esc(m.id)}" style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--line,#eee);flex-wrap:wrap">
            <span style="flex:1;min-width:220px"><strong>${esc(m.role)}</strong>
              <div class="member-tile__meta">${esc(m.eventTitle || '')}${m.eventDate ? ' · ' + esc(m.eventDate) : ''}${showPoints && m.points ? ` · ${esc(m.points)} pts` : ''}</div>
              ${m.note ? `<div class="member-tile__meta">${esc(m.note)}</div>` : ''}</span>
            <button type="button" data-vcancel="${esc(m.id)}" class="btn btn--ghost btn--sm" style="color:var(--red)">Remove</button>
          </div>`).join('')}
          ${showPoints ? '<p class="member-tile__meta mt-3">The office reviews what you log and sets what it is worth, so points can take a few days to appear.</p>' : ''}
        </div>` : ''}` : ''}

        <p id="volMsg" class="notice mt-4" hidden></p>
        ${(() => {
          // Shifts and logged contributions are both help, but calling a Buddy
          // check-in a "shift" reads as a mistake to the person who logged it.
          const shifts = mine.length - logged.length;
          const bits = [];
          if (shifts) bits.push(`${shifts} shift${shifts === 1 ? '' : 's'}`);
          if (logged.length) bits.push(`${logged.length} other contribution${logged.length === 1 ? '' : 's'}`);
          return bits.length ? `<p class="member-tile__meta mt-4">On your record: ${bits.join(' and ')}. Thank you 🌿</p>` : '';
        })()}
      </div>`;

    const msg = document.getElementById('volMsg');
    const say = (t, bad) => { msg.hidden = !t; msg.textContent = t || ''; msg.style.borderColor = bad ? 'var(--red)' : 'var(--green)'; msg.style.color = bad ? 'var(--red)' : ''; };

    host.querySelectorAll('[data-vsign]').forEach((b) => b.addEventListener('click', async () => {
      if (b.disabled) return;
      b.disabled = true;
      try {
        const r = await fetch(base + '/api/me/volunteer', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ eventId: b.dataset.vsign, role: b.dataset.vrole }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.ok === false) { say(d.error || 'Could not sign you up.', true); b.disabled = false; return; }
        say(`You're down for "${b.dataset.vrole}" — thank you!${d.rsvp ? ' That also RSVPs you for the event; a confirmation is on its way to your email.' : ''}`);
        mountVolunteer();
      } catch (e) { say('Could not reach the Chamber right now.', true); b.disabled = false; }
    }));
    host.querySelectorAll('[data-vcancel]').forEach((b) => b.addEventListener('click', async () => {
      // A logged contribution and a booked shift are removed the same way, but
      // they are not the same thing to the person doing it.
      const isLog = !!b.closest('[data-logrow]');
      if (!confirm(isLog ? 'Remove this from your tracker?' : 'Cancel this volunteer shift? If it is your only job at this event, your RSVP is cancelled with it.')) return;
      try {
        await api('/api/me/volunteer/' + encodeURIComponent(b.dataset.vcancel), { method: 'DELETE' });
        mountVolunteer();
      } catch (e) { say(isLog ? 'Could not remove that.' : 'Could not cancel that shift.', true); }
    }));

    // ── Log a contribution that did not happen at an event ──
    const tierSel = document.getElementById('volTier');
    const track = document.getElementById('volTrack');
    if (tierSel && track) {
      // Show Diana's own "What to Track" line for whichever tier is picked, so
      // the person knows what detail is actually useful to the office.
      tierSel.addEventListener('change', () => {
        const t = (me.contributionTiers || []).find((x) => x.id === tierSel.value);
        track.textContent = t ? 'Worth noting: ' + t.track : '';
      });
    }
    // Picking a Challenge item fills the box and preselects its tier. Both stay
    // editable — the preset is a starting point, not a lock.
    const presetSel = document.getElementById('volPreset');
    if (presetSel) presetSel.addEventListener('change', () => {
      const p = (me.challengePresets || []).find((x) => x.id === presetSel.value);
      if (!p) return;
      const what = document.getElementById('volWhat');
      if (what) what.value = p.label;
      // A preset with no tier must CLEAR the picker, not leave the last one
      // standing — otherwise "Learned the Chamber website" silently keeps
      // whatever tier was chosen before it, and files under the wrong one.
      if (tierSel) { tierSel.value = p.tier || ''; tierSel.dispatchEvent(new Event('change')); }
    });

    const logBtn = document.getElementById('volLog');
    if (logBtn) logBtn.addEventListener('click', async () => {
      const body = {
        tier: (document.getElementById('volTier') || {}).value || '',
        activity: ((document.getElementById('volWhat') || {}).value || '').trim(),
        date: (document.getElementById('volDate') || {}).value || '',
        note: ((document.getElementById('volNote') || {}).value || '').trim(),
      };
      if (!body.tier) return say('Pick which kind of contribution this was.', true);
      if (!body.activity) return say('Say in a few words what you did.', true);
      logBtn.disabled = true;
      try {
        const r = await fetch(base + '/api/me/volunteer/log', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.ok === false) { say(d.error || 'Could not save that.', true); logBtn.disabled = false; return; }
        say('Added to your tracker — thank you!');
        mountVolunteer();
      } catch (e) { say('Could not reach the Chamber right now.', true); logBtn.disabled = false; }
    });
  }

  // ── Image upload helper (file → data URL → /api/me/asset → url) ──
  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file);
    });
  }
  /* A photo straight off a phone is 3-12MB and /api/me/asset turns away
     anything over 2.5MB. An iPhone photo saved to a computer is a HEIC file,
     which it does not take at all. The admin console has shrunk pictures
     before upload since July; this portal never did, so a member could not put
     her own headshot up (Marcia Israel, Oct 1 2026).

     A small PNG/JPG/GIF/WebP still goes up untouched, so a logo keeps its
     transparency and a GIF keeps moving. Anything else is redrawn in the
     browser no larger than 1800px: as a PNG when the source may be
     transparent and that fits, otherwise as a JPEG on white. A HEIC the
     browser cannot open (Chrome, Windows) gets a message saying what to do,
     instead of "Upload failed". PDFs and audio pass straight through. */
  const UPLOAD_AS_IS = /^image\/(png|jpe?g|gif|webp)$/i;
  const UPLOAD_MAX = 2400000;
  const isHeic = (f) => /^image\/hei[cf]/i.test(f.type || '') || /\.hei[cf]$/i.test(f.name || '');
  class UploadError extends Error {}
  function decodeImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('undecodable')); };
      img.src = url;
    });
  }
  const dataUrlBytes = (u) => Math.floor((u.length - u.indexOf(',') - 1) * 3 / 4);
  async function imageDataUrl(file, maxDim = 1800) {
    if (!/^image\//i.test(file.type || '') && !isHeic(file)) return fileToDataUrl(file);
    if (UPLOAD_AS_IS.test(file.type || '') && file.size <= UPLOAD_MAX) return fileToDataUrl(file);
    let img;
    try { img = await decodeImage(file); }
    catch (e) {
      throw new UploadError(isHeic(file)
        ? 'That is an iPhone photo (HEIC), and this browser cannot open it. Upload it from the iPhone itself, which sends it as a JPG, or open it on your computer and save a copy as JPG, then choose that.'
        : 'This browser could not open that file as a picture. Save it as a JPG or PNG and try again.');
    }
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    const ctx = c.getContext('2d');
    if (/^image\/(png|gif|webp)$/i.test(file.type || '')) {
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const png = c.toDataURL('image/png');
      if (dataUrlBytes(png) <= UPLOAD_MAX) return png;
      ctx.clearRect(0, 0, c.width, c.height);
    }
    ctx.fillStyle = '#fff'; // JPEG has no transparency; a clear background would turn black
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  }
  const uploadFailed = (err, what) => (err instanceof UploadError) ? err.message : `${what} failed (PNG/JPG, max ~2.5MB).`;
  async function uploadImage(file, kind) {
    const dataUrl = await imageDataUrl(file);
    const res = await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind, dataUrl }) });
    return res.url; // e.g. /api/assets/asset-xxxx
  }

  // ── Edit profile (rich) ──
  async function initProfile() {
    let data; try { data = await api('/api/me'); } catch (e) { return; }
    const m = data.member;
    const form = document.getElementById('profileForm');
    if (!m) { form.innerHTML = '<div class="notice">No listing linked to your account yet — contact the Chamber.</div>'; return; }
    const msg = document.getElementById('profileMsg');

    // scalar fields
    form.querySelectorAll('[data-field]').forEach((el) => { el.value = m[el.dataset.field] || ''; });
    // categories (choose up to 3) — primary is the first
    let catList = [];
    try { catList = (await api('/api/categories')).categories || []; } catch (e) {}
    const picker = document.getElementById('categoryPicker');
    const selected = (Array.isArray(m.categories) && m.categories.length) ? m.categories.slice(0, 3) : (m.category ? [m.category] : []);
    function renderCats() {
      if (!picker) return;
      const optsFor = (sel) => '<option value="">— none —</option>'
        + catList.map((c) => `<option ${c === sel ? 'selected' : ''}>${esc(c)}</option>`).join('')
        + ((sel && !catList.includes(sel)) ? `<option selected>${esc(sel)}</option>` : '');
      picker.innerHTML = [0, 1, 2].map((i) =>
        `<select data-cat="${i}" style="width:100%;margin-bottom:6px;padding:8px;border:1px solid var(--line,#d7d2c6);border-radius:8px">${optsFor(selected[i] || '')}</select>`).join('')
        + '<div class="member-tile__meta">Your first category is your primary listing.</div>';
      picker.querySelectorAll('[data-cat]').forEach((sel) => sel.addEventListener('change', () => { selected[+sel.dataset.cat] = sel.value; }));
    }
    renderCats();
    // social + review links
    form.querySelectorAll('[data-social]').forEach((el) => { el.value = (m.social || {})[el.dataset.social] || ''; });
    form.querySelectorAll('[data-review]').forEach((el) => { el.value = (m.reviewLinks || {})[el.dataset.review] || ''; });
    // CTAs (up to 3)
    const ctas = m.ctaLinks || [];
    form.querySelectorAll('[data-cta-label]').forEach((el, i) => { el.value = ctas[i] ? ctas[i].label : ''; });
    form.querySelectorAll('[data-cta-url]').forEach((el, i) => { el.value = ctas[i] ? ctas[i].url : ''; });
    /* Directory Image and Page Image each hold one picture, and until Oct 1
       2026 the only way to change either was to upload over it: there was no
       way to take one off. Remove clears it and Save takes it off the listing,
       the same as the × on a photo. */
    const say = (text, bad) => { msg.hidden = false; msg.style.borderColor = bad ? 'var(--red)' : 'var(--line)'; msg.textContent = text; };
    const removeBtn = (attr, label) => `<button type="button" class="btn btn--ghost btn--sm" ${attr} style="margin-top:6px;color:var(--red,#b00020)">${label}</button>`;
    // logo
    let logoUrl = m.logo || '';
    const logoPrev = document.getElementById('logoPreview');
    const logoInput = document.getElementById('logoFile');
    const renderLogo = () => {
      if (!logoPrev) return;
      logoPrev.innerHTML = logoUrl
        ? `<img src="${esc(logoUrl)}" alt="logo" style="width:90px;height:90px;border-radius:12px;object-fit:contain;background:#fff;padding:3px;box-sizing:border-box;border:1px solid #e4dcc8"><br>${removeBtn('data-rmlogo', 'Remove')}`
        : '<span class="member-tile__meta">No logo yet</span>';
      logoPrev.querySelector('[data-rmlogo]')?.addEventListener('click', () => {
        logoUrl = ''; if (logoInput) logoInput.value = ''; renderLogo();
        say('Directory image removed — click Save changes to take it off your listing.');
      });
    };
    renderLogo();
    if (logoInput) logoInput.addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      say('Uploading directory image…');
      try { logoUrl = await uploadImage(f, 'logo'); renderLogo(); say('Directory image uploaded — remember to Save.'); }
      catch (err) { say(uploadFailed(err, 'Upload'), true); }
    });
    // Page Image — headshot used on the Board / Ambassador / Leaders pages.
    let pageImageUrl = m.pageImage || '';
    const piPrev = document.getElementById('pageImagePreview');
    const piInput = document.getElementById('pageImageFile');
    const renderPageImage = () => {
      if (!piPrev) return;
      piPrev.innerHTML = pageImageUrl
        ? `<img src="${esc(pageImageUrl)}" alt="page image" style="width:90px;height:90px;border-radius:50%;object-fit:cover"><br>${removeBtn('data-rmpageimage', 'Remove')}`
        : '<span class="member-tile__meta">No page image yet</span>';
      piPrev.querySelector('[data-rmpageimage]')?.addEventListener('click', () => {
        pageImageUrl = ''; if (piInput) piInput.value = ''; renderPageImage();
        say('Page image removed — click Save changes to take it off your listing.');
      });
    };
    renderPageImage();
    if (piInput) piInput.addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      say('Uploading page image…');
      try { pageImageUrl = await uploadImage(f, 'headshot'); renderPageImage(); say('Page image uploaded — remember to Save.'); }
      catch (err) { say(uploadFailed(err, 'Upload'), true); }
    });
    // photos (up to 3 slots)
    let photos = Array.isArray(m.photos) ? m.photos.slice(0, 3) : [];
    const photoPrev = document.getElementById('photoPreview');
    const renderPhotos = () => {
      if (!photoPrev) return;
      photoPrev.innerHTML = photos.length
        ? photos.map((p, i) => `<span style="position:relative;display:inline-block;margin:0 6px 6px 0"><img src="${esc(p)}" alt="" style="width:80px;height:60px;border-radius:8px;object-fit:cover"><button type="button" data-rmphoto="${i}" title="Remove this photo" aria-label="Remove photo" style="position:absolute;top:-7px;right:-7px;width:22px;height:22px;border-radius:50%;border:0;background:#c0392b;color:#fff;font-size:14px;line-height:1;cursor:pointer">×</button></span>`).join('')
        : '<span class="member-tile__meta">No photos yet</span>';
      photoPrev.querySelectorAll('[data-rmphoto]').forEach((b) => b.addEventListener('click', () => {
        photos.splice(Number(b.dataset.rmphoto), 1); renderPhotos();
        say('Photo removed — click Save changes to take it off your listing.');
      }));
    };
    renderPhotos();
    const photoInput = document.getElementById('photoFile');
    // Every photo that did not go up is now said, by name. This loop used to
    // swallow the error and report "Photos uploaded" whatever happened.
    if (photoInput) photoInput.addEventListener('change', async (e) => {
      const chosen = [...e.target.files];
      e.target.value = '';
      if (!chosen.length) return;
      const room = 3 - photos.length;
      if (room <= 0) { say('You already have 3 photos. Remove one with its × first, then add the new one.', true); return; }
      say('Uploading…');
      const failed = [];
      for (const f of chosen.slice(0, room)) {
        try { photos.push(await uploadImage(f, 'photo')); }
        catch (err) { failed.push(`${f.name}: ${uploadFailed(err, 'Upload')}`); }
      }
      renderPhotos();
      const skipped = chosen.length - Math.min(chosen.length, room);
      const done = Math.min(chosen.length, room) - failed.length;
      const parts = [];
      if (done) parts.push(`${done} photo${done === 1 ? '' : 's'} uploaded — remember to Save.`);
      if (failed.length) parts.push(failed.join(' '));
      if (skipped) parts.push(`${skipped} not added: the limit is 3 photos.`);
      say(parts.join(' '), failed.length > 0 || skipped > 0);
    });

    // video live preview (YouTube/Vimeo) — value already populated by the field loader above
    const videoInput = form.querySelector('[data-field="video"]');
    const videoPrev = document.getElementById('videoPreview');
    const renderVideo = () => {
      if (!videoPrev) return;
      const u = ((videoInput && videoInput.value) || '').trim();
      const yt = u.match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([\w-]{6,})/i);
      const vm = u.match(/vimeo\.com\/(?:video\/)?(\d+)/i);
      const src = yt ? 'https://www.youtube.com/embed/' + yt[1] : (vm ? 'https://player.vimeo.com/video/' + vm[1] : '');
      videoPrev.innerHTML = src
        ? `<div style="position:relative;width:100%;max-width:440px;aspect-ratio:16/9;border-radius:12px;overflow:hidden;box-shadow:var(--sh-sm)"><iframe src="${src}" style="position:absolute;inset:0;width:100%;height:100%;border:0" allowfullscreen loading="lazy"></iframe></div>`
        : (u ? '<span class="member-tile__meta">Paste a YouTube or Vimeo link to preview it here.</span>' : '');
    };
    if (videoInput) { videoInput.addEventListener('input', renderVideo); renderVideo(); }

    // ── Team members (optional) ──
    let team = Array.isArray(m.team) ? m.team.slice(0, 8) : [];
    const teamWrap = document.getElementById('teamRows');
    const teamRowHtml = (t, i) => `
      <div class="card" data-team-row="${i}" style="padding:var(--s-4);margin-bottom:var(--s-3)">
        <div class="grid grid-2" style="gap:var(--s-3)">
          <div class="field"><label>Name</label><input data-team-name value="${esc(t.name || '')}" /></div>
          <div class="field"><label>Title</label><input data-team-title value="${esc(t.title || '')}" /></div>
        </div>
        <div class="field"><label>Short bio</label><textarea data-team-bio rows="2">${esc(t.bio || '')}</textarea></div>
        <div class="grid grid-2" style="gap:var(--s-4);align-items:center">
          <div class="field"><label>Photo</label><input type="file" accept="image/*" data-team-photo-file /></div>
          <div>${t.photo ? `<img src="${esc(t.photo)}" alt="" style="width:64px;height:64px;border-radius:50%;object-fit:cover">` : '<span class="member-tile__meta">No photo</span>'}</div>
        </div>
        <input type="hidden" data-team-photo value="${esc(t.photo || '')}" />
        <div style="text-align:right">
          ${i === 0 ? '<span class="member-tile__meta" style="margin-right:8px">Primary — shown as “Meet…”</span>' : ''}
          <button type="button" class="btn btn--ghost btn--sm" data-team-remove>Remove</button>
        </div>
      </div>`;
    const collectRow = (i) => {
      const row = teamWrap.querySelector(`[data-team-row="${i}"]`);
      if (!row) return team[i] || {};
      return {
        name: row.querySelector('[data-team-name]').value.trim(),
        title: row.querySelector('[data-team-title]').value.trim(),
        bio: row.querySelector('[data-team-bio]').value.trim(),
        photo: row.querySelector('[data-team-photo]').value.trim(),
      };
    };
    const collectTeam = () => team.map((_, i) => collectRow(i)).filter((t) => t.name);
    function renderTeam() {
      if (!teamWrap) return;
      teamWrap.innerHTML = team.length
        ? team.map(teamRowHtml).join('')
        : '<p class="member-tile__meta">No team members yet. They appear in a “Meet the team” section on your public page.</p>';
      teamWrap.querySelectorAll('[data-team-remove]').forEach((b, i) =>
        b.addEventListener('click', () => { team = collectTeam(); team.splice(i, 1); renderTeam(); }));
      teamWrap.querySelectorAll('[data-team-photo-file]').forEach((inp, i) =>
        inp.addEventListener('change', async (e) => {
          const f = e.target.files[0]; if (!f) return;
          try { const url = await uploadImage(f, 'headshot'); team = collectTeam(); team[i] = { ...(team[i] || {}), photo: url }; renderTeam(); }
          catch (err) { msg.hidden = false; msg.style.borderColor = 'var(--red)'; msg.textContent = uploadFailed(err, 'Photo upload'); }
        }));
    }
    renderTeam();
    const addTeamBtn = document.getElementById('addTeam');
    if (addTeamBtn) addTeamBtn.addEventListener('click', () => {
      team = collectTeam();
      if (team.length >= 8) return;
      team.push({ name: '', title: '', bio: '', photo: '' });
      renderTeam();
    });

    // primary image preference (default to whichever image exists)
    const primaryDefault = m.primaryImage || (m.logo ? 'logo' : ((team[0] && team[0].photo) ? 'person' : 'logo'));
    form.querySelectorAll('[data-primary]').forEach((r) => { r.checked = (r.value === primaryDefault); });

    // ── AI: draft a tagline + description (does not save) ──
    const aiBtn = document.getElementById('aiRewrite');
    const aiPrev = document.getElementById('aiPreview');
    const descEl = form.querySelector('[data-field="description"]');
    const tagEl = form.querySelector('[data-field="tagline"]');
    if (aiBtn) aiBtn.addEventListener('click', async () => {
      aiBtn.disabled = true; const orig = aiBtn.textContent; aiBtn.textContent = 'Thinking…';
      try {
        const r = await api('/api/me/profile/ai-rewrite', {
          method: 'POST',
          body: JSON.stringify({ field: 'both', current: { tagline: tagEl.value, description: descEl.value } }),
        });
        if (r.unavailable) {
          aiPrev.hidden = false; aiPrev.className = 'notice'; aiPrev.textContent = r.message || 'AI is unavailable right now.';
          return;
        }
        aiPrev.hidden = false; aiPrev.className = 'card'; aiPrev.style.padding = 'var(--s-4)';
        aiPrev.innerHTML = `
          <div class="member-tile__meta">Suggested tagline</div><p>${esc(r.tagline || '(unchanged)')}</p>
          <div class="member-tile__meta">Suggested description</div><p>${esc(r.description || '(unchanged)')}</p>
          <div class="btn-row" style="margin-top:var(--s-3)">
            <button type="button" class="btn btn--forest btn--sm" data-ai-use>Use this</button>
            <button type="button" class="btn btn--ghost btn--sm" data-ai-cancel>Cancel</button>
          </div>`;
        aiPrev.querySelector('[data-ai-use]').addEventListener('click', () => {
          if (r.tagline) tagEl.value = r.tagline;
          if (r.description) descEl.value = r.description;
          aiPrev.hidden = true;
        });
        aiPrev.querySelector('[data-ai-cancel]').addEventListener('click', () => { aiPrev.hidden = true; });
      } catch (e) {
        aiPrev.hidden = false; aiPrev.className = 'notice'; aiPrev.textContent = 'Could not reach the AI service.';
      } finally { aiBtn.disabled = false; aiBtn.textContent = orig; }
    });

    wireUrlFields(form);
    /* A form the browser refuses to submit fires no submit event at all, which
       is exactly how the LinkedIn box swallowed a save in silence. Nothing on
       this form is constrained any more, but if that ever changes again, say so
       rather than leaving the member pressing a button that does nothing. */
    form.addEventListener('invalid', (ev) => {
      msg.hidden = false; msg.style.borderColor = 'var(--red)';
      msg.textContent = 'One of the boxes above needs another look before this can save.';
      if (ev.target && ev.target.scrollIntoView) ev.target.scrollIntoView({ block: 'center' });
    }, true);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      form.querySelectorAll('[inputmode="url"]').forEach((el) => { el.value = tidyUrl(el.value); });
      const patch = {};
      form.querySelectorAll('[data-field]').forEach((el) => { patch[el.dataset.field] = el.value; });
      patch.categories = [...new Set([0, 1, 2].map((i) => (picker && picker.querySelector(`[data-cat="${i}"]`) ? picker.querySelector(`[data-cat="${i}"]`).value : '').trim()).filter(Boolean))];
      patch.social = {}; form.querySelectorAll('[data-social]').forEach((el) => { if (el.value) patch.social[el.dataset.social] = el.value; });
      patch.reviewLinks = {}; form.querySelectorAll('[data-review]').forEach((el) => { if (el.value) patch.reviewLinks[el.dataset.review] = el.value; });
      patch.ctaLinks = [];
      const labels = [...form.querySelectorAll('[data-cta-label]')]; const urls = [...form.querySelectorAll('[data-cta-url]')];
      labels.forEach((el, i) => { if (el.value && urls[i] && urls[i].value) patch.ctaLinks.push({ label: el.value, url: urls[i].value }); });
      patch.logo = logoUrl; patch.pageImage = pageImageUrl; patch.photos = photos;
      patch.team = collectTeam();
      const primarySel = form.querySelector('[data-primary]:checked');
      if (primarySel) patch.primaryImage = primarySel.value;
      const btn = form.querySelector('button[type="submit"]'); btn.disabled = true; btn.textContent = 'Saving…';
      try {
        await api('/api/me/profile', { method: 'PATCH', body: JSON.stringify(patch) });
        msg.hidden = false; msg.style.borderColor = 'var(--green)'; msg.textContent = 'Saved — your listing is updated.';
      } catch (err) { msg.hidden = false; msg.style.borderColor = 'var(--red)'; msg.textContent = 'Could not save. Please try again.'; }
      finally { btn.disabled = false; btn.textContent = 'Save changes'; }
    });
  }

  // ── Account (password) ──
  async function initAccount() {
    try { await api('/api/me'); } catch (e) { return; }
    const form = document.getElementById('pwForm'); const msg = document.getElementById('pwMsg');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pw = form.querySelector('[name="password"]').value;
      const pw2 = form.querySelector('[name="confirm"]').value;
      msg.hidden = false;
      if (pw !== pw2) { msg.style.borderColor = 'var(--red)'; msg.textContent = 'Passwords do not match.'; return; }
      try {
        await api('/api/auth/set-password', { method: 'POST', body: JSON.stringify({ password: pw }) });
        msg.style.borderColor = 'var(--green)'; msg.textContent = 'Password updated.'; form.reset();
      } catch (err) { msg.style.borderColor = 'var(--red)'; msg.textContent = 'Could not update (min 8 characters).'; }
    });
  }

  // ── Submit an offer or community post ──
  async function initPost() {
    try { await api('/api/me'); } catch (e) { return; }
    const form = document.getElementById('postForm');
    const msg = document.getElementById('postMsg');
    let imageUrl = '';
    const imgInput = document.getElementById('postImage');
    if (imgInput) imgInput.addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      msg.hidden = false; msg.style.borderColor = 'var(--line)'; msg.textContent = 'Uploading image…';
      try { imageUrl = await uploadImage(f, 'photo'); msg.textContent = 'Image attached.'; }
      catch (err) { msg.textContent = uploadFailed(err, 'Image upload'); }
    });
    // Show/hide the per-type field groups as the member switches type.
    const TYPE_LABEL = { discount: 'Offer', member_post: 'Community post', job: 'Job opening', listing: 'Property listing' };
    const TITLE_LABEL = { discount: 'Title', member_post: 'Title', job: 'Position title', listing: 'Listing headline' };
    const syncTypeFields = () => {
      const t = (form.querySelector('input[name="type"]:checked') || {}).value || 'discount';
      form.querySelectorAll('[data-type-fields]').forEach((d) => { d.hidden = d.getAttribute('data-type-fields') !== t; });
      const tl = form.querySelector('[data-label-title]');
      if (tl) tl.textContent = TITLE_LABEL[t] || 'Title';
    };
    form.querySelectorAll('input[name="type"]').forEach((r) => r.addEventListener('change', syncTypeFields));
    syncTypeFields();

    // ── My posts: edit, repost, remove (Felicia, Jul 29 2026) ──
    // A member can now manage what they put up instead of emailing the office
    // to change a typo. Editing sends it back through staff review.
    let editingId = null;
    const submitBtn = form.querySelector('button[type="submit"]');
    const submitLabel = submitBtn ? submitBtn.textContent : 'Submit';
    const stopEditing = () => {
      editingId = null;
      if (submitBtn) submitBtn.textContent = submitLabel;
      const c = document.getElementById('postCancelEdit');
      if (c) c.remove();
    };
    const startEditing = (p, duplicate) => {
      editingId = duplicate ? null : p.id;
      const radio = form.querySelector(`input[name="type"][value="${p.type}"]`);
      if (radio) { radio.checked = true; syncTypeFields(); }
      form.querySelector('[name="title"]').value = duplicate ? `${p.title} (copy)` : (p.title || '');
      form.querySelector('[name="body"]').value = p.body || '';
      const setIf = (n, v) => { const el = form.querySelector(`[name="${n}"]`); if (el) el.value = v || ''; };
      setIf('ctaLabel', p.ctaLabel); setIf('ctaUrl', p.ctaUrl || p.linkUrl); setIf('code', p.code);
      const m = p.meta || {};
      setIf('jobType', m.jobType); setIf('jobLocation', m.location); setIf('payRange', m.payRange); setIf('applyEmail', m.applyEmail);
      setIf('listingType', m.listingType); setIf('dealType', m.dealType); setIf('price', m.price);
      setIf('listingAddress', m.address); setIf('beds', m.beds); setIf('baths', m.baths); setIf('sqft', m.sqft);
      imageUrl = p.imageUrl || '';
      if (submitBtn) submitBtn.textContent = editingId ? 'Save changes (goes back for review)' : 'Submit the copy for review';
      if (submitBtn && !document.getElementById('postCancelEdit')) {
        const c = document.createElement('button');
        c.type = 'button'; c.id = 'postCancelEdit'; c.className = 'btn btn--ghost';
        c.style.marginLeft = '8px'; c.textContent = 'Cancel';
        c.addEventListener('click', () => { form.reset(); imageUrl = ''; syncTypeFields(); stopEditing(); });
        submitBtn.insertAdjacentElement('afterend', c);
      }
      msg.hidden = false; msg.style.borderColor = 'var(--gold)';
      msg.textContent = editingId
        ? 'Editing your posting below. Saving sends it back to Chamber staff for a quick review.'
        : 'Copied into the form below — change what you need, then submit it.';
      form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };

    async function loadMine() {
      const list = document.getElementById('myPosts');
      if (!list) return;
      let mine = [];
      try { mine = (await api('/api/me/posts')).posts || []; } catch (e) { return; }
      list.innerHTML = mine.length ? mine.map((p) => `
        <div class="card" style="padding:var(--s-4)" data-post="${esc(p.id)}">
          <div style="display:flex;justify-content:space-between;gap:var(--s-3)">
            <strong>${esc(p.title)}</strong>
            <span class="badge ${p.status === 'approved' ? 'badge--gold' : p.status === 'rejected' ? 'badge--bronze' : ''}">${esc(p.status)}</span>
          </div>
          <div class="member-tile__meta">${esc(TYPE_LABEL[p.type] || p.type)}${p.created ? ' · ' + new Date(p.created).toLocaleDateString() : ''}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">
            <button type="button" class="btn btn--ghost btn--sm" data-pedit>Edit</button>
            <button type="button" class="btn btn--ghost btn--sm" data-pdupe title="Start a new posting from this one">Repost / duplicate</button>
            <button type="button" class="btn btn--ghost btn--sm" data-pdel style="color:var(--red)">Remove</button>
          </div>
        </div>`).join('') : '<p class="member-tile__meta">You haven\'t posted anything yet.</p>';

      list.querySelectorAll('[data-post]').forEach((card) => {
        const p = mine.find((x) => x.id === card.dataset.post);
        card.querySelector('[data-pedit]')?.addEventListener('click', () => startEditing(p, false));
        card.querySelector('[data-pdupe]')?.addEventListener('click', () => startEditing(p, true));
        card.querySelector('[data-pdel]')?.addEventListener('click', async () => {
          if (!confirm(`Remove "${p.title}"?\n\nIt comes off the website right away and can't be undone.`)) return;
          try {
            await api('/api/me/post/' + encodeURIComponent(p.id), { method: 'DELETE' });
            if (editingId === p.id) { form.reset(); imageUrl = ''; syncTypeFields(); stopEditing(); }
            msg.hidden = false; msg.style.borderColor = 'var(--green)'; msg.textContent = 'Removed.';
            loadMine();
          } catch (err) { msg.hidden = false; msg.style.borderColor = 'var(--red)'; msg.textContent = 'Could not remove that posting.'; }
        });
      });
    }
    await loadMine();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const body = { type: fd.get('type'), title: fd.get('title'), body: fd.get('body'), imageUrl };
      body.ctaLabel = fd.get('ctaLabel'); body.ctaUrl = fd.get('ctaUrl');
      if (body.type === 'discount') body.code = fd.get('code');
      if (body.type === 'member_post') body.linkUrl = fd.get('ctaUrl');
      if (body.type === 'job') body.meta = {
        jobType: fd.get('jobType'), location: fd.get('jobLocation'),
        payRange: fd.get('payRange'), applyEmail: fd.get('applyEmail'),
      };
      if (body.type === 'listing') body.meta = {
        listingType: fd.get('listingType'), dealType: fd.get('dealType'), price: fd.get('price'),
        address: fd.get('listingAddress'), beds: fd.get('beds'), baths: fd.get('baths'), sqft: fd.get('sqft'),
      };
      const btn = form.querySelector('button[type="submit"]'); btn.disabled = true;
      // Captured so a FAILED save puts the button back the way it was; a
      // successful one is relabelled by stopEditing() instead.
      const wasLabel = btn.textContent;
      let ok = false;
      btn.textContent = editingId ? 'Saving…' : 'Submitting…';
      try {
        if (editingId) {
          await api('/api/me/post/' + encodeURIComponent(editingId), { method: 'PATCH', body: JSON.stringify(body) });
          msg.hidden = false; msg.style.borderColor = 'var(--green)';
          msg.textContent = 'Saved — it goes back to Chamber staff for a quick review, then updates on the site.';
        } else {
          await api('/api/me/post', { method: 'POST', body: JSON.stringify(body) });
          msg.hidden = false; msg.style.borderColor = 'var(--green)'; msg.textContent = 'Submitted! The Chamber will review it before it goes live.';
        }
        ok = true;
        form.reset(); imageUrl = ''; syncTypeFields(); stopEditing();
        loadMine();
      } catch (err) { msg.hidden = false; msg.style.borderColor = 'var(--red)'; msg.textContent = 'Could not submit (title and details are required).'; }
      finally { btn.disabled = false; if (!ok) btn.textContent = wasLabel; }
    });
  }

  // ── Add / edit an event (group leaders publish straight to the calendar) ──
  async function initEventForm() {
    let data; try { data = await api('/api/me/events'); } catch (e) { return; }
    const form = document.getElementById('eventForm');
    const gate = document.getElementById('eventGate');
    const msg = document.getElementById('eventMsg');
    const listEl = document.getElementById('myEvents');
    const params = new URLSearchParams(location.search);
    const editId = params.get('edit') || '';
    const groupCtx = params.get('g') || params.get('group') || '';

    // Whose events these are. An empty list used to render absolutely nothing,
    // so signing in as the wrong account looked identical to "my event has
    // vanished" (Felicia, Sep 1 2026 — "I am not seeing the event to edit"
    // after signing in as United Chambers of Commerce). Always say who you are
    // signed in as, so a wrong identity is visible instead of silent.
    const whoAmI = () => {
      const biz = (data.identities || []).find((i) => i.kind === 'business');
      return (biz && biz.name) || '';
    };
    function renderMyEvents(events) {
      if (!listEl) return;
      const who = whoAmI();
      const whoLine = who ? ` for <strong>${esc(who)}</strong>` : '';
      if (!events || !events.length) {
        listEl.innerHTML = `<h3>Your events on the calendar</h3>
          <p class="member-tile__meta">Nothing on the calendar${whoLine} yet — anything you add above will appear here to edit.
          ${who ? `If you were expecting an event here, check you are signed in as the right account: you are signed in as <strong>${esc(who)}</strong>.` : ''}</p>`;
        return;
      }
      const seen = new Set(); const rows = [];
      for (const ev of events) {
        const key = ev.seriesId || ev.id;
        if (seen.has(key)) continue; seen.add(key);
        const count = ev.seriesId ? events.filter((e) => e.seriesId === ev.seriesId).length : 1;
        const host = ev.hostName || ev.groupName || '';
        rows.push(`<div class="card" style="padding:var(--s-4);margin-bottom:var(--s-3);display:flex;justify-content:space-between;align-items:center;gap:var(--s-3);flex-wrap:wrap">
          <div><strong>${esc(ev.title)}</strong>${host ? ` <span class="badge badge--gold" style="font-size:.62rem;vertical-align:middle">${esc(host)}</span>` : ''}<div class="member-tile__meta">${esc(ev.date || '')}${ev.time ? ' · ' + esc(ev.time) : ''}${count > 1 ? ' · repeats (' + count + ' dates)' : ''}${ev.venue ? ' · ' + esc(ev.venue) : ''}</div></div>
          <div style="display:flex;gap:6px">
            <a class="btn btn--ghost btn--sm" href="event.html?edit=${encodeURIComponent(ev.id)}">Edit</a>
            <button class="btn btn--ghost btn--sm" data-del="${esc(ev.id)}" style="color:var(--red,#b00020)">Remove</button>
          </div></div>`);
      }
      listEl.innerHTML = `<h3>Your events on the calendar</h3>${who ? `<p class="member-tile__meta" style="margin:-4px 0 12px">Signed in as <strong>${esc(who)}</strong>.</p>` : ''}` + rows.join('');
      listEl.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
        if (!confirm('Remove this event (and all of its repeat dates) from the calendar?')) return;
        b.disabled = true;
        try { await api('/api/me/event/' + encodeURIComponent(b.dataset.del), { method: 'DELETE' }); const d = await api('/api/me/events'); renderMyEvents(d.events || []); }
        catch (e) { b.disabled = false; alert('Could not remove the event.'); }
      }));
    }

    // Any member with a listing can submit an event. Leaders/board/chairs
    // publish immediately; everyone else's event is reviewed by the office
    // before it goes live (per the office, Jul 16 — restores the old site's
    // "members post their own events" with a quick approval step).
    if (!data.canSubmit) {
      if (gate) {
        gate.hidden = false;
        // A staff login has no member listing by design, so this page is empty
        // for it — and telling the Chamber office to ring the Chamber office
        // was no help at all (Felicia, Sep 2 2026).
        gate.innerHTML = data.staff
          ? `You are signed in as <strong>${esc(data.signedInAs || 'a Chamber staff account')}</strong> (Chamber staff).
             Staff logins are not linked to a member listing, so there are no member events to show here — this page
             only ever lists the events of the account you are signed in as.
             <br><br>To see or edit <em>a member's</em> events, open their <strong>member view link</strong> from
             Admin → Members (use a private window), sign in with it, then come back to this page.`
          : `Your login isn't linked to a member listing yet. Call the Chamber office at (818) 347-4737 and we'll connect it so you can post events.`;
      }
      renderMyEvents(data.events || []);
      return;
    }
    // Whether leader events skip review is the office's switch (Diana, Aug 20
    // 2026 — approval required by default). Everyone gets an accurate note.
    if (gate && !(data.isLeader && data.instantPublish)) {
      gate.hidden = false; gate.style.background = 'var(--cream,#faf6ea)';
      gate.innerHTML = '✓ You can add your events here. Each one gets a quick review by the Chamber office and then appears on the public calendar.';
    }
    if (form) form.hidden = false;

    // "Posting as" — a chair chooses whether this event is on behalf of their
    // business or a group they lead (replaces the old two-logins setup).
    const identities = Array.isArray(data.identities) ? data.identities : [];
    const postAsField = document.getElementById('postAsField');
    const postAsSelect = document.getElementById('postAsSelect');
    const postAsHint = document.getElementById('postAsHint');
    if (postAsSelect && identities.length) {
      postAsSelect.innerHTML = identities.map((i) =>
        `<option value="${esc(i.key)}">${i.kind === 'group' ? esc(i.name) + ' (group)' : esc(i.name) + ' (my business)'}</option>`).join('');
      const drawHint = () => {
        const cur = identities.find((i) => i.key === postAsSelect.value) || identities[0];
        postAsHint.textContent = cur && cur.kind === 'group'
          ? 'This event will show “Hosted by ' + cur.name + '” and appear on that group’s page.'
          : 'This event will show “Hosted by ' + (cur ? cur.name : 'your business') + '.”';
      };
      // Only worth showing the picker when there's an actual choice to make.
      if (identities.length > 1 && postAsField) { postAsField.hidden = false; drawHint(); postAsSelect.addEventListener('change', drawHint); }
      // Arriving from a group's management page → post as that group.
      if (groupCtx && identities.some((i) => i.key === groupCtx)) { postAsSelect.value = groupCtx; drawHint(); }
    }
    if (groupCtx) {
      const back = document.querySelector('[data-back-link]');
      if (back) { back.href = 'group.html?g=' + encodeURIComponent(groupCtx); back.textContent = '← Back to group management'; }
    }

    /* Does it repeat? (Michael, Nov 17 2026: "If it's the first Wednesday of
       the month, they need to be able to select that as an option with a
       popup calendar and visible options.") js/group-tools.js draws plain
       buttons for how often, which week and which day, and a calendar of
       every date it will add; a date can be clicked off for a holiday. */
    const dateInput = form.querySelector('[data-ev="date"]');
    const recurHost = document.getElementById('recurPicker');
    const recur = recurHost && window.WVRecur
      ? WVRecur.mount(recurHost, { dateInput, how: params.get('recur') === 'monthly' ? 'monthly' : 'once' })
      : null;

    // RSVP button is opt-in (Felicia, Aug 12 2026): events start with no
    // button, and choosing RSVP opens the old site's "where do the RSVPs go"
    // box. The address is required while the box is open — an RSVP button
    // whose replies go nowhere is exactly the bug this replaces.
    const rsvpField = document.getElementById('rsvpEmailField');
    const rsvpInput = form.querySelector('[data-ev="rsvpEmail"]');
    const syncRsvp = () => {
      const on = (form.querySelector('input[name="actionButton"]:checked') || {}).value === 'rsvp';
      if (rsvpField) rsvpField.hidden = !on;
      if (rsvpInput) rsvpInput.required = on;
    };
    form.querySelectorAll('input[name="actionButton"]').forEach((r) => r.addEventListener('change', syncRsvp));

    let flyerUrl = '';
    /* Legacy picture bookkeeping (Felicia, Aug 25 2026). Events imported from
       the old website carry their flyer as the first entry under `images` —
       the public page shows that picture while `flyer` is empty, so this form
       said "no flyer" for an event whose page clearly had one. The preview now
       shows whatever the PUBLIC page shows, with a ✕ Remove button; replacing
       or removing it also drops the legacy entry (dropLegacyImage) so the old
       picture can't linger behind the new one. */
    let legacyImg = '';        // images[0] when it is the old site's flyer
    let dropLegacy = false;    // send dropLegacyImage on save
    const flyerPrev = document.getElementById('flyerPreview');
    const drawFlyerPrev = () => {
      if (!flyerPrev) return;
      const src = flyerUrl || (dropLegacy ? '' : legacyImg);
      flyerPrev.innerHTML = src
        ? `<span style="display:inline-flex;align-items:center;gap:10px"><img src="${esc(src)}" alt="" style="width:90px;height:90px;border-radius:10px;object-fit:cover">`
          + `<button type="button" data-rmflyer class="btn btn--ghost btn--sm" title="Remove this picture from the event">✕ Remove</button>`
          + (!flyerUrl && legacyImg ? '<span class="member-tile__meta">the picture visitors currently see (from the old website)</span>' : '')
          + '</span>'
        : (dropLegacy ? '<span class="member-tile__meta">Picture will be removed when you save.</span>'
          // Editing an event that truly has no picture: say what the PUBLIC
          // page shows instead (the Chamber logo banner) so the two screens
          // stop appearing to disagree — Felicia read that fallback logo as
          // "the site has a flyer but this form doesn't" (Aug 25 2026).
          : (editing ? '<span class="member-tile__meta">No flyer yet — the public page shows the Chamber logo until you add one.</span>' : ''));
      flyerPrev.querySelector('[data-rmflyer]')?.addEventListener('click', () => {
        if (!confirm('Remove this picture from the event?\n\nIt comes off the public page when you save. You can upload a new flyer any time.')) return;
        if (!flyerUrl && legacyImg) dropLegacy = true;   // clearing the old site's picture
        if (flyerUrl && legacyImg) dropLegacy = true;    // new flyer removed — clear the old one too rather than resurrecting it
        flyerUrl = '';
        drawFlyerPrev();
      });
    };
    const flyerInput = document.getElementById('eventFlyer');
    if (flyerInput) flyerInput.addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      msg.hidden = false; msg.style.borderColor = 'var(--line)'; msg.textContent = 'Uploading flyer…';
      try {
        flyerUrl = await tracked(uploadImage(f, 'photo'));
        // Replacing the old site's picture: drop it so it can't keep showing
        // under the new flyer ("the flyer will not replace", Jul 15 2026).
        if (legacyImg) dropLegacy = true;
        drawFlyerPrev();
        msg.textContent = editing ? 'New flyer attached — remember to Save changes.' : 'Flyer attached — remember to add the event.';
      }
      catch (err) { msg.textContent = uploadFailed(err, 'Flyer upload'); }
    });

    renderMyEvents(data.events || []);

    // ── Edit mode (?edit=<id>) — Felicia, Aug 19 2026: Edit next to Delete,
    // like the old site. Prefills the form, saves with PATCH, leaves
    // recurrence and "posting as" alone (those belong to creation).
    let editing = null;
    if (editId) {
      try {
        editing = (await api('/api/me/event/' + encodeURIComponent(editId))).event;
      } catch (e) {
        msg.hidden = false; msg.style.borderColor = 'var(--red)';
        msg.textContent = 'Could not load that event — it may have been removed.';
      }
    }
    // Same rich editor the office uses (js/rich-editor.js) — members asked for
    // named links and font control on their own events (Felicia, Sep 1 2026).
    // No image library here: that is the office's shared asset shelf.
    const rich = document.getElementById('evRich');
    RichEditor.mount(rich, document.getElementById('evRichBar'), {
      esc,
      uploadImage: async (dataUrl) => (await tracked(api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl }) }))).url,
    });
    // The cards, search and Wendy all read the plain `description`, so the
    // formatted copy always ships alongside a plain-text mirror of itself.
    const plainFromRich = () => (rich ? rich.innerText.replace(/\u00a0/g, ' ').trim() : '');

    const submitBtn = form.querySelector('button[type="submit"]');
    /* A flyer, or a picture dropped into the description, uploads in the
       background — and the submit button used to stay live through it, so a save
       made mid-upload went through without the picture. The office hit the same
       thing on their side of the form (Felicia, Sep 15 2026: "I have to hit the
       save button twice for it to save"); this is the member's copy of it. The
       button goes quiet while an upload runs and comes back by itself. */
    const submitLabel = submitBtn ? submitBtn.textContent : '';
    let uploading = 0;
    let submitting = false;
    function syncSubmitBtn() {
      if (!submitBtn) return;
      submitBtn.disabled = uploading > 0 || submitting;
      if (!submitting) submitBtn.textContent = uploading > 0 ? 'Uploading…' : submitLabel;
    }
    // The finally matters: a failed upload must not leave the button stuck.
    async function tracked(promise) {
      uploading += 1; syncSubmitBtn();
      try { return await promise; } finally { uploading -= 1; syncSubmitBtn(); }
    }
    if (editing) {
      const h1 = document.querySelector('h1'); if (h1) h1.textContent = 'Edit event';
      const setIf = (k, v) => { const el = form.querySelector(`[data-ev="${k}"]`); if (el) el.value = v || ''; };
      setIf('title', editing.title); setIf('date', editing.date); setIf('time', editing.time);
      setIf('endTime', editing.endTime); setIf('venue', editing.venue); setIf('address', editing.address);
      setIf('description', editing.description);
      // Formatted copy wins; fall back to the plain text for older events.
      if (rich) {
        if (editing.descriptionHtml) rich.innerHTML = editing.descriptionHtml;
        else rich.textContent = editing.description || '';
      }
      const cat = form.querySelector('[data-ev="category"]');
      if (cat && editing.category && ![...cat.options].some((o) => o.value === editing.category)) {
        cat.insertAdjacentHTML('beforeend', `<option>${esc(editing.category)}</option>`);
      }
      if (cat) cat.value = editing.category || 'Community';
      // The button choice mirrors what the event has now (ticketed events keep
      // their office-managed buttons — the radios are hidden for those).
      const rsvpWrap = document.getElementById('actionButtonBlock');
      if (editing.ticketed) { if (rsvpWrap) rsvpWrap.hidden = true; }
      else {
        const want = editing.hideCta ? 'none' : 'rsvp';
        const r = form.querySelector(`input[name="actionButton"][value="${want}"]`);
        if (r) r.checked = true;
        const re = form.querySelector('[data-ev="rsvpEmail"]'); if (re) re.value = editing.rsvpEmail || '';
        syncRsvp();
      }
      const recurBlock = document.getElementById('recurrenceBlock');
      if (recurBlock) recurBlock.hidden = true;
      if (postAsField) postAsField.hidden = true;
      if (editing.seriesId) {
        msg.hidden = false; msg.style.borderColor = 'var(--gold,#b8893c)';
        msg.textContent = 'This is one date of a repeating series — your changes apply to this date only.';
      }
      flyerUrl = editing.flyer || '';
      // No flyer set, but the public page shows a picture? That's the old
      // site's flyer riding in images[0] — surface it here so this form and
      // the public page finally agree on what the event looks like.
      const im0 = Array.isArray(editing.images) && editing.images[0] ? editing.images[0] : '';
      legacyImg = (!flyerUrl && im0) ? (typeof im0 === 'string' ? im0 : (im0.src || '')) : '';
      drawFlyerPrev();
      if (submitBtn) submitBtn.textContent = 'Save changes';
      /* Felicia, Sep 2 2026: "I did get into the event in admin as United
         Chambers but now the event is not showing up on the website calendar."
         A member who does not lead a group has their edit sent back for
         approval, which takes the event OFF the public calendar until the
         office clears it. That is the right rule, but the site never said it —
         so a live listing vanished with no explanation. Say it before they
         save, not only after. Leaders publish instantly and see none of this. */
      if (!(data.isLeader && data.instantPublish) && (editing.status || 'approved') === 'approved') {
        const warn = document.createElement('p');
        warn.className = 'sub';
        warn.style.cssText = 'margin:10px 0 0;padding:10px 12px;border-left:3px solid var(--gold,#b8893c);background:var(--wash,#faf7f0)';
        warn.innerHTML = '<strong>This event is on the public calendar now.</strong> '
          + 'Saving a change sends it to the Chamber office for a quick review, and it comes off '
          + 'the calendar until they approve it. You will see it on your dashboard marked '
          + '<em>awaiting the office</em> in the meantime.';
        submitBtn.parentNode.insertBefore(warn, submitBtn);
      }
      if (editing.groupSlug) {
        const back = document.querySelector('[data-back-link]');
        if (back) { back.href = 'group.html?g=' + encodeURIComponent(editing.groupSlug); back.textContent = '← Back to group management'; }
      }
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (uploading > 0) {
        msg.hidden = false; msg.style.borderColor = 'var(--line)';
        msg.textContent = 'Not saved yet — your picture is still uploading. The button comes back on its own the moment it lands.';
        return;
      }
      const body = {};
      form.querySelectorAll('[data-ev]').forEach((el) => { body[el.dataset.ev] = el.value.trim(); });
      if (rich) { body.descriptionHtml = rich.innerHTML; body.description = plainFromRich(); }
      body.actionButton = (form.querySelector('input[name="actionButton"]:checked') || {}).value || 'none';
      if (editing) {
        // Always sent on edit so ✕ Remove actually clears the slot; the flag
        // drops the old website's picture from images[0] on replace/remove.
        body.flyer = flyerUrl;
        if (dropLegacy) body.dropLegacyImage = true;
      } else if (flyerUrl) body.flyer = flyerUrl;
      const btn = submitBtn;
      const wasLabel = submitLabel;
      submitting = true; syncSubmitBtn();

      if (editing) {
        btn.textContent = 'Saving…';
        try {
          const r = await api('/api/me/event/' + encodeURIComponent(editing.id), { method: 'PATCH', body: JSON.stringify(body) });
          msg.hidden = false; msg.style.borderColor = 'var(--green)';
          // An event that WAS live has now left the calendar — say that, rather
          // than only that a review is pending. Felicia watched the Mayors
          // Luncheon disappear and had no way to know this was why.
          const wasLive = (editing.status || 'approved') === 'approved';
          msg.textContent = r.published
            ? 'Saved — the calendar is updated.'
            : wasLive
              ? 'Saved — and this event has come off the public calendar until the Chamber office approves the change. It is on your dashboard marked “awaiting the office”.'
              : 'Saved — your change goes to the Chamber office for a quick review, then updates on the calendar.';
        } catch (err) {
          msg.hidden = false; msg.style.borderColor = 'var(--red)';
          msg.textContent = 'Could not save. Check the title and date, then try again.';
        } finally { submitting = false; btn.textContent = wasLabel; syncSubmitBtn(); }
        return;
      }

      body.recurrence = recur && recur.repeating() ? 'dates' : 'none';
      if (recur && recur.repeating()) {
        // Every date still green in the calendar = the series.
        body.dates = recur.getDates();
        if (!body.dates.length) {
          msg.hidden = false; msg.style.borderColor = 'var(--red)';
          msg.textContent = 'No dates are picked for the repeat — choose the first date, or click a date in the calendar back on.';
          submitting = false; syncSubmitBtn(); return;
        }
        body.date = body.dates[0];
      }
      btn.textContent = 'Adding…';
      try {
        const r = await api('/api/me/event', { method: 'POST', body: JSON.stringify(body) });
        msg.hidden = false; msg.style.borderColor = 'var(--green)';
        const many = r.count > 1 ? ('Your ' + r.count + ' dates were submitted') : 'Your event was submitted';
        msg.textContent = r.published
          ? (r.count > 1 ? ('Added ' + r.count + ' dates to the calendar.') : 'Added to the calendar.')
          : (many + ' — the Chamber office will review it and it will appear on the calendar shortly.');
        form.reset(); if (flyerPrev) flyerPrev.innerHTML = ''; flyerUrl = '';
        if (recur) recur.reset();
        syncRsvp();
        const d = await api('/api/me/events'); renderMyEvents(d.events || []);
      } catch (err) {
        msg.hidden = false; msg.style.borderColor = 'var(--red)';
        msg.textContent = 'Could not add the event. Check the title and date, then try again.';
      } finally { submitting = false; btn.textContent = wasLabel; syncSubmitBtn(); }
    });
  }

  /* ── Group management (Felicia call, Aug 19 2026) ──────────────────────
     One page per group for its leader: upcoming events with Edit / RSVPs /
     Remove, join requests to approve, the member roster, add-a-member, and a
     recurring-meetings shortcut. Management first, no other groups listed. */
  async function initGroupManage() {
    const slug = new URLSearchParams(location.search).get('g') || '';
    const wrap = document.getElementById('groupManage');
    if (!wrap) return;
    if (!slug) { location.replace('index.html'); return; }
    let data;
    try { data = await api('/api/me/group/' + encodeURIComponent(slug)); }
    catch (e) {
      wrap.innerHTML = `<div class="notice">This page is for the group's leader. If you lead this group and can't get in, call the Chamber office at (818) 347-4737.</div>`;
      return;
    }
    const g = data.group;
    const fmtD = (s) => { const d = s ? new Date(s + 'T12:00:00') : null; return d && !isNaN(d) ? d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : (s || 'no date'); };
    let members = (g.members || []).slice();
    // Rows a group email would skip (no address anywhere). The server says
    // so on load; a roster save returns rows without the flag, so it is kept
    // here by row id.
    const noEmail = new Set(members.filter((m) => m.noEmail).map((m) => m.id));

    // Roster changes write through immediately (like the admin page since
    // Jul 29) — an approval that only changed the screen came back as pending.
    let lastWelcome = null; // { welcomed, noEmail } from the last roster save
    async function saveRoster() {
      try {
        const r = await api('/api/me/group/' + encodeURIComponent(g.slug) + '/members', { method: 'POST', body: JSON.stringify({ members }) });
        members = r.members || members;
        lastWelcome = r.welcome || null;
        return true;
      } catch (e) { say('Could not save that — please try again.', true); return false; }
    }
    // What actually happened with the welcome email — never let a leader
    // believe one went out when the person has no address on file.
    const welcomeNote = () => !lastWelcome ? ''
      : (lastWelcome.welcomed ? ' A welcome email is on its way to them.'
        : (lastWelcome.noEmail ? ' They have no email on file, so no welcome email could go out — add their email and re-add them if you want one sent.' : ''));
    const sayEl = () => document.getElementById('gmMsg');
    function say(t, bad) {
      const el = sayEl(); if (!el) return;
      el.hidden = !t; el.textContent = t || '';
      el.style.borderColor = bad ? 'var(--red,#b00020)' : 'var(--green,#1E5631)';
    }

    /* One job at a time (Michael, Nov 17 2026: "The group management UX is
       too long and difficult to understand ... improve the UI for the many
       older members who don't understand a long list of options / words").
       Five big buttons; only the chosen job shows underneath. */
    // What a group email reached, in words (Sheryl, Nov 24 2026).
    const sentNote = (r) => `✓ Sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}.`
      + ((r.sharedNames || []).length ? ` ${r.sharedNames.map((n) => n.join(' and ')).join('; ')} share one email address, so each got one copy.` : '')
      + (r.skipped ? ` Not sent to ${(r.skippedNames || []).join(', ') || r.skipped}: no email on file. Add one under Members, then send again.` : '');
    let tab = (location.hash || '').replace('#', '') || 'meetings';
    let showPastEvents = false;
    let draft = { subject: '', body: '', eventId: null };
    function render() {
      const pending = members.filter((m) => m.status === 'pending');
      const active = members.filter((m) => m.status !== 'pending');
      const events = data.events || [];
      const pastEvents = data.pastEvents || [];
      if (!['meetings', 'members', 'email', 'photos', 'page', ...(g.hasVolunteerSheet ? ['signups'] : [])].includes(tab)) tab = 'meetings';
      const T = (id, icon, label, dot) => `<button type="button" data-tab="${id}" aria-pressed="${tab === id}"><span class="i">${icon}</span>${label}${dot ? `<span class="dot">${dot}</span>` : ''}</button>`;
      const photoBtn = (ev) => `<label class="btn btn--ghost btn--sm" style="cursor:pointer;margin:0">📷 Add photos<input type="file" accept="image/*" multiple hidden data-evphotos="${esc(ev.id)}"></label>`;
      const noEdit = '<span class="member-tile__meta" style="align-self:center;max-width:260px">Posted for your group by someone else, so it has no Edit here. To change or remove it, ask the Chamber office (818-347-4737) to set your group as its host.</span>';
      if (draft.eventId === null) draft.eventId = (events[0] || {}).id || '';
      const panes = {
        meetings: `
          <div class="btn-row" style="margin:6px 0 16px">
            <a class="btn btn--forest" href="event.html?g=${encodeURIComponent(g.slug)}">＋ Add a meeting</a>
            <a class="btn btn--gold" href="event.html?g=${encodeURIComponent(g.slug)}&recur=monthly">⟳ Add a meeting that repeats</a>
          </div>
          <h3 style="margin:0 0 8px">Coming up</h3>
          ${events.length ? events.map((ev) => `
          <div data-ev="${esc(ev.id)}" style="border:1px solid var(--line,#eee);border-radius:var(--r-md,10px);padding:12px 14px;margin-bottom:10px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
              <div style="flex:1;min-width:220px">
                <strong>${esc(ev.title)}</strong>
                ${ev.status === 'pending' ? ' <span class="badge" style="font-size:.62rem;vertical-align:middle;background:var(--gold-soft,#f7efd5)">awaiting office review</span>' : ''}
                <div class="member-tile__meta">${esc(fmtD(ev.date))}${ev.time ? ' · ' + esc(ev.time) : ''}${ev.venue ? ' · ' + esc(ev.venue) : ''}${ev.seriesId ? ' · repeats' : ''}</div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                ${ev.rsvpCount ? `<button type="button" class="btn btn--gold btn--sm" data-rsvps>RSVPs · ${ev.rsvpAttending} attending</button>` : '<span class="member-tile__meta" style="align-self:center">No RSVPs yet</span>'}
                ${ev.status === 'pending' ? '' : '<button type="button" class="btn btn--ghost btn--sm" data-tell>✉️ Email the group about it</button>'}
                ${ev.canManage ? `<a class="btn btn--ghost btn--sm" href="event.html?edit=${encodeURIComponent(ev.id)}">Edit</a>
                <button type="button" class="btn btn--ghost btn--sm" data-dup="${esc(ev.id)}">Copy to another date</button>
                <button type="button" class="btn btn--ghost btn--sm" data-del style="color:var(--red,#b00020)">Remove</button>` : noEdit}
              </div>
            </div>
            <div data-rsvplist hidden style="margin-top:10px;border-top:1px solid var(--line,#eee);padding-top:8px"></div>
          </div>`).join('') : '<p class="member-tile__meta">Nothing on the calendar yet — use <strong>＋ Add a meeting</strong> above.</p>'}
          ${pastEvents.length ? `
          <div style="margin-top:16px">
            <button type="button" class="btn btn--ghost btn--sm" data-showpast aria-expanded="${showPastEvents}">${showPastEvents ? 'Hide past meetings ▴' : `Show ${pastEvents.length} past meeting${pastEvents.length === 1 ? '' : 's'} ▾`}</button>
          </div>
          ${showPastEvents ? `<p class="member-tile__meta" style="margin:10px 0">Newest first. <strong>Copy to another date</strong> runs one again — the original stays where it is.</p>
          ${pastEvents.map((ev) => `
          <div data-pastev="${esc(ev.id)}" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:9px 0;border-bottom:1px solid var(--line,#eee)">
            <span style="flex:1;min-width:220px"><strong>${esc(ev.title)}</strong>
              <div class="member-tile__meta">${esc(fmtD(ev.date))}${ev.time ? ' · ' + esc(ev.time) : ''}${ev.venue ? ' · ' + esc(ev.venue) : ''}</div></span>
            <span style="display:flex;gap:6px;flex-wrap:wrap">${photoBtn(ev)}
            ${ev.canManage ? `<button type="button" class="btn btn--ghost btn--sm" data-dup="${esc(ev.id)}">Copy to another date</button>
              <a class="btn btn--ghost btn--sm" href="event.html?edit=${encodeURIComponent(ev.id)}">Edit</a>` : ''}</span>
          </div>`).join('')}` : ''}` : ''}
`,

        /* Its own button (Felicia, Nov 19 2026: Sheryl was still asking which
           Ambassador signed up for which job — the list had ended up at the
           foot of Meetings, under every meeting). Ambassador Committee only. */
        signups: `
          <div id="gmVolSheet">
            <h3 style="margin:0 0 4px">Who signed up for which job</h3>
            <p class="member-tile__meta" style="margin:0 0 10px">Every coming breakfast and mixer, each job, who is covering it and how many places are still open. Ambassadors sign up from their own dashboard, and a sign-up is also their RSVP.</p>
            <div data-sheet><p class="member-tile__meta">Loading…</p></div>
          </div>`,

        members: `
          ${pending.length ? `
          <div style="border-left:4px solid var(--gold,#b8893c);background:var(--gold-soft,#f7efd5);border-radius:10px;padding:10px 14px;margin-bottom:16px">
            <h3 style="margin:0 0 4px">Asking to join <span class="member-tile__meta">(${pending.length})</span></h3>
            ${pending.map((m) => `
            <div data-pend="${esc(m.id)}" style="display:flex;align-items:flex-start;gap:10px;padding:9px 0;border-bottom:1px solid var(--line,#eee);flex-wrap:wrap">
              <span style="flex:1;min-width:200px"><strong>${esc(m.name)}</strong>${m.business ? ` · ${esc(m.business)}` : ''}${m.email ? `<div class="member-tile__meta">${esc(m.email)}</div>` : ''}${m.message ? `<div class="member-tile__meta">“${esc(m.message)}”</div>` : ''}</span>
              <button type="button" class="btn btn--forest btn--sm" data-approve>Approve</button>
              <button type="button" class="btn btn--ghost btn--sm" data-decline style="color:var(--red,#b00020)">Decline</button>
            </div>`).join('')}
          </div>` : ''}
          <div class="field" style="position:relative;margin:0 0 14px">
            <label style="font-size:1.05rem">Add a person <span class="member-tile__meta">(type their name — or their business)</span></label>
            <input id="gmSearch" autocomplete="off" placeholder="Type a name, e.g. Maria…" style="font-size:1.05rem" />
            <div id="gmSuggest" class="sp-suggest" hidden style="position:absolute;z-index:30;left:0;right:0;background:#fff;border:1px solid var(--line,#ddd);border-radius:10px;box-shadow:0 10px 24px rgba(0,0,0,.12);max-height:320px;overflow:auto"></div>
          </div>
          <h3 style="margin:0 0 4px">On the list <span class="member-tile__meta">(${active.length})</span></h3>
          <div id="gmRoster">
            ${active.length ? active.map((m) => `
            <div data-mid="${esc(m.id)}" style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--line,#eee);flex-wrap:wrap">
              <span style="flex:1;min-width:200px"><strong>${esc(m.name)}</strong>${m.business ? ` <span class="member-tile__meta">· ${esc(m.business)}</span>` : ''}${(m.role && m.role !== 'Member') ? ` <span class="badge badge--gold" style="font-size:.62rem;vertical-align:middle">${esc(m.role)}</span>` : ''}</span>
              <button type="button" class="btn btn--ghost btn--sm" data-remove style="color:var(--red,#b00020)">Remove</button>
              ${noEmail.has(m.id) ? `<div style="flex-basis:100%;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                <span class="member-tile__meta" style="color:var(--red,#b00020)">No email on file — group emails skip them.</span>
                <input type="email" data-addemail maxlength="160" placeholder="Their email" style="flex:1;min-width:200px;max-width:300px">
                <button type="button" class="btn btn--forest btn--sm" data-saveemail>Save email</button>
              </div>` : ''}
            </div>`).join('') : '<p class="member-tile__meta">Nobody on the list yet — type a name above.</p>'}
          </div>
          <details style="margin-top:10px">
            <summary class="member-tile__meta" style="cursor:pointer">＋ Add someone who isn't in the directory</summary>
            <div class="grid grid-2" style="gap:10px;margin-top:8px">
              <div class="field" style="margin:0"><label>Name *</label><input id="gmManualName" maxlength="160" /></div>
              <div class="field" style="margin:0"><label>Business</label><input id="gmManualBiz" maxlength="160" /></div>
              <div class="field" style="margin:0"><label>Email</label><input id="gmManualEmail" type="email" maxlength="160" /></div>
              <div class="field" style="margin:0;align-self:end"><button type="button" class="btn btn--ghost btn--sm" id="gmManualAdd">Add to group</button></div>
            </div>
          </details>`,

        /* Laid out like an email (Michael, Nov 17 2026: "it needs to load
           like an email, not just in steps"). A meeting can be attached: its
           date, place and Add to calendar buttons go under the message. */
        email: active.length ? `
          <div class="wv-mail">
            <div class="wv-mail__row"><label>To</label><span style="flex:1">All <strong>${active.length}</strong> member${active.length === 1 ? '' : 's'} of ${esc(g.name)}</span></div>
            <div class="wv-mail__row"><label for="gmSubject">Subject</label><input id="gmSubject" maxlength="160" placeholder="e.g. Our meeting this month" value="${esc(draft.subject)}" /></div>
            <div class="wv-mail__row"><label for="gmEvent">Meeting</label>
              <select id="gmEvent"><option value="">No meeting attached</option>
                ${events.filter((e) => e.status !== 'pending').map((e) => `<option value="${esc(e.id)}"${e.id === draft.eventId ? ' selected' : ''}>${esc(e.title)} — ${esc(fmtD(e.date))}${e.time ? ' · ' + esc(e.time) : ''}</option>`).join('')}
              </select></div>
            <textarea id="gmMessage" class="wv-mail__body" maxlength="5000" placeholder="Hi everyone,&#10;&#10;Write your message here.">${esc(draft.body)}</textarea>
            <div class="wv-mail__foot">
              <button type="button" class="btn btn--forest" id="gmSendMsg">Send to ${active.length} member${active.length === 1 ? '' : 's'}</button>
              <span class="member-tile__meta" id="gmMailHint"></span>
            </div>
          </div>` : '<p class="member-tile__meta">Add members first (👥 Members) — there is nobody to email yet.</p>',

        photos: `
          <p class="member-tile__meta" style="margin:0 0 10px">Pick a meeting and choose as many photos as you like at once. They go into that meeting's album, which shows on the meeting's page and on your group's page.</p>
          ${[...pastEvents.slice(0, 10), ...events.slice(0, 3)].map((ev) => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:9px 0;border-bottom:1px solid var(--line,#eee)">
            <span style="flex:1;min-width:220px"><strong>${esc(ev.title)}</strong><div class="member-tile__meta">${esc(fmtD(ev.date))}</div></span>
            ${photoBtn(ev)}
          </div>`).join('') || '<p class="member-tile__meta">No meetings yet.</p>'}
          <h3 style="margin:22px 0 4px">Albums</h3>
          <div id="gmAlbums"><p class="member-tile__meta">Loading albums…</p></div>`,

        page: `
          <h3 style="margin:0 0 4px">When the group meets</h3>
          <p class="member-tile__meta" style="margin:0 0 10px">One line under the group's name on its page, and in the welcome email new members get.</p>
          <input id="gmSchedule" maxlength="200" style="width:100%" value="${esc(g.meetingSchedule || '')}" placeholder="3rd Tuesday of the month · 8 AM">
          <div class="btn-row mt-3"><button type="button" class="btn btn--forest btn--sm" id="gmSaveSchedule">Save schedule</button></div>

          <h3 style="margin:24px 0 4px">Meeting notes</h3>
          <p class="member-tile__meta" style="margin:0 0 10px">Shown on your group's page — agendas, recaps, announcements. Newest at the top works best.</p>
          <textarea id="gmNotes" rows="6" style="width:100%">${esc(g.meetingNotes || '')}</textarea>
          <div class="btn-row mt-3">
            <button type="button" class="btn btn--forest btn--sm" id="gmSaveNotes">Save notes</button>
            <a class="btn btn--ghost btn--sm" href="../groups/${encodeURIComponent(g.slug)}" target="_blank">See them on the page ↗</a>
          </div>

          <div id="gmLogoCard" style="margin-top:24px">
            <h3 style="margin:0 0 4px">Group logo</h3>
            <p class="member-tile__meta" style="margin:0 0 10px">Shows on your group's page and on its card under Groups.</p>
            <div id="gmLogoPrev"></div>
            <div class="btn-row mt-3">
              <label class="btn btn--gold btn--sm" style="cursor:pointer">Choose a logo<input type="file" accept="image/*" hidden id="gmLogoFile"></label>
              <button type="button" class="btn btn--ghost btn--sm" id="gmLogoRemove" style="color:var(--red,#b00020)"${g.logo ? '' : ' hidden'}>Remove</button>
            </div>
          </div>`,
      };
      wrap.innerHTML = `
        <div class="card" style="border-left:4px solid var(--green,#1E5631)">
          <span class="kicker">Your group</span>
          <h1 style="margin:4px 0 2px">${esc(g.name)}</h1>
          <p class="member-tile__meta">${esc(g.meetingSchedule || '')}${g.meetingSchedule ? ' · ' : ''}You lead this group.</p>
          <p class="member-tile__meta" style="margin:8px 0 0">
            <a href="../groups/${encodeURIComponent(g.slug)}" target="_blank">See the group's page ↗</a> ·
            <a href="leader-guide.html">📖 Leader guide</a> ·
            <a href="#" onclick="if(window.WVTour)WVTour.start('leader');return false">Take a quick tour</a> ·
            Help: the <strong>🛟 Support</strong> button, bottom-left
          </p>
          <nav class="wv-tabs" aria-label="What do you want to do?">
            ${T('meetings', '📅', 'Meetings')}
            ${g.hasVolunteerSheet ? T('signups', '🙋', 'Ambassador sign-ups') : ''}
            ${T('members', '👥', 'Members', pending.length || '')}
            ${T('email', '✉️', 'Email the group')}
            ${T('photos', '📷', 'Photos')}
            ${T('page', '📝', 'Group page')}
          </nav>
        </div>
        <p id="gmMsg" class="notice mt-4" hidden></p>
        <div class="card mt-4" data-pane="${tab}">${panes[tab]}</div>`;
      bind();
    }

    function bind() {
      wrap.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
        tab = b.dataset.tab;
        try { history.replaceState(null, '', '#' + tab); } catch (e) {}
        render();
      }));
      wrap.querySelector('[data-showpast]')?.addEventListener('click', () => { showPastEvents = !showPastEvents; render(); });
      // 📷 Many photos at once into one meeting's album (Nov 17 2026).
      wrap.querySelectorAll('[data-evphotos]').forEach((inp) => inp.addEventListener('change', async (e) => {
        const files = [...e.target.files]; e.target.value = '';
        const ev = [...(data.events || []), ...(data.pastEvents || [])].find((x) => x.id === inp.dataset.evphotos);
        if (ev && files.length) await addMeetingPhotos(ev, files);
      }));
      // Join requests
      wrap.querySelectorAll('[data-pend]').forEach((row) => {
        const m = members.find((x) => x.id === row.dataset.pend);
        row.querySelector('[data-approve]')?.addEventListener('click', async () => {
          const prev = m.status; m.status = 'active';
          if (await saveRoster()) { render(); say(`${m.name} approved ✓ — they're on the group page now.${welcomeNote()}`); }
          else { m.status = prev; }
        });
        row.querySelector('[data-decline]')?.addEventListener('click', async () => {
          if (!confirm(`Decline ${m.name}'s request to join?`)) return;
          const before = members.slice();
          members = members.filter((x) => x.id !== m.id);
          if (await saveRoster()) { render(); say(`${m.name}'s request declined.`); }
          else { members = before; }
        });
      });
      // Events: RSVP quick view + remove
      wrap.querySelectorAll('[data-ev]').forEach((card) => {
        const ev = (data.events || []).find((x) => x.id === card.dataset.ev);
        card.querySelector('[data-rsvps]')?.addEventListener('click', () => {
          const box = card.querySelector('[data-rsvplist]');
          if (!box.hidden) { box.hidden = true; return; }
          const list = (data.rsvps || {})[ev.id] || [];
          /* Stacked rows, not a table: a 4-column table rendered 442px wide
             inside a 272px card on a phone, so a leader checking who's coming
             got a page that scrolled sideways (Aug 20 2026 mobile audit).
             Email addresses wrap instead of forcing the width. */
          box.innerHTML = list.length ? list.map((r) => `
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;padding:9px 0;border-top:1px solid var(--line,#eee)">
              <div style="flex:1 1 150px;min-width:0">
                <strong>${esc(r.name || '—')}</strong>${r.company ? `<div class="member-tile__meta">${esc(r.company)}</div>` : ''}
                <div class="member-tile__meta" style="overflow-wrap:anywhere">
                  ${r.email ? `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ''}${r.email && r.phone ? ' · ' : ''}${r.phone ? `<a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>` : ''}
                </div>
              </div>
              <div style="flex:0 0 auto;text-align:right">
                <span class="badge badge--gold" style="font-size:.7rem">${r.qty} attending</span>
                <div class="member-tile__meta">${r.received ? new Date(r.received).toLocaleDateString() : ''}</div>
              </div>
            </div>`).join('') : '<p class="member-tile__meta">No RSVPs yet.</p>';
          box.hidden = false;
        });
        card.querySelector('[data-del]')?.addEventListener('click', async () => {
          if (!confirm(`Remove "${ev.title}"${ev.seriesId ? ' and the rest of its series' : ''} from the calendar?`)) return;
          try {
            await api('/api/me/event/' + encodeURIComponent(ev.id), { method: 'DELETE' });
            data = await api('/api/me/group/' + encodeURIComponent(g.slug));
            members = (data.group.members || []).slice();
            render(); say('Removed ✓');
          } catch (e) { say('Could not remove the event.', true); }
        });
      });
      wrap.querySelectorAll('[data-tell]').forEach((b) => b.addEventListener('click', () => {
        draft.eventId = b.closest('[data-ev]').dataset.ev; tab = 'email'; render();
        document.getElementById('gmSubject')?.focus();
      }));
      const mailHint = () => {
        const h = document.getElementById('gmMailHint'); if (!h) return;
        h.textContent = draft.eventId ? 'The meeting’s date, place and “Add to calendar” buttons go under your message.' : 'Each member gets their own copy — addresses are never shared.';
      };
      mailHint();
      document.getElementById('gmSubject')?.addEventListener('input', (e) => { draft.subject = e.target.value; });
      document.getElementById('gmMessage')?.addEventListener('input', (e) => { draft.body = e.target.value; });
      document.getElementById('gmEvent')?.addEventListener('change', (e) => { draft.eventId = e.target.value; mailHint(); });
      // Ambassador sign-ups (Felicia, Nov 7 2026: Sheryl, the Ambassador chair,
      // could not see who had signed up for what).
      if (g.hasVolunteerSheet && document.querySelector('#gmVolSheet [data-sheet]')) {
        const box = document.querySelector('#gmVolSheet [data-sheet]');
        api('/api/me/group/' + encodeURIComponent(g.slug) + '/volunteer-sheet').then((r) => {
          const evs = r.events || [];
          if (!box) return;
          box.innerHTML = evs.length ? evs.map((ev) => `<div style="border:1px solid var(--line,#eee);border-radius:var(--r-md,10px);padding:12px 14px;margin-bottom:10px">
            <strong>${esc(ev.title)}</strong>
            <div class="member-tile__meta">${esc(fmtD(ev.date))}${ev.time ? ' · ' + esc(ev.time) : ''}${ev.venue ? ' · ' + esc(ev.venue) : ''}</div>
            <div style="margin:8px 0 2px"><button type="button" class="btn btn--gold btn--sm" data-askamb="${esc(ev.id)}" data-asktitle="${esc(ev.title)}">📣 Ask Ambassadors to sign up</button></div>
            ${ev.lastAsked ? `<div class="member-tile__meta">Last asked ${esc(new Date(ev.lastAsked.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))} — ${ev.lastAsked.sent} emailed.</div>` : ''}
            <table style="width:100%;border-collapse:collapse;margin-top:8px;font-size:.95rem">
              ${ev.jobs.map((j) => `<tr style="border-top:1px solid var(--line,#eee)">
                <td style="padding:6px 8px 6px 0;font-weight:600;white-space:nowrap;vertical-align:top">${esc(j.role)}</td>
                <td style="padding:6px 0">${j.people.map((p) => `${esc(p.name)}${p.phone ? ` <span class="member-tile__meta">${esc(p.phone)}</span>` : ''}`).join('<br>')}${j.open ? `${j.people.length ? '<br>' : ''}<span class="member-tile__meta">${j.open} open</span>` : ''}</td>
              </tr>`).join('')}
            </table></div>`).join('')
            : '<p class="member-tile__meta">No breakfasts or mixers with jobs on the calendar yet.</p>';
          box.querySelectorAll('[data-askamb]').forEach((b) => b.addEventListener('click', async () => {
            if (!confirm(`Email every Ambassador the open jobs at “${b.dataset.asktitle}”?\n\nAnyone already doing a job there is left out. Replies come to you.`)) return;
            b.disabled = true; b.textContent = 'Sending…';
            try {
              const res = await fetch(base + '/api/me/group/' + encodeURIComponent(g.slug) + '/ask-ambassadors/' + encodeURIComponent(b.dataset.askamb), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' });
              const r = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(r.error || 'Could not send — please try again.');
              say(`✓ Emailed ${r.sent} Ambassador${r.sent === 1 ? '' : 's'}.${r.alreadySignedUp ? ` ${r.alreadySignedUp} already signed up, so not asked.` : ''}${r.noEmail && r.noEmail.length ? ` No email on file for ${r.noEmail.join(', ')} — the Chamber office can add one.` : ''}`);
              b.textContent = '✓ Sent';
            } catch (e) { say(e.message || 'Could not send — please try again.', true); b.disabled = false; b.textContent = '📣 Ask Ambassadors to sign up'; }
          }));
        }).catch(() => { if (box) box.innerHTML = '<p class="member-tile__meta">Could not load the sign-ups. Refresh the page to try again.</p>'; });
      }
      // Meeting schedule line (Sheryl Tratner, Nov 5 2026: the Ambassador line
      // was wrong and only the office could change it).
      document.getElementById('gmSaveSchedule')?.addEventListener('click', async (e) => {
        const meetingSchedule = (document.getElementById('gmSchedule')?.value ?? '').trim();
        e.target.disabled = true;
        try {
          const r = await api('/api/me/group/' + encodeURIComponent(g.slug), { method: 'PATCH', body: JSON.stringify({ meetingSchedule }) });
          g.meetingSchedule = (r.group && r.group.meetingSchedule) ?? meetingSchedule;
          say(meetingSchedule ? '\u2713 Schedule saved \u2014 it shows on the group page now.' : '\u2713 Schedule cleared.');
        } catch (err) { say('Could not save the schedule \u2014 please try again.', true); }
        finally { e.target.disabled = false; }
      });
      // Meeting notes → the group's public page
      document.getElementById('gmSaveNotes')?.addEventListener('click', async (e) => {
        const notes = document.getElementById('gmNotes')?.value ?? '';
        e.target.disabled = true;
        try {
          await api('/api/me/group/' + encodeURIComponent(g.slug), { method: 'PATCH', body: JSON.stringify({ meetingNotes: notes }) });
          g.meetingNotes = notes;
          say('✓ Meeting notes saved — they show on the group page now.');
        } catch (err) { say('Could not save the notes — please try again.', true); }
        finally { e.target.disabled = false; }
      });
      // Group logo: a leader sets it from here (Marcia Israel, VSRN, Oct 2026:
      // "For leader groups. Don't see a place to upload pictures"). Saves as
      // soon as it is chosen; the page shows it right away.
      const drawGroupLogo = () => {
        const prev = document.getElementById('gmLogoPrev');
        if (prev) prev.innerHTML = g.logo
          ? `<img src="${esc(g.logo)}" alt="${esc(g.name)} logo" style="max-height:110px;max-width:280px;background:#fff;border:1px solid var(--line,#eee);border-radius:10px;padding:8px 12px">`
          : '<span class="member-tile__meta">No logo yet.</span>';
        const rm = document.getElementById('gmLogoRemove');
        if (rm) rm.hidden = !g.logo;
      };
      const saveGroupLogo = async (logo) => {
        const r = await api('/api/me/group/' + encodeURIComponent(g.slug), { method: 'PATCH', body: JSON.stringify({ logo }) });
        g.logo = (r.group && r.group.logo) || '';
        drawGroupLogo();
      };
      drawGroupLogo();
      document.getElementById('gmLogoFile')?.addEventListener('change', async (e) => {
        const f = e.target.files[0]; e.target.value = '';
        if (!f) return;
        say('Uploading the logo…');
        try { await saveGroupLogo(await uploadImage(f, 'logo')); say('✓ Logo saved — it shows on the group page now.'); }
        catch (err) { say(uploadFailed(err, 'Logo upload'), true); }
      });
      document.getElementById('gmLogoRemove')?.addEventListener('click', async () => {
        if (!confirm('Take the logo off the group page?')) return;
        try { await saveGroupLogo(''); say('Logo removed.'); }
        catch (err) { say('Could not remove the logo — please try again.', true); }
      });
      mountGroupAlbums();
      document.getElementById('gmSendMsg')?.addEventListener('click', async (e) => {
        const subject = draft.subject.trim();
        const message = draft.body.trim();
        if (!subject) { say('Give the email a subject first.', true); document.getElementById('gmSubject')?.focus(); return; }
        if (!message) { say('Write the message first.', true); document.getElementById('gmMessage')?.focus(); return; }
        const activeCount = members.filter((m) => m.status !== 'pending').length;
        if (!confirm(`Send "${subject}" to all ${activeCount} member${activeCount === 1 ? '' : 's'} of ${g.name} now?`)) return;
        e.target.disabled = true;
        try {
          const r = await api('/api/me/group/' + encodeURIComponent(g.slug) + '/announce', { method: 'POST', body: JSON.stringify({ subject, message, eventId: draft.eventId || '' }) });
          draft = { subject: '', body: '', eventId: null };
          render();
          say(sentNote(r));
        } catch (err) { say('Could not send the email — please try again.', true); e.target.disabled = false; }
      });
      // Duplicate a past event onto a new date. Copying, never moving: the
      // original and its RSVPs stay put (Felicia, Sep 8 2026).
      wrap.querySelectorAll('[data-dup]').forEach((b) => b.addEventListener('click', async () => {
        const row = b.closest('[data-pastev]');
        const name = row ? (row.querySelector('strong') || {}).textContent : 'this event';
        const date = prompt(`Copy "${name}" to which date?\n\nUse YYYY-MM-DD, e.g. ${new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)}`, '');
        if (!date) return;
        b.disabled = true; const was = b.textContent; b.textContent = 'Copying…';
        try {
          const r = await api(`/api/me/event/${encodeURIComponent(b.dataset.dup)}/duplicate`, {
            method: 'POST', body: JSON.stringify({ date: date.trim() }),
          });
          say(r.event && r.event.status === 'approved'
            ? `Copied to ${r.event.date} — it is on the calendar now.`
            : `Copied to ${(r.event || {}).date || date} — it is with the office for review.`);
          // Pull the group again so the copy shows up in the right list.
          try { data = await api('/api/me/group/' + encodeURIComponent(slug)); render(); } catch (e2) {}
        } catch (e) { say(e.message || 'Could not copy that event.', true); b.disabled = false; b.textContent = was; }
      }));

      // Roster: remove, and add an email to a row that has none
      wrap.querySelectorAll('#gmRoster [data-mid]').forEach((row) => {
        const m = members.find((x) => x.id === row.dataset.mid);
        row.querySelector('[data-saveemail]')?.addEventListener('click', async () => {
          const v = (row.querySelector('[data-addemail]')?.value || '').trim();
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { say('Type their full email address first.', true); return; }
          const before = m.email;
          m.email = v;
          if (await saveRoster()) { noEmail.delete(m.id); render(); say(`✓ ${m.name} will get the group's emails from now on.`); }
          else { m.email = before; }
        });
        row.querySelector('[data-remove]')?.addEventListener('click', async () => {
          if (!confirm(`Take ${m.name} off the group's member list?`)) return;
          const before = members.slice();
          members = members.filter((x) => x.id !== m.id);
          if (await saveRoster()) { render(); say(`${m.name} removed.`); }
          else { members = before; }
        });
      });
      // Roster: add from the public directory (memberId only — their email
      // resolves from the Chamber roster when the group is emailed).
      let dir = null;
      const searchEl = document.getElementById('gmSearch');
      const suggEl = document.getElementById('gmSuggest');
      if (searchEl && suggEl) {
        // People by name, not just companies (Michael, Nov 17 2026): the
        // listing's contact and each "Meet the team" person come up on their own.
        searchEl.addEventListener('input', async () => {
          if (searchEl.value.trim().length < 2) { suggEl.hidden = true; return; }
          if (!dir) { try { dir = (await api('/api/members')).members || []; } catch (e) { dir = []; } }
          const list = WVPeople.searchPeople(dir, searchEl.value, 10);
          suggEl.innerHTML = list.length
            ? list.map((p, i) => `<button type="button" data-pick="${i}" style="display:block;width:100%;text-align:left;padding:11px 14px;border:0;border-bottom:1px solid var(--line,#eee);background:none;cursor:pointer;font-size:1rem">${WVPeople.suggestionHtml(p).replace('<span>', '<span class="member-tile__meta" style="display:block">')}</button>`).join('')
            : '<div class="member-tile__meta" style="padding:10px 14px">Nobody by that name in the directory. Use “Add someone who isn\'t in the directory” below.</div>';
          suggEl.hidden = false;
          suggEl.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', async () => {
            const p = list[+b.dataset.pick]; if (!p) return;
            searchEl.value = ''; suggEl.hidden = true;
            if (WVPeople.onRoster(members, p)) { say(`${p.person || p.business} is already in the group.`, true); return; }
            const row = { id: 'gm-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36), ...WVPeople.rowFor(p), role: 'Member', status: 'active', source: 'manual' };
            members.push(row);
            if (await saveRoster()) { render(); say(`${row.name} added ✓.${welcomeNote()}`); }
            else { members = members.filter((x) => x.id !== row.id); }
          }));
        });
        document.addEventListener('click', (e) => { if (!e.target.closest('#gmSearch,#gmSuggest')) suggEl.hidden = true; });
      }
      // Roster: manual add
      document.getElementById('gmManualAdd')?.addEventListener('click', async () => {
        const nm = document.getElementById('gmManualName');
        if (!nm.value.trim()) { say('Enter a name to add.', true); return; }
        const entry = {
          id: 'gm-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36),
          memberId: null, name: nm.value.trim(),
          business: document.getElementById('gmManualBiz').value.trim(),
          email: document.getElementById('gmManualEmail').value.trim(),
          role: 'Member', status: 'active', source: 'manual',
        };
        members.push(entry);
        if (!entry.email) noEmail.add(entry.id);
        if (await saveRoster()) { render(); say(`${entry.name} added ✓.${welcomeNote()}`); }
        else { members = members.filter((x) => x.id !== entry.id); }
      });
    }

    /* 📷 Many photos at once for one meeting (Michael, Nov 17 2026: "the
       ability to add multiple photos to create meeting galleries / photos
       from the events"). The meeting's album is made the first time, named
       after it and tied to it, so it shows on the meeting's page and the
       group's page. Two sizes per photo, like the album page. */
    async function addMeetingPhotos(ev, files) {
      files = files.filter((f) => /^image\//i.test(f.type || '') || isHeic(f)).slice(0, 60);
      if (!files.length) { say('Those weren’t photos — choose JPG or PNG files.', true); return; }
      say(`Uploading ${files.length} photo${files.length === 1 ? '' : 's'} for “${ev.title}”… keep this page open.`);
      try {
        let album = ((await api('/api/albums?event=' + encodeURIComponent(ev.id))).albums || [])[0];
        if (!album) {
          album = (await api('/api/me/group/' + encodeURIComponent(g.slug) + '/albums', { method: 'POST', body: JSON.stringify({ title: `${ev.title} — ${fmtD(ev.date)}`, eventId: ev.id }) })).album;
        }
        const photos = []; let n = 0, lastErr = null;
        for (const f of files) {
          n++; say(`Uploading photo ${n} of ${files.length}…`);
          try {
            const url = (await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl: await imageDataUrl(f, 1800) }) })).url;
            let thumb = '';
            try { thumb = (await api('/api/me/asset', { method: 'POST', body: JSON.stringify({ kind: 'photo', dataUrl: await imageDataUrl(f, 400) }) })).url || ''; } catch (e2) {}
            if (url) photos.push({ url, thumb });
          } catch (e2) { lastErr = e2; }
        }
        if (!photos.length) { say(lastErr ? uploadFailed(lastErr, 'Upload') : 'None of those uploaded — try smaller photos.', true); return; }
        const r = await api('/api/me/albums/' + encodeURIComponent(album.id) + '/photos', { method: 'POST', body: JSON.stringify({ photos }) });
        say(`✓ ${r.added} photo${r.added === 1 ? '' : 's'} added to “${album.title}”${photos.length < files.length ? ` (${files.length - photos.length} could not be uploaded)` : ''}. They show on the meeting's page now.`);
        if (tab === 'photos') mountGroupAlbums();
      } catch (e) { say(e.message || 'Could not add the photos — please try again.', true); }
    }

    // ── Photo albums (Michael, Aug 20 2026: "photo galleries of meetings and
    // from members"). Albums tagged with the group's slug show on its public
    // page; anyone signed in can add photos from the album page itself.
    async function mountGroupAlbums() {
      const host = document.getElementById('gmAlbums');
      if (!host) return;
      let albums = [];
      try { albums = (await api('/api/albums?group=' + encodeURIComponent(g.slug))).albums || []; } catch (e) {}
      host.innerHTML = `
        <p class="member-tile__meta" style="margin:0 0 10px">Albums show on your group's public page. Members add their own shots straight from an album — you don't have to collect photos by email.</p>
        ${albums.length ? albums.map((a) => `
          <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--line,#eee);flex-wrap:wrap">
            ${a.cover ? `<img src="${esc(a.cover)}" alt="" style="width:56px;height:42px;border-radius:8px;object-fit:cover;flex:none">` : '<span style="width:56px;height:42px;border-radius:8px;background:var(--cream-deep,#f0e9d6);display:inline-block;flex:none"></span>'}
            <span style="flex:1;min-width:160px"><strong>${esc(a.title)}</strong><div class="member-tile__meta">${a.count} photo${a.count === 1 ? '' : 's'}</div></span>
            <a class="btn btn--ghost btn--sm" href="../albums/${encodeURIComponent(a.id)}" target="_blank">Open / add photos ↗</a>
          </div>`).join('') : '<p class="member-tile__meta">No albums yet — start one for your next meeting.</p>'}
        <div class="btn-row mt-3">
          <button type="button" class="btn btn--gold btn--sm" id="gmNewAlbum">＋ New album</button>
        </div>`;
      document.getElementById('gmNewAlbum')?.addEventListener('click', async () => {
        const title = prompt('Name the album — usually the meeting or event it covers:', '');
        if (!title || !title.trim()) return;
        try {
          await api('/api/me/group/' + encodeURIComponent(g.slug) + '/albums', { method: 'POST', body: JSON.stringify({ title: title.trim() }) });
          say('✓ Album created — open it to add the first photos.');
          mountGroupAlbums();
        } catch (e) { say('Could not create the album — please try again.', true); }
      });
    }

    render();
    document.querySelectorAll('[data-logout]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); logout(); }));
  }

  return { initDashboard, initProfile, initAccount, initPost, initEventForm, initGroupManage, logout, esc };
})();

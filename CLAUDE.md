# WVWCCC — project context

Website for the **West Valley~Warner Center Chamber of Commerce**
(woodlandhillscc.net). Built and run by Heed AI Solutions (Michael Bowers).
Deployed on Render, auto-deploys from `main`.

**Client contacts:** Diana Williams (CEO, diana@woodlandhillscc.net) and
Felicia Paust (Executive Assistant, felicia@woodlandhillscc.net — day-to-day
contact). Both are `role: staff` in the users table with `member_id = NULL`;
a staff login is deliberately not attached to any member listing.

## Stack

Node 18+ ESM, Express, no build step, `npm start`. Hybrid storage: Render
Postgres via `DATABASE_URL`, JSON files under gitignored `data/_store/`
otherwise. `npm test` runs `backend/test/*.test.mjs`.

## The office must be able to do it themselves

**This is the first thing to check on any client request.** Michael is support,
not a step in the workflow. If a request could be answered either by doing the
thing or by showing the office where to do it, show them — and if the site has
no way for them to do it, that is usually the actual work.

So: never answer with "send it to me and I'll put it up", never make a client
email the mechanism, and never build something only reachable by a developer.
Concrete examples already built to this rule:

- **Newsletters** — Admin → Content → Newsletters. They paste a Google Drive
  link and the server downloads, shrinks and covers it. Built after a 49MB
  Canva export made "email me the PDF" fail.
- **Videos** — Admin → Content → Publish, Type = Video, paste a YouTube/Vimeo
  link (Videos page); the same link in Admin → Homepage popup → Video link
  plays it in the popup. Built Sep 2026 because Diana had the welcome video and
  no way to publish it herself.
- **Group rosters** — Admin → Groups → Manage, search the directory and click.
- **Photographer's albums** — Admin → Photo Albums, paste the Lightroom share
  link (lightroom.adobe.com/shares/… or adobe.ly/…) and click Import album.
  The server copies every photo with its thumbnail and credits the
  photographer (`backend/album-import.js`); the same link again only adds
  what is missing. Built Oct 29 2026 for Robyn Richardson's 351 Food & Wine
  Tour photos. An album holds up to 500.
- **Member team/reps** — the member does it in their own portal under
  "Meet the team".

When writing to the client, give numbered steps naming what they will actually
see on screen, and check the labels in the admin HTML rather than guessing.

## Writing to Diana and Felicia

- Plain, direct, human. Not a status report, and not bullet-point scaffolding
  where prose reads better.
- No apologies, no "that one is on me", no throat-clearing. State what happened
  and what is true now.
- Do not pad the ask list with reassurance ("nothing is broken while these
  sit"). Ask the question.
- Captions and client-approved copy are verbatim — never reword without asking.
- Anything sent to a client is drafted in Gmail for Michael to send, not sent
  directly. **Updating a Gmail draft detaches it from its thread** — create the
  replacement in the same thread, check it, then delete the old one.
- **Draft through the Zapier Gmail connector, never the Gmail MCP's
  `create_draft`.** The Gmail MCP rewrites every web address in a new draft
  into a `https://www.google.com/url?q=…&source=gmail&ust=…` redirect — into
  the visible text when given plain text, and behind the link when given HTML
  written by hand. Recipients outside Gmail can land on a Google "Redirect
  notice" page, and it reads as phishing. It went out to Nicole Cohen (Hawaiian
  Movers, Aug 27) and Marcia Israel (Sep 28) before it was caught on Sep 30.
  - Replies: Zapier `gmail_create_draft_reply` with `body_type: html`. Its
    `thread_id` is the Gmail **thread** id; a message id fails with "Requested
    entity was not found". It does not quote the earlier messages under the
    reply. New emails: Zapier `gmail_create_draft`.
  - There is more than one Zapier connector. Check `from` with
    `list_dynamic_enum_values` and send as `mbowers@heedconsulting.ai`.
  - Write real `<a href>` links, not bare addresses.
- **Read the saved draft before handing it to Michael.** `list_drafts` for its
  id, then `get_draft` with `RAW`, decode it, and confirm there is no
  `google.com/url` in either the text or the HTML part and that every `href`
  is the address intended. The Gmail MCP's `get_message` cannot read a draft
  ("caller does not have permission").
- `search_threads` returns only a preview of a thread's oldest messages. Always
  `get_thread` before concluding what is unanswered; a reply was missed this way
  on 2026-09-02.

### The two lines Michael cuts

Every draft is sent as written except for these, and he has now cut both.
They are the same habit pointing two ways: narrating how somebody should feel
about the work instead of reporting it.

- **Telling the client she was right, as a warm-up.** Cut from the Sep 16
  reply: *"You were right on both counts, and it turned into a better fix than
  the one I described."* The rest of that email went verbatim. Say it only when
  it is the news — Diana had been told twice that Save Event was her mistake,
  so *"You were right. Save Event was broken"* is the first line of that reply
  and belongs there. Opening a section with it when nobody doubted her is
  praise, not information. Same for "you did it right", "good catch", "thank
  you for reporting it rather than assuming".
- **Grading my own work.** "it turned into a better fix than the one I
  described", "this is cleaner than what I proposed". Nobody asked how the
  result compares to an earlier plan of mine.

He also cut the salutation and the whole paragraph about my two wrong
diagnoses from the Sep 15 note to Diana, which opened cold on the verdict.
Owning a mistake survives when it is one clause of fact inside the
explanation — *"The problem is the line underneath it, which I wrote"* — and
is cut when it becomes its own paragraph.

The shape that ships unedited: verdict first, mechanism in plain words,
evidence when there is any ("there is not one save from you on that event
since Tuesday"), one line clearing the client if they were blamed, numbered
steps naming what is on screen, and the limits of what changed at the end.

## Verify against production, not against a local assumption

Work is not done at a merged PR. Merge, watch the Render deploy, then check the
live site or the production DB. Render's `query_render_postgres` is READ-ONLY —
there is no direct write path to production, so data changes ship as guarded
one-time migrations (see below).

Two traps that have both bitten:

- **The public API strips member emails.** Seeding a local store from
  `/api/groups` gives group records with no leader addresses, which silently
  breaks email-routing tests. Use the seed files or the DB.
- **Bump the `?v=` cache-buster** on `js/chamber.js` / `js/partials.js` when
  either changes, across every HTML file. A returning visitor otherwise runs
  cached JS against new pages.

## Two funds, one gateway

The Chamber (501(c)(6)) and the **Community Benefit Foundation** (501(c)(3)) are
separate legal entities with separate bank accounts, and both take money through
the one AGMS/NMI gateway. Every charge carries a `fund` — `chamber` or
`foundation` — which becomes the gateway's `processor_id`.

The fund is resolved **server-side** in `resolveFund()`, for the same reason
ticket prices are: a ticket takes it from the event's `fund` (Admin → Events →
"Money goes to"), a donation from the project's `cbf` flag, dues are always the
Chamber. Only a custom payment link, which the office builds itself, is taken at
its word. Do not let a browser-supplied fund decide where money settles.

`AGMS_PROCESSOR_ID_FOUNDATION` is the Foundation's processor — **set on
production 2026-09-10** to `communitybenefit` (deposits to the account ending
7345), from Eduardo @ AGMS. `AGMS_PROCESSOR_ID_CHAMBER` is deliberately left
blank: an omitted `processor_id` routes to the gateway's default processor,
which is the Chamber's (`westvalleywarner`, account ending 8643) and is the path
that has always worked. Pinning it explicitly is only worth doing after a live
$1 Chamber charge proves the id is accepted — a wrong id there breaks the
Chamber's own checkout, which is worse than what this fixed.

If the processor is ever unset, Foundation charges still go through, land in the
Chamber account, and are marked `fundRouted:false` — Admin → Pay Log shows them
as **CBF · needs transfer** and the office is emailed each time.

A donation is only tax-deductible when the fund is `foundation`; the checkout
copy and the receipt say so per fund, so never reword either to claim it
unconditionally.

## The Chamber's own address

The office moved and the old address survived in the Regional Resource Guide
until Diana found it (Sep 2026), because it had been written out by hand in a
page nobody re-read. It now lives in exactly three places, on purpose:

- `js/partials.js` → `CHAMBER` — the footer renders it on **every** page.
- `index.html` and `contact.html` → a `LocalBusiness` JSON-LD block in the head.
  Static markup, deliberately: a search engine should not have to run our
  JavaScript to learn where the Chamber is, and the footer is JS-mounted.
- `contact.html` → the visible list under "Contact the Chamber".

`backend/test/chamber-address.test.mjs` fails if those stop agreeing, and if any
page carries the old `6100 Topanga` again. A future move is one edit in each
place and nothing missed. Do not publish an email address in the JSON-LD unless
the office names one — `info@` was assumed once and is not a real inbox.

`PO Box 1` on the Nov 2025 Grateful Hearts event is a mail-in donation address,
not the office, and is left alone.

## Guides, Explore and referral requests (Nov 2026)

- **Occasion guides fill themselves.** `data/guides.json` sections take
  `members` (curated slugs, in order) plus `categories`: every member filed
  under one of those categories is appended, so a new caterer appears without
  an edit. Plan a Party, Family Fun, Company Parties and Where to Stay are built
  almost entirely from categories. Add a curated slug only for a member whose
  category does not say what they do (Buckleys is filed "Member").
- **One search** (`backend/explore.js`, `GET /api/explore?q=`) ranks guides,
  guide sections and members, and says when to offer the referral request.
  `/explore.html`, Ask Wendy (`/api/concierge` now returns `sections`,
  `guides`, `referral`) and the site-wide ElevenLabs agent all use it.
  Everyday words are mapped to the directory's own in `SYNONYMS`.
- **Referral request** (`/referral.html`, `/es/referral.html`): goes to
  Formspree (general form, delivers to Michael) and `/api/contact` as kind
  `referral`, which emails the office (`notifyTo`) every time, like an RSVP,
  and files it under Admin → Inquiries → Referral requests. Nothing is mailed to
  the address the visitor typed. The `need`/`occasion` keys in `referralFor`
  must match the `data-key`s on both pages (tested).

## Links and names in emails (Nov 2026)

- **Every emailed link goes through `siteBase(req)`** (`backend/site-base.js`):
  `SITE_URL` / `SITE_ORIGIN`, else `https://woodlandhillscc.net`. Never build a
  link from `req.get('host')`: the office and leaders often work on
  wvwccc-web.onrender.com, and Martin Carman's Ambassador welcome (Nov 4) linked
  there. Only localhost keeps its own host.
- **A roster row picked from the directory is named after the business.** Greet
  with `greetingName(row, dirMember)`: the member's `contactName`, or "there"
  (Martin's welcome opened "Hi Computer,"). A name typed for the row is kept.
- Group welcome and group announcement emails pass `fromName` (the leader), so
  From reads "Sheryl Tratner via West Valley · Warner Center Chamber" on the
  verified address. Graph ignores it.
- Leaders edit their group's schedule line themselves: Manage group → Meeting
  schedule → Save schedule.

## Ambassador jobs, ribbon cuttings, inquiries (Nov 2026)

- **Breakfast/mixer jobs are automatic.** Every upcoming Chamber breakfast
  ("Start Your Month…") and mixer ("Networking Mixer", category Mixer) the
  office saves with no jobs gets Greeter, Name Tags, Check In, Floater and
  Packing Items Up, two each (`withChamberJobs` on admin create/edit/duplicate;
  `BREAKFAST_MIXER_ROLES` here and `BREAKFAST_JOBS` in admin.js must match).
  A group's or member's event never qualifies. "No Ambassador jobs at this
  event" (`volunteerRolesOff`) turns one off.
- **Who signed up:** `signupSheet` feeds the top panel of Admin → Ambassadors
  and the Ambassador Committee's Manage group page (its leaders only).
- **Ribbon cuttings are arranged by phone.** The application and the ribbon
  cutting pages say "Interested in a Ribbon Cutting? Call 818-347-4737." and
  have no date picker (Felicia, Nov 7: the date is set looking at the office
  calendar). Do not add a request form back.
- **Inquiries have Complete and Trash.** Complete is the Done status
  (`done_at`/`done_by` record when and who); Trash is status `trash`. Each
  moves the row out of its section into one box at the bottom of the page
  ("✓ Completed", then "🗑 Trash"), always shown even when empty (Felicia
  looked for it there on Nov 9). Nothing is deleted; unticking restores it.
- **An event a group leader cannot edit** (Marcia Israel, Nov 10) is one
  posted for the group by someone else — usually the community-calendar form —
  so it has no `groupSlug`. The office fixes it: Admin → Events → Edit →
  Host group. The leader page now says so instead of "office event".

## Group management, one job at a time (Nov 17 2026)

Michael's seven asks, all on Admin → Groups → Manage and the leader's own
Manage group page (`member/group.html`, built in `member.js` `initGroupManage`):

- **Tabs, not one long page.** Big buttons: 📅 Meetings, 👥 Members,
  ✉️ Email the group, 📷 Photos, (admin only: 🧑‍💼 Leader), 📝 Group page.
  Admin panes are `[data-tabpane]` sections inside the one `#groupForm`; a
  required field on a hidden pane switches to it (`invalid` listener).
- **People by name.** `js/group-tools.js` `WVPeople` splits each listing into
  its `contactName` and its "Meet the team" people. A pick becomes a roster row
  named after the person with the business beside it; two people from one
  business are two rows. Email still resolves from the listing's address.
  Admin roster edits now save on the spot (`persistRoster`).
- **Email the group** looks like an email (To / Subject / Meeting / message),
  no `prompt()` steps. `eventId` attaches one of the group's own approved
  meetings (`eventsOfGroup`); `backend/calendar-links.js` `eventEmailBlock`
  puts its date, place and Google / Outlook / Apple buttons under the message.
  RSVP confirmations carry the same block.
- **Repeating meetings.** `WVRecur.mount` (group-tools.js): Just once / Every
  week / Every other week / Once a month → 1st…Last → day, plus month
  calendars of every date (click to skip). Used by Admin → Groups → Add a
  meeting, the leader's event form (`body.dates`, max 24) and Admin → Events
  → **⟳ Repeat** (copies via `/admin/events/:id/duplicate`). Once a month for
  "6 months" is six meetings.
- **Past meetings** sit behind "Show N past meetings ▾", never "not shown".
- **📷 Add photos** on a meeting takes many files at once into that meeting's
  album (`eventId` on the album; the leader route only ties it to the group's
  own event and reuses an existing one).
- The event page shows **📅 Add to my calendar** under the date and place.

`js/group-tools.js` must load before `admin.js` / `member.js` on
admin/groups, admin/events, member/group and member/event (tested in
`groups-nov17.test.mjs`).

## Ambassadors RSVP once; group emails name who they missed (Nov 19 2026)

- **A job sign-up is the Ambassador's RSVP** (Diana, via Felicia, Nov 18).
  `POST /me/volunteer` calls `rsvpFromAmbassadorSignup`: it files an ordinary
  RSVP lead (message starts `Ambassador sign-up:`), sends the office the same
  THANK YOU / GUEST INFO receipt a website RSVP sends (`rsvpReceiptParts`,
  Registration "Ambassador — Greeter"), and the Ambassador a confirmation with
  calendar buttons. One RSVP per person per event. Cancelling their last job
  there moves only that auto RSVP to Trash; an RSVP they made themselves is
  never touched. Trash and spam RSVPs no longer count anywhere (`countsAsRsvp`).
- **A roster row with no email anywhere** (no address on the row, none on the
  listing it was picked from) is skipped by every group email. Felicia's and
  Diana's own listings have no email, so Sheryl's Nov 17 invite missed them.
  Both Members pages now say "No email on file — group emails skip them" with
  a box to type one, and a send names who it skipped (`skippedNames`).
  A staff login (felicia@, diana@) cannot become a member login: the 409 on
  create-login is correct, and they do not need one.
- **Sheryl's "who signed up for which job"** is its own button, 🙋 Ambassador
  sign-ups, on the Ambassador Committee's Manage group page (leaders only;
  `signups` pane, shown when `hasVolunteerSheet`). It had sat at the foot of
  Meetings since the Nov 17 tabs and she could not find it. Same list as the
  top of Admin → Ambassadors.
- **Admin → Ambassadors → "Who's signed up"** shows Taken ("1 of 2") and Open
  per job, and each event has **✏️ Change jobs or how many**, which opens
  Admin → Events on that event (`?focus=<id>&jobs=1`) scrolled to the
  "Ambassador jobs" field. The editor's columns are labelled Job / Points /
  People needed (Felicia, Nov 19: she could not find where to ask for more).
- **📣 Ask Ambassadors to sign up** (Diana, via Felicia, Nov 24: nobody had
  signed up for the Dec 2 breakfast, because nothing tells an Ambassador jobs
  are posted). On each event in Admin → Ambassadors → Who's signed up, and on
  the committee's 🙋 Ambassador sign-ups tab. It emails every Ambassador (the
  designation, as `isAmbassador`) who is not already doing a job there the
  open jobs and a "Pick a job" button to `/member/`, at their sign-in address,
  else the listing's. Individually addressed; replies go to the office (or the
  committee manager when Sheryl sends it). The last send is kept in settings
  `ambassadorAsk:<eventId>` and shown under the event ("Last asked … — N
  emailed"). Ambassadors with no address are named.
- **No cap on a job** (Sheryl, Nov 24: "volunteer no matter how many have
  already said so"). People needed is the office's target, not a limit:
  `POST /me/volunteer` takes a sign-up on a covered job, the dashboard shows
  it as "covered, join in", the sheet shows "✓ covered (+1)" (`extra`), and
  📣 lists every job ("covered, more welcome") and is never refused for it.
- **A group email's count is honest.** `sendGroupAnnouncement` returns
  `skipped`/`skippedNames` only for rows with no address, and `sharedNames`
  for rows that share one (the same person added by name and by business).
  Sheryl's Nov 24 "RSVP PLEASE" reached all 23 people; the page said 2 had
  no email because Mercy Alpert/Have Mercy and Sandy Rosenholz/Senior
  Resources were each on her roster twice.
- **Catch-up receipts** (Felicia, for Diana, Nov 25: no receipts for the
  Dec 2 and Dec 16 sign-ups, all made Nov 6 and Nov 18, before a sign-up was
  an RSVP). `backfillAmbassadorRsvps` runs once on production 30s after
  start (server.js, `DATABASE_URL` only), marker
  `ambassadorRsvpBackfill-20261126` set before anything is sent. One RSVP
  and one office receipt per person per upcoming event, all their jobs in
  event order ("Greeter, Floater"); Ambassadors are not emailed
  (`confirm: false`); anyone who already RSVP'd is skipped.

## Blurb fonts and the desktop calendar (Nov 30 2026)

- **The home-page blurb has Font and Colour** (Diana, via Felicia), the same
  controls as Full details: Admin → Events → the blurb toolbar. `js/rich-editor.js`
  wires `data-rt-font` / `data-rt-color` wherever they are present.
- **`sanitizeRichStyle` turns quotes into single quotes.** A font with a space
  (Times New Roman, Courier New, Hanken Grotesk) arrives as
  `font-family: &quot;…&quot;` and used to be cut to `font-family:&quot` on
  save, in Full details too. One past event (Summit Intensive Outpatient, Jul
  31) had been hit; left alone.
- **Calendar view on a desktop** (`.cal-grid`) uses `repeat(7, minmax(0, 1fr))`
  and `.cal-cell { min-width: 0 }`. With plain `1fr` a long title ("Pass on the
  Glamour…") held its column open and Wed–Sat fell off the side.
  `chamber.css?v=20261130a`.

## Money, times and directory search (Dec 29 2026)

- **Money reads $1,500; times read 7 AM** (Diana, Dec 28: "I never like :00
  double zeros on time or .00 dollar amounts"). `backend/display-format.js`
  has `money`, `tidyTime`, `parseAmount`; `js/chamber.js` (`money`) and
  `admin/admin.js` (`tkMoney`, `tkAmount`) carry the same rules, and
  `display-format.test.mjs` runs all three copies against one table. Display
  only: stored prices stay numbers, stored times stay what the office typed
  (`publicEvent` tidies on the way out, so Admin -> Events still shows "7:00
  AM"). Form values and checkout links keep the exact number. A 24-hour
  "18:00" keeps its minutes. Admin -> Pay Log keeps cents.
- **The ticket price box takes "1,500".** It is a text box now. `parseAmount`
  accepts commas only in the thousands places, so "1.500,00" is refused, not
  read as $1.50, and the admin routes refuse any price that is not a number
  (`badTicketPrice`, 400) instead of `buildEvent` saving it as free.
- **Directory search** (Diana: "youth organizations" and "nonprofits" found
  nobody). In `initDirectory`: a plural also tries its singular
  (`singularForms`); generic words (`SOFT`: organizations, services, business
  ...) cannot rule a listing out beside a real subject; `RELATED` maps a few
  everyday words to the listings' own (youth -> school, preschool, tutoring,
  children, teen; nonprofit -> non-profit, charity, foundation) at 0.6 weight
  and whole words only, because "camp" found a council "campaign". Words plus a
  chip that find nobody now say so and offer each alone (`emptyHint`).
  `directory-search-dec29.test.mjs`. Explore / Ask Wendy (`backend/explore.js`)
  is a separate search with its own SYNONYMS.
- Diana also asked whether AI could read the 700 members' websites to add
  search words. Built the same day at Michael's instruction: see below.

## Search words from member websites (Dec 29 2026)

`backend/site-keywords.js`. The server reads each member's home page (public
addresses only, through the newsletter import's `assertPublicHost`; robots.txt
honoured; 30 seconds and 12,000 characters at most) and sends one request per
member in ONE Message Batch to **Claude Opus 5.6** (`claude-opus-5-6`, chosen
by Michael; low effort, JSON-schema output). A member with no readable site is
read from their listing. Measured on 40 sampled sites: about $7 for all 729 by
batch; the monthly refresh reads only new and changed members, i.e. cents.
`ANTHROPIC_API_KEY` on Render pays for it. Opus 5.6 needs 30-day data
retention on the API account.

- The words live in settings `siteKeywords` (map by member id: `words`,
  `removed`, `source` website|listing, `website`, `at`), never in the office's
  `keywords`. `loadMembersFull` merges the kept words as `siteKeywords`, which
  is a public field.
- **They count below the office's Keywords and only as whole words**: weight 3
  in the directory (`[..., 3, true]` in `initDirectory`, the third value is
  whole-words-only) and in `rankMembers` (Explore / Ask Wendy).
- **Admin → Members → 🌐 Search words from member websites**: status, "Read new
  and changed members now", "Re-read every member", and one member's words
  with × to remove and ↺ to restore. **A removed word stays removed on every
  later run** (`removed` is kept and filtered by `cleanWords`).
- Scheduler (`scheduleSiteKeywords`, production only): every 15 minutes it
  collects a finished batch; a run is due monthly, or the next day after a
  failed one; a run left "reading" by a restart clears after an hour. Opening
  the admin panel also collects a finished batch. One run at a time.
- Only a response with `stop_reason: end_turn` is kept;
  `schema_enforcement_failed`, refusals, errors and expiries are dropped and the
  member is tried again next run.
- Page text is the business's own copy, i.e. untrusted: it goes in `<page>`
  tags, the model is told to ignore instructions in it, and the answer can only
  be short lowercase words that `cleanWords` filters again.
- Tests: `site-keywords.test.mjs` (no network, stand-in client).

## Several categories in one list (Dec 30 2026)

Diana and Susan Roberts needed a spreadsheet of every member in fourteen health
and wellness kinds ("Medical, Med Spa, Gyms, … Chiropractic, acupuncture,
Nutrition, Dietician, therapy") and asked whether they could make it
themselves. The roster search took one term, and her words are not the
directory's ("Chiropractic" vs the category "Chiropractor").

- **Admin → Members search takes several terms separated by commas** and shows
  members matching any of them. `backend/member-search.js` (`searchMembers`)
  replaced the inline filter in `GET /admin/members`; the Sep 9 plurals and
  Sep 16 trade forms live there now.
- It searches every category, the office's Keywords and the website words.
  Long single words (9+ letters) also match by stem (chiropractic →
  chiropractor); a word ending in y by its stem (therapy → therapist). Short
  words are never cut: "medic" found every medicare agent. "non-medical" never
  counts as "medical".
- **Every hit says why** (`matched`: "chiropractic → category: Chiropractor"),
  shown as 🔎 on the roster row and in the CSV's **Matched on** column, with
  **All categories** beside it. Website words are the noisiest source (about 1
  in 3 website-only hits on her list were wrong), which is why the reason is
  always shown: the office deletes rows before sending a list on.
- On live data her list finds about 91 members. Tests:
  `member-search-multi.test.mjs`.

## Donate first, from Wendy and the front page (Dec 31 2026)

Diana asked Wendy how to donate to the Chamber and was sent to the West Valley
Food Pantry, the Salvation Army store and other member nonprofits; she could
not find the Donate page herself either (it was only in the footer). "It
shouldn't direct them to the food pantry or other organizations right away
before us."

- **`backend/chamber-pages.js`** lists the Chamber's own pages (donate,
  Foundation, Grateful Hearts, pay, join, sponsor, contact, events) with
  narrow patterns. `/api/concierge` answers a match with that page and **no
  members**; `/api/explore` returns `pages` first. `chamberPageButtons` in
  chamber.js shows them as buttons ahead of everything else. "gift baskets",
  "join a gym", "breakfast spot" must stay member searches: a new pattern needs
  a test that ordinary searches are unaffected (`donate-wendy-dec31.test.mjs`).
- The site-wide voice agent (ElevenLabs, `agent_8201kqnjhzyrfpdvtqwgf9e0034y`)
  has a "DONATING TO THE CHAMBER" section in its prompt saying the same.
- **♥ Donate is in the header of every page** (`js/partials.js`, next to Pay)
  and in the home page hero, English and Spanish.
  Where the nav folds into the ☰ menu (≤1260px, i.e. every phone) it is also
  in the top bar beside Sign In · Contact (`.top-donate`), which is always
  visible.
- **Grateful Hearts reads its date from the calendar**: the card on
  `community/grateful-hearts.html` shows the next approved event whose title
  says Grateful Hearts. It had read "November 14, 2026" in December while the
  office's calendar said April 10, 2027. Never type a date into that page again.

## One mupdf can break the next (Dec 15 2026)

Diana could not publish the November or December newsletter: every try ended
"memory access out of bounds". Her 155MB file was fine (seven seconds in a
fresh process). The server's one shared mupdf was not. `resizedRender` in
`backend/images.js` rendered every JPEG **with** alpha and then saved it as
JPEG, which mupdf refuses; the route served the original, so nothing looked
wrong, but each refusal leaves a half-written output inside mupdf. One
homepage photo (`asset-murfyopm6e6`) was asked for every few seconds from the
Dec 11 restart on. About 760 refusals wreck a mupdf instance, after which
every call in that process fails, the newsletter import and the resizer alike.

- JPEGs render without alpha (`!jpeg`), so they resize.
- A failed render is remembered per image and width (`failed`), so no failure
  repeats on every request again.
- **The newsletter's PDF work runs on a worker thread** (`newsletter-worker.js`,
  driven by `processPdf` in `newsletter-import.js`), with its own mupdf each
  time. Nothing else the server does can break it, and a print export's memory
  leaves with the worker. Do not move it back in-process.

**The size cap is 400MB, set by memory, not taste** (Dec 16 2026). The office
uploads the PDF itself, not a Drive link ("some people are not able to open
it"), and November/December were refused four times as over the old 200MB.
Peak memory measured through the real upload route is about 3.2x the file
above idle (309MB file +1.0GB, 458MB file +1.5GB); production idles near
250MB on 2GB. That only holds because the file is held once (pieces written
into one buffer, handed to the worker, dropped after mupdf reads it) and one
newsletter is taken in at a time (`busyFor`, 409). `newsletter-cap.test.mjs`.

**Renaming an issue** (Felicia, Dec 16 2026): each row in Admin → Content →
Newsletters has ✏️ Rename, which saves the title only. The general editor under
Published content also shows the PDF's link; do not send the office there.

mupdf is shared by everything else in `images.js` (logo trim, logo health).
A `RuntimeError` from WebAssembly there means the instance is gone until the
process restarts. `mupdf-poisoning.test.mjs` breaks one on purpose and checks
the newsletter still imports.

## Receipts that do not arrive

Email goes out through Resend. A customer's receipt that bounces, is
suppressed or fails is reported by Resend to `POST /api/email/events`
(`backend/email-events.js`), and the office is emailed the name, the address
it went to, phone, what was paid and what to do. Built Oct 27 2026 after Chris
Gomberg's receipts went to a mistyped address for a month without anyone
knowing. One alert per email (settings key `receiptUndelivered:<email id>`);
the office's own copy bouncing is not reported.

The request must carry Resend's Svix signature, checked against
`RESEND_WEBHOOK_SECRET` over the raw body, which is why `server.js` mounts
`express.raw` for that one path before `express.json`. Without the secret the
route answers 503. Resend suppresses an address for good after a hard bounce,
so a customer who mistypes once gets no receipt at that address again.

### When the office's own mailbox is blocked (Nov 16 2026)

The receipt alert above goes to `notifyTo()`, Felicia, so it could not report
her own address being blocked. On Nov 12 one copy to felicia@ bounced ("550
Mailbox does not exist!"), Resend suppressed her for good, and 18 receipt copies
and RSVPs went nowhere for four days. Cause: the apex MX of woodlandhillscc.net
(Cloudflare DNS) carried a stray `10 feedback-smtp.us-east-1.amazonses.com`
next to Microsoft 365's `0 …mail.protection.outlook.com`. That MX belongs only
on `send.` (Resend's bounce domain); on the apex it catches the Chamber's mail
whenever Microsoft defers.

Now any undelivered event to an `@woodlandhillscc.net` address is recorded in
the settings key `officeMailBlocks` (one JSON map by address, deduped by email
id). The first one emails `OFFICE_ALERT_TO` (default Diana, never the blocked
address), and Admin → Dashboard shows a red notice with **Unblock**, which calls
Resend `DELETE /suppressions/{email}` (404 counts as done) and clears it.
Felicia's block predates the code: `seedFelicia` folds its start (Nov 12
23:36 UTC) and the 18 earlier drops into her record once on production
(`officeMailBlocks-seed-20261116`), on the first dashboard load. Tests: `office-mail-blocked.test.mjs`.

## Card testing, and the limiter that never fired (Dec 10 2026)

AGMS disabled the Chamber's gateway: tokenised cards were posted at
`/api/pay` as $1.00 "Membership renewal" sales for fourteen minutes
(12:09:41-12:23:19 PST) — 175 attempts, 155 distinct cards, bursts peaking at
42 a minute. Card testing. Nothing was approved and no money moved; the volume
is what got the merchant account switched off, which took dues, tickets and
donations offline with it.

**Reconciled against AGMS's own transaction list** (Eduardo sent it that
evening; kept out of the repo, it is cardholder data). 171 of our `declined`
order rows carry a gateway transaction and match his 171 declines one for one;
the remaining 4 have `transaction_id` `0` and are the attempts made after the
account was switched off. Every one of the 171 carries our own
`payment:membership-renewal` order id and `chamber` fund tag, so nothing
arrived by a path outside `/api/pay`. Two things in that list contradict what
the single example screenshot had suggested, and both matter here:

- **It was not one address.** Most attempts came from 105.155.87.183, but
  about one in seven came from residential addresses used once each. Keying
  the limiters correctly was necessary and is not sufficient; the decline
  breaker is the control that covers a distributed flood.
- **They were not all refused for a missing CVV** — only 2 of 171 were. The
  rest reached the issuers: 106 came back with answers that confirm a live
  card (Do Not Honor 58, Pick up card 20, Issuer Declined MCC 13, Insufficient
  funds 10, CVV2 mismatch 2, AVS rejected 2, blocked first use 1) and 63 that
  the card is dead (Account Closed 53, Expired 8, Invalid number 2). So the
  run did yield what card testing is for. "No card was validated" was wrong;
  "nothing was approved and no money moved" holds.

The one real payment that morning was Veda Ward's $450 membership renewal at
10:36:31 PST, approved, AVS `Y` / CVV `M`, and it is in the Pay Log. No
genuine payment was declined in the window. The 175 junk rows all carry the
name "ivan perez" and one Outlook address, so Pay Log needs a tidy.

**`req.ip` is not the visitor.** `app.set('trust proxy', 1)` makes Express read
the LAST `X-Forwarded-For` entry. In production the chain is
visitor → Cloudflare → Render → us, so that entry is the Cloudflare edge that
relayed the request, and Cloudflare answers from a different edge nearly every
time. express-rate-limit keyed on it, so every request got a fresh counter:
there is not one 429 in that day's logs against the 175 attempts. The same
limiter guards `/api/auth`, so password guessing was unprotected too.

So every limiter now passes `keyGenerator: ipKey` (`backend/pay-guard.js`),
which reads `CF-Connecting-IP`, else the **leftmost** XFF entry — the opposite
end of the header from the one `trust proxy` reads. **Do not drop a limiter
back to the default key.**

Because a forged header buys a fresh bucket again, there is a second defence
that ignores addresses: a **decline breaker**. Declines from everyone together
are counted in a rolling **hour** (`globalWindowMs`); past
`THRESHOLDS.globalDeclines` the route stops calling the gateway for 30 minutes
and emails the office (they take payment by phone meanwhile). One address's own
declines are counted over 15 minutes (`windowMs`), and three of them refuse
that caller outright. An approval clears the run, so a member fumbling their
expiry never trips it.

Turnstile on the checkout is the CAPTCHA AGMS asked for. **It has its own
switch, `PAY_TURNSTILE=on`, and is off without it.** It first keyed off
`TURNSTILE_SECRET` alone — but that secret was already set on production for
the contact, RSVP and newsletter forms, so the check went live with the Dec 10
deploy while the checkout has never rendered the widget or sent a token.
Every real card payment from Dec 10 ~1:30 PM to Dec 11 was refused with
"Please complete the 'I am human' check" and no box on the page (Felicia's $5
test, Marcia Israel's payment, about a dozen attempts in the logs, none of
them written as orders). **Do not tie it back to the site-wide secret.**
It fails open if Cloudflare is unreachable.

The box is on the checkout now, and **`PAY_TURNSTILE=on` was set on
production Dec 11 2026, 11:51 AM PT.** The page asks `GET /api/pay-human-check`
(answered by the same `turnstileEnabled()` the payment route checks) and shows
"Verify you are human" above the Pay button only when it says yes, so the box
and the check are one switch and cannot disagree again. To take it off, set
`PAY_TURNSTILE` to anything but `on`: the box disappears with it. The question
sits outside `/api/pay` on purpose, because `server.js` limits that path to
six requests a quarter-hour and a page load must not spend one. Headless
Chrome cannot pass the real box, so a live check of it is: the box renders,
and a blank `POST /api/pay` gets the "I am human" refusal. The site key and
secret are the same pair the contact forms use, which return 200 on both
woodlandhillscc.net and wvwccc-web.onrender.com. Tests: `pay-human-check.test.mjs`.

Tests: `backend/test/pay-guard.test.mjs` — the first one is the proxy-shape
regression and fails against the old keying.

### AGMS's account failsafe, and why our window is an hour (Dec 11 2026)

Eduardo enabled an account-level velocity failsafe at the Chamber's request, at
the **20 declines an hour** we asked for — he confirmed only "this has been
enabled", so the configured figure is his word, not something we can read.
**When it trips, the gateway is disabled and every transaction fails until a
person reactivates it** (Felicia, Diana or AGMS). That stops the office taking
payment by phone as well, so it is a harder outage than anything our own
breaker causes, and twenty declining card numbers cost an attacker nothing.

That turned a 15-minute global window into the hole rather than the safeguard:
nine declines a quarter-hour never reaches ten, so our breaker never fired
while 36 an hour reached AGMS — an attacker did not have to beat our limit,
only sit under it. The global window is now an **hour**, the same period they
count over, so ours always trips first and ours is the soft one: this route
only, it lifts by itself, nothing else switched off. The per-address window
stays 15 minutes, because sharing the hour would tell a member who mistyped
their card three times to call the office for a full hour instead of a quarter
of one.

It costs nothing against real traffic. Across 159 declines in the site's whole
history the worst hour is **7** — the same 7 as the worst quarter-hour, because
that one bad afternoon was a single burst. **Do not shorten `globalWindowMs`:**
three tests in `pay-guard.test.mjs` fail if it goes back to 15 minutes, the
first of them the paced flood itself.

**Admin → Pay Log → "💳 Online card payments"** is the office's own switch
(`initPayGuard` in `admin/admin.js`). It renders on every visit, so the control
is findable before an incident; when the breaker is open it says nobody was
charged, to take payments over the phone, when it lifts by itself, and offers
**Turn payments back on now** (`POST /api/admin/pay-guard/reset`).
`requireAdmin` is `requireAuth(['staff', 'admin', 'super_admin'])`, so a staff
login works — do not narrow it. Until Dec 11 the only way to reopen early was
an authenticated POST, i.e. Michael: the breaker was the one thing the office
would need to clear and the one thing they could not.
Tests: `backend/test/pay-guard-admin.test.mjs`.

Reactivating AGMS's failsafe is in **their** portal, not ours, and nothing on
our side can detect that it has tripped — what the office would see is every
payment failing. They have been told they can reactivate it; they have not been
told how.

## Login lockout is per ACCOUNT, not per address (Dec 10 2026)

From the auth audit that followed the card testing. Three sessions in thirty
days ran one script from three Tor exits (109.228.160.190, 185.220.101.17 on
Nov 28; 23.129.64.168 on Dec 9): open the sign-in page, try three passwords
exactly five seconds apart, request a magic link, leave. None got in, and the
database shows no unauthorised account — but nothing would have stopped them
continuing, because every control counted requests per ADDRESS and rotating
circuits makes addresses free. Three tries per circuit sits under any
per-address limit worth setting.

`backend/auth-guard.js` counts failures against the **account**: ten in
fifteen minutes shuts the password door for fifteen. The worst genuine fumble
in a month of logs was five, so this is clear of real use.

**What makes account lockout safe to ship is that it only covers the password
door.** The emailed magic link and the reset link both still work and both
clear the lockout, so a member locked out by someone else guessing at them
still gets in from their inbox. Do not extend the lockout to those routes.
A correct password clears the run too, and lockouts lift on their own.

The refusal is **byte-identical to a wrong password** — same status, same
text. Naming it would confirm the address exists and tell the guesser they
are getting somewhere. Verified end to end: twelve wrong passwords give one
distinct response. Admin: `GET/POST /api/admin/auth-guard[/reset]`.

**`/auth/forgot` and `/auth/magic/request` answer before they work.** Both
always returned the same sentence either way, but not in the same time: an
address with an account awaited an email send (~200ms in the logs), one
without replied at once (~4ms). That is how the audit established the address
the prober was guessing has no account here. They now reply first and do the
lookup and send in `afterResponse`. **Do not put an `await` back in front of
the response.**

Tests: `backend/test/auth-guard.test.mjs` — the first is the Tor-rotation
scenario, the fifth is the member's way back in.

### Still open from that audit

- **Magic-link tokens travel in the URL**, so every sign-in link sits in
  Render's request logs with the member's address base64 inside the JWT, and
  leaks by `Referer`. Worth a one-time opaque token or a POST-and-redirect.
- **`/api/link-preview?url=`** fetches an arbitrary URL server-side and the
  scanner touched it. Not examined.

## A member tried to pay and could not (Dec 31 2026)

`backend/pay-declines.js`. The decline branch of `/api/pay` has always written
the attempt to the Pay Log, and the breaker emails the office when declines look
like card testing. Between the two there was nothing: one member, one refused
card, one Pay Log row nobody watches. December found seven, about **$3,875** — a
$1,100 sponsorship, a $725 and two $575 memberships, a $400 sponsorship over four
tries, a $100, and a $400 renewal refused twice on Dec 31. All 402s, i.e. real
issuer declines — nothing on our side turned them away.

**None of the payers are named in any committed file, on purpose.** Who was
refused and for how much is in Admin → Pay Log for the office to read; a declined
card says something about a member's own finances, so it does not go in a commit
message, a comment or this file. Name the amount and the date, never the member.

- **It waits before it emails.** Most declines are a member fumbling an expiry
  and getting it right a minute later: four payers in those same three weeks
  declined once and paid on the retry, the slowest after 8
  minutes. Alerting on the first decline would have been wrong 4 times in 11, and
  an alert that wrong is one the office stops reading. A decline becomes an email
  only after `GRACE_MS` (15 min, `PAY_DECLINE_GRACE_MIN`) of quiet with nothing
  paid since. **Do not make it immediate.**
- **The clock runs from the LAST attempt**, so somebody still trying is never
  interrupted — one email once they have given up, naming every attempt.
- Keyed payer + item + amount, so a run at the same payment is one record and one
  email. Dec 10's 175 attempts shared one name, address and $1.00 sku, so they
  would fold into a single record; a decline that **trips the breaker is not
  recorded at all** (that email covers it and there is nobody to call back).
- An approval clears that payer by address, and the sweep also forgives anyone
  with a `paid` order **since the first decline of the run** — not since any time:
  the Dec 31 payer had bought a $35 breakfast ticket two days earlier, and
  comparing against any payment ever made would have hidden the whole case.
- In the database (settings `payDeclinesPending`), unlike the breaker's
  in-memory counters: a decline at 9pm has to still be there in the morning.
  Swept on a 5-minute timer **and** lazily when Admin → Pay Log loads, because
  Render sleeps — same reason as the Clarity poll on the MVP project.
- Off with `PAY_DECLINE_ALERTS=off`. Goes to `notifyTo()` like the receipt
  alerts; it is an internal office alert, so it ships on.
- Tests: `backend/test/pay-declines.test.mjs` (17, no network). The second is the
  retry-succeeds case that makes it safe to ship.

## One-time migrations

Data corrections run once, keyed by a settings marker
(`legacyEventsMerge-20260711`, `flyerCorrections-20260831`,
`eventGroupHosts-20260904`). Guard each field so it only changes when the live
value is still exactly the stale one — never stomp an edit the office has made.

**`ensureEventsSeeded()` returns early on a fresh store**, skipping every
migration in the chain. A migration that must also apply to a brand-new
deployment has to be called from that path too.

## Data and privacy

- `data/` runtime is gitignored on purpose — it can hold privileged client
  information. Never loosen that.
- `*.xlsx` member roster exports are PII and must never be committed.
- The committed seed deliberately holds no member email addresses.

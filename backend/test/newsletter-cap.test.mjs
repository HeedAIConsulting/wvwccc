/* Dec 16 2026 — Felicia: "it still says our files are too big." The office
   uploads the PDF itself rather than a Drive link (some people could not open
   the links), and the November and December files were over the 200MB the
   upload took: four refusals on Dec 15.

   The cap is now 400MB, which the 2GB service only has room for because the
   file is held once and one newsletter is taken in at a time. These hold all
   three, so a later change cannot raise the cap without them.

   Run: npm test */
import { test, mock, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import bcrypt from 'bcryptjs';

const A = 'nl-cap-a@wvwccc.test', B = 'nl-cap-b@wvwccc.test';
let server, base, cookieA, cookieB;

before(async () => {
  const h = bcrypt.hashSync('test-passcode-1', 10);
  process.env.ADMIN_BOOTSTRAP = `${A}|${h}||admin|Cap A;;${B}|${h}||admin|Cap B`;
  mock.module('../email.js', {
    namedExports: {
      send: async () => ({ ok: true, id: 'test', provider: 'stub' }),
      notifyTo: () => 'felicia@woodlandhillscc.net',
      enabled: () => true, provider: () => 'stub', diagnose: async () => ({}),
    },
  });
  const express = (await import('express')).default;
  const cookieParser = (await import('cookie-parser')).default;
  const routes = (await import('../chamber-routes.js')).default;
  const app = express();
  app.use(express.json({ limit: '25mb' }));
  app.use(cookieParser());
  app.use('/api', routes);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email) => {
    const r = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'test-passcode-1' }),
    });
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  cookieA = await login(A);
  cookieB = await login(B);
});

after(() => { server && server.close(); mock.reset(); });

const start = (cookie, size, title = 'Cap test') => fetch(`${base}/api/admin/newsletters/upload`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify({ title, size }),
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test('a file up to 400MB is taken; over it, the refusal names its size', async () => {
  const over = await start(cookieA, 401_000_000);
  assert.equal(over.status, 400);
  assert.match(over.body.error, /401MB, over the 400MB/);
  const under = await start(cookieA, 399_000_000);
  assert.equal(under.status, 200, 'a 399MB newsletter must be accepted');
});

test('one newsletter at a time: someone else is told to wait', async () => {
  await start(cookieA, 300_000_000);
  const other = await start(cookieB, 1_000);
  assert.equal(other.status, 409);
  assert.match(other.body.error, /Another newsletter is being uploaded or processed right now/);
});

test('starting again replaces your own unfinished upload instead of waiting behind it', async () => {
  await start(cookieA, 300_000_000);
  const again = await start(cookieA, 300_000_000);
  assert.equal(again.status, 200);
});

test('the file is held once: one buffer, handed to the worker, dropped after mupdf reads it', () => {
  const imp = readFileSync(new URL('../newsletter-import.js', import.meta.url), 'utf8');
  const wrk = readFileSync(new URL('../newsletter-worker.js', import.meta.url), 'utf8');
  assert.match(imp, /b\.copy\(u\.buf, offset\)/, 'upload pieces must be written into one buffer');
  assert.doesNotMatch(imp, /Buffer\.concat\(u\.chunks/, 'joining the pieces at the end holds the file twice');
  assert.match(imp, /transferList: \[ab\]/, 'the buffer must be handed to the worker, not copied');
  assert.match(wrk, /if \(!keepAsIs\) bytes = null;/, 'the worker must let go of its copy once mupdf has one');
  assert.match(wrk, /workerData\.buffer = null;/);
});

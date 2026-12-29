/* Diana, Dec 28 2026: "Aesthetically, I would like to be able to put a comma
   and I never like :00 double zeros on time or .00 dollar amounts."

   $1,500 not $1500.00; 7 AM not 7:00 AM; and a price box that takes "1,500".
   The browser carries its own copies of the money rule (js/chamber.js and
   admin/admin.js), so this runs those copies too and holds all three to the
   same answers.

   Run: npm test */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { money, tidyTime, parseAmount } from '../display-format.js';

const MONEY = [[1500, '$1,500'], [10000, '$10,000'], [100, '$100'], [12.5, '$12.50'], [1500.5, '$1,500.50'],
  [0.5, '$0.50'], ['35.00', '$35'], [1234567.89, '$1,234,567.89'], [0, '$0']];

test('money: commas, and no .00 on whole dollars', () => {
  for (const [n, want] of MONEY) assert.equal(money(n), want, `money(${n})`);
});

test('the browser copies of the money rule give the same answers', () => {
  const chamber = readFileSync(new URL('../../js/chamber.js', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../../admin/admin.js', import.meta.url), 'utf8');
  const grab = (src, start) => {
    const at = src.indexOf(start);
    assert.ok(at > 0, `${start} is gone`);
    const indent = src.slice(src.lastIndexOf('\n', at) + 1, at);
    const end = src.indexOf('\n' + indent + '};', at);
    const body = src.slice(at, end + indent.length + 3).replace(/^const \w+ = /, '').replace(/;\s*$/, '');
    return new Function(`return (${body});`)();
  };
  const site = grab(chamber, 'const money = (n) => {');
  const office = grab(admin, 'const tkMoney = (n) => {');
  for (const [n, want] of MONEY.filter(([n]) => Number(n) > 0)) {
    assert.equal(site(n), want, `chamber.js money(${n})`);
    assert.equal(office(n), want, `admin.js tkMoney(${n})`);
  }
});

test('times lose a :00 and nothing else', () => {
  const cases = [['7:00 AM', '7 AM'], ['9:00 am', '9 am'], ['12:00 PM', '12 PM'], ['12:30 PM', '12:30 PM'],
    ['7:45 AM', '7:45 AM'], ['5:30 PM', '5:30 PM'], ['9 AM', '9 AM'], ['7:00–9:00 PM', '7–9 PM'],
    ['6:00 p.m.', '6 p.m.'], ['18:00', '18:00'], ['10:00', '10:00'], ['', ''], ['11 AM–1 AM (Jan 1)', '11 AM–1 AM (Jan 1)']];
  for (const [t, want] of cases) assert.equal(tidyTime(t), want, `tidyTime(${JSON.stringify(t)})`);
});

test('a price can be typed with a comma or a dollar sign', () => {
  assert.equal(parseAmount('1,500'), 1500);
  assert.equal(parseAmount('$1,500.00'), 1500);
  assert.equal(parseAmount(' 250 '), 250);
  assert.equal(parseAmount(''), 0);
  assert.equal(parseAmount(75), 75);
  assert.ok(Number.isNaN(parseAmount('TBD')), 'words are not a price');
  assert.ok(Number.isNaN(parseAmount('1.500,00')), 'a European-style amount is refused, not misread as $1.50');
  assert.ok(Number.isNaN(parseAmount('15,00')), 'a comma where cents go is refused');
  assert.equal(parseAmount('1500.5'), 1500.5);
});

test('a price that is not a number is refused, never saved as free', async () => {
  mock.module('../email.js', { namedExports: { send: async () => ({ ok: true }), notifyTo: () => 'x@example.com', enabled: () => false, provider: () => 'stub', diagnose: async () => ({}) } });
  const { badTicketPrice, buildEvent } = await import('../chamber-routes.js');
  assert.match(badTicketPrice({ ticketTypes: [{ name: 'Event Sponsor', price: 'TBD' }] }), /"Event Sponsor" is not a number/);
  assert.equal(badTicketPrice({ ticketTypes: [{ name: 'Event Sponsor', price: '10,000' }] }), '');
  const ev = buildEvent({ title: 'Gala', date: '2027-04-01', ticketTypes: [{ name: 'Event Sponsor', price: '$10,000' }, { name: 'Consulate Sponsor', price: '1,500.00' }] });
  assert.deepEqual(ev.ticketTypes.map((t) => t.price), [10000, 1500], 'typed with commas, stored as the right numbers');
  mock.reset();
});

test('public event data carries the tidy time; the admin keeps what was typed', () => {
  const routes = readFileSync(new URL('../chamber-routes.js', import.meta.url), 'utf8');
  const pub = routes.slice(routes.indexOf('function publicEvent(ev)'), routes.indexOf('export function badTicketPrice'));
  assert.match(pub, /pub\.time = tidyTime\(pub\.time\)/);
  assert.match(pub, /pub\.endTime = tidyTime\(pub\.endTime\)/);
  const admin = readFileSync(new URL('../../admin/admin.js', import.meta.url), 'utf8');
  assert.match(admin, /data-f="price" type="text" inputmode="decimal"/, 'the price box must take a comma');
});

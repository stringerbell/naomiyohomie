import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DIGEST_MAX, createApp, createDigest } from '../src/app.js';
import { memoryStore } from './memory-store.mjs';

const ORIGIN = 'https://naomiyohomie.com';
const BASE = 'https://comments.naomiyohomie.com';
const decode = (raw) => Buffer.from(raw.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8');

function setup() {
  const store = memoryStore();
  const emails = [];
  const mail = { failing: false };
  const clock = { ms: Date.UTC(2026, 8, 19, 12, 0, 0) };
  const shared = {
    store,
    now: () => clock.ms,
    sendEmail: async (raw) => {
      if (mail.failing) throw new Error('destination address is not a verified address');
      emails.push(raw);
    },
    config: {
      modSecret: 'test-secret-test-secret-test-secret-1234', modEmail: 'mod@example.com',
      fromEmail: 'guestbook@example.com', publicUrl: BASE, allowedOrigins: [ORIGIN],
    },
  };
  const handle = createApp({ ...shared, verifyTurnstile: async () => true });
  const digest = createDigest(shared);
  const post = (name, message, ip = '203.0.113.7') => handle(new Request(`${BASE}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': ip },
    body: JSON.stringify({ page: 'guestbook', name, message, turnstileToken: 't' }),
  }));
  return { store, emails, mail, clock, handle, digest, post };
}

test('no pending comments means no email at all', async () => {
  const t = setup();
  assert.deepEqual(await t.digest(), { sent: false, total: 0 });
  assert.equal(t.emails.length, 0);
});

// Regression: on launch day the "new comment" email failed ("destination address
// is not a verified address") and nothing ever announced that comment again.
test('a comment whose email failed is announced by the next digest, with a working review link', async () => {
  const t = setup();
  t.mail.failing = true;
  assert.equal((await t.post('Sam', 'First!')).status, 201);
  assert.equal(t.emails.length, 0);

  t.mail.failing = false;
  assert.deepEqual(await t.digest(), { sent: true, total: 1 });
  const body = decode(t.emails[0]);
  assert.match(body, /1 guestbook comment is still waiting/);
  assert.match(body, /From: Sam/);
  assert.match(body, /First!/);

  const link = body.match(/https:\/\/\S+\/moderate\?\S+/)[0];
  const page = await t.handle(new Request(link));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Approve and put on the site/);
});

test('the digest lists only pending comments, oldest first', async () => {
  const t = setup();
  await t.post('Old', 'one');
  t.clock.ms += 1000;
  await t.post('Decided', 'two');
  t.clock.ms += 1000;
  await t.post('New', 'three');
  const decided = [...t.store.rows.values()].find((r) => r.name === 'Decided');
  await t.store.decide(decided.id, 'approved', '', 1);

  t.emails.length = 0;
  assert.deepEqual(await t.digest(), { sent: true, total: 2 });
  const body = decode(t.emails[0]);
  assert.ok(!body.includes('Decided'));
  assert.ok(body.indexOf('From: Old') < body.indexOf('From: New'));
  assert.match(body, /None of them are visible/);
});

test('a big backlog is capped, and says how many more are waiting', async () => {
  const t = setup();
  for (let i = 0; i < DIGEST_MAX + 5; i++) {
    t.clock.ms += 3601 * 1000; // stay under the hourly rate limits
    assert.equal((await t.post(`Kid ${i}`, 'hello')).status, 201);
  }
  t.emails.length = 0;
  assert.deepEqual(await t.digest(), { sent: true, total: DIGEST_MAX + 5 });
  const body = decode(t.emails[0]);
  assert.equal(body.match(/^Review: /gm).length, DIGEST_MAX);
  assert.match(body, /and 5 more/);
});

test('the digest keeps user text out of the email headers and flags personal details', async () => {
  const t = setup();
  assert.equal((await t.post('Sam', 'add me on discord\r\nBcc: someone-else')).status, 201);
  t.emails.length = 0;
  await t.digest();
  const headers = t.emails[0].split('\r\n\r\n')[0];
  assert.ok(!/Bcc/i.test(headers));
  assert.match(decode(t.emails[0]), /Heads up: .*chat app/);
});

test('if the digest email fails too, the error surfaces (so it shows in the Worker logs)', async () => {
  const t = setup();
  await t.post('Sam', 'hi');
  t.mail.failing = true;
  await assert.rejects(() => t.digest(), /not a verified address/);
});

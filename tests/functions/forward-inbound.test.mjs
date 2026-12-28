/**
 * Checks on forwarding post from info@ to the inbox the shop reads, run
 * with:
 *
 *     node --test tests/functions/forward-inbound.test.mjs
 *
 * info@worldofzuno.com is the address on the Impressum, and since
 * 2026-12-13 it receives — into Resend, which is a second place nobody
 * opens daily. These tests are about the bridge to the first place: that
 * it carries the message, that pressing Reply answers the customer rather
 * than ourselves, that it refuses to talk to itself, and that a payload it
 * cannot read says so loudly instead of dropping the post.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

const mod = await import('../../netlify/functions/mail-events.mjs');

const env = (over = {}) => {
  process.env.MAIL_FROM = 'info@worldofzuno.com';
  process.env.MAIL_TO = 'worldofzuno@gmail.com';
  Object.assign(process.env, over);
};

/** Collects what would have been sent, and what would have been shouted. */
function spy(sent = true) {
  const posted = [], raised = [];
  return {
    posted, raised,
    deps: {
      send: async (m) => { posted.push(m); return { sent, error: sent ? null : 'refused' }; },
      alarm: async (kind, detail) => { raised.push({ kind, detail }); },
    },
  };
}

const arrival = (over = {}) => ({
  type: 'inbox.email.received',
  data: {
    from: 'Eine Kundin <kundin@example.ch>',
    to: ['info@worldofzuno.com'],
    subject: 'Frage zum Kaffee',
    text: 'Ist der Castano auch als Pulver erhältlich?',
    ...over,
  },
});

test('a customer writing to info@ reaches the inbox the shop reads', async () => {
  env();
  const s = spy();
  const out = await mod.forwardInbound(arrival(), s.deps);

  assert.equal(out, 'forwarded');
  assert.equal(s.posted.length, 1);
  const m = s.posted[0];
  assert.equal(m.to, 'worldofzuno@gmail.com');
  assert.equal(m.subject, '[info@] Frage zum Kaffee');
  assert.match(m.text, /kundin@example\.ch/, 'the body says who wrote');
  assert.match(m.text, /als Pulver erhältlich/, 'and carries what they wrote');
  assert.equal(s.raised.length, 0, 'nothing to shout about');
});

test('Reply answers the customer, not ourselves', async () => {
  env();
  const s = spy();
  await mod.forwardInbound(arrival(), s.deps);
  assert.equal(s.posted[0].replyTo, 'kundin@example.ch');
});

test('an explicit Reply-To on the original is honoured', async () => {
  env();
  const s = spy();
  await mod.forwardInbound(arrival({ reply_to: 'antwort@example.ch' }), s.deps);
  assert.equal(s.posted[0].replyTo, 'antwort@example.ch');
});

/* The one way a forwarder eats a mail server: it forwards to an address
   that forwards back. Neither of these two may be passed on. */
test('the shop writing to itself is not forwarded', async () => {
  env();
  const s = spy();
  assert.equal(
    await mod.forwardInbound(arrival({ from: 'info@worldofzuno.com' }), s.deps),
    'skipped-own');
  assert.equal(
    await mod.forwardInbound(arrival({ from: 'WORLDOFZUNO <worldofzuno@gmail.com>' }), s.deps),
    'skipped-own');
  assert.equal(s.posted.length, 0);
});

test('attachments are named rather than silently dropped', async () => {
  env();
  const s = spy();
  await mod.forwardInbound(arrival({ attachments: [{ filename: 'a.pdf' }, { filename: 'b.jpg' }] }), s.deps);
  assert.match(s.posted[0].text, /2 attachments were not carried over/);
});

test('a single attachment is counted in the singular', async () => {
  env();
  const s = spy();
  await mod.forwardInbound(arrival({ attachments: [{ filename: 'a.pdf' }] }), s.deps);
  assert.match(s.posted[0].text, /1 attachment was not carried over/);
  assert.doesNotMatch(s.posted[0].text, /attachments/, 'and reads as English while doing it');
});

/* The field names of an inbox.email.received delivery were not known when
   this was written. These two say the reader copes with more than one
   spelling, and the next one says what happens when it copes with none. */
test('other spellings of the same fields are read', async () => {
  env();
  const s = spy();
  const out = await mod.forwardInbound({
    type: 'inbox.email.received',
    data: { email: { sender: 'k@example.ch', subject: 'Hallo', text_body: 'Text hier' } },
  }, s.deps);
  assert.equal(out, 'forwarded');
  assert.equal(s.posted[0].subject, '[info@] Hallo');
  assert.match(s.posted[0].text, /Text hier/);
});

test('a payload with no sender shouts, and names what it did find', async () => {
  env();
  const s = spy();
  const out = await mod.forwardInbound({
    type: 'inbox.email.received',
    data: { mystery: 1, something_else: 2 },
  }, s.deps);

  assert.equal(out, 'unreadable');
  assert.equal(s.posted.length, 0, 'nothing is invented');
  assert.equal(s.raised.length, 1);
  assert.match(s.raised[0].detail, /mystery/, 'the keys it saw are in the alarm');
  assert.match(s.raised[0].detail, /something_else/);
});

test('a refused send is shouted about, never swallowed', async () => {
  env();
  const s = spy(false);
  const out = await mod.forwardInbound(arrival(), s.deps);
  assert.equal(out, 'unsent');
  assert.equal(s.raised.length, 1);
  assert.match(s.raised[0].detail, /kundin@example\.ch/);
});

test('with nowhere to forward to, it says so', async () => {
  env();
  const s = spy();
  const out = await mod.forwardInbound(arrival(), { ...s.deps, shopInbox: () => null });
  assert.equal(out, 'no-inbox');
  assert.equal(s.raised.length, 1);
  assert.match(s.raised[0].detail, /MAIL_TO/);
});

/* What actually happened on the first real forward: Outlook sent the
   message as HTML with no plain-text part, and the copy that reached the
   shop said "(no plain text in the original)" and nothing else. The
   message had arrived and been passed on, and was empty. */

test('an HTML-only message is carried, not emptied', async () => {
  env();
  const s = spy();
  const out = await mod.forwardInbound(arrival({
    text: '', html: '<p>Ist der Castano auch als Pulver erhältlich?</p>',
  }), s.deps);

  assert.equal(out, 'forwarded');
  const m = s.posted[0];
  assert.ok(m.html, 'the HTML body is passed on');
  assert.match(m.html, /als Pulver erhältlich/, 'with what the customer wrote in it');
  assert.match(m.html, /kundin@example\.ch/, 'and who wrote it');
  assert.doesNotMatch(m.text, /^From:[^]*\(no plain text in the original\)\s*$/,
    'and the text part does not pretend there is nothing to read');
});

test('a message with both parts carries both', async () => {
  env();
  const s = spy();
  await mod.forwardInbound(arrival({ html: '<p>Hallo</p>' }), s.deps);
  assert.match(s.posted[0].text, /als Pulver erhältlich/);
  assert.match(s.posted[0].html, /Hallo/);
});

test('a message with neither part says so rather than looking blank', async () => {
  env();
  const s = spy();
  await mod.forwardInbound(arrival({ text: '', html: '' }), s.deps);
  assert.equal(s.posted[0].html, undefined, 'no empty HTML part is invented');
  assert.match(s.posted[0].text, /could not be read.*open the message in Resend/i);
});

test('the sender shown in the HTML header is escaped', async () => {
  env();
  const s = spy();
  await mod.forwardInbound(arrival({
    from: '"<script>x</script>" <k@example.ch>', html: '<p>hi</p>',
  }), s.deps);
  assert.doesNotMatch(s.posted[0].html.split('<hr')[0], /<script>/,
    'what the sender chose to call themselves cannot become markup in our header');
});

/* ------------------------------------------- fetching the body back --- */

/* The webhook turned out to carry no body at all: an inbox.email.received
   delivery is metadata and ids, nothing more. Two messages were forwarded
   correctly addressed and completely empty before that was known. The
   body is fetched back with those ids, and because the API reference was
   unreachable from where this was written, the fetcher tries the
   plausible paths rather than betting on one. */

const ids = { inbox: 'inb_1', thread: 'thr_1', email: 'eml_1' };

const reply = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

test('the first path that serves the message wins, and is named', async () => {
  const seen = [];
  const got = await mod.fetchBody(ids, {
    key: 'k',
    get: async (url) => {
      seen.push(url);
      return url.includes('/threads/') ? reply(200, { text: 'Der Rumpf' }) : reply(404);
    },
  });
  assert.equal(got.ok, true);
  assert.match(got.path, /\/threads\//);
  assert.equal(got.message.text, 'Der Rumpf');
  assert.equal(seen.length, 1, 'it stops at the first that works');
});

test('a later path is reached when the first does not serve it', async () => {
  const got = await mod.fetchBody(ids, {
    key: 'k',
    get: async (url) => (url.includes('/threads/') ? reply(404) : reply(200, { text: 'Da' })),
  });
  assert.equal(got.ok, true);
  assert.equal(got.message.text, 'Da');
});

test('when no path serves it, every status tried is reported', async () => {
  const got = await mod.fetchBody(ids, { key: 'k', get: async () => reply(403) });
  assert.equal(got.ok, false);
  assert.equal(got.tried.length, mod.INBOX_PATHS.length);
  assert.ok(got.tried.every((t) => t.endsWith('403')), 'each line carries its status');
});

test('a throwing request is caught and reported, not crashed on', async () => {
  const got = await mod.fetchBody(ids, {
    key: 'k',
    get: async () => { throw new Error('socket hang up'); },
  });
  assert.equal(got.ok, false);
  assert.match(got.tried.join(' '), /socket hang up/);
});

test('without a key it does not try at all', async () => {
  let called = false;
  const got = await mod.fetchBody(ids, { key: '', get: async () => { called = true; return reply(200, {}); } });
  assert.equal(got.ok, false);
  assert.equal(called, false);
  assert.match(got.why, /RESEND_INBOX_KEY/);
});

test('a bodyless delivery is filled in from the fetch', async () => {
  env();
  const s = spy();
  const out = await mod.forwardInbound(
    { type: 'inbox.email.received',
      data: { email: { from: 'k@example.ch', subject: 'Frage' }, inbox_id: 'inb_1',
              thread_id: 'thr_1', email_id: 'eml_1' } },
    { ...s.deps, fetchBody: async () => ({ ok: true, path: '/p', message: { text: 'Nachgeladen' } }) },
  );
  assert.equal(out, 'forwarded');
  assert.match(s.posted[0].text, /Nachgeladen/);
  assert.equal(s.raised.length, 0);
});

test('a failed fetch still forwards, and shouts about the gap', async () => {
  env();
  process.env.RESEND_INBOX_KEY = 'k';
  const s = spy();
  try {
    const out = await mod.forwardInbound(
      { type: 'inbox.email.received',
        data: { email: { from: 'k@example.ch', subject: 'Frage' }, inbox_id: 'inb_1', email_id: 'eml_1' } },
      { ...s.deps, fetchBody: async () => ({ ok: false, why: 'no path served it', tried: ['/a -> 404'] }) },
    );
    assert.equal(out, 'forwarded', 'the customer still gets through');
    assert.equal(s.raised.length, 1);
    assert.match(s.raised[0].detail, /\/a -> 404/, 'the alarm carries what was tried');
  } finally { delete process.env.RESEND_INBOX_KEY; }
});

test('with no key configured, a missing body is not shouted about every time', async () => {
  env();
  delete process.env.RESEND_INBOX_KEY;
  const s = spy();
  await mod.forwardInbound(
    { type: 'inbox.email.received', data: { email: { from: 'k@example.ch', subject: 'X' } } },
    { ...s.deps, fetchBody: async () => ({ ok: false, why: 'no key', tried: [] }) },
  );
  assert.equal(s.raised.length, 0, 'a known limitation is not an alarm');
});

test('the ids are read out of the delivery as Resend writes them', () => {
  const m = mod.inboundOf({
    data: { email: { from: 'a@b.ch', id: 'eml_x' }, inbox_id: 'inb_x',
            thread: { id: 'thr_x' } },
  });
  assert.deepEqual(m.ids, { inbox: 'inb_x', thread: 'thr_x', email: 'eml_x' });
});

/* ------------------------------------------ what should never leave --- */

/* Found on 2026-12-28, two weeks after this went live: sixteen of the
   twenty messages the address had received were phishing — American
   Express and Square impersonations asking for a PIN and a mother's
   maiden name — and Resend had correctly put every one of them in `spam`.
   The forwarder passed them on regardless, because it never looked at the
   folder. They arrived in the owner's inbox From: WORLDOFZUNO
   <info@worldofzuno.com>, signed with the shop's own DKIM key, which is
   precisely what stops a mail client treating them as the outside post
   they are. Laundering phishing through the brand's own domain is worse
   than not forwarding at all. */

const spamArrival = (folder) => ({
  type: 'inbox.email.received',
  data: {
    email: { from: 'all@info.net', subject: 'Your account has been placed on hold',
             text: 'Update your account: https://mexloading.com/' },
    inbox_id: 'inb_1', thread_id: 'thr_1', email_id: 'eml_1',
    thread: { id: 'thr_1', folder },
  },
});

test('what Resend calls spam is not passed on', async () => {
  env();
  const s = spy();
  const out = await mod.forwardInbound(spamArrival('spam'), s.deps);
  assert.equal(out, 'skipped-spam');
  assert.equal(s.posted.length, 0, 'nothing leaves');
  assert.equal(s.raised.length, 0, 'and spam is not an alarm');
});

test('trash is not passed on either', async () => {
  env();
  const s = spy();
  assert.equal(await mod.forwardInbound(spamArrival('trash'), s.deps), 'skipped-spam');
  assert.equal(s.posted.length, 0);
});

test('the inbox folder still goes through', async () => {
  env();
  const s = spy();
  assert.equal(await mod.forwardInbound(spamArrival('inbox'), s.deps), 'forwarded');
  assert.equal(s.posted.length, 1);
});

test('a delivery with no folder at all is still forwarded', async () => {
  env();
  const s = spy();
  const out = await mod.forwardInbound(arrival(), s.deps);
  assert.equal(out, 'forwarded', 'a missing folder must not silence the address');
});

test('the folder is read where Resend writes it', () => {
  assert.equal(mod.inboundOf(spamArrival('spam')).folder, 'spam');
  assert.equal(mod.inboundOf(spamArrival('inbox')).folder, 'inbox');
  assert.equal(mod.inboundOf(arrival()).folder, null);
});

/* The shop's own post and forwarded outside post arrive from the same
   address, signed by the same key. The subject is the one place a person
   sees the difference before opening anything. */

test('forwarded post is marked as forwarded in the subject', async () => {
  env();
  const s = spy();
  await mod.forwardInbound(arrival(), s.deps);
  assert.match(s.posted[0].subject, /^\[info@\] /);
  assert.match(s.posted[0].subject, /Frage zum Kaffee/, 'and keeps what it said');
});

test('the body says the sender is from outside', async () => {
  env();
  const s = spy();
  await mod.forwardInbound(arrival({ html: '<p>Hallo</p>' }), s.deps);
  assert.match(s.posted[0].text, /outside|external/i);
  assert.match(s.posted[0].html, /outside|external/i);
});

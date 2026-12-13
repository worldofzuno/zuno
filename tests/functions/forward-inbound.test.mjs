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
  assert.equal(m.subject, 'Frage zum Kaffee');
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
  assert.equal(s.posted[0].subject, 'Hallo');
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
  assert.match(s.posted[0].text, /no body/i);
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

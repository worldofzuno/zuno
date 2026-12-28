/**
 * What Resend says happened to a mail after it was accepted.
 *
 * `send` reports `sent: true` when Resend takes the message, which is not
 * the same as it arriving. The bounce comes minutes later and nothing here
 * used to see it — which is how the shop's own post, the Monday backup
 * included, went nowhere for two days while every log line read fine.
 *
 * Three events are subscribed: a bounce, a complaint (somebody pressed
 * "this is spam"), and a failure to send at all. Each one raises the same
 * alarm as the rest of the silent failures. Delivery and opens are not
 * subscribed: a mail that worked is not news, and an open is a tracking
 * pixel this shop does not use.
 *
 * Resend signs with Svix. The verification below is the Svix scheme
 * written out rather than a dependency: the signed content is
 * `id.timestamp.body`, HMAC-SHA256 under the base64 secret that follows
 * `whsec_`, and the header carries a space-separated list of versioned
 * signatures of which any may match. Unsigned is refused — this endpoint
 * is public, and an endpoint that raises alarms on request is a way to
 * fill somebody's inbox.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { alarm, send, shopInbox, esc } from './lib/mailer.mjs';

/** How far out of step a delivery may be. Svix's own default. */
const TOLERANCE_S = 5 * 60;

const json = (status, obj) => new Response(JSON.stringify(obj), {
  status, headers: { 'content-type': 'application/json' },
});

/** Constant-time, and false rather than a throw on a length mismatch. */
function same(a, b) {
  const x = Buffer.from(a, 'base64');
  const y = Buffer.from(b, 'base64');
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * @returns {{ok: true} | {ok: false, why: string}}
 */
export function verify(secret, headers, body, now = Date.now()) {
  if (!secret) return { ok: false, why: 'no signing secret configured' };

  const id = headers.get('svix-id') || headers.get('webhook-id');
  const ts = headers.get('svix-timestamp') || headers.get('webhook-timestamp');
  const sig = headers.get('svix-signature') || headers.get('webhook-signature');
  if (!id || !ts || !sig) return { ok: false, why: 'unsigned' };

  const age = Math.abs(Math.floor(now / 1000) - Number(ts));
  if (!Number.isFinite(age) || age > TOLERANCE_S) return { ok: false, why: 'stale timestamp' };

  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const want = createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64');

  /* The header may carry several, old and new, as `v1,<sig> v1,<sig>`. */
  for (const part of String(sig).split(' ')) {
    const [, given] = part.split(',');
    if (given && same(want, given)) return { ok: true };
  }
  return { ok: false, why: 'signature does not match' };
}

/** The line a person needs: which mail, to whom, and what went wrong. */
export function describe(event) {
  const d = (event && event.data) || {};
  const to = Array.isArray(d.to) ? d.to.join(', ') : (d.to || 'unknown recipient');
  const subject = d.subject || '(no subject)';
  const why = (d.bounce && (d.bounce.message || d.bounce.subType || d.bounce.type))
    || d.reason || d.failed_reason || (d.failed && d.failed.reason) || '';
  return `${to} — "${subject}"${why ? `: ${why}` : ''}`;
}

const KINDS = {
  'email.bounced': 'a mail bounced',
  'email.complained': 'a mail was marked as spam',
  'email.failed': 'a mail could not be sent',
};

/* ------------------------------------------------- post to info@ --- */

/** The address the shop writes from, and so the one a loop would wear. */
const OURS = () => String(process.env.MAIL_FROM || 'info@worldofzuno.com')
  .replace(/^.*</, '').replace(/>.*$/, '').trim().toLowerCase();

/** The bare address out of "Name <addr>", or the string as given. */
export const address = (v) => {
  const one = Array.isArray(v) ? v[0] : v;
  const m = /<([^>]+)>/.exec(String(one || ''));
  return (m ? m[1] : String(one || '')).trim();
};

/**
 * What arrived at info@, read out of a payload whose exact field names
 * are Resend's to choose.
 *
 * Written to accept more than one spelling on purpose. The shape of an
 * `inbox.email.received` delivery was not known when this was written,
 * only the shape of the message the API hands back, and guessing one
 * spelling would have meant a forwarder that silently forwarded nothing.
 * Anything it cannot read falls through to the alarm below, which reports
 * the keys it did find — so the first real delivery teaches us the shape
 * rather than disappearing.
 */
export function inboundOf(event) {
  const d = (event && (event.data || event)) || {};
  const e = d.email || d.inbound || d;
  const from = address(e.from || e.sender || e.from_address);
  const subject = e.subject || '(no subject)';
  const text = e.text || e.text_body || e.plain || '';
  const html = e.html || e.html_body || '';
  const replyTo = address(e.reply_to || e.replyTo) || from;
  const attachments = Array.isArray(e.attachments) ? e.attachments.length : 0;
  const ids = {
    inbox: d.inbox_id || d.inboxId || null,
    thread: d.thread_id || d.threadId || (d.thread && d.thread.id) || null,
    email: d.email_id || d.emailId || e.id || null,
  };
  /* Resend has already judged this message. Reading its verdict is the
     difference between a contact address and a phishing relay. */
  const folder = (d.thread && d.thread.folder) || d.folder || null;
  return { from, subject, text, html, replyTo, attachments, ids, folder, keys: Object.keys(e) };
}

/**
 * The body, which the webhook does not carry.
 *
 * An `inbox.email.received` delivery is metadata only: who wrote, the
 * subject, the ids, how many attachments — and no text and no html. That
 * was found the hard way, by forwarding two messages that arrived
 * correctly addressed and completely empty. So the body is fetched back
 * with the ids the delivery does carry.
 *
 * Which path serves it is not something this code could be told from
 * where it was written: Resend's API reference was unreachable, and
 * guessing one path would have meant a forwarder that fails silently for
 * the second time in a day. It therefore tries the plausible ones in turn
 * and reports every status it got, so one real message settles it. Once
 * the log names the winner, this list should shrink to it.
 *
 * Needs a key that may read the inbox. The shop's own key may only send,
 * deliberately, so this is a second one and the forwarder works without
 * it — just without bodies.
 */
export const INBOX_PATHS = [
  (d) => `/inboxes/${d.inbox}/threads/${d.thread}/emails/${d.email}`,
  (d) => `/inboxes/${d.inbox}/emails/${d.email}`,
  (d) => `/inbox/${d.inbox}/threads/${d.thread}/emails/${d.email}`,
];

export async function fetchBody(ids, { key, get = fetch } = {}) {
  if (!key) return { ok: false, why: 'no RESEND_INBOX_KEY set', tried: [] };
  if (!ids.inbox || !ids.email) return { ok: false, why: 'the delivery carried no ids', tried: [] };

  const tried = [];
  for (const make of INBOX_PATHS) {
    const path = make(ids);
    let res;
    try {
      res = await get(`https://api.resend.com${path}`, {
        headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
      });
    } catch (e) {
      tried.push(`${path} -> ${(e && e.message) || 'threw'}`);
      continue;
    }
    if (res && res.ok) {
      try { return { ok: true, path, message: await res.json() }; }
      catch { tried.push(`${path} -> 200 but not JSON`); continue; }
    }
    tried.push(`${path} -> ${res ? res.status : 'no response'}`);
  }
  return { ok: false, why: 'no path served it', tried };
}

/**
 * Hand it on to the shop's own inbox.
 *
 * info@ is the address on the Impressum, and it now receives — but it
 * receives into a second place, and a mailbox nobody opens is barely
 * better than one that bounces. So each message is passed to the address
 * the shop already reads every day.
 *
 * It is sent FROM info@ rather than from whoever wrote, because only this
 * domain is signed: forging the sender would fail SPF and land the lot in
 * spam. Reply-To carries the writer instead, so pressing Reply answers
 * the customer and not ourselves.
 *
 * Attachments are not carried over. They are named in the body instead,
 * because a file that quietly vanishes is worse than one you are told to
 * go and fetch.
 */
export async function forwardInbound(event, deps = {}) {
  const post = deps.send || send;
  const raise = deps.alarm || alarm;
  const to = (deps.shopInbox || shopInbox)();
  const pull = deps.fetchBody || fetchBody;

  if (!to) {
    await raise('inbound mail could not be forwarded', 'MAIL_TO is not set; nowhere to send it');
    return 'no-inbox';
  }

  const m = inboundOf(event);

  /* Resend sorts the post before this runs, and for two weeks this code
     ignored that: sixteen phishing messages it had filed under spam were
     forwarded anyway, arriving at the owner's inbox from the shop's own
     signed address — which is exactly what stops a mail client treating
     them as outside post. Forwarding spam from a trusted domain is worse
     than not forwarding it. It stays in Resend either way; nothing is
     lost, it simply is not carried into a place where it looks safe.
     A delivery with no folder at all is forwarded: a missing field must
     never silence the address. */
  if (m.folder === 'spam' || m.folder === 'trash') {
    console.log(`[inbound:skipped-${m.folder}] ${m.from || 'unknown sender'}`);
    return 'skipped-spam';
  }

  if (!m.from) {
    await raise('inbound mail could not be read',
      `a message arrived at info@ but no sender could be found in it.`
      + ` Fields present: ${m.keys.join(', ') || 'none'}`);
    return 'unreadable';
  }

  /* Our own address writing to us is either the shop talking to itself or
     a loop starting. Neither is post from a customer. */
  if (m.from.toLowerCase() === OURS() || m.from.toLowerCase() === String(to).toLowerCase()) {
    console.log(`[inbound:skipped] ${m.from}`);
    return 'skipped-own';
  }

  /* The webhook carries no body, so it is fetched back. A failure here
     is reported and the message still goes on — knowing that a customer
     wrote, and being able to reply to them, beats silence. */
  if (!m.text && !m.html) {
    const got = await pull(m.ids, { key: process.env.RESEND_INBOX_KEY });
    if (got.ok) {
      const b = got.message || {};
      m.text = b.text || b.text_body || b.plain || '';
      m.html = b.html || b.html_body || '';
      console.log(`[inbound:body] read from ${got.path}`);
    } else if (process.env.RESEND_INBOX_KEY) {
      await raise('inbound mail arrived without its body',
        `from ${m.from}, "${m.subject}": ${got.why}.`
        + ` Tried: ${got.tried.join(' | ') || 'nothing'}`);
    }
  }

  const note = m.attachments
    ? `\n\n[${m.attachments} attachment${m.attachments === 1 ? ' was' : 's were'} not carried over.`
      + ` Open the message in Resend to get them.]`
    : '';

  /* Both parts are carried when both exist, and the HTML one matters more
     than it looks: the first real message through here came from Outlook
     with no plain-text part at all, and a forwarder that passes only text
     delivered an empty mail that had technically worked. What the sender
     calls themselves is escaped before it goes into our header line —
     their display name is their choice, not ours, and it would otherwise
     be markup in a mail we composed. The message's own body is not
     escaped, because forwarding it is the whole point; it is the
     recipient's mail client that renders it, as it would have done had it
     arrived directly. */
  /* The shop's own post and forwarded outside post leave from the same
     address and carry the same signature, so nothing in the envelope
     tells them apart. The subject is where a person sees the difference
     before opening anything. */
  const WARN = 'Forwarded to you from info@worldofzuno.com.'
    + ' The sender below is from outside ZUNO.';

  const message = {
    to,
    replyTo: m.replyTo,
    subject: `[info@] ${m.subject}`,
    text: `${WARN}\n\nFrom: ${m.from}\nTo: info@worldofzuno.com\n\n`
      + `${m.text || (m.html ? '(this message was HTML only; see the formatted part)' : '(the body could not be read — open the message in Resend)')}`
      + note,
  };

  if (m.html) {
    message.html = `<p style="font:13px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#555;">`
      + `${esc(WARN)}<br><br>From: ${esc(m.from)}<br>To: info@worldofzuno.com</p><hr>${m.html}`
      + (note ? `<p style="font:13px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#555;">`
        + `${esc(note.trim())}</p>` : '');
  }

  const r = await post(message);

  if (!r.sent) {
    await raise('inbound mail could not be forwarded',
      `from ${m.from}, "${m.subject}": ${r.error || 'the send was refused'}`);
    return 'unsent';
  }
  console.log(`[inbound:forwarded] ${m.from} -> ${to}`);
  return 'forwarded';
}

export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });

  /* The raw bytes, because the signature is over what was sent and
     re-serialising JSON changes it. */
  const body = await req.text();

  const v = verify(process.env.RESEND_WEBHOOK_SECRET, req.headers, body);
  if (!v.ok) {
    console.error(`[mail-events] refused: ${v.why}`);
    return json(400, { error: 'not a signed Resend delivery' });
  }

  let event;
  try { event = JSON.parse(body); } catch { return json(400, { error: 'body must be JSON' }); }

  if (event && event.type === 'inbox.email.received') {
    await forwardInbound(event);
    return json(200, { ok: true });
  }

  const kind = KINDS[event && event.type];
  if (!kind) {
    /* Subscribed to three; anything else is acknowledged so Resend stops
       retrying, and ignored. */
    return json(200, { ok: true, ignored: event && event.type });
  }

  await alarm(kind, describe(event));
  return json(200, { ok: true });
};

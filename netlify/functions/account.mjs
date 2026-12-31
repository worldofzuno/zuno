/**
 * Registering, signing in, signing out, and who am I.
 *
 *   POST /.netlify/functions/account
 *   { "action": "register" | "login" | "logout" | "me", ... }
 *
 * One endpoint rather than four files, because they share the cookie
 * handling and the rate limiting and would otherwise repeat both.
 *
 * Two answers are deliberately identical: a wrong password and an address
 * with no account. Telling them apart is a way to find out who shops here,
 * and the same reasoning makes `register` refuse to say that an address is
 * already taken — it answers as though it had worked and says to check the
 * inbox, which is also what it will genuinely do once mail is configured.
 */

import {
  createAccount, findAccount, passwordMatches, burnTime, lockedOut,
  noteFailure, noteSuccess, startSession, sessionAccount, endSession,
  publicAccount, readCookie, setCookie, clearCookie, looksLikeEmail, normaliseEmail,
  changePassword, deleteAccount, startVerification, finishVerification, sweepVerifications, claimsWaiting, startReset, finishReset, sweepResets,
} from './lib/auth.mjs';
import { allow } from './lib/fnf.mjs';
import { send, mailLayout, mailHeading, mailText, mailLink, esc, siteUrl, fromAddress } from './lib/mailer.mjs';

const json = (status, obj, cookie) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      ...(cookie ? { 'set-cookie': cookie } : {}),
    },
  });

/* One message for both failures. */
const WRONG = 'That email address and password do not match an account.';

export default async function handler(req) {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });

  const ip = req.headers.get('x-nf-client-connection-ip')
    || req.headers.get('x-forwarded-for')
    || 'anonymous';
  const token = readCookie(req.headers.get('cookie'));

  let body;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'body must be JSON' });
  }
  if (!body || typeof body !== 'object') return json(400, { error: 'body must be an object' });

  const action = String(body.action || '');

  /* `me` is cheap and gets asked on every page load, so it is not rated. The
     three that touch a password are. */
  if (action !== 'me' && !allow('account:' + ip)) {
    return json(429, { error: 'Too many attempts. Please wait a moment.' });
  }

  try {
    if (action === 'me') return await whoAmI(token);
    if (action === 'logout') return await signOut(token);
    if (action === 'register') return await signUp(body, origin(req));
    if (action === 'login') return await signIn(body);
    if (action === 'password') return await changeOwnPassword(token, body);
    if (action === 'delete') return await deleteOwnAccount(token, body);
    if (action === 'forgot') return await askForReset(body, origin(req));
    if (action === 'reset') return await useReset(body);
    if (action === 'verify') return await useVerification(body, token);
    if (action === 'resend-verification') return await resendVerification(token, origin(req));
  } catch (e) {
    /* Never the message: it may name the store, the key, or the address. */
    console.error('account failed:', e && e.message);
    return json(500, { error: 'Something went wrong. Please try again.' });
  }
  return json(400, { error: 'unknown action' });
}

async function whoAmI(token) {
  const account = await sessionAccount(token);
  if (!account) return json(200, { signedIn: false });
  return json(200, { signedIn: true, account: publicAccount(account), orders: account.orders || [] });
}

async function signOut(token) {
  await endSession(token);
  return json(200, { signedIn: false }, clearCookie());
}

async function signUp(body, base) {
  const email = normaliseEmail(body.email);
  const made = await createAccount({ name: body.name, email, password: body.password });

  if (!made.ok && made.reason === 'password') {
    return json(400, { error: made.message, field: 'password' });
  }
  if (!made.ok && made.reason === 'email') {
    return json(400, { error: 'Please enter a valid email address.', field: 'email' });
  }
  if (!made.ok && made.reason === 'name') {
    return json(400, { error: 'Please enter your name.', field: 'name' });
  }

  if (!made.ok && made.reason === 'taken') {
    /* Not an error the visitor sees. Someone probing addresses learns
       nothing, and the person who really does own it gets a mail telling
       them the account already exists — which is the useful thing to say
       and the only safe place to say it. */
    await burnTime();
    const existing = await findAccount(email);
    if (existing) {
      const body = [
        'Someone tried to create a ZUNO account with this address.',
        '',
        'You already have one, so nothing has changed and no new account was made.',
        'If that was you, just sign in instead. If it was not, you can ignore this',
        'message — your account is untouched.',
      ];
      await send({
        to: email,
        subject: 'Your ZUNO account',
        text: body.join('\n') + `\n\nZUNO — ${fromAddress()}`,
        html: mailLayout({
          title: 'Your ZUNO account',
          preheader: 'Nothing has changed — you already have an account.',
          blocks: [
            `        ${mailHeading('Your account')}
        ${mailText('Someone tried to create a ZUNO account with this address.', { top: false })}
        ${mailText('You already have one, so nothing has changed and no new account was made. If that was you, just ' + mailLink(`${siteUrl()}/#account`, 'sign in') + ' instead.')}
        ${mailText('If it was not you, this message needs no answer — your account is untouched.', { dim: true })}`,
          ],
        }),
      });
    }
    return json(200, { created: true, signedIn: false, checkInbox: true });
  }

  const token = await startSession(made.account.id);

  /* The welcome mail carries the proof link rather than a second mail
     arriving beside it. Anything bought at this address before today is
     waiting on that link: until the address is proved, handing those orders
     over would mean anyone could sign up as anyone and read them. */
  await sweepVerifications();
  const proof = await startVerification(made.account.email);
  const waiting = await claimsWaiting(made.account.email);
  const link = proof ? `${base}/?verify=${encodeURIComponent(proof.token)}#account` : null;
  const earlier = waiting === 0 ? null
    : waiting === 1 ? 'One earlier order was placed with this address. Confirm it and that order moves into your account.'
    : `${waiting} earlier orders were placed with this address. Confirm it and they move into your account.`;

  await send({
    to: made.account.email,
    subject: 'Welcome to ZUNO',
    text: [
      `Hello ${made.account.name},`,
      '',
      'Your ZUNO account is ready. You can see your orders any time at',
      `${siteUrl()}/#account`,
      ...(link ? ['', 'Confirm this address within the day:', '', link] : []),
      ...(earlier ? ['', earlier] : []),
      '',
      `ZUNO — ${fromAddress()}`,
    ].join('\n'),
    html: mailLayout({
      title: 'Welcome to ZUNO',
      preheader: 'Your account is ready.',
      blocks: [
        `        <p style="margin:0 0 6px;font-size:19px;color:#16150e;font-weight:600;">Welcome to ZUNO.</p>
        ${mailText(`Hello ${esc(made.account.name)}, your account is ready.`, { dim: true, top: false })}`,
        link ? `        ${mailHeading('Confirm your address')}
        ${mailText('One click, good for a day. It tells us the address is yours.', { top: false })}
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="background:#f8d99b;border-radius:999px;">
            <a href="${esc(link)}" style="display:inline-block;padding:12px 26px;color:#16150e;font-size:14px;font-weight:600;text-decoration:none;">Confirm my address</a>
          </td></tr></table>
        ${mailText(esc(link), { dim: true })}` : null,
        earlier ? `        ${mailText(esc(earlier))}` : null,
        `        ${mailText('Your orders are listed under ' + mailLink(`${siteUrl()}/#account`, 'your account') + ', your address fills itself in at checkout, and a gift card balance is one field away.', { top: false })}`,
      ],
    }),
  });
  return json(200, {
    created: true,
    signedIn: true,
    account: publicAccount(made.account),
    orders: [],
  }, setCookie(token));
}

/**
 * Both of these need the session AND the current password. The session says
 * which account; the password says it is really the owner at the keyboard.
 * A cookie someone else picked up is then not enough to lock the owner out
 * or to erase their account.
 */
async function changeOwnPassword(token, body) {
  const account = await sessionAccount(token);
  if (!account) return json(401, { error: 'Please sign in first.' });

  const r = await changePassword(account.email, body.current, body.next, token);
  if (!r.ok && r.reason === 'wrong') {
    return json(401, { error: 'That is not your current password.', field: 'current' });
  }
  if (!r.ok && (r.reason === 'password' || r.reason === 'same')) {
    return json(400, { error: r.message, field: 'next' });
  }
  if (!r.ok) return json(400, { error: 'That did not work.' });

  /* Still signed in here, signed out everywhere else. */
  return json(200, { changed: true, otherSessionsEnded: r.otherSessionsEnded });
}

async function deleteOwnAccount(token, body) {
  const account = await sessionAccount(token);
  if (!account) return json(401, { error: 'Please sign in first.' });

  const r = await deleteAccount(account.email, body.password);
  if (!r.ok && r.reason === 'wrong') {
    return json(401, { error: 'That is not your password.', field: 'password' });
  }
  if (!r.ok) return json(400, { error: 'That did not work.' });

  const goneText = [
      `Hello ${account.name},`,
      '',
      'Your ZUNO account has been deleted, along with every session that was',
      'signed in to it. You can order again at any time without one.',
      '',
      'Your past orders themselves are not deleted: Swiss accounting law',
      'requires us to keep transaction records for ten years. What is gone is',
      'the account, the password and the order list shown on the website.',
      '',
      `ZUNO — ${fromAddress()}`,
    ].join('\n');
  await send({
    to: account.email,
    subject: 'Your ZUNO account has been deleted',
    text: goneText,
    html: mailLayout({
      title: 'Your ZUNO account has been deleted',
      preheader: 'The account is gone. Your past orders are kept, as the law requires.',
      blocks: [
        `        ${mailHeading('Account deleted')}
        ${mailText(`Hello ${esc(account.name)}, your ZUNO account has been deleted, along with every session that was signed in to it. You can order again at any time without one.`, { top: false })}`,
        `        ${mailText('Your past orders themselves are not deleted: Swiss accounting law requires us to keep transaction records for ten years. What is gone is the account, the password and the order list shown on the website.', { dim: true, top: false })}`,
      ],
    }),
  });

  return json(200, { deleted: true, signedIn: false }, clearCookie());
}

async function signIn(body) {
  const email = normaliseEmail(body.email);
  const password = body.password;

  if (!looksLikeEmail(email) || typeof password !== 'string' || !password) {
    await burnTime();
    return json(401, { error: WRONG });
  }

  const account = await findAccount(email);
  if (!account) {
    /* The same work as a real attempt, so the time taken does not say
       whether this address is a customer. */
    await burnTime();
    return json(401, { error: WRONG });
  }

  if (lockedOut(account)) {
    return json(429, {
      error: 'Too many attempts. Please wait a few minutes and try again.',
      locked: true,
    });
  }

  if (!(await passwordMatches(password, account.password))) {
    await noteFailure(email);
    return json(401, { error: WRONG });
  }

  await noteSuccess(email);
  const token = await startSession(account.id);
  return json(200, {
    signedIn: true,
    account: publicAccount(account),
    orders: account.orders || [],
  }, setCookie(token));
}

/* --------------------------------------------------- proving the address --- */

/**
 * A fresh confirmation link for someone already signed in.
 *
 * Without this the feature has a hole the size of everyone who signed up
 * before it existed: the link only ever went out with the welcome mail, so
 * an account made last week could never prove its address and could never
 * claim anything. Behind a session rather than behind an address, because
 * a public "send a link to this address" endpoint is a way to post mail in
 * somebody else's name.
 */
async function resendVerification(sessionToken, base) {
  const account = await sessionAccount(sessionToken);
  if (!account) return json(401, { error: 'Please sign in first.' });
  if (account.verified === true) return json(200, { sent: false, verified: true });

  await sweepVerifications();
  const proof = await startVerification(account.email);
  if (!proof) return json(500, { error: 'Something went wrong. Please try again.' });

  const link = `${base}/?verify=${encodeURIComponent(proof.token)}#account`;
  const waiting = await claimsWaiting(account.email);
  const earlier = waiting === 0 ? null
    : waiting === 1 ? 'One earlier order was placed with this address and moves in when you confirm.'
    : `${waiting} earlier orders were placed with this address and move in when you confirm.`;

  await send({
    to: account.email,
    subject: 'Confirm your ZUNO address',
    text: [
      `Hello ${account.name},`,
      '',
      'Open this link within the day to confirm this address is yours:',
      '',
      link,
      ...(earlier ? ['', earlier] : []),
      '',
      'If you did not ask for this, you can ignore it — nothing changes until',
      'the link is used.',
      '',
      `ZUNO — ${fromAddress()}`,
    ].join('\n'),
    html: mailLayout({
      title: 'Confirm your ZUNO address',
      preheader: 'One link, one day, one use.',
      blocks: [
        `        ${mailHeading('Confirm your address')}
        ${mailText(`Hello ${esc(account.name)}, open this to confirm the address is yours.`, { top: false })}`,
        `        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="background:#f8d99b;border-radius:999px;">
            <a href="${esc(link)}" style="display:inline-block;padding:12px 26px;color:#16150e;font-size:14px;font-weight:600;text-decoration:none;">Confirm my address</a>
          </td></tr></table>
        ${mailText(esc(link), { dim: true })}`,
        earlier ? `        ${mailText(esc(earlier))}` : null,
        `        ${mailText('If you did not ask for this, nothing changes until the link is used.', { dim: true })}`,
      ],
    }),
  });
  return json(200, { sent: true, waiting });
}


/**
 * Spends a confirmation link.
 *
 * Whatever was bought at this address before the account existed moves in
 * here, and nowhere else: an unproved address must never be enough to read
 * someone's orders. A spent or expired link says so plainly — there is
 * nothing secret about a link that no longer works, and a vague answer only
 * leaves the visitor wondering whether to try again.
 */
async function useVerification(body, sessionToken) {
  const token = typeof body.token === 'string' ? body.token : '';
  const done = await finishVerification(token);
  if (!done.ok) {
    return json(400, { error: 'That confirmation link has been used already, or it has expired. Ask for a new one by signing in.' });
  }

  /* Whoever followed the link may not be signed in — a different browser,
     a phone, a week later. The account is returned when they are, so the
     page can fill itself in; otherwise the good news goes out on its own
     and they sign in as usual. */
  const account = sessionToken ? await sessionAccount(sessionToken) : null;
  const mine = account && account.id === done.accountId;
  return json(200, {
    verified: true,
    claimed: done.claimed,
    signedIn: Boolean(mine),
    ...(mine ? { account: publicAccount(account), orders: account.orders || [] } : {}),
  });
}

/* ------------------------------------------------- forgotten password --- */

/** Where the link should point. Taken from the request rather than
    configured, so a deploy preview mails a link into itself instead of into
    production. */
function origin(req) {
  try { return new URL(req.url).origin; } catch { return siteUrl(); }
}

/**
 * Asks for a link.
 *
 * The answer is the same whether or not the address has an account, and it
 * is the truthful one in both cases: if there is an account, a link is on
 * its way; if there is not, nothing is. Saying which would turn this into a
 * way to ask the shop who its customers are.
 */
async function askForReset(body, base) {
  const email = normaliseEmail(body.email);
  const said = { sent: true, message: 'If that address has an account, a link is on its way.' };

  if (!looksLikeEmail(email)) {
    /* Not even an address. Same answer, same delay — the shape of the input
       is not worth leaking either. */
    await burnTime();
    return json(200, said);
  }

  await sweepResets();
  const started = await startReset(email);
  if (!started) { await burnTime(); return json(200, said); }

  const link = `${base}/?reset=${encodeURIComponent(started.token)}#account`;
  const resetText = [
      `Hello ${started.account.name},`,
      '',
      'You asked to set a new password. Open this link within the hour:',
      '',
      link,
      '',
      'It works once. If you did not ask for it, you can ignore this message —',
      'your password is unchanged until the link is used, and nobody else can',
      'use it without this mail.',
      '',
      `ZUNO — ${fromAddress()}`,
    ].join('\n');
  await send({
    to: started.account.email,
    subject: 'Reset your ZUNO password',
    text: resetText,
    html: mailLayout({
      title: 'Reset your ZUNO password',
      preheader: 'One link, one hour, one use.',
      blocks: [
        `        ${mailHeading('New password')}
        ${mailText(`Hello ${esc(started.account.name)}, you asked to set a new password.`, { top: false })}`,
        /* A button, because a raw link in a password mail is what a phishing
           mail looks like — and the link is printed underneath anyway, for
           anyone who would rather read where it goes than trust a button. */
        `        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="background:#f8d99b;border-radius:999px;">
            <a href="${esc(link)}" style="display:inline-block;padding:13px 26px;font-size:14px;font-weight:600;color:#16150e;text-decoration:none;">Choose a new password</a>
          </td></tr></table>
        ${mailText('The link works once and expires in an hour.', { dim: true })}
        <p style="margin:0;font-size:12px;color:#55513f;word-break:break-all;line-height:1.6;">${esc(link)}</p>`,
        `        ${mailText('If you did not ask for this, nothing has happened: your password stays as it is until the link is used, and nobody can use it without this mail.', { dim: true, top: false })}`,
      ],
    }),
  });
  return json(200, said);
}

/**
 * Spends a link and sets the new password.
 *
 * A spent link signs the customer in straight away: they have just proved
 * they hold the mailbox, and sending them to a login form to type the
 * password they chose ten seconds ago helps nobody.
 */
async function useReset(body) {
  const token = typeof body.token === 'string' ? body.token : '';
  const password = typeof body.password === 'string' ? body.password : '';

  const r = await finishReset(token, password);
  if (!r.ok) {
    if (r.reason === 'password') return json(400, { error: r.message });
    return json(400, {
      error: 'That link is no longer valid. Links last an hour and work once — please ask for a new one.',
      expired: true,
    });
  }

  const account = await findAccount(r.email);
  const session = await startSession(r.accountId);
  console.log(`[account:reset] ${r.accountId} (${r.otherSessionsEnded} session(s) ended)`);
  return json(200, {
    signedIn: true,
    account: publicAccount(account),
    orders: (account && account.orders) || [],
    otherSessionsEnded: r.otherSessionsEnded,
  }, setCookie(session));
}

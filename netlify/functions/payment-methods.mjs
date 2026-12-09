/**
 * Is the shop still offering the payment methods it promises?
 *
 *   netlify/functions/payment-methods.mjs   — runs itself, daily
 *
 * Three times now the Terms and the live account have said different
 * things. TWINT and PayPal were off in live mode while the sandbox offered
 * both; Link was on while the Terms had stopped naming it; and on
 * 2026-12-09 Stripe moved the account's business category and rejected
 * TWINT two minutes later, with nothing to show for it but a line in the
 * event log. That one was found by accident, two hours late, because
 * somebody happened to be reading the events for another reason. A shop
 * whose commonest Swiss payment method can disappear silently is a shop
 * that will lose orders it never hears about.
 *
 * So this asks Stripe once a day what the checkout would actually offer,
 * and raises an alarm when that is not the list in the Terms. It says
 * nothing at all when the two agree, because a daily mail that is always
 * the same is a mail nobody opens.
 *
 * It only reads. Turning a method back on is a decision about the business,
 * not a thing to automate: the last outage was Stripe declining the account
 * for its category, and quietly flipping that back would have been arguing
 * with a review rather than answering it.
 */

import Stripe from 'stripe';
import { alarm } from './lib/mailer.mjs';

/* Daily at 05:23 UTC. Not on the hour, and not in the morning Pacific
   window where everything else is queued. */
export const config = { schedule: '23 5 * * *' };

/**
 * What the Terms promise, in Stripe's own names.
 *
 * `tests/functions/payment-methods.test.mjs` reads the payment list out of
 * the Terms in site/index.html and asserts it maps to exactly this set, so
 * the page and this file cannot drift apart without a red test.
 */
export const PROMISED = ['apple_pay', 'card', 'twint'];

/** A method reaches the checkout only if the account may use it AND the
    configuration asks for it. Either half alone is not enough: after the
    category change TWINT still read `preference: "on"` while `available`
    had gone false, and it was gone from the checkout all the same. */
export function offered(config_) {
  const out = [];
  for (const [name, v] of Object.entries(config_ || {})) {
    if (!v || typeof v !== 'object') continue;
    const pref = v.display_preference && v.display_preference.value;
    if (v.available === true && pref === 'on') out.push(name);
  }
  return out.sort();
}

/** What is promised but not offered, and what is offered but not promised. */
export function drift(promised, actual) {
  const has = new Set(actual);
  const want = new Set(promised);
  return {
    missing: promised.filter((m) => !has.has(m)),
    extra: actual.filter((m) => !want.has(m)),
  };
}

export function describe({ missing, extra }) {
  const parts = [];
  if (missing.length) parts.push(`promised but not offered: ${missing.join(', ')}`);
  if (extra.length) parts.push(`offered but not promised: ${extra.join(', ')}`);
  return parts.join('; ');
}

export async function check(stripe, promised = PROMISED) {
  const list = await stripe.paymentMethodConfigurations.list({ limit: 20 });
  const conf = (list.data || []).find((c) => c.is_default) || (list.data || [])[0];
  if (!conf) return { ok: false, reason: 'no-configuration' };

  const actual = offered(conf);
  const d = drift([...promised].sort(), actual);
  const ok = d.missing.length === 0 && d.extra.length === 0;
  return { ok, actual, ...d, configuration: conf.id };
}

export default async function handler() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    await alarm('payment-methods', 'STRIPE_SECRET_KEY is not set, so nothing could be checked');
    return new Response('no key', { status: 500 });
  }

  let result;
  try {
    result = await check(new Stripe(key));
  } catch (e) {
    /* A restricted key that may not read the configuration lands here, and
       so does an outage. Either way the answer is the same: nobody knows
       what the checkout is offering, which is the thing worth saying. */
    await alarm('payment-methods', `could not read the configuration: ${e && e.message}`);
    return new Response('unreadable', { status: 502 });
  }

  if (result.ok) {
    console.log(`[payment-methods] as promised: ${result.actual.join(', ')}`);
    return new Response('ok', { status: 200 });
  }

  await alarm(
    'payment-methods',
    `the checkout does not match the Terms — ${describe(result)}`
      + ` (configuration ${result.configuration})`
  );
  return new Response('drifted', { status: 200 });
}

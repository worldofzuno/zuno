/**
 * Checks on the daily payment-method watch, run with:
 *
 *     node --test tests/functions/payment-methods.test.mjs
 *
 * The point of the watch is that the Terms and the live account cannot
 * drift apart unnoticed. The point of these tests is that the watch itself
 * and the Terms cannot drift apart either — the last test reads the real
 * page and compares.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const pm = await import('../../netlify/functions/payment-methods.mjs');

const on = { available: true, display_preference: { value: 'on' } };
const off = { available: false, display_preference: { value: 'off' } };
/* The shape TWINT was actually in after Stripe declined the account: the
   configuration still asked for it, the account could no longer do it. */
const asked_but_gone = { available: false, display_preference: { value: 'on' } };

test('a method counts only when the account can do it and the config asks', () => {
  assert.deepEqual(
    pm.offered({ card: on, apple_pay: on, twint: on, link: off, paypal: off }),
    ['apple_pay', 'card', 'twint']
  );
});

test('a method the config asks for but the account cannot do is not offered', () => {
  assert.deepEqual(pm.offered({ card: on, twint: asked_but_gone }), ['card']);
});

test('drift names both directions', () => {
  const d = pm.drift(['apple_pay', 'card', 'twint'], ['card', 'link']);
  assert.deepEqual(d.missing, ['apple_pay', 'twint']);
  assert.deepEqual(d.extra, ['link']);
  assert.match(pm.describe(d), /promised but not offered: apple_pay, twint/);
  assert.match(pm.describe(d), /offered but not promised: link/);
});

const fakeStripe = (data) => ({
  paymentMethodConfigurations: { list: async () => ({ data }) },
});

test('the live shape of 2026-12-09 reads as healthy', async () => {
  const r = await pm.check(fakeStripe([
    { id: 'pmc_1', is_default: true, card: on, apple_pay: on, twint: on, link: off, paypal: off },
  ]));
  assert.equal(r.ok, true);
  assert.deepEqual(r.actual, ['apple_pay', 'card', 'twint']);
});

test('TWINT going inactive is caught', async () => {
  const r = await pm.check(fakeStripe([
    { id: 'pmc_1', is_default: true, card: on, apple_pay: on, twint: asked_but_gone },
  ]));
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ['twint']);
  assert.deepEqual(r.extra, []);
});

test('a method nobody promised is caught too', async () => {
  const r = await pm.check(fakeStripe([
    { id: 'pmc_1', is_default: true, card: on, apple_pay: on, twint: on, link: on },
  ]));
  assert.equal(r.ok, false);
  assert.deepEqual(r.extra, ['link']);
});

test('the default configuration is the one that counts', async () => {
  const r = await pm.check(fakeStripe([
    { id: 'pmc_other', is_default: false, card: on },
    { id: 'pmc_default', is_default: true, card: on, apple_pay: on, twint: on },
  ]));
  assert.equal(r.configuration, 'pmc_default');
  assert.equal(r.ok, true);
});

/* ------------------------------------------- the page and the watch --- */

/** Stripe's name for each line the Terms can carry. A line this does not
    know fails the test below rather than being skipped, because a payment
    method nobody mapped is exactly the one that goes unwatched. */
const NAMES = {
  'Credit and debit cards': 'card',
  'Apple Pay': 'apple_pay',
  'TWINT': 'twint',
  'Link': 'link',
  'PayPal': 'paypal',
  'Google Pay': 'google_pay',
};

test('PROMISED is exactly what the Terms say, mapped to Stripe names', () => {
  const html = readFileSync(new URL('../../site/index.html', import.meta.url), 'utf8');
  const after = html.split('We accept the following payment methods:')[1];
  assert.ok(after, 'the Terms still carry the payment list');

  const block = after.split('</ul>')[0];
  const lines = [...block.matchAll(/<li>([^<]+)<\/li>/g)].map((m) => m[1].trim());
  assert.ok(lines.length > 0, 'the list is not empty');

  const mapped = lines.map((l) => {
    const name = NAMES[l];
    assert.ok(name, `the Terms name "${l}", which this test cannot map to a Stripe method`);
    return name;
  });

  assert.deepEqual(
    [...mapped].sort(),
    [...pm.PROMISED].sort(),
    'the Terms and PROMISED in payment-methods.mjs have drifted apart'
  );
});

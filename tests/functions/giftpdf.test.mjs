/**
 * Checks on the printable gift card, run with:
 *
 *     node --test tests/functions/giftpdf.test.mjs
 *
 * The card is a present, so the thing that matters most is not how it
 * looks — no test can judge that — but that a card which cannot be drawn
 * never costs the customer the code. The mail carries the codes in its own
 * right and has to go out either way.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';

process.env.STRIPE_SECRET_KEY = 'sk_test_not_a_real_key';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_not_a_real_secret';

const { giftCardPdf, giftCardFilename } = await import('../../netlify/functions/lib/giftpdf.mjs');
const { giftAttachments } = await import('../../netlify/functions/stripe-webhook.mjs');

const CODE = 'ZG-H3AJ-U23E-96EH';

test('the card is a single A4 page', async () => {
  const bytes = await giftCardPdf({ code: CODE, amount: 'CHF 50.00' });
  const head = Buffer.from(bytes.slice(0, 5)).toString('ascii');
  assert.equal(head, '%PDF-', 'it has to be a PDF before it is anything else');

  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 1);
  const { width, height } = doc.getPage(0).getSize();
  /* 210 x 297mm in points, to the nearest point. A printer that is handed
     anything else will scale it, and a scaled card no longer folds on the
     line it was drawn for. */
  assert.equal(Math.round(width), 595);
  assert.equal(Math.round(height), 842);
});

test('the fonts travel with it', async () => {
  const bytes = await giftCardPdf({ code: CODE, amount: 'CHF 50.00' });
  const doc = await PDFDocument.load(bytes);

  /* Walked rather than grepped. pdf-lib compresses its object streams, so
     the raw bytes hold nine FlateDecode blocks and no readable /FontFile2
     at all — searching them finds nothing and proves nothing. A PDF that
     names a face it does not carry renders in whatever the reader
     substitutes, which is how this becomes Times on someone else's
     machine. */
  const files = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj && typeof obj.keys === 'function') {
      for (const k of obj.keys()) if (String(k).startsWith('/FontFile')) files.push(String(k));
    }
  }
  assert.equal(files.length, 2, `both faces embedded, found ${files.join(', ') || 'none'}`);
  assert.ok(bytes.length > 10000, `suspiciously small: ${bytes.length} bytes`);
});

test('the amount on the card is the one it was given', async () => {
  const a = await giftCardPdf({ code: CODE, amount: 'CHF 25.00' });
  const b = await giftCardPdf({ code: CODE, amount: 'CHF 100.00' });
  /* Lengths, not contents: a failed comparison of two PDFs would print
     both of them into the test log. */
  assert.notEqual(a.length, b.length, 'a different amount makes a different file');
});

test('the file is named after the code, so two cards never collide', () => {
  assert.equal(giftCardFilename(CODE), `ZUNO-Gift-Card-${CODE}.pdf`);
  assert.notEqual(giftCardFilename('ZG-AAAA-BBBB-CCCC'), giftCardFilename(CODE));
});

test('an order with cards carries one attachment each', async () => {
  const out = await giftAttachments({
    giftCards: [{ code: CODE, amount: 5000 }, { code: 'ZG-2222-3333-4444', amount: 2500 }],
  }, 'REF1');
  assert.equal(out.length, 2);
  for (const a of out) {
    assert.equal(a.type, 'application/pdf');
    assert.match(a.filename, /^ZUNO-Gift-Card-ZG-.*\.pdf$/);
    /* Resend takes base64, and a Buffer or a raw byte string would arrive
       as a corrupt file rather than as an error. */
    assert.match(a.content, /^[A-Za-z0-9+/]+=*$/);
    assert.equal(Buffer.from(a.content, 'base64').subarray(0, 5).toString('ascii'), '%PDF-');
  }
  assert.notEqual(out[0].filename, out[1].filename);
});

test('an order without cards asks for nothing', async () => {
  assert.deepEqual(await giftAttachments({ giftCards: [] }, 'REF2'), []);
  assert.deepEqual(await giftAttachments({}, 'REF3'), []);
});

test('a card that cannot be drawn does not take the others with it', async () => {
  /* The generator is injected because nothing a caller can pass makes a
     real one fail: pdf-lib leaves a glyph it lacks out of the page rather
     than refusing, so a bad code produces a quietly incomplete card and no
     error. (That gap is closed where it can be — the asset build refuses
     to ship a subset that does not cover the code alphabet.) What is left
     to prove here is that a drawing failure costs the attachment and not
     the order: the mail carries the codes in its body regardless. */
  const alarms = [];
  const out = await giftAttachments(
    { giftCards: [{ code: 'ZG-FAIL-FAIL-FAIL', amount: 5000 }, { code: CODE, amount: 2500 }] },
    'REF4',
    {
      make: async ({ code }) => {
        if (code.includes('FAIL')) throw new Error('no fonts today');
        return await giftCardPdf({ code, amount: 'CHF 25.00' });
      },
      alarm: async (kind, detail) => { alarms.push({ kind, detail }); },
    },
  );
  assert.equal(out.length, 1, 'the good one survives');
  assert.equal(out[0].filename, giftCardFilename(CODE));
  assert.equal(alarms.length, 1, 'and the failure is not swallowed');
  assert.match(alarms[0].kind, /gift card PDF not built/);
  assert.match(alarms[0].detail, /ZG-FAIL-FAIL-FAIL/);
});

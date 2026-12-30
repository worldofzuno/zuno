/* The printable gift card.
 *
 * A code in a mail is not a present. This is the thing the buyer prints,
 * folds once and hands over: everything sits in the upper half of an A4, so
 * the sheet folds along its own middle and the printed half becomes the
 * front of an A5 landscape card.
 *
 * Fonts and the mark come from ./giftpdf-assets.mjs as base64 rather than
 * from files beside this one, because esbuild bundles this function and a
 * path beside the source stops existing once it is bundled. Run
 * tools/build-giftpdf-assets.py after changing a font or the wording.
 */
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { SERIF, SANS, MARK } from './giftpdf-assets.mjs';

const mm = (v) => v * 2.834645669;
const hex = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255,
                       parseInt(h.slice(3, 5), 16) / 255,
                       parseInt(h.slice(5, 7), 16) / 255);

const GOLD = hex('#fcd07d');
const GREEN = hex('#1e3932');
const CREAM = hex('#eae4d6');
const DIM = rgb(0.78, 0.76, 0.70);
const GUIDE = rgb(0.78, 0.78, 0.78);

/* The wordmark, from the figures measured off img/zuno-wordmark.png when the
   hero was set. The Z is a picture with no side bearing of its own, so the
   gap to the U is carried explicitly — letter-spacing never reached it in
   CSS either, for the same reason. Cap height is 0.742 of size in this face. */
const Z_W = 0.63, Z_H = 0.705, Z_GAP = 0.685, TRACK = 0.584, CAP = 0.742;
const REST = 'UNO';

function wordmarkWidth(font, size) {
  let w = (Z_W + Z_GAP) * size;
  for (let i = 0; i < REST.length; i++) {
    w += font.widthOfTextAtSize(REST[i], size);
    if (i < REST.length - 1) w += TRACK * size;
  }
  return w;
}

/**
 * One card, as PDF bytes.
 *
 * @param {{code: string, amount: string}} card
 *   `amount` is already formatted for the shelf, e.g. "CHF 50.00" — this
 *   draws what it is given rather than deciding how francs are written.
 * @returns {Promise<Uint8Array>}
 */
export async function giftCardPdf({ code, amount }) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);

  const serif = await doc.embedFont(SERIF, { subset: true });
  const sans = await doc.embedFont(SANS, { subset: true });
  const mark = await doc.embedPng(MARK);

  const page = doc.addPage([mm(210), mm(297)]);
  const W = page.getWidth(), H = page.getHeight();

  /* Only the upper half carries ink. The panel stops 14mm short of the fold,
     the same margin it keeps at the top, so the folded card is even. */
  const fold = H - mm(148.5);
  const pw = mm(180), ph = mm(120);
  const px = (W - pw) / 2, py = H - mm(14) - ph;
  const down = (d) => py + ph - mm(d);
  const mid = px + pw / 2;

  page.drawRectangle({ x: px, y: py, width: pw, height: ph, color: GREEN });
  page.drawRectangle({
    x: px + mm(5), y: py + mm(5), width: pw - mm(10), height: ph - mm(10),
    borderColor: GOLD, borderWidth: 0.6, opacity: 0, borderOpacity: 0.5,
  });

  const centre = (txt, font, size, y, color, sp = 0) => {
    const w = font.widthOfTextAtSize(txt, size) + sp * (txt.length - 1);
    let x = mid - w / 2;
    if (!sp) return page.drawText(txt, { x, y, size, font, color });
    for (const ch of txt) {
      page.drawText(ch, { x, y, size, font, color });
      x += font.widthOfTextAtSize(ch, size) + sp;
    }
  };

  const wmSize = mm(11) / CAP;
  let x = mid - wordmarkWidth(serif, wmSize) / 2;
  const base = down(30);
  page.drawImage(mark, { x, y: base, width: Z_W * wmSize, height: Z_H * wmSize });
  x += (Z_W + Z_GAP) * wmSize;
  for (const ch of REST) {
    page.drawText(ch, { x, y: base, size: wmSize, font: serif, color: GOLD });
    x += serif.widthOfTextAtSize(ch, wmSize) + TRACK * wmSize;
  }

  centre('GIFT CARD', sans, 8, down(46), GOLD, 4);
  page.drawLine({
    start: { x: mid - mm(12), y: down(52) }, end: { x: mid + mm(12), y: down(52) },
    color: GOLD, thickness: 0.6, opacity: 0.6,
  });

  centre(amount, serif, 44, down(76), GOLD);
  centre(code, sans, 13, down(90), CREAM, 2.6);

  const ly = down(104);
  const field = (label, x1, x2) => {
    page.drawText(label, { x: x1, y: ly + 3.5, size: 7, font: sans, color: DIM });
    const off = sans.widthOfTextAtSize(label, 7) + mm(3);
    page.drawLine({ start: { x: x1 + off, y: ly }, end: { x: x2, y: ly },
      color: DIM, thickness: 0.4, opacity: 0.55 });
  };
  field('To', px + mm(22), px + mm(84));
  field('From', px + mm(98), px + mm(158));

  centre('worldofzuno.com   \u00b7   No expiry date', sans, 7, down(113), DIM, 1.2);

  /* The fold line and nothing beside it. It sits exactly on the crease, so
     the fold swallows it; a label would have survived and sat on a card
     meant to be handed to someone. */
  page.drawLine({ start: { x: mm(18), y: fold }, end: { x: W - mm(18), y: fold },
    color: GUIDE, thickness: 0.4, dashArray: [3, 3] });

  return await doc.save();
}

/** What the attachment is called in the customer's mail client. */
export const giftCardFilename = (code) => `ZUNO-Gift-Card-${code}.pdf`;

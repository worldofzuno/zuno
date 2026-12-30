/* Preview generator for the printable gift card, run by hand:
 *
 *     node tools/preview-giftcard.mjs <output-directory>
 *
 * It is not what the shop sends — that will live in the function — but it
 * draws the same card from the same fonts and the same mark, so the design
 * can be looked at and printed without going near the mail path.
 *
 * The fonts beside it are the site's own woff2 files converted to plain
 * sfnt, which is all PDF can embed. Both allow it: Felix Titling reports
 * fsType 8 (editable embedding) and Archivo fsType 0 (unrestricted).
 */
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import fs from 'node:fs';

const mm = (v) => v * 2.834645669;
const HEX = (h) => rgb(parseInt(h.slice(1,3),16)/255, parseInt(h.slice(3,5),16)/255, parseInt(h.slice(5,7),16)/255);
const GOLD = HEX('#fcd07d'), GREEN = HEX('#1e3932'), CREAM = HEX('#eae4d6');

/* The wordmark, rebuilt from the figures measured off img/zuno-wordmark.png
   when the hero was set: the Z is a picture with no side bearing of its own,
   so the gap to the U is carried explicitly, and letter-spacing never
   applied to it in CSS either. Cap height is 0.742 of the size in this face. */
const Z_W = 0.63, Z_H = 0.705, Z_GAP = 0.685, TRACK = 0.584, CAP = 0.742;

function wordmarkWidth(font, size) {
  let w = Z_W * size + Z_GAP * size;
  const rest = 'UNO';
  for (let i = 0; i < rest.length; i++) {
    w += font.widthOfTextAtSize(rest[i], size);
    if (i < rest.length - 1) w += TRACK * size;
  }
  return w;
}

function drawWordmark(page, { font, img, size, x, baseline, color }) {
  page.drawImage(img, { x, y: baseline, width: Z_W * size, height: Z_H * size });
  let cur = x + Z_W * size + Z_GAP * size;
  for (const ch of 'UNO') {
    page.drawText(ch, { x: cur, y: baseline, size, font, color });
    cur += font.widthOfTextAtSize(ch, size) + TRACK * size;
  }
}

export async function card({ code, amount, dark = true }) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const serif = await doc.embedFont(fs.readFileSync('tools/pdf-fonts/felix-titling.ttf'), { subset: true });
  const sans  = await doc.embedFont(fs.readFileSync('tools/pdf-fonts/archivo.ttf'), { subset: true });
  const zPng  = await doc.embedPng(fs.readFileSync(
    dark ? 'site/img/z-mark.png' : 'tools/pdf-fonts/z-mark-green.png'));

  const page = doc.addPage([mm(210), mm(297)]);
  const W = page.getWidth(), H = page.getHeight();
  const bg  = dark ? GREEN : CREAM;
  const ink = dark ? CREAM : GREEN;
  /* Gold on cream measures 1.15:1 — invisible. On the light card the type
     is green (9.82:1) and gold stays as the hairline only. */
  const akzent = dark ? GOLD : GREEN;
  const dim = dark ? rgb(0.78,0.76,0.70) : rgb(0.42,0.49,0.46);

  /* Only the upper half carries ink, so the sheet folds along its own middle
     and the printed half becomes the front. The panel stops 14mm short of
     the fold, matching its margin at the top, so the folded card is even. */
  const falz = H - mm(148.5);
  const pw = mm(180), ph = mm(120);
  const px = (W - pw)/2, py = H - mm(14) - ph;
  const oben = (d) => py + ph - mm(d);
  const mid = px + pw/2;

  page.drawRectangle({ x: px, y: py, width: pw, height: ph, color: bg });
  page.drawRectangle({ x: px+mm(5), y: py+mm(5), width: pw-mm(10), height: ph-mm(10),
    borderColor: GOLD, borderWidth: 0.6, opacity: 0, borderOpacity: dark ? 0.5 : 0.75 });

  const mitte = (txt, font, size, y, color, sp = 0) => {
    const w = font.widthOfTextAtSize(txt, size) + sp*(txt.length-1);
    let x = mid - w/2;
    if (!sp) return page.drawText(txt, { x, y, size, font, color });
    for (const ch of txt) { page.drawText(ch, { x, y, size, font, color });
      x += font.widthOfTextAtSize(ch, size) + sp; }
  };

  const wmSize = mm(11) / CAP;
  drawWordmark(page, { font: serif, img: zPng, size: wmSize,
    x: mid - wordmarkWidth(serif, wmSize)/2, baseline: oben(30), color: akzent });

  mitte('GIFT CARD', sans, 8, oben(46), akzent, 4);
  page.drawLine({ start:{x:mid-mm(12),y:oben(52)}, end:{x:mid+mm(12),y:oben(52)},
    color: GOLD, thickness: 0.6, opacity: dark ? 0.6 : 0.85 });

  mitte(amount, serif, 44, oben(76), akzent);
  mitte(code, sans, 13, oben(90), ink, 2.6);

  const ly = oben(104);
  const feld = (label, x1, x2) => {
    page.drawText(label, { x: x1, y: ly+3.5, size: 7, font: sans, color: dim });
    const off = sans.widthOfTextAtSize(label, 7) + mm(3);
    page.drawLine({ start:{x:x1+off,y:ly}, end:{x:x2,y:ly}, color: dim, thickness:0.4, opacity:0.55 });
  };
  feld('To',   px+mm(22), px+mm(84));
  feld('From', px+mm(98), px+mm(158));

  mitte('worldofzuno.com   ·   No expiry date', sans, 7, oben(113), dim, 1.2);

  /* The fold, marked where the sheet actually folds rather than left to
     guesswork — half of 297mm, which is where the paper wants to go. */
  page.drawLine({ start:{x:mm(18),y:falz}, end:{x:W-mm(18),y:falz},
    color: rgb(0.72,0.72,0.72), thickness: 0.4, dashArray:[3,3] });
  const falzText = 'fold here';
  page.drawText(falzText, { x: W/2 - sans.widthOfTextAtSize(falzText, 7)/2, y: falz + 4,
    size: 7, font: sans, color: rgb(0.62,0.62,0.62) });

  const note = 'Print, fold along the line, and the code goes in the Voucher field at checkout.';
  page.drawText(note, { x: W/2 - sans.widthOfTextAtSize(note, 8)/2, y: falz - mm(12),
    size: 8, font: sans, color: rgb(0.5,0.5,0.5) });

  return await doc.save();
}

const out = process.argv[2] || '.';
for (const dark of [true,false]) {
  const b = await card({ code:'ZG-H3AJ-U23E-96EH', amount:'CHF 50.00', dark });
  fs.writeFileSync(`${out}/v3-${dark?'dunkel':'hell'}.pdf`, b);
}
console.log('v3 erzeugt');

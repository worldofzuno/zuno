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

export async function card({ code, amount, dark = true }) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const serif = await doc.embedFont(fs.readFileSync('tools/pdf-fonts/felix-titling.ttf'), { subset: true });
  const sans  = await doc.embedFont(fs.readFileSync('tools/pdf-fonts/archivo.ttf'), { subset: true });
  const zDatei = dark ? 'site/img/z-mark.png'
                      : 'tools/pdf-fonts/z-mark-green.png';
  const zPng  = await doc.embedPng(fs.readFileSync(zDatei));

  const page = doc.addPage([mm(210), mm(297)]);
  const W = page.getWidth(), H = page.getHeight();
  const bg  = dark ? GREEN : CREAM;
  const ink = dark ? CREAM : GREEN;
  /* Gold on cream measures 1.15:1 — invisible. On the light card the type
     is green (9.82:1) and gold stays as the hairline only. */
  const akzent = dark ? GOLD : GREEN;
  const dim = dark ? rgb(0.78,0.76,0.70) : rgb(0.42,0.49,0.46);

  const cw = mm(148), chh = mm(105);
  const cx = (W - cw)/2, cy = (H - chh)/2 + mm(18);   // optische Mitte, leicht hoch
  const top = cy + chh;                                 // Oberkante der Karte
  const mid = cx + cw/2;
  const von = (abstandVonOben) => top - mm(abstandVonOben);

  page.drawRectangle({ x: cx, y: cy, width: cw, height: chh, color: bg });
  page.drawRectangle({ x: cx+mm(5), y: cy+mm(5), width: cw-mm(10), height: chh-mm(10),
    borderColor: GOLD, borderWidth: 0.6, opacity: 0, borderOpacity: 0.5 });

  const mitte = (txt, font, size, y, color, sp = 0) => {
    const w = font.widthOfTextAtSize(txt, size) + sp*(txt.length-1);
    let x = mid - w/2;
    if (!sp) return page.drawText(txt, { x, y, size, font, color });
    for (const ch of txt) { page.drawText(ch, { x, y, size, font, color });
      x += font.widthOfTextAtSize(ch, size) + sp; }
  };

  const zh = mm(12), zw = zh*179/200;
  page.drawImage(zPng, { x: mid - zw/2, y: von(15) - zh, width: zw, height: zh });

  mitte('GIFT CARD', sans, 8, von(37), akzent, 4);
  page.drawLine({ start:{x:mid-mm(12),y:von(42)}, end:{x:mid+mm(12),y:von(42)},
    color: GOLD, thickness: 0.6, opacity: 0.6 });

  mitte(amount, serif, 42, von(64), akzent);
  mitte(code, sans, 12.5, von(77), ink, 2.4);

  const ly = von(90);
  const feld = (label, x1, x2) => {
    page.drawText(label, { x: x1, y: ly+3.5, size: 7, font: sans, color: dim });
    const off = sans.widthOfTextAtSize(label, 7) + mm(3);
    page.drawLine({ start:{x:x1+off,y:ly}, end:{x:x2,y:ly}, color: dim, thickness:0.4, opacity:0.55 });
  };
  feld('To',   cx+mm(18), cx+mm(68));
  feld('From', cx+mm(80), cx+mm(130));

  mitte('worldofzuno.com   ·   No expiry date', sans, 7, von(99), dim, 1.2);

  // Schnittmarke
  page.drawRectangle({ x: cx-mm(4), y: cy-mm(4), width: cw+mm(8), height: chh+mm(8),
    borderColor: rgb(0.74,0.74,0.74), borderWidth: 0.4, borderDashArray:[3,3], opacity: 0 });

  const note = 'Cut along the dashed line. The code goes in the Voucher field at checkout.';
  page.drawText(note, { x: W/2 - sans.widthOfTextAtSize(note, 8.5)/2, y: cy - mm(18),
    size: 8.5, font: sans, color: rgb(0.45,0.45,0.45) });

  return await doc.save();
}

const out = process.argv[2] || '.';
for (const dark of [true,false]) {
  const b = await card({ code:'ZG-H3AJ-U23E-96EH', amount:'CHF 50.00', dark });
  fs.writeFileSync(`${out}/v2-${dark?'dunkel':'hell'}.pdf`, b);
}
console.log('v2 erzeugt');

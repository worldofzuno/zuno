/* Print a sample of the card the shop attaches, without going near the mail:
 *
 *     node tools/preview-giftcard.mjs [output-directory]
 *
 * It calls the same generator the function calls, so what comes out here is
 * what a customer gets — there is no second copy of the design to drift.
 */
import fs from 'node:fs';
import { giftCardPdf, giftCardFilename } from '../netlify/functions/lib/giftpdf.mjs';

const out = process.argv[2] || '.';
const code = 'ZG-H3AJ-U23E-96EH';
const bytes = await giftCardPdf({ code, amount: 'CHF 50.00' });
const ziel = `${out}/${giftCardFilename(code)}`;
fs.writeFileSync(ziel, bytes);
console.log(`${ziel}  ${bytes.length.toLocaleString()} Bytes`);

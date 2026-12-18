import fs from 'fs';
import path from 'path';
import { DATA } from './store.js';
import { PRODUCT_BLOCK as BRAND_PRODUCT_BLOCK, PRODUCT_WORDS } from '../brand.js';

/**
 * The brand's product sheet (data/product). product.json holds:
 *  - standard: the brand-standard product shots (the product photo + frames from the brand's product videos), in
 *    priority order. Every ad uses these to show the product exactly this way.
 *  - images: catalog photos, used after the standard shots.
 *  - look: the written description of the product (pouch, softgels, in use, never).
 */
export const PRODUCT_DIR = path.join(DATA, 'product');
const INFO = path.join(PRODUCT_DIR, 'product.json');

export function productInfo() {
  try { return JSON.parse(fs.readFileSync(INFO, 'utf8')); } catch { return null; }
}
export function saveProductInfo(info) { fs.mkdirSync(PRODUCT_DIR, { recursive: true }); fs.writeFileSync(INFO, JSON.stringify({ ...info, updatedAt: Date.now() }, null, 2)); }

const withPath = (i) => ({ ...i, path: path.join(PRODUCT_DIR, i.file) });
/** Brand-standard product shots (the product sheet), in priority order. */
export function standardShots() { return (productInfo()?.standard || []).map(withPath).filter(i => fs.existsSync(i.path)); }
/** Catalog photos. */
export function catalogShots() { return (productInfo()?.images || []).map(withPath).filter(i => fs.existsSync(i.path)); }
/** Every brand product reference: the standard shots first, then the catalog photos. */
export function productRefs() { return [...standardShots(), ...catalogShots()]; }

/** This ad is for a different product than the brand sheet (set per ad, or found when the script is read). */
export const otherProduct = (project) => project?.factoryInputs?.otherProduct === true;
/** Is a script's product the brand's own (Aurivita Cayenne Pepper)? */
export const isBrandProduct = (product) => /\b(aurivita|cayenne)\b/i.test(JSON.stringify(product || {}));
/** Generic product rules for an ad about another product. */
export const OTHER_PRODUCT_RULES = 'PRODUCT: whenever the product is on screen it is exactly the product in this ad\'s reference photos and product facts: same shape, colours, materials and label. Never a different product or brand. No invented text or logos: the only words are the real label, exactly as in the reference photos.';

/** Does this shot text put the product on screen? */
export function showsProduct(text = '') { return PRODUCT_WORDS.test(String(text)); }

export const PRODUCT_BLOCK = BRAND_PRODUCT_BLOCK;

/** The product look written from the brand product sheet ("" until it has been read). */
export function productLook() {
  const l = productInfo()?.look; if (!l) return '';
  return typeof l === 'string' ? l : [l.pouch && `Pouch: ${l.pouch}`, l.softgels && `Softgels: ${l.softgels}`, l.in_use && `In use: ${l.in_use}`, l.never && `Never: ${l.never}`].filter(Boolean).join(' ');
}
/** Brand rules plus the exact look from the product sheet. */
export function productRules() { const look = productLook(); return look ? `${PRODUCT_BLOCK} EXACT LOOK (brand product sheet): ${look}` : PRODUCT_BLOCK; }

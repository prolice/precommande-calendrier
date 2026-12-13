#!/usr/bin/env node
/**
 * Extrait le logo emeis (JPEG sur fond gris clair) en PNG transparent pour le site.
 * Usage : node scripts/prepare-logo.mjs
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const src = path.join(root, "assets", "WhatsApp Image 2026-12-11 at 07.56.03 (6).jpeg");
const out = path.join(root, "app", "public", "images", "emeis-logo.png");

const BG = 247; // couleur du fond de l'image source
const { data, info } = await sharp(src).trim({ threshold: 30 }).raw().toBuffer({ resolveWithObject: true });
const rgba = Buffer.alloc(info.width * info.height * 4);
for (let i = 0, j = 0; i < data.length; i += info.channels, j += 4) {
  const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
  // Opacité = écart maximal au fond, couleur « dé-mélangée » du fond.
  const d = Math.max(BG - r, BG - g, BG - b, 0);
  const a = Math.min(1, d / 200);
  const un = (c) => (a > 0 ? Math.max(0, Math.min(255, Math.round((c - (1 - a) * BG) / a))) : 0);
  rgba[j] = un(r);
  rgba[j + 1] = un(g);
  rgba[j + 2] = un(b);
  rgba[j + 3] = a < 0.06 ? 0 : Math.round(a * 255);
}
await sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } })
  .trim()
  .resize({ width: 360 })
  .png({ compressionLevel: 9, palette: true })
  .toFile(out);
console.log("✓ emeis-logo.png");

#!/usr/bin/env node
/**
 * Génère les aperçus web (WebP, ~600 px de large) à partir des visuels de assets/.
 * Usage : npm run images
 * Le mapping fichier source -> nom publié est défini dans IMAGES ci-dessous.
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const src = path.join(root, "assets");
const out = path.join(root, "app", "public", "images");

/** [fichier source, nom de sortie] — seuls ces visuels sont publiés sur le site. */
export const IMAGES = [
  ["WhatsApp Image 2026-12-11 at 07.56.02.jpeg", "02-fevrier"],
  ["WhatsApp Image 2026-12-11 at 07.56.02 (1).jpeg", "03-mars"],
  ["WhatsApp Image 2026-12-11 at 07.56.02 (2).jpeg", "04-avril"],
  ["WhatsApp Image 2026-12-11 at 07.56.02 (3).jpeg", "05-mai"],
  ["WhatsApp Image 2026-12-11 at 07.56.02 (4).jpeg", "06-juin"],
  ["WhatsApp Image 2026-12-11 at 07.56.03.jpeg", "07-juillet"],
  ["WhatsApp Image 2026-12-11 at 07.56.03 (1).jpeg", "08-aout"],
  ["WhatsApp Image 2026-12-11 at 07.56.03 (2).jpeg", "09-septembre"],
  ["WhatsApp Image 2026-12-11 at 07.56.03 (3).jpeg", "10-octobre"],
  ["WhatsApp Image 2026-12-11 at 07.56.03 (4).jpeg", "11-novembre"],
  ["WhatsApp Image 2026-12-11 at 07.56.03 (5).jpeg", "12-decembre"],
  ["WhatsApp Image 2026-12-11 at 07.58.22.jpeg", "coulisses"],
];

await mkdir(out, { recursive: true });
for (const [file, name] of IMAGES) {
  const target = path.join(out, `${name}.webp`);
  await sharp(path.join(src, file))
    .rotate()
    .resize({ width: 600, withoutEnlargement: true })
    .webp({ quality: 78 })
    .toFile(target);
  console.log(`✓ ${name}.webp`);
}

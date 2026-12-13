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

/**
 * [fichier source, nom de sortie, zone de la grille du calendrier à flouter (fraction de la hauteur : début, fin)].
 * Seuls ces visuels sont publiés sur le site. Le titre du mois reste lisible, les dates non.
 */
export const IMAGES = [
  ["janvier2027-LeParrain.jpeg", "01-janvier", [0.62, 0.92]],
  ["WhatsApp Image 2026-12-11 at 07.56.02.jpeg", "02-fevrier", [0.65, 0.9]],
  ["WhatsApp Image 2026-12-11 at 07.56.02 (1).jpeg", "03-mars", [0.62, 0.89]],
  ["WhatsApp Image 2026-12-11 at 07.56.02 (2).jpeg", "04-avril", [0.68, 0.94]],
  ["WhatsApp Image 2026-12-11 at 07.56.02 (3).jpeg", "05-mai", [0.6, 0.88]],
  ["WhatsApp Image 2026-12-11 at 07.56.02 (4).jpeg", "06-juin", [0.65, 0.92]],
  ["WhatsApp Image 2026-12-11 at 07.56.03.jpeg", "07-juillet", [0.6, 0.88]],
  ["WhatsApp Image 2026-12-11 at 07.56.03 (1).jpeg", "08-aout", [0.6, 0.89]],
  ["WhatsApp Image 2026-12-11 at 07.56.03 (2).jpeg", "09-septembre", [0.58, 0.86]],
  ["WhatsApp Image 2026-12-11 at 07.56.03 (3).jpeg", "10-octobre", [0.65, 0.92]],
  ["WhatsApp Image 2026-12-11 at 07.56.03 (4).jpeg", "11-novembre", [0.71, 0.965]],
  ["WhatsApp Image 2026-12-11 at 07.56.03 (5).jpeg", "12-decembre", [0.725, 0.98]],
];

/** Largeur publiée : suffisante pour des vignettes de 240 px en écran haute densité, trop faible pour imprimer. */
const WIDTH = 480;

/**
 * Filigrane : un grand logo emeis au centre de l'affiche, semi-transparent, en deux couches
 * (ombre sombre + logo blanc) pour rester visible sur les affiches claires comme sombres.
 * Il est incrusté dans les pixels : impossible de le retirer côté navigateur.
 */
async function watermarkLayer(w, h) {
  const logoW = Math.round(w * 0.78);
  const alpha = await sharp(path.join(out, "emeis-logo.png"))
    .resize({ width: logoW })
    .ensureAlpha()
    .extractChannel("alpha")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width: lw, height: lh } = alpha.info;
  const solid = (rgb, opacity) =>
    sharp({ create: { width: lw, height: lh, channels: 3, background: rgb } })
      .joinChannel(Buffer.from(alpha.data.map((v) => Math.round(v * opacity))), { raw: { width: lw, height: lh, channels: 1 } })
      .png()
      .toBuffer();
  const left = Math.round((w - lw) / 2), top = Math.round((h - lh) / 2);
  return sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([
      { input: await solid({ r: 40, g: 25, b: 15 }, 0.2), left: left + 3, top: top + 3 },
      { input: await solid({ r: 255, g: 255, b: 255 }, 0.42), left, top },
    ])
    .png()
    .toBuffer();
}

await mkdir(out, { recursive: true });
/** Floute la bande [y0, y1] (fractions de la hauteur) pour rendre la grille des dates inexploitable. */
async function blurBand(buf, w, h, [y0, y1]) {
  const top = Math.round(h * y0), height = Math.min(h, Math.round(h * y1)) - top;
  const band = await sharp(buf).extract({ left: 0, top, width: w, height }).blur(9).toBuffer();
  return sharp(buf).composite([{ input: band, left: 0, top }]).toBuffer();
}

for (const [file, name, band] of IMAGES) {
  const target = path.join(out, `${name}.webp`);
  const resized = await sharp(path.join(src, file)).rotate().resize({ width: WIDTH, withoutEnlargement: true }).toBuffer({ resolveWithObject: true });
  const { width, height } = resized.info;
  const blurred = await blurBand(await sharp(resized.data).png().toBuffer(), width, height, band);
  await sharp(blurred)
    .composite([{ input: await watermarkLayer(width, height) }])
    .withMetadata({ exif: { IFD0: { Copyright: "Closière Cornet (emeis) – reproduction interdite" } } })
    .webp({ quality: 72 })
    .toFile(target);
  console.log(`✓ ${name}.webp (${width}×${height}, filigrane)`);
}

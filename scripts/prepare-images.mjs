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
  ["janvier2027-LeParrain.jpeg", "01-janvier"],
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
for (const [file, name] of IMAGES) {
  const target = path.join(out, `${name}.webp`);
  const resized = await sharp(path.join(src, file)).rotate().resize({ width: WIDTH, withoutEnlargement: true }).toBuffer({ resolveWithObject: true });
  const { width, height } = resized.info;
  await sharp(resized.data)
    .composite([{ input: await watermarkLayer(width, height) }])
    .withMetadata({ exif: { IFD0: { Copyright: "Closière Cornet (emeis) – reproduction interdite" } } })
    .webp({ quality: 72 })
    .toFile(target);
  console.log(`✓ ${name}.webp (${width}×${height}, filigrane)`);
}

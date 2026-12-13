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
 * Filigrane : logo emeis répété en diagonale, en deux couches (ombre sombre + logo blanc)
 * pour rester visible sur les affiches claires comme sombres, avec la mention « APERÇU ».
 * Il est incrusté dans les pixels : impossible de le retirer côté navigateur.
 */
async function watermarkLayer(w, h) {
  const logoFile = path.join(out, "emeis-logo.png");
  const logoW = Math.round(w * 0.3);
  const base = sharp(logoFile).resize({ width: logoW });
  const alpha = await base.clone().ensureAlpha().extractChannel("alpha").raw().toBuffer({ resolveWithObject: true });
  const { width: lw, height: lh } = alpha.info;
  const solid = async (rgb, opacity) => {
    const a = Buffer.from(alpha.data.map((v) => Math.round(v * opacity)));
    return sharp({ create: { width: lw, height: lh, channels: 3, background: rgb } })
      .joinChannel(a, { raw: { width: lw, height: lh, channels: 1 } })
      .png()
      .toBuffer();
  };
  const shadow = await solid({ r: 40, g: 25, b: 15 }, 0.38);
  const light = await solid({ r: 255, g: 255, b: 255 }, 0.62);
  const label = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${lw}" height="${Math.round(lh * 0.32)}">
      <text x="50%" y="75%" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700"
        font-size="${Math.round(lh * 0.2)}" letter-spacing="3" fill="#fff" fill-opacity=".7"
        stroke="#281910" stroke-opacity=".45" stroke-width="1.5">APERÇU</text></svg>`,
  );
  const labelPng = await sharp(label).png().toBuffer();
  const labelH = Math.round(lh * 0.32);
  // Tuile : logo + mention, puis rotation.
  const tile = await sharp({ create: { width: lw + 4, height: lh + labelH + 4, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([
      { input: shadow, left: 3, top: 3 },
      { input: light, left: 0, top: 0 },
      { input: labelPng, left: 0, top: lh },
    ])
    .png()
    .toBuffer();
  const rotated = await sharp(tile).rotate(-24, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer({ resolveWithObject: true });
  const { width: tw, height: th } = rotated.info;
  // Grille en quinconce sur une toile plus grande, puis recadrage.
  const pad = Math.max(tw, th);
  const W = w + 2 * pad, H = h + 2 * pad;
  const stepX = Math.round(tw * 1.05), stepY = Math.round(th * 0.8);
  const items = [];
  for (let row = 0, y = 0; y < H - th; row++, y += stepY)
    for (let x = row % 2 ? Math.round(stepX / 2) : 0; x < W - tw; x += stepX) items.push({ input: rotated.data, left: x, top: y });
  const canvas = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(items)
    .png()
    .toBuffer();
  return sharp(canvas).extract({ left: pad, top: pad, width: w, height: h }).png().toBuffer();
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

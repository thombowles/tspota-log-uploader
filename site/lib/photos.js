// Smaller WebP copies of the home page photos, made when the site is built, so
// that adding a photo only takes the file itself and a line in carousel.json.
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join, parse } from "node:path";
import sharp from "sharp";

const SMALL = 800;
const LARGE = 1600;

const widths = (width) => (width > SMALL * 1.25 ? [SMALL, Math.min(width, LARGE)] : [width]);
const copyName = (file, width) => `${parse(file).name}-${width}.webp`;

export async function makePhotos(from, to) {
  mkdirSync(to, { recursive: true });
  await Promise.all(readdirSync(from).filter((file) => /\.(jpe?g|png)$/i.test(file)).map(async (file) => {
    const { width } = await sharp(join(from, file)).metadata();
    for (const size of widths(width)) {
      const target = join(to, copyName(file, size));
      if (!existsSync(target)) await sharp(join(from, file)).resize({ width: size }).webp({ quality: 76 }).toFile(target);
    }
  }));
}

// `photo` is an entry of carousel.json.
export function srcset(photo, folder) {
  return widths(photo.width).map((size) => `${folder}/${copyName(photo.file, size)} ${size}w`).join(", ");
}

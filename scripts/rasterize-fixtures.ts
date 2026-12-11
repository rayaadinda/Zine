import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const ROOT = process.cwd();
const PUBLIC_FIXTURES = path.join(ROOT, "public", "fixtures");
const SRC_FIXTURES = path.join(ROOT, "content", "fixtures-src");
const TEXTURES_DIR = path.join(ROOT, "public", "textures");

const FULL_WIDTH = 1110;
const FULL_HEIGHT = 1569;
const THUMB_WIDTH = 560;
const THUMB_HEIGHT = 792;

const THUMB_PAGES = new Set(["cover", "02", "04", "05"]);

async function ensureSourcesMoved(): Promise<string[]> {
  const slugs = (await fs.readdir(PUBLIC_FIXTURES, { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  if (slugs.length === 0) {
    const srcSlugs = (await fs.readdir(SRC_FIXTURES, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
    return srcSlugs;
  }

  for (const slug of slugs) {
    const pubDir = path.join(PUBLIC_FIXTURES, slug);
    const srcDir = path.join(SRC_FIXTURES, slug);
    await fs.mkdir(srcDir, { recursive: true });

    const files = await fs.readdir(pubDir);
    for (const file of files) {
      if (!file.endsWith(".svg")) continue;
      const from = path.join(pubDir, file);
      const to = path.join(srcDir, file);
      await fs.copyFile(from, to);
      await fs.unlink(from);
    }
  }

  return slugs;
}

async function generateStaticPaperGrainTile(): Promise<void> {
  await fs.mkdir(TEXTURES_DIR, { recursive: true });
  const size = 128;
  const channels = 3;
  const buf = Buffer.alloc(size * size * channels);

  // Deterministic LCG PRNG for reproducible seamless organic paper grain (values ~236..255)
  let seed = 424242;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * channels;
      // Triangular distribution centered gently near white for crisp multiply blend
      const n = (nextRand() + nextRand()) * 0.5;
      // Subtle horizontal laid-paper micro-variation
      const fiber = Math.sin((y / size) * Math.PI * 16) * 1.5;
      const base = Math.round(240 + n * 15 + fiber);
      const clamped = Math.max(226, Math.min(255, base));
      // Warm archival neutral tint
      buf[idx] = clamped;
      buf[idx + 1] = Math.max(224, clamped - 1);
      buf[idx + 2] = Math.max(220, clamped - 3);
    }
  }

  const outPath = path.join(TEXTURES_DIR, "paper-grain-tile.webp");
  await sharp(buf, { raw: { width: size, height: size, channels } })
    .webp({ quality: 82, effort: 6 })
    .toFile(outPath);

  const stat = await fs.stat(outPath);
  console.log(`Generated ${path.relative(ROOT, outPath)} (${stat.size} bytes)`);
}

async function rasterizeFixtures(): Promise<void> {
  const slugs = await ensureSourcesMoved();
  let totalFiles = 0;
  let totalBytes = 0;

  for (const slug of slugs) {
    const srcDir = path.join(SRC_FIXTURES, slug);
    const outDir = path.join(PUBLIC_FIXTURES, slug);
    await fs.mkdir(outDir, { recursive: true });

    const files = (await fs.readdir(srcDir)).filter((f) => f.endsWith(".svg")).sort();

    for (const file of files) {
      const stem = file.replace(/\.svg$/i, "");
      const svgBuffer = await fs.readFile(path.join(srcDir, file));

      const fullOut = path.join(outDir, `${stem}.webp`);
      await sharp(svgBuffer, { density: 150 })
        .resize(FULL_WIDTH, FULL_HEIGHT, { fit: "cover" })
        .webp({ quality: 84, effort: 5, smartSubsample: true })
        .toFile(fullOut);

      const fullStat = await fs.stat(fullOut);
      totalFiles += 1;
      totalBytes += fullStat.size;

      if (THUMB_PAGES.has(stem)) {
        const thumbOut = path.join(outDir, `${stem}-thumb.webp`);
        await sharp(svgBuffer, { density: 110 })
          .resize(THUMB_WIDTH, THUMB_HEIGHT, { fit: "cover" })
          .webp({ quality: 80, effort: 5, smartSubsample: true })
          .toFile(thumbOut);

        const thumbStat = await fs.stat(thumbOut);
        totalFiles += 1;
        totalBytes += thumbStat.size;
      }
    }
  }

  await generateStaticPaperGrainTile();
  console.log(
    `Rasterized ${totalFiles} WebP fixture files (${(totalBytes / 1024).toFixed(1)} KB total).`
  );
}

rasterizeFixtures().catch((err) => {
  console.error(err);
  process.exit(1);
});

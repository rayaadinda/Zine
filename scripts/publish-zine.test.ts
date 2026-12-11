import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildZineBundle,
  DERIVATIVE_SPECS,
  encodeWebpDerivatives,
  IMMUTABLE_CACHE_CONTROL,
  MANIFEST_CACHE_CONTROL,
  mergeCatalog,
  parseFrameFilename,
  publishZine,
  runWithConcurrency,
  splitSpreadBuffer,
  validateAspectRatio,
  validateZineMetadata,
} from "./publish-zine.ts";
import type {
  ZineCatalog,
  ZineCatalogEntry,
} from "../src/modules/zine-catalog/types.ts";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function createSolidPng(
  width: number,
  height: number,
  rgb: { r: number; g: number; b: number },
): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: rgb,
    },
  })
    .png()
    .toBuffer();
}

async function createTwoToneSpreadPng(
  width: number,
  height: number,
): Promise<Buffer> {
  const leftW = Math.floor(width / 2);
  const rightW = width - leftW;
  const leftBuf = await createSolidPng(leftW, height, { r: 220, g: 40, b: 40 });
  const rightBuf = await createSolidPng(rightW, height, {
    r: 40,
    g: 80,
    b: 220,
  });

  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 0, g: 0, b: 0 },
    },
  })
    .composite([
      { input: leftBuf, left: 0, top: 0 },
      { input: rightBuf, left: leftW, top: 0 },
    ])
    .png()
    .toBuffer();
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("validateAspectRatio", () => {
  it("accepts exact A5 1x and @2x single pages (1:sqrt(2))", () => {
    const res1x = validateAspectRatio(740, 1046);
    expect(res1x.valid).toBe(true);
    expect(res1x.kind).toBe("single");

    const res2x = validateAspectRatio(1480, 2092);
    expect(res2x.valid).toBe(true);
    expect(res2x.kind).toBe("single");
  });

  it("accepts exact A5 1x and @2x double spreads (sqrt(2):1)", () => {
    const res1x = validateAspectRatio(1480, 1046);
    expect(res1x.valid).toBe(true);
    expect(res1x.kind).toBe("spread");

    const res2x = validateAspectRatio(2960, 2092);
    expect(res2x.valid).toBe(true);
    expect(res2x.kind).toBe("spread");
  });

  it("accepts A4 single and spread resolutions", () => {
    expect(validateAspectRatio(2100, 2970)).toMatchObject({
      valid: true,
      kind: "single",
    });
    expect(validateAspectRatio(4200, 2970)).toMatchObject({
      valid: true,
      kind: "spread",
    });
  });

  it("accepts dimensions within ±2% tolerance and rejects beyond ±2%", () => {
    // 0.7071 * 1.015 ≈ 0.7177 -> within 2%
    expect(validateAspectRatio(718, 1000)).toMatchObject({
      valid: true,
      kind: "single",
    });
    // 0.7071 * 1.04 ≈ 0.735 -> outside 2%
    const tooWide = validateAspectRatio(740, 1000);
    expect(tooWide.valid).toBe(false);
    expect(tooWide.kind).toBeNull();
    expect(tooWide.reason).toContain("ISO 216");

    expect(validateAspectRatio(1000, 1000).valid).toBe(false);
    expect(validateAspectRatio(1920, 1080).valid).toBe(false);
  });

  it("rejects zero, negative, or non-finite dimensions", () => {
    expect(validateAspectRatio(0, 1046).valid).toBe(false);
    expect(validateAspectRatio(-740, 1046).valid).toBe(false);
    expect(validateAspectRatio(Number.NaN, 1046).valid).toBe(false);
  });
});

describe("parseFrameFilename", () => {
  it("parses cover, inside-front, back, and numbered interior pages", () => {
    expect(parseFrameFilename("cover.png")).toEqual({
      kind: "cover",
      id: "cover",
      filename: "cover.png",
    });
    expect(parseFrameFilename("inside-front.PNG")).toEqual({
      kind: "inside-front",
      id: "inside-front",
      filename: "inside-front.PNG",
    });
    expect(parseFrameFilename("back.png")).toEqual({
      kind: "back",
      id: "back",
      filename: "back.png",
    });
    expect(parseFrameFilename("back-cover.webp")).toEqual({
      kind: "back",
      id: "back",
      filename: "back-cover.webp",
    });
    expect(parseFrameFilename("01.png")).toEqual({
      kind: "page",
      pageNumber: 1,
      id: "01",
      filename: "01.png",
    });
    expect(parseFrameFilename("12.png")).toEqual({
      kind: "page",
      pageNumber: 12,
      id: "12",
      filename: "12.png",
    });
  });

  it("accepts canonical even-odd facing spreads", () => {
    expect(parseFrameFilename("02-03-spread.png")).toEqual({
      kind: "spread",
      leftPageNumber: 2,
      rightPageNumber: 3,
      leftId: "02",
      rightId: "03",
      filename: "02-03-spread.png",
    });
    expect(parseFrameFilename("04-05-spread.png")).toEqual({
      kind: "spread",
      leftPageNumber: 4,
      rightPageNumber: 5,
      leftId: "04",
      rightId: "05",
      filename: "04-05-spread.png",
    });
  });

  it("rejects invalid odd-even spreads like 03-04-spread and 01-02-spread", () => {
    expect(() => parseFrameFilename("03-04-spread.png")).toThrow(
      /opposite sides of the same physical leaf/i,
    );
    expect(() => parseFrameFilename("01-02-spread.png")).toThrow(
      /opposite sides of the same physical leaf/i,
    );
    expect(() => parseFrameFilename("05-06-spread.png")).toThrow(
      /spread parity/i,
    );
  });

  it("rejects non-consecutive spreads, page 00, unknown names, and unsupported extensions", () => {
    expect(() => parseFrameFilename("02-05-spread.png")).toThrow(/consecutive/i);
    expect(() => parseFrameFilename("00.png")).toThrow(/start at 01/i);
    expect(() => parseFrameFilename("random-photo.png")).toThrow(
      /Unrecognized zine frame filename/i,
    );
    expect(() => parseFrameFilename("cover.txt")).toThrow(
      /Unsupported file extension/i,
    );
  });
});

describe("splitSpreadBuffer", () => {
  it("splits an ISO 216 spread cleanly at x = Math.floor(width / 2)", async () => {
    const spreadBuf = await createTwoToneSpreadPng(1480, 1046);
    const result = await splitSpreadBuffer(spreadBuf);

    expect(result.splitX).toBe(740);
    expect(result.leftWidth).toBe(740);
    expect(result.rightWidth).toBe(740);
    expect(result.height).toBe(1046);

    const leftMeta = await sharp(result.left).metadata();
    const rightMeta = await sharp(result.right).metadata();
    expect(leftMeta.width).toBe(740);
    expect(leftMeta.height).toBe(1046);
    expect(rightMeta.width).toBe(740);
    expect(rightMeta.height).toBe(1046);

    // Verify left is red and right is blue
    const leftStats = await sharp(result.left).stats();
    const rightStats = await sharp(result.right).stats();
    expect(leftStats.channels[0].mean).toBeGreaterThan(200);
    expect(leftStats.channels[2].mean).toBeLessThan(60);
    expect(rightStats.channels[2].mean).toBeGreaterThan(200);
    expect(rightStats.channels[0].mean).toBeLessThan(60);
  });

  it("handles odd spread widths via Math.floor(width / 2)", async () => {
    const spreadBuf = await createTwoToneSpreadPng(1481, 1046);
    const result = await splitSpreadBuffer(spreadBuf);
    expect(result.splitX).toBe(740);
    expect(result.leftWidth).toBe(740);
    expect(result.rightWidth).toBe(741);
  });

  it("rejects single-page portrait buffers", async () => {
    const singleBuf = await createSolidPng(740, 1046, { r: 20, g: 20, b: 20 });
    await expect(splitSpreadBuffer(singleBuf)).rejects.toThrow(
      /double-spread aspect ratio/i,
    );
  });
});

describe("encodeWebpDerivatives", () => {
  it("generates full, mobile, cover-thumb, peek-thumb WebPs and 16x23 blurDataURL", async () => {
    const input = await createSolidPng(740, 1046, { r: 180, g: 170, b: 155 });
    const out = await encodeWebpDerivatives(input, {
      includeCoverThumb: true,
      includePeekThumb: true,
    });

    const fullMeta = await sharp(out.full).metadata();
    expect(fullMeta.format).toBe("webp");
    expect(fullMeta.width).toBe(DERIVATIVE_SPECS.full.width);
    expect(fullMeta.height).toBe(DERIVATIVE_SPECS.full.height);

    const mobileMeta = await sharp(out.mobile).metadata();
    expect(mobileMeta.format).toBe("webp");
    expect(mobileMeta.width).toBe(DERIVATIVE_SPECS.mobile.width);
    expect(mobileMeta.height).toBe(DERIVATIVE_SPECS.mobile.height);

    const coverMeta = await sharp(out.coverThumb!).metadata();
    expect(coverMeta.format).toBe("webp");
    expect(coverMeta.width).toBe(DERIVATIVE_SPECS.coverThumb.width);
    expect(coverMeta.height).toBe(DERIVATIVE_SPECS.coverThumb.height);

    const peekMeta = await sharp(out.peekThumb!).metadata();
    expect(peekMeta.format).toBe("webp");
    expect(peekMeta.width).toBe(DERIVATIVE_SPECS.peekThumb.width);
    expect(peekMeta.height).toBe(DERIVATIVE_SPECS.peekThumb.height);

    expect(out.blurDataURL.startsWith("data:image/webp;base64,")).toBe(true);
    const blurBuf = Buffer.from(
      out.blurDataURL.replace("data:image/webp;base64,", ""),
      "base64",
    );
    const blurMeta = await sharp(blurBuf).metadata();
    expect(blurMeta.format).toBe("webp");
    expect(blurMeta.width).toBe(16);
    expect(blurMeta.height).toBe(23);
  });
});

describe("validateZineMetadata & mergeCatalog & runWithConcurrency", () => {
  it("validates metadata with A5 default and rejects invalid formats or presets", () => {
    const meta = validateZineMetadata(
      { title: "Quiet Studies", issueNumber: 2 },
      "quiet-studies",
    );
    expect(meta.slug).toBe("quiet-studies");
    expect(meta.format).toBe("A5");
    expect(meta.revision).toBe(1);
    expect(meta.paperStock.shaderPreset).toBe("matte-cotton");

    expect(() =>
      validateZineMetadata({ title: "Bad", format: "Letter" }, "bad"),
    ).toThrow(/Expected "A5" or "A4"/i);

    expect(() =>
      validateZineMetadata(
        { title: "Bad", paperStock: { shaderPreset: "glossy" } },
        "bad",
      ),
    ).toThrow(/Invalid paperStock\.shaderPreset/i);
  });

  it("merges catalog entries idempotently and sorts by issueNumber descending", () => {
    const makeEntry = (
      slug: string,
      issueNumber: number,
      title: string,
    ): ZineCatalogEntry => ({
      slug,
      issueNumber,
      title,
      description: title,
      format: "A5",
      publishedAt: "2026-05-01",
      pageCount: 8,
      coverThumb: `/zines/${slug}/v1/cover-thumb.webp`,
      previewSpreadThumbs: [
        `/zines/${slug}/v1/01-peek.webp`,
        `/zines/${slug}/v1/02-peek.webp`,
      ],
      paperStock: {
        shaderPreset: "matte-cotton",
        tint: "#F6F4EE",
        stageBg: "#0C0C0B",
      },
    });

    const existing: ZineCatalog = {
      version: 1,
      updatedAt: "2026-04-01T00:00:00.000Z",
      issues: [
        makeEntry("issue-one", 1, "Issue One"),
        makeEntry("issue-two", 2, "Issue Two Old"),
      ],
    };

    const merged = mergeCatalog(
      existing,
      makeEntry("issue-two", 2, "Issue Two Updated"),
      "2026-06-01T00:00:00.000Z",
    );
    expect(merged.issues).toHaveLength(2);
    expect(merged.issues[0].title).toBe("Issue Two Updated");
    expect(merged.issues[1].slug).toBe("issue-one");
    expect(merged.updatedAt).toBe("2026-06-01T00:00:00.000Z");
  });

  it("bounds active workers in runWithConcurrency", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const items = Array.from({ length: 16 }, (_, i) => i);

    await runWithConcurrency(items, 4, async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
    });

    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(maxInFlight).toBeGreaterThan(1);
  });
});

describe("buildZineBundle & publishZine --dry-run", () => {
  it("builds manifest, splits 02-03-spread, sets cache-control headers, and writes dist-zine on dry-run", async () => {
    const srcDir = await makeTempDir("zine-src-");
    const outDir = await makeTempDir("zine-out-");

    await fs.writeFile(
      path.join(srcDir, "zine.json"),
      JSON.stringify({
        slug: "test-issue",
        issueNumber: 3,
        title: "Test Issue",
        subtitle: "A4 dry-run check",
        description: "Verifying spread split and WebP ladder.",
        format: "A4",
        publishedAt: "2026-07-01",
        revision: 2,
        paperStock: {
          shaderPreset: "archival-white",
          tint: "#FAF9F6",
          stageBg: "#0C0C0B",
        },
      }),
    );

    const single = await createSolidPng(370, 523, { r: 240, g: 238, b: 232 });
    const spread = await createTwoToneSpreadPng(740, 523);

    await Promise.all([
      fs.writeFile(path.join(srcDir, "cover.png"), single),
      fs.writeFile(path.join(srcDir, "01.png"), single),
      fs.writeFile(path.join(srcDir, "02-03-spread.png"), spread),
    ]);

    const bundle = await buildZineBundle(srcDir, {
      publicBaseUrl: "https://cdn.example.com",
    });

    expect(bundle.manifest.slug).toBe("test-issue");
    expect(bundle.manifest.format).toBe("A4");
    expect(bundle.manifest.revision).toBe(2);
    expect(bundle.manifest.pages).toHaveLength(3);
    expect(
      bundle.manifest.pages.map((p) => [p.id, p.layout, p.fullBleed]),
    ).toEqual([
      ["01", "single", false],
      ["02", "spread-left", true],
      ["03", "spread-right", true],
    ]);
    expect(bundle.manifest.cover.asset?.full).toBe(
      "https://cdn.example.com/zines/test-issue/v2/cover-full.webp",
    );
    expect(bundle.catalogEntry.pageCount).toBe(3);
    expect(bundle.catalogEntry.coverThumb).toBe(
      "https://cdn.example.com/zines/test-issue/v2/cover-thumb.webp",
    );
    expect(bundle.catalogEntry.previewSpreadThumbs).toEqual([
      "https://cdn.example.com/zines/test-issue/v2/01-peek.webp",
      "https://cdn.example.com/zines/test-issue/v2/02-peek.webp",
    ]);

    const assetFiles = bundle.files.filter((f) => f.phase === "asset");
    const manifestFiles = bundle.files.filter((f) => f.phase === "manifest");
    expect(assetFiles.length).toBeGreaterThan(0);
    expect(
      assetFiles.every((f) => f.cacheControl === IMMUTABLE_CACHE_CONTROL),
    ).toBe(true);
    expect(manifestFiles).toHaveLength(1);
    expect(manifestFiles[0].cacheControl).toBe(MANIFEST_CACHE_CONTROL);

    // Dry-run write verification on a compact single-page zine
    const drySrcDir = await makeTempDir("zine-dry-src-");
    await fs.writeFile(
      path.join(drySrcDir, "zine.json"),
      JSON.stringify({ slug: "dry-check", title: "Dry Check", issueNumber: 1 }),
    );
    await Promise.all([
      fs.writeFile(path.join(drySrcDir, "cover.png"), single),
      fs.writeFile(path.join(drySrcDir, "01.png"), single),
    ]);

    const dryResult = await publishZine(drySrcDir, {
      dryRun: true,
      outDir,
      publicBaseUrl: "https://cdn.example.com",
    });
    expect(dryResult.catalog.issues).toHaveLength(1);
    await expect(
      fs.access(path.join(outDir, "catalog.json")),
    ).resolves.toBeUndefined();
    await expect(
      fs.access(path.join(outDir, "zines/dry-check/manifest.json")),
    ).resolves.toBeUndefined();
    await expect(
      fs.access(path.join(outDir, "zines/dry-check/v1/cover-thumb.webp")),
    ).resolves.toBeUndefined();
    await expect(
      fs.access(path.join(outDir, "zines/dry-check/v1/01-full.webp")),
    ).resolves.toBeUndefined();
  }, 30_000);

  it("rejects invalid spread parity and duplicate pages during bundle build", async () => {
    const srcDir = await makeTempDir("zine-invalid-");
    await fs.writeFile(
      path.join(srcDir, "zine.json"),
      JSON.stringify({ title: "Broken Parity" }),
    );
    const single = await createSolidPng(370, 523, { r: 200, g: 200, b: 200 });
    const spread = await createTwoToneSpreadPng(740, 523);

    await fs.writeFile(path.join(srcDir, "cover.png"), single);
    await fs.writeFile(path.join(srcDir, "01.png"), single);
    await fs.writeFile(path.join(srcDir, "02.png"), single);
    await fs.writeFile(path.join(srcDir, "03-04-spread.png"), spread);

    await expect(buildZineBundle(srcDir)).rejects.toThrow(
      /opposite sides of the same physical leaf/i,
    );
  });

  it("rejects duplicate page numbers across single and spread files", async () => {
    const srcDir = await makeTempDir("zine-dup-");
    await fs.writeFile(
      path.join(srcDir, "zine.json"),
      JSON.stringify({ title: "Duplicate Page" }),
    );
    const single = await createSolidPng(370, 523, { r: 200, g: 200, b: 200 });
    const spread = await createTwoToneSpreadPng(740, 523);

    await fs.writeFile(path.join(srcDir, "cover.png"), single);
    await fs.writeFile(path.join(srcDir, "01.png"), single);
    await fs.writeFile(path.join(srcDir, "02.png"), single);
    await fs.writeFile(path.join(srcDir, "02-03-spread.png"), spread);

    await expect(buildZineBundle(srcDir)).rejects.toThrow(/Duplicate page 02/i);
  });
});

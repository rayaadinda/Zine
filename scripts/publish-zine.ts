import { promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import sharp from "sharp";
import type {
  PaperShaderPreset,
  PaperStockConfig,
  ZineCatalog,
  ZineCatalogEntry,
  ZineFormat,
  ZineManifest,
  ZinePage,
  ZinePageAsset,
} from "../src/modules/zine-catalog/types.ts";

export const ISO_SINGLE_RATIO = Math.SQRT1_2; // 1 / sqrt(2) ≈ 0.70710678
export const ISO_SPREAD_RATIO = Math.SQRT2; // sqrt(2) ≈ 1.41421356
export const ASPECT_TOLERANCE = 0.02; // ±2%

export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";
export const MANIFEST_CACHE_CONTROL =
  "public, max-age=60, s-maxage=300, stale-while-revalidate=86400";
export const UPLOAD_CONCURRENCY = 8;

export const DERIVATIVE_SPECS = {
  full: { width: 1480, height: 2092, quality: 84 },
  mobile: { width: 740, height: 1046, quality: 82 },
  coverThumb: { width: 560, height: 792, quality: 80 },
  peekThumb: { width: 420, height: 594, quality: 76 },
  blur: { width: 16, height: 23, quality: 50 },
} as const;

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const VALID_PRESETS = new Set<PaperShaderPreset>([
  "matte-cotton",
  "archival-white",
  "warm-newsprint",
  "uncoated-cream",
]);

export interface AspectRatioValidation {
  valid: boolean;
  kind: "single" | "spread" | null;
  ratio: number;
  expectedRatio?: number;
  deviation?: number;
  reason?: string;
}

export type ParsedFrameFilename =
  | { kind: "cover"; id: "cover"; filename: string }
  | { kind: "inside-front"; id: "inside-front"; filename: string }
  | { kind: "back"; id: "back"; filename: string }
  | { kind: "page"; pageNumber: number; id: string; filename: string }
  | {
      kind: "spread";
      leftPageNumber: number;
      rightPageNumber: number;
      leftId: string;
      rightId: string;
      filename: string;
    };

export interface SplitSpreadResult {
  left: Buffer;
  right: Buffer;
  splitX: number;
  leftWidth: number;
  rightWidth: number;
  height: number;
}

export interface EncodedDerivatives {
  full: Buffer;
  mobile: Buffer;
  coverThumb?: Buffer;
  peekThumb?: Buffer;
  blurDataURL: string;
}

export interface ZineMetadataInput {
  slug: string;
  issueNumber: number;
  title: string;
  subtitle?: string;
  description: string;
  format: ZineFormat;
  publishedAt: string;
  revision: number;
  paperStock: PaperStockConfig;
  accentColor?: string;
  colophon?: string;
  pageAlts?: Record<string, string>;
  pageCaptions?: Record<string, string>;
}

export interface BundleFile {
  key: string;
  body: Buffer;
  contentType: string;
  cacheControl: string;
  phase: "asset" | "manifest";
}

export interface ZineBuildBundle {
  manifest: ZineManifest;
  catalogEntry: ZineCatalogEntry;
  files: BundleFile[];
}

export interface PublishOptions {
  dryRun?: boolean;
  outDir?: string;
  publicBaseUrl?: string;
  revisionOverride?: number;
}

export function formatPageId(pageNumber: number): string {
  return String(pageNumber).padStart(2, "0");
}

/**
 * Validates that an exported Figma frame matches ISO 216 proportions:
 * - Single page: 1 : sqrt(2) (0.7071) ±2%
 * - Double spread: sqrt(2) : 1 (1.4142) ±2%
 */
export function validateAspectRatio(
  width: number,
  height: number,
): AspectRatioValidation {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return {
      valid: false,
      kind: null,
      ratio: Number.NaN,
      reason: `Dimensions must be positive finite numbers (received ${width}x${height}).`,
    };
  }

  const ratio = width / height;
  const singleDeviation =
    Math.abs(ratio - ISO_SINGLE_RATIO) / ISO_SINGLE_RATIO;
  if (singleDeviation <= ASPECT_TOLERANCE) {
    return {
      valid: true,
      kind: "single",
      ratio,
      expectedRatio: ISO_SINGLE_RATIO,
      deviation: singleDeviation,
    };
  }

  const spreadDeviation =
    Math.abs(ratio - ISO_SPREAD_RATIO) / ISO_SPREAD_RATIO;
  if (spreadDeviation <= ASPECT_TOLERANCE) {
    return {
      valid: true,
      kind: "spread",
      ratio,
      expectedRatio: ISO_SPREAD_RATIO,
      deviation: spreadDeviation,
    };
  }

  return {
    valid: false,
    kind: null,
    ratio,
    reason:
      `Aspect ratio ${ratio.toFixed(4)} (${width}x${height}) does not match ISO 216 ` +
      `single page 1:√2 (${ISO_SINGLE_RATIO.toFixed(4)} ±2%) or double spread √2:1 (${ISO_SPREAD_RATIO.toFixed(4)} ±2%).`,
  };
}

/**
 * Parses a Figma-exported zine frame filename and enforces canonical bookbinding
 * spread parity: facing spreads MUST start on an even page (e.g. `02-03-spread`,
 * `04-05-spread`). Odd-even pairs (e.g. `03-04-spread`) sit on opposite sides of
 * a single physical leaf and are rejected.
 */
export function parseFrameFilename(filename: string): ParsedFrameFilename {
  const base = path.basename(filename);
  const ext = path.extname(base).toLowerCase();

  if (ext && !IMAGE_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported file extension "${ext}" for frame "${filename}". Expected .png, .jpg, .jpeg, or .webp.`,
    );
  }

  const stem = (ext ? base.slice(0, -ext.length) : base).trim().toLowerCase();

  if (stem === "cover") {
    return { kind: "cover", id: "cover", filename: base };
  }
  if (stem === "inside-front") {
    return { kind: "inside-front", id: "inside-front", filename: base };
  }
  if (stem === "back" || stem === "back-cover") {
    return { kind: "back", id: "back", filename: base };
  }

  const spreadMatch = /^(\d+)-(\d+)-spread$/.exec(stem);
  if (spreadMatch) {
    const leftPageNumber = Number.parseInt(spreadMatch[1], 10);
    const rightPageNumber = Number.parseInt(spreadMatch[2], 10);

    if (leftPageNumber < 1 || rightPageNumber < 1) {
      throw new Error(
        `Invalid spread "${base}": page numbers must be >= 1.`,
      );
    }

    if (rightPageNumber !== leftPageNumber + 1) {
      throw new Error(
        `Invalid spread "${base}": spread pages must be consecutive (expected ${formatPageId(leftPageNumber)}-${formatPageId(leftPageNumber + 1)}-spread).`,
      );
    }

    if (leftPageNumber % 2 !== 0) {
      throw new Error(
        `Invalid spread parity in "${base}": pages ${formatPageId(leftPageNumber)} and ${formatPageId(rightPageNumber)} sit on opposite sides of the same physical leaf and cannot form a facing spread. Use an even-odd pair such as 02-03-spread or 04-05-spread.`,
      );
    }

    return {
      kind: "spread",
      leftPageNumber,
      rightPageNumber,
      leftId: formatPageId(leftPageNumber),
      rightId: formatPageId(rightPageNumber),
      filename: base,
    };
  }

  const pageMatch = /^(\d+)$/.exec(stem);
  if (pageMatch) {
    const pageNumber = Number.parseInt(pageMatch[1], 10);
    if (pageNumber < 1) {
      throw new Error(
        `Invalid page filename "${base}": interior page numbers must start at 01.`,
      );
    }
    return {
      kind: "page",
      pageNumber,
      id: formatPageId(pageNumber),
      filename: base,
    };
  }

  throw new Error(
    `Unrecognized zine frame filename "${base}". Use cover, inside-front, back, numbered pages (01, 02, ...), or facing spreads (02-03-spread, 04-05-spread).`,
  );
}

/**
 * Splits a double-page ISO 216 spread cleanly at `x = Math.floor(width / 2)`.
 */
export async function splitSpreadBuffer(
  buffer: Buffer,
): Promise<SplitSpreadResult> {
  const meta = await sharp(buffer).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;

  const check = validateAspectRatio(width, height);
  if (!check.valid || check.kind !== "spread") {
    throw new Error(
      `Cannot split spread: expected ISO 216 double-spread aspect ratio (√2:1 ±2%), got ${width}x${height}.`,
    );
  }

  const splitX = Math.floor(width / 2);
  const leftWidth = splitX;
  const rightWidth = width - splitX;

  const [left, right] = await Promise.all([
    sharp(buffer)
      .extract({ left: 0, top: 0, width: leftWidth, height })
      .png()
      .toBuffer(),
    sharp(buffer)
      .extract({ left: splitX, top: 0, width: rightWidth, height })
      .png()
      .toBuffer(),
  ]);

  return { left, right, splitX, leftWidth, rightWidth, height };
}

/**
 * Generates deterministic sRGB WebP derivatives (`effort: 6`, `smartSubsample: true`)
 * plus a `16x23` inline base64 WebP `blurDataURL`.
 */
export async function encodeWebpDerivatives(
  inputBuffer: Buffer,
  options: { includeCoverThumb?: boolean; includePeekThumb?: boolean } = {},
): Promise<EncodedDerivatives> {
  const base = sharp(inputBuffer).rotate().toColorspace("srgb");

  const fullPromise = base
    .clone()
    .resize(DERIVATIVE_SPECS.full.width, DERIVATIVE_SPECS.full.height, {
      fit: "cover",
    })
    .webp({
      quality: DERIVATIVE_SPECS.full.quality,
      effort: 6,
      smartSubsample: true,
    })
    .toBuffer();

  const mobilePromise = base
    .clone()
    .resize(DERIVATIVE_SPECS.mobile.width, DERIVATIVE_SPECS.mobile.height, {
      fit: "cover",
    })
    .webp({
      quality: DERIVATIVE_SPECS.mobile.quality,
      effort: 6,
      smartSubsample: true,
    })
    .toBuffer();

  const blurPromise = base
    .clone()
    .resize(DERIVATIVE_SPECS.blur.width, DERIVATIVE_SPECS.blur.height, {
      fit: "cover",
    })
    .webp({
      quality: DERIVATIVE_SPECS.blur.quality,
      effort: 6,
      smartSubsample: true,
    })
    .toBuffer();

  const coverThumbPromise = options.includeCoverThumb
    ? base
        .clone()
        .resize(
          DERIVATIVE_SPECS.coverThumb.width,
          DERIVATIVE_SPECS.coverThumb.height,
          { fit: "cover" },
        )
        .webp({
          quality: DERIVATIVE_SPECS.coverThumb.quality,
          effort: 6,
          smartSubsample: true,
        })
        .toBuffer()
    : Promise.resolve(undefined);

  const peekThumbPromise = options.includePeekThumb
    ? base
        .clone()
        .resize(
          DERIVATIVE_SPECS.peekThumb.width,
          DERIVATIVE_SPECS.peekThumb.height,
          { fit: "cover" },
        )
        .webp({
          quality: DERIVATIVE_SPECS.peekThumb.quality,
          effort: 6,
          smartSubsample: true,
        })
        .toBuffer()
    : Promise.resolve(undefined);

  const [full, mobile, blurBuf, coverThumb, peekThumb] = await Promise.all([
    fullPromise,
    mobilePromise,
    blurPromise,
    coverThumbPromise,
    peekThumbPromise,
  ]);

  return {
    full,
    mobile,
    coverThumb,
    peekThumb,
    blurDataURL: `data:image/webp;base64,${blurBuf.toString("base64")}`,
  };
}

export function validateZineMetadata(
  raw: unknown,
  fallbackSlug: string,
): ZineMetadataInput {
  if (!raw || typeof raw !== "object") {
    throw new Error("zine.json must be a JSON object.");
  }
  const obj = raw as Record<string, unknown>;

  const slug =
    typeof obj.slug === "string" && obj.slug.trim()
      ? obj.slug.trim().toLowerCase()
      : fallbackSlug.trim().toLowerCase();

  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug)) {
    throw new Error(
      `Invalid zine slug "${slug}". Use lowercase letters, numbers, and hyphens.`,
    );
  }

  const title = typeof obj.title === "string" ? obj.title.trim() : "";
  if (!title) {
    throw new Error('zine.json requires a non-empty "title" string.');
  }

  const issueNumber =
    typeof obj.issueNumber === "number" &&
    Number.isInteger(obj.issueNumber) &&
    obj.issueNumber >= 1
      ? obj.issueNumber
      : 1;

  const format: ZineFormat =
    obj.format === undefined ? "A5" : (obj.format as ZineFormat);
  if (format !== "A5" && format !== "A4") {
    throw new Error(
      `Invalid format "${String(obj.format)}" in zine.json. Expected "A5" or "A4".`,
    );
  }

  const description =
    typeof obj.description === "string" && obj.description.trim()
      ? obj.description.trim()
      : typeof obj.subtitle === "string" && obj.subtitle.trim()
        ? obj.subtitle.trim()
        : `${title} — Issue ${String(issueNumber).padStart(2, "0")}`;

  const publishedAt =
    typeof obj.publishedAt === "string" && obj.publishedAt.trim()
      ? obj.publishedAt.trim()
      : new Date().toISOString().slice(0, 10);

  const rawRev = obj.revision ?? obj.rev ?? 1;
  if (
    typeof rawRev !== "number" ||
    !Number.isInteger(rawRev) ||
    rawRev < 1
  ) {
    throw new Error(
      `Invalid revision "${String(rawRev)}" in zine.json. Expected a positive integer.`,
    );
  }

  const rawPaper =
    obj.paperStock && typeof obj.paperStock === "object"
      ? (obj.paperStock as Record<string, unknown>)
      : {};

  const shaderPreset = (
    typeof rawPaper.shaderPreset === "string"
      ? rawPaper.shaderPreset
      : "matte-cotton"
  ) as PaperShaderPreset;

  if (!VALID_PRESETS.has(shaderPreset)) {
    throw new Error(
      `Invalid paperStock.shaderPreset "${String(shaderPreset)}". Expected one of: ${[...VALID_PRESETS].join(", ")}.`,
    );
  }

  const paperStock: PaperStockConfig = {
    shaderPreset,
    tint:
      typeof rawPaper.tint === "string" && rawPaper.tint.trim()
        ? rawPaper.tint.trim()
        : "#F6F4EE",
    stageBg:
      typeof rawPaper.stageBg === "string" && rawPaper.stageBg.trim()
        ? rawPaper.stageBg.trim()
        : "#0C0C0B",
    ...(typeof rawPaper.grainOpacity === "number"
      ? { grainOpacity: rawPaper.grainOpacity }
      : {}),
  };

  return {
    slug,
    issueNumber,
    title,
    subtitle:
      typeof obj.subtitle === "string" && obj.subtitle.trim()
        ? obj.subtitle.trim()
        : undefined,
    description,
    format,
    publishedAt,
    revision: rawRev,
    paperStock,
    accentColor:
      typeof obj.accentColor === "string" && obj.accentColor.trim()
        ? obj.accentColor.trim()
        : undefined,
    colophon:
      typeof obj.colophon === "string" && obj.colophon.trim()
        ? obj.colophon.trim()
        : undefined,
    pageAlts:
      obj.pageAlts && typeof obj.pageAlts === "object"
        ? (obj.pageAlts as Record<string, string>)
        : undefined,
    pageCaptions:
      obj.pageCaptions && typeof obj.pageCaptions === "object"
        ? (obj.pageCaptions as Record<string, string>)
        : undefined,
  };
}

export function mergeCatalog(
  existing: ZineCatalog | null,
  entry: ZineCatalogEntry,
  nowIso: string = new Date().toISOString(),
): ZineCatalog {
  const previousIssues = existing?.issues ?? [];
  const filtered = previousIssues.filter((item) => item.slug !== entry.slug);
  const merged = [...filtered, entry].sort((a, b) => {
    if (b.issueNumber !== a.issueNumber) return b.issueNumber - a.issueNumber;
    return b.publishedAt.localeCompare(a.publishedAt);
  });

  return {
    version: existing?.version ?? 1,
    updatedAt: nowIso,
    issues: merged,
  };
}

function buildPublicUrl(publicBaseUrl: string | undefined, key: string): string {
  if (!publicBaseUrl) return `/${key}`;
  return `${publicBaseUrl.replace(/\/+$/, "")}/${key}`;
}

/**
 * Validates and builds the complete WebP + manifest + catalog entry bundle
 * from a local creator directory (`content/<slug>/`).
 */
export async function buildZineBundle(
  sourceDir: string,
  options: { publicBaseUrl?: string; revisionOverride?: number } = {},
): Promise<ZineBuildBundle> {
  const absDir = path.resolve(sourceDir);
  const metaPath = path.join(absDir, "zine.json");

  let rawMeta: unknown;
  try {
    const metaText = await fs.readFile(metaPath, "utf8");
    rawMeta = JSON.parse(metaText);
  } catch (err) {
    throw new Error(
      `Could not read zine metadata at "${metaPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const meta = validateZineMetadata(rawMeta, path.basename(absDir));
  const revision = options.revisionOverride ?? meta.revision;
  const assetPrefix = `zines/${meta.slug}/v${revision}`;

  const entries = await fs.readdir(absDir, { withFileTypes: true });
  const imageFiles = entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => IMAGE_EXTENSIONS.has(path.extname(name).toLowerCase()))
    .sort();

  if (imageFiles.length === 0) {
    throw new Error(`No image frames found in "${absDir}".`);
  }

  let coverBuf: Buffer | null = null;
  let insideFrontBuf: Buffer | null = null;
  let backBuf: Buffer | null = null;

  interface StagedInteriorPage {
    pageNumber: number;
    id: string;
    layout: "single" | "spread-left" | "spread-right";
    fullBleed: boolean;
    buffer: Buffer;
  }

  const interiorPages = new Map<number, StagedInteriorPage>();

  for (const filename of imageFiles) {
    const parsed = parseFrameFilename(filename);
    const fullPath = path.join(absDir, filename);
    const buf = await fs.readFile(fullPath);
    const imgMeta = await sharp(buf).metadata();
    const width = imgMeta.width ?? 0;
    const height = imgMeta.height ?? 0;

    const aspect = validateAspectRatio(width, height);
    if (!aspect.valid) {
      throw new Error(`Frame "${filename}": ${aspect.reason}`);
    }

    if (parsed.kind === "spread") {
      if (aspect.kind !== "spread") {
        throw new Error(
          `Frame "${filename}" is named as a double spread, but its dimensions (${width}x${height}) match a single page instead of √2:1.`,
        );
      }

      if (interiorPages.has(parsed.leftPageNumber)) {
        throw new Error(
          `Duplicate page ${parsed.leftId} encountered while processing "${filename}".`,
        );
      }
      if (interiorPages.has(parsed.rightPageNumber)) {
        throw new Error(
          `Duplicate page ${parsed.rightId} encountered while processing "${filename}".`,
        );
      }

      const split = await splitSpreadBuffer(buf);
      interiorPages.set(parsed.leftPageNumber, {
        pageNumber: parsed.leftPageNumber,
        id: parsed.leftId,
        layout: "spread-left",
        fullBleed: true,
        buffer: split.left,
      });
      interiorPages.set(parsed.rightPageNumber, {
        pageNumber: parsed.rightPageNumber,
        id: parsed.rightId,
        layout: "spread-right",
        fullBleed: true,
        buffer: split.right,
      });
      continue;
    }

    if (aspect.kind !== "single") {
      throw new Error(
        `Frame "${filename}" is a single-page frame, but its dimensions (${width}x${height}) match a double spread. Name cross-gutter spreads as NN-MM-spread.png (e.g. 02-03-spread.png).`,
      );
    }

    if (parsed.kind === "cover") {
      coverBuf = buf;
    } else if (parsed.kind === "inside-front") {
      insideFrontBuf = buf;
    } else if (parsed.kind === "back") {
      backBuf = buf;
    } else {
      if (interiorPages.has(parsed.pageNumber)) {
        throw new Error(
          `Duplicate page ${parsed.id} encountered while processing "${filename}".`,
        );
      }
      interiorPages.set(parsed.pageNumber, {
        pageNumber: parsed.pageNumber,
        id: parsed.id,
        layout: "single",
        fullBleed: false,
        buffer: buf,
      });
    }
  }

  if (!coverBuf) {
    throw new Error(
      `Missing required cover frame ("cover.png") in "${absDir}".`,
    );
  }

  const sortedPageNumbers = [...interiorPages.keys()].sort((a, b) => a - b);
  if (sortedPageNumbers.length === 0) {
    throw new Error(
      `No interior pages found in "${absDir}". Export at least "01.png".`,
    );
  }

  // Verify contiguous 1..N pagination so bookbinding spreads stay aligned
  for (let i = 0; i < sortedPageNumbers.length; i++) {
    const expected = i + 1;
    if (sortedPageNumbers[i] !== expected) {
      throw new Error(
        `Non-contiguous interior pagination: expected page ${formatPageId(expected)}, found ${formatPageId(sortedPageNumbers[i])}.`,
      );
    }
  }

  const files: BundleFile[] = [];
  const addWebpFile = (key: string, body: Buffer) => {
    files.push({
      key,
      body,
      contentType: "image/webp",
      cacheControl: IMMUTABLE_CACHE_CONTROL,
      phase: "asset",
    });
  };

  // Encode cover
  const coverDerivatives = await encodeWebpDerivatives(coverBuf, {
    includeCoverThumb: true,
  });
  const coverFullKey = `${assetPrefix}/cover-full.webp`;
  const coverMobileKey = `${assetPrefix}/cover-mobile.webp`;
  const coverThumbKey = `${assetPrefix}/cover-thumb.webp`;
  addWebpFile(coverFullKey, coverDerivatives.full);
  addWebpFile(coverMobileKey, coverDerivatives.mobile);
  addWebpFile(coverThumbKey, coverDerivatives.coverThumb!);

  const coverAsset: ZinePageAsset = {
    full: buildPublicUrl(options.publicBaseUrl, coverFullKey),
    mobile: buildPublicUrl(options.publicBaseUrl, coverMobileKey),
    blurDataURL: coverDerivatives.blurDataURL,
    width: DERIVATIVE_SPECS.full.width,
    height: DERIVATIVE_SPECS.full.height,
  };

  const cover: ZinePage = {
    id: "cover",
    pageNumber: null,
    layout: "single",
    fullBleed: true,
    asset: coverAsset,
    alt: meta.pageAlts?.cover ?? `${meta.title} — Front cover`,
    ...(meta.pageCaptions?.cover ? { caption: meta.pageCaptions.cover } : {}),
  };

  // Optional inside-front cover
  let insideFront: ZinePage | undefined;
  if (insideFrontBuf) {
    const ifcDerivatives = await encodeWebpDerivatives(insideFrontBuf);
    const ifcFullKey = `${assetPrefix}/inside-front-full.webp`;
    const ifcMobileKey = `${assetPrefix}/inside-front-mobile.webp`;
    addWebpFile(ifcFullKey, ifcDerivatives.full);
    addWebpFile(ifcMobileKey, ifcDerivatives.mobile);
    insideFront = {
      id: "inside-front",
      pageNumber: null,
      layout: "single",
      asset: {
        full: buildPublicUrl(options.publicBaseUrl, ifcFullKey),
        mobile: buildPublicUrl(options.publicBaseUrl, ifcMobileKey),
        blurDataURL: ifcDerivatives.blurDataURL,
        width: DERIVATIVE_SPECS.full.width,
        height: DERIVATIVE_SPECS.full.height,
      },
      alt:
        meta.pageAlts?.["inside-front"] ??
        `${meta.title} — Inside front cover`,
      ...(meta.pageCaptions?.["inside-front"]
        ? { caption: meta.pageCaptions["inside-front"] }
        : {}),
    };
  }

  // Interior pages + peek thumbnails for the first two interior pages
  const encodedInterior: Array<{
    staged: StagedInteriorPage;
    needsPeekThumb: boolean;
    derivatives: EncodedDerivatives;
  }> = new Array(sortedPageNumbers.length);

  await runWithConcurrency(
    sortedPageNumbers.map((pageNum, index) => ({ pageNum, index })),
    2,
    async ({ pageNum, index }) => {
      const staged = interiorPages.get(pageNum)!;
      const needsPeekThumb = index < 2;
      const derivatives = await encodeWebpDerivatives(staged.buffer, {
        includePeekThumb: needsPeekThumb,
      });
      encodedInterior[index] = { staged, needsPeekThumb, derivatives };
    },
  );

  const pages: ZinePage[] = [];
  const peekThumbUrls: string[] = [];

  for (const { staged, needsPeekThumb, derivatives } of encodedInterior) {
    const fullKey = `${assetPrefix}/${staged.id}-full.webp`;
    const mobileKey = `${assetPrefix}/${staged.id}-mobile.webp`;
    addWebpFile(fullKey, derivatives.full);
    addWebpFile(mobileKey, derivatives.mobile);

    if (needsPeekThumb && derivatives.peekThumb) {
      const peekKey = `${assetPrefix}/${staged.id}-peek.webp`;
      addWebpFile(peekKey, derivatives.peekThumb);
      peekThumbUrls.push(buildPublicUrl(options.publicBaseUrl, peekKey));
    }

    pages.push({
      id: staged.id,
      pageNumber: staged.pageNumber,
      layout: staged.layout,
      fullBleed: staged.fullBleed,
      asset: {
        full: buildPublicUrl(options.publicBaseUrl, fullKey),
        mobile: buildPublicUrl(options.publicBaseUrl, mobileKey),
        blurDataURL: derivatives.blurDataURL,
        width: DERIVATIVE_SPECS.full.width,
        height: DERIVATIVE_SPECS.full.height,
      },
      alt:
        meta.pageAlts?.[staged.id] ?? `${meta.title} — Page ${staged.id}`,
      ...(meta.pageCaptions?.[staged.id]
        ? { caption: meta.pageCaptions[staged.id] }
        : {}),
    });
  }

  // Optional back cover
  let backCover: ZinePage | undefined;
  if (backBuf) {
    const backDerivatives = await encodeWebpDerivatives(backBuf);
    const backFullKey = `${assetPrefix}/back-full.webp`;
    const backMobileKey = `${assetPrefix}/back-mobile.webp`;
    addWebpFile(backFullKey, backDerivatives.full);
    addWebpFile(backMobileKey, backDerivatives.mobile);
    backCover = {
      id: "back",
      pageNumber: null,
      layout: "single",
      fullBleed: true,
      asset: {
        full: buildPublicUrl(options.publicBaseUrl, backFullKey),
        mobile: buildPublicUrl(options.publicBaseUrl, backMobileKey),
        blurDataURL: backDerivatives.blurDataURL,
        width: DERIVATIVE_SPECS.full.width,
        height: DERIVATIVE_SPECS.full.height,
      },
      alt: meta.pageAlts?.back ?? `${meta.title} — Back cover`,
      ...(meta.pageCaptions?.back ? { caption: meta.pageCaptions.back } : {}),
    };
  }

  const coverThumbUrl = buildPublicUrl(options.publicBaseUrl, coverThumbKey);
  const previewSpreadThumbs: [string, string] = [
    peekThumbUrls[0] ?? coverThumbUrl,
    peekThumbUrls[1] ?? peekThumbUrls[0] ?? coverThumbUrl,
  ];

  const manifest: ZineManifest = {
    slug: meta.slug,
    issueNumber: meta.issueNumber,
    title: meta.title,
    ...(meta.subtitle ? { subtitle: meta.subtitle } : {}),
    description: meta.description,
    format: meta.format,
    publishedAt: meta.publishedAt,
    revision,
    paperStock: meta.paperStock,
    cover,
    ...(insideFront ? { insideFront } : {}),
    pages,
    ...(backCover ? { backCover } : {}),
    ...(meta.colophon ? { colophon: meta.colophon } : {}),
  };

  const catalogEntry: ZineCatalogEntry = {
    slug: meta.slug,
    issueNumber: meta.issueNumber,
    title: meta.title,
    ...(meta.subtitle ? { subtitle: meta.subtitle } : {}),
    description: meta.description,
    format: meta.format,
    publishedAt: meta.publishedAt,
    pageCount: pages.length,
    coverThumb: coverThumbUrl,
    coverBlurDataURL: coverDerivatives.blurDataURL,
    previewSpreadThumbs,
    paperStock: meta.paperStock,
    ...(meta.accentColor ? { accentColor: meta.accentColor } : {}),
    revision,
  };

  files.push({
    key: `zines/${meta.slug}/manifest.json`,
    body: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8"),
    contentType: "application/json; charset=utf-8",
    cacheControl: MANIFEST_CACHE_CONTROL,
    phase: "manifest",
  });

  return { manifest, catalogEntry, files };
}

export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const concurrency = Math.max(1, Math.min(limit, items.length));
  let index = 0;

  const workers = Array.from({ length: concurrency }, async () => {
    while (index < items.length) {
      const current = index++;
      await worker(items[current]);
    }
  });

  await Promise.all(workers);
}

async function loadDotEnvIfPresent(cwd: string): Promise<void> {
  const envPath = path.join(cwd, ".env");
  try {
    const content = await fs.readFile(envPath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let value = trimmed.slice(eqIdx + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  } catch {
    // .env is optional
  }
}

async function readLocalCatalog(catalogPath: string): Promise<ZineCatalog | null> {
  try {
    const raw = await fs.readFile(catalogPath, "utf8");
    return JSON.parse(raw) as ZineCatalog;
  } catch {
    return null;
  }
}

async function fetchRemoteCatalog(
  client: S3Client,
  bucket: string,
): Promise<ZineCatalog | null> {
  try {
    const response = await client.send(
      new GetObjectCommand({ Bucket: bucket, Key: "catalog.json" }),
    );
    const bodyText = await response.Body?.transformToString("utf8");
    if (!bodyText) return null;
    return JSON.parse(bodyText) as ZineCatalog;
  } catch (err) {
    const code =
      (err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } })
        ?.name ??
      (err as { Code?: string })?.Code;
    const status = (err as { $metadata?: { httpStatusCode?: number } })
      ?.$metadata?.httpStatusCode;
    if (code === "NoSuchKey" || status === 404) {
      return null;
    }
    throw err;
  }
}

export async function publishZine(
  sourceDir: string,
  options: PublishOptions = {},
): Promise<{
  manifest: ZineManifest;
  catalog: ZineCatalog;
  writtenFiles: string[];
}> {
  await loadDotEnvIfPresent(process.cwd());

  const publicBaseUrl =
    options.publicBaseUrl ??
    process.env.R2_PUBLIC_URL?.trim() ??
    process.env.VITE_ZINE_CDN_URL?.trim() ??
    undefined;

  const bundle = await buildZineBundle(sourceDir, {
    publicBaseUrl: publicBaseUrl || undefined,
    revisionOverride: options.revisionOverride,
  });

  if (options.dryRun) {
    const outDir = path.resolve(options.outDir ?? "dist-zine");
    const catalogPath = path.join(outDir, "catalog.json");
    const existingCatalog = await readLocalCatalog(catalogPath);
    const catalog = mergeCatalog(existingCatalog, bundle.catalogEntry);

    const allFiles: BundleFile[] = [
      ...bundle.files,
      {
        key: "catalog.json",
        body: Buffer.from(`${JSON.stringify(catalog, null, 2)}\n`, "utf8"),
        contentType: "application/json; charset=utf-8",
        cacheControl: MANIFEST_CACHE_CONTROL,
        phase: "manifest",
      },
    ];

    const writtenFiles: string[] = [];
    for (const file of allFiles) {
      const dest = path.join(outDir, file.key);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, file.body);
      writtenFiles.push(dest);
    }

    return { manifest: bundle.manifest, catalog, writtenFiles };
  }

  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket =
    process.env.R2_BUCKET_NAME?.trim() || process.env.R2_BUCKET?.trim();

  const missing: string[] = [];
  if (!accountId) missing.push("R2_ACCOUNT_ID");
  if (!accessKeyId) missing.push("R2_ACCESS_KEY_ID");
  if (!secretAccessKey) missing.push("R2_SECRET_ACCESS_KEY");
  if (!bucket) missing.push("R2_BUCKET_NAME");
  if (!publicBaseUrl) missing.push("R2_PUBLIC_URL");

  if (missing.length > 0) {
    throw new Error(
      `Missing required R2 environment variables: ${missing.join(", ")}. ` +
        `Set them in .env or run with --dry-run to generate dist-zine/ locally.`,
    );
  }

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: accessKeyId!,
      secretAccessKey: secretAccessKey!,
    },
  });

  const assetFiles = bundle.files.filter((f) => f.phase === "asset");
  const manifestFiles = bundle.files.filter((f) => f.phase === "manifest");

  // Phase 1: Upload immutable v<rev>/*.webp assets FIRST (concurrency 8)
  await runWithConcurrency(assetFiles, UPLOAD_CONCURRENCY, async (file) => {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket!,
        Key: file.key,
        Body: file.body,
        ContentType: file.contentType,
        CacheControl: file.cacheControl,
      }),
    );
  });

  // Phase 2: Merge existing remote catalog.json, then upload manifest.json & catalog.json LAST
  const existingCatalog = await fetchRemoteCatalog(client, bucket!);
  const catalog = mergeCatalog(existingCatalog, bundle.catalogEntry);
  const catalogFile: BundleFile = {
    key: "catalog.json",
    body: Buffer.from(`${JSON.stringify(catalog, null, 2)}\n`, "utf8"),
    contentType: "application/json; charset=utf-8",
    cacheControl: MANIFEST_CACHE_CONTROL,
    phase: "manifest",
  };

  for (const file of [...manifestFiles, catalogFile]) {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket!,
        Key: file.key,
        Body: file.body,
        ContentType: file.contentType,
        CacheControl: file.cacheControl,
      }),
    );
  }

  return {
    manifest: bundle.manifest,
    catalog,
    writtenFiles: [...assetFiles, ...manifestFiles, catalogFile].map(
      (f) => f.key,
    ),
  };
}

function parseCliArgs(argv: string[]): {
  sourceDir: string;
  options: PublishOptions;
} {
  let sourceDir = "";
  const options: PublishOptions = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      continue;
    } else if (arg === "--dry-run") {
      options.dryRun = true;
    } else if (arg === "--out" && argv[i + 1]) {
      options.outDir = argv[++i];
    } else if (arg === "--public-url" && argv[i + 1]) {
      options.publicBaseUrl = argv[++i];
    } else if ((arg === "--rev" || arg === "--revision") && argv[i + 1]) {
      const rev = Number.parseInt(argv[++i], 10);
      if (!Number.isInteger(rev) || rev < 1) {
        throw new Error("--revision must be a positive integer.");
      }
      options.revisionOverride = rev;
    } else if (!arg.startsWith("-") && !sourceDir) {
      sourceDir = arg;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: pnpm zine:publish <content/slug> [--dry-run] [--out dist-zine] [--revision N] [--public-url https://cdn.example.com]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (!sourceDir) {
    throw new Error(
      "Missing zine directory argument. Usage: pnpm zine:publish content/<slug> [--dry-run]",
    );
  }

  return { sourceDir, options };
}

async function main(): Promise<void> {
  const { sourceDir, options } = parseCliArgs(process.argv.slice(2));
  const result = await publishZine(sourceDir, options);

  const mode = options.dryRun ? "DRY RUN" : "PUBLISHED TO R2";
  console.log(
    `[${mode}] ${result.manifest.title} (${result.manifest.slug}, ${result.manifest.format}, v${result.manifest.revision}) — ` +
      `${result.manifest.pages.length} interior pages, ${result.writtenFiles.length} files written.`,
  );
}

const isDirectExecution =
  typeof process.argv[1] === "string" &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  main().catch((err) => {
    console.error(
      `[zine:publish] Error: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  });
}

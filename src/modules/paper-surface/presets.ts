import type { PaperShaderPreset } from "../zine-catalog/types";

export interface PaperSheetShaderParams {
  colorBack: string;
  colorPaper: string;
  colorShadow: string;
  roughness: number;
  roughnessSize: number;
  roughnessRows: number;
  fiber: number;
  fiberSize: number;
  folds: number;
  foldSizeX: number;
  foldSizeY: number;
  wrinkles: number;
  wrinkleSize: number;
  crumples: number;
  drops: number;
  angle: number;
  blending: number;
  distortion: number;
}

export interface PaperPresetDefinition {
  id: PaperShaderPreset;
  label: string;
  /** Subtle SVG fallback base fill tuned for mix-blend-mode: multiply. */
  fallbackTint: string;
  /** SVG feTurbulence baseFrequency for instant frame-1 & non-WebGL fallback. */
  fallbackFrequency: number;
  /** SVG grain darkness slope (kept subtle so photographs stay crisp). */
  fallbackContrast: number;
  shader: PaperSheetShaderParams;
}

/** Deterministic sheet seeds baked per paper preset. */
export const PAPER_SHEET_SEEDS = {
  recto: 4,
  verso: 17,
  coverCardstock: 42,
} as const;

export type PaperSheetVariant = keyof typeof PAPER_SHEET_SEEDS;

export const PAPER_BAKE_DIMENSIONS = {
  /** Exact ISO 216 A5 aspect (1 : sqrt(2)), compact for fast GPU->WebP baking. */
  width: 420,
  height: 594,
  maxPixelCount: 420 * 594,
} as const;

export const PAPER_SHADER_PRESETS: Record<PaperShaderPreset, PaperPresetDefinition> = {
  "matte-cotton": {
    id: "matte-cotton",
    label: "Matte Cotton",
    fallbackTint: "#FCFBF8",
    fallbackFrequency: 0.72,
    fallbackContrast: 0.14,
    shader: {
      colorBack: "#FAF9F5",
      colorPaper: "#FCFBF8",
      colorShadow: "#C8C3B8",
      roughness: 0.38,
      roughnessSize: 0.45,
      roughnessRows: 0,
      fiber: 0.25,
      fiberSize: 0.48,
      folds: 0.05,
      foldSizeX: 0.85,
      foldSizeY: 0.9,
      wrinkles: 0.08,
      wrinkleSize: 0.65,
      crumples: 0,
      drops: 0.06,
      angle: 315,
      blending: 1,
      distortion: 0,
    },
  },
  "archival-white": {
    id: "archival-white",
    label: "Archival White",
    fallbackTint: "#FFFFFF",
    fallbackFrequency: 0.82,
    fallbackContrast: 0.11,
    shader: {
      colorBack: "#FFFFFF",
      colorPaper: "#FFFFFF",
      colorShadow: "#CECDC8",
      roughness: 0.3,
      roughnessSize: 0.36,
      roughnessRows: 0,
      fiber: 0.18,
      fiberSize: 0.42,
      folds: 0.03,
      foldSizeX: 0.9,
      foldSizeY: 0.95,
      wrinkles: 0.05,
      wrinkleSize: 0.65,
      crumples: 0,
      drops: 0.04,
      angle: 300,
      blending: 1,
      distortion: 0,
    },
  },
  "warm-newsprint": {
    id: "warm-newsprint",
    label: "Warm Newsprint",
    fallbackTint: "#F7F2E6",
    fallbackFrequency: 0.68,
    fallbackContrast: 0.17,
    shader: {
      colorBack: "#F5EFE1",
      colorPaper: "#F7F2E6",
      colorShadow: "#BEB5A2",
      roughness: 0.46,
      roughnessSize: 0.52,
      roughnessRows: 0.12,
      fiber: 0.34,
      fiberSize: 0.55,
      folds: 0.06,
      foldSizeX: 0.8,
      foldSizeY: 0.85,
      wrinkles: 0.1,
      wrinkleSize: 0.6,
      crumples: 0,
      drops: 0.09,
      angle: 285,
      blending: 1,
      distortion: 0,
    },
  },
  "uncoated-cream": {
    id: "uncoated-cream",
    label: "Uncoated Cream",
    fallbackTint: "#FBF7EE",
    fallbackFrequency: 0.74,
    fallbackContrast: 0.13,
    shader: {
      colorBack: "#F9F4E8",
      colorPaper: "#FBF7EE",
      colorShadow: "#C8BFA9",
      roughness: 0.36,
      roughnessSize: 0.42,
      roughnessRows: 0.04,
      fiber: 0.24,
      fiberSize: 0.46,
      folds: 0.05,
      foldSizeX: 0.88,
      foldSizeY: 0.9,
      wrinkles: 0.07,
      wrinkleSize: 0.65,
      crumples: 0,
      drops: 0.06,
      angle: 310,
      blending: 1,
      distortion: 0,
    },
  },
};

export interface PaperStockUrls {
  rectoUrl: string;
  versoUrl: string;
  coverUrl: string;
  isBaked: boolean;
}

export const STATIC_PAPER_GRAIN_TILE_URL = "/textures/paper-grain-tile.webp";

/**
 * Returns the lightweight pre-rendered static paper-grain tile URI.
 * Zero SVG feTurbulence CPU rasterization on frame 1 or when WebGL2 is unavailable.
 */
export function buildFallbackPaperDataUri(
  _preset?: PaperShaderPreset,
  _seed?: number,
): string {
  return STATIC_PAPER_GRAIN_TILE_URL;
}

export function getFallbackPaperStock(_preset?: PaperShaderPreset): PaperStockUrls {
  return {
    rectoUrl: STATIC_PAPER_GRAIN_TILE_URL,
    versoUrl: STATIC_PAPER_GRAIN_TILE_URL,
    coverUrl: STATIC_PAPER_GRAIN_TILE_URL,
    isBaked: false,
  };
}

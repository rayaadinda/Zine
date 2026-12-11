import type {
  PaperStockConfig,
  ZineCatalog,
  ZineManifest,
  ZinePage,
  ZinePageAsset,
} from "./types";

const ISO_216_WIDTH = 1110;
const ISO_216_HEIGHT = 1569;

function fixtureAsset(slug: string, stem: string, mobileFile?: string): ZinePageAsset {
  const fullUrl = `/fixtures/${slug}/${stem}.webp`;
  return {
    full: fullUrl,
    mobile: mobileFile ? `/fixtures/${slug}/${mobileFile}` : fullUrl,
    width: ISO_216_WIDTH,
    height: ISO_216_HEIGHT,
  };
}

function makePage(
  slug: string,
  spec: {
    id: string;
    stem: string;
    mobileFile?: string;
    pageNumber: number | null;
    layout: ZinePage["layout"];
    fullBleed?: boolean;
    alt: string;
    caption?: string;
  }
): ZinePage {
  return {
    id: spec.id,
    pageNumber: spec.pageNumber,
    layout: spec.layout,
    fullBleed: spec.fullBleed ?? false,
    asset: fixtureAsset(slug, spec.stem, spec.mobileFile),
    alt: spec.alt,
    caption: spec.caption,
  };
}

const QUIET_GROUNDS_STOCK: PaperStockConfig = {
  shaderPreset: "matte-cotton",
  tint: "#F6F4EE",
  stageBg: "#0C0C0B",
  grainOpacity: 0.38,
};

const CONCRETE_AND_LIGHT_STOCK: PaperStockConfig = {
  shaderPreset: "archival-white",
  tint: "#FAF9F6",
  stageBg: "#0C0C0B",
  grainOpacity: 0.34,
};

const QUIET_GROUNDS_MANIFEST: ZineManifest = {
  slug: "quiet-grounds",
  issueNumber: 1,
  title: "Quiet Grounds",
  subtitle: "Studies in stillness, timber, and tidal light",
  description:
    "Ten atmospheric medium-format plates photographed across coastal pavilions, cedar courtyards, and still basins between late autumn and winter dusk.",
  format: "A5",
  publishedAt: "2026-02-18",
  revision: 1,
  paperStock: QUIET_GROUNDS_STOCK,
  cover: makePage("quiet-grounds", {
    id: "cover",
    stem: "cover",
    mobileFile: "cover-thumb.webp",
    pageNumber: null,
    layout: "single",
    fullBleed: true,
    alt: "Quiet Grounds Issue 01 front cover featuring a misty coastal timber pavilion reflected in glassy water.",
  }),
  insideFront: makePage("quiet-grounds", {
    id: "inside-front",
    stem: "inside-front",
    pageNumber: null,
    layout: "single",
    fullBleed: false,
    alt: "Quiet Grounds inside front cover with edition colophon, paper stock specification, and Field Press blind mark.",
    caption: "Colophon — First Edition of 250",
  }),
  pages: [
    makePage("quiet-grounds", {
      id: "01",
      stem: "01",
      pageNumber: 1,
      layout: "single",
      alt: "Page 01 opening title and Plate I showing timber pier pilings receding into pearl morning fog.",
      caption: "Plate I — Morning Pier, 06:14",
    }),
    makePage("quiet-grounds", {
      id: "02",
      stem: "02",
      pageNumber: 2,
      layout: "single",
      alt: "Page 02 Plate II showing diagonal morning sunlight and slatted pergola shadows across a raked gravel courtyard.",
      caption: "Plate II — Courtyard Light, East Wing",
    }),
    makePage("quiet-grounds", {
      id: "03",
      stem: "03",
      pageNumber: 3,
      layout: "single",
      alt: "Page 03 vertical diptych of timber eaves reflected over a north basin and charred cedar above limestone steps.",
      caption: "Plate III.A–B — Material Studies",
    }),
    makePage("quiet-grounds", {
      id: "04",
      stem: "04",
      pageNumber: 4,
      layout: "spread-left",
      fullBleed: true,
      alt: "Page 04 left half of a full-bleed cross-gutter dusk panorama showing a cantilevered jetty and basalt headlands over calm water.",
      caption: "Plate IV — Tidal Pavilion at Dusk, Naoshima",
    }),
    makePage("quiet-grounds", {
      id: "05",
      stem: "05",
      pageNumber: 5,
      layout: "spread-right",
      fullBleed: true,
      alt: "Page 05 right half of the full-bleed dusk panorama continuing the warm glowing tidal pavilion and rippling amber water reflection across the spine.",
      caption: "Plate IV — Tidal Pavilion at Dusk, Naoshima",
    }),
    makePage("quiet-grounds", {
      id: "06",
      stem: "06",
      pageNumber: 6,
      layout: "single",
      alt: "Page 06 editorial field note on architectural silence with geographic coordinates and a misty pine inset plate.",
      caption: "Field Note 02 — On Architectural Silence",
    }),
    makePage("quiet-grounds", {
      id: "07",
      stem: "07",
      pageNumber: 7,
      layout: "single",
      alt: "Page 07 Plate V framing misty cedar hills through a deep dark stone gallery aperture.",
      caption: "Plate V — Stone Aperture, West Gallery",
    }),
    makePage("quiet-grounds", {
      id: "08",
      stem: "08",
      pageNumber: 8,
      layout: "single",
      alt: "Page 08 2×2 contact-sheet sequence tracking afternoon fog drifting over a wooden boathouse in Lofoten.",
      caption: "Sequence A–D — Afternoon Fog, Lofoten",
    }),
    makePage("quiet-grounds", {
      id: "09",
      stem: "09",
      pageNumber: 9,
      layout: "single",
      alt: "Page 09 Plate VI depicting concentric rain ripples in a still granite reflecting basin beneath sage hills.",
      caption: "Plate VI — Still Basin After Rain",
    }),
    makePage("quiet-grounds", {
      id: "10",
      stem: "10",
      pageNumber: 10,
      layout: "single",
      alt: "Page 10 twilight horizon vignette and complete Swiss tabular index of all plates and locations.",
      caption: "Index of Plates",
    }),
  ],
  backCover: makePage("quiet-grounds", {
    id: "back",
    stem: "back",
    pageNumber: null,
    layout: "single",
    fullBleed: true,
    alt: "Quiet Grounds back cover on uncoated cotton stock with editorial synopsis, ISBN, and Field Press imprint.",
  }),
  colophon:
    "Published by Field Press in 2026. ISO 216 A5 (148 × 210 mm), printed on 130gsm matte cotton from 6×7 Portra 400 negatives.",
};

const CONCRETE_AND_LIGHT_MANIFEST: ZineManifest = {
  slug: "concrete-and-light",
  issueNumber: 2,
  title: "Concrete & Light",
  subtitle: "Brutalist shadow studies across European plazas",
  description:
    "An ISO 216 A4 monochrome architectural monograph studying board-formed concrete colonnades, elevated skybridges, and late-afternoon sun geometry.",
  format: "A4",
  publishedAt: "2026-04-06",
  revision: 1,
  paperStock: CONCRETE_AND_LIGHT_STOCK,
  cover: makePage("concrete-and-light", {
    id: "cover",
    stem: "cover",
    mobileFile: "cover-thumb.webp",
    pageNumber: null,
    layout: "single",
    fullBleed: true,
    alt: "Concrete & Light Issue 02 A4 front cover with vertical Swiss grid typography and a high-contrast brutalist concrete colonnade sliced by sunlight.",
  }),
  insideFront: makePage("concrete-and-light", {
    id: "inside-front",
    stem: "inside-front",
    pageNumber: null,
    layout: "single",
    fullBleed: false,
    alt: "Concrete & Light inside front cover with architectural elevation schematic and Monolith Press colophon.",
    caption: "Colophon — Monolith Press Edition 02",
  }),
  pages: [
    makePage("concrete-and-light", {
      id: "01",
      stem: "01",
      pageNumber: 1,
      layout: "single",
      alt: "Page 01 opening architectural manifesto paired with Fig. 00, an exterior cantilevered concrete staircase in Zurich.",
      caption: "Fig. 00 — Exterior Cantilevered Stair, ETH Hönggerberg",
    }),
    makePage("concrete-and-light", {
      id: "02",
      stem: "02",
      pageNumber: 2,
      layout: "spread-left",
      fullBleed: true,
      alt: "Page 02 left half of a full-bleed cross-gutter silver-gelatin photograph showing monumental concrete colonnade piers and diagonal afternoon light shafts.",
      caption: "Fig. 01 — South Colonnade at 16:40, Berlin",
    }),
    makePage("concrete-and-light", {
      id: "03",
      stem: "03",
      pageNumber: 3,
      layout: "spread-right",
      fullBleed: true,
      alt: "Page 03 right half of the full-bleed colonnade spread continuing the receding concrete piers, diagonal floor shadows, and a solitary walking silhouette.",
      caption: "Fig. 01 — South Colonnade at 16:40, Berlin",
    }),
    makePage("concrete-and-light", {
      id: "04",
      stem: "04",
      pageNumber: 4,
      layout: "single",
      alt: "Page 04 asymmetric 3-frame HP5 contact sheet showing a ribbed facade elevation, circular oculus skylight, and louver shadows.",
      caption: "Contact Sheet 04 — Frames 11A–13A",
    }),
    makePage("concrete-and-light", {
      id: "05",
      stem: "05",
      pageNumber: 5,
      layout: "single",
      alt: "Page 05 Fig. 04 depicting a sharp triangular zenith skylight illuminating cascading concrete atrium stairs.",
      caption: "Fig. 04 — Atrium Diagonal, Kunsthaus Zurich",
    }),
    makePage("concrete-and-light", {
      id: "06",
      stem: "06",
      pageNumber: 6,
      layout: "spread-left",
      fullBleed: true,
      alt: "Page 06 left half of a full-bleed cross-gutter photograph of brutalist concrete skybridges intersecting above a Barbican courtyard.",
      caption: "Fig. 05 — Skybridge Intersection, Barbican",
    }),
    makePage("concrete-and-light", {
      id: "07",
      stem: "07",
      pageNumber: 7,
      layout: "spread-right",
      fullBleed: true,
      alt: "Page 07 right half of the skybridge spread continuing both intersecting concrete walkways into the opposing brutalist tower.",
      caption: "Fig. 05 — Skybridge Intersection, Barbican",
    }),
    makePage("concrete-and-light", {
      id: "08",
      stem: "08",
      pageNumber: 8,
      layout: "single",
      alt: "Page 08 medium-weight pull quote on concrete and sunlight paired with Fig. 06, a coffered waffle-slab ceiling shadow study.",
      caption: "Fig. 06 — Waffle-Slab Ceiling Grid",
    }),
    makePage("concrete-and-light", {
      id: "09",
      stem: "09",
      pageNumber: 9,
      layout: "single",
      alt: "Page 09 Fig. 07 high-contrast elevation study of Cromwell Tower stacked concrete balconies bisected by a fine vermilion datum line.",
      caption: "Fig. 07 — Tower Facade Rhythm, Cromwell Tower",
    }),
    makePage("concrete-and-light", {
      id: "10",
      stem: "10",
      pageNumber: 10,
      layout: "single",
      alt: "Page 10 twilight concrete parapet study above a Swiss tabular architectural index and exposure log.",
      caption: "Architectural Index & Exposure Log",
    }),
  ],
  backCover: makePage("concrete-and-light", {
    id: "back",
    stem: "back",
    pageNumber: null,
    layout: "single",
    fullBleed: true,
    alt: "Concrete & Light back cover on archival white stock with vertical spine index, synopsis, and geometric A4 stamp.",
  }),
  colophon:
    "Published by Monolith Press in 2026. ISO 216 A4 (210 × 297 mm), 150gsm archival white, Leica M6 & Ilford HP5 Plus 400.",
};

export const FIXTURE_MANIFESTS: Record<string, ZineManifest> = {
  [QUIET_GROUNDS_MANIFEST.slug]: QUIET_GROUNDS_MANIFEST,
  [CONCRETE_AND_LIGHT_MANIFEST.slug]: CONCRETE_AND_LIGHT_MANIFEST,
};

export const FIXTURE_CATALOG: ZineCatalog = {
  version: 1,
  updatedAt: "2026-04-06T00:00:00Z",
  issues: [
    {
      slug: QUIET_GROUNDS_MANIFEST.slug,
      issueNumber: QUIET_GROUNDS_MANIFEST.issueNumber,
      title: QUIET_GROUNDS_MANIFEST.title,
      subtitle: QUIET_GROUNDS_MANIFEST.subtitle,
      description: QUIET_GROUNDS_MANIFEST.description,
      format: QUIET_GROUNDS_MANIFEST.format,
      publishedAt: QUIET_GROUNDS_MANIFEST.publishedAt,
      pageCount: QUIET_GROUNDS_MANIFEST.pages.length,
      coverThumb: "/fixtures/quiet-grounds/cover-thumb.webp",
      previewSpreadThumbs: [
        "/fixtures/quiet-grounds/04-thumb.webp",
        "/fixtures/quiet-grounds/02-thumb.webp",
      ],
      paperStock: QUIET_GROUNDS_STOCK,
      accentColor: "#8C9491",
      revision: QUIET_GROUNDS_MANIFEST.revision,
    },
    {
      slug: CONCRETE_AND_LIGHT_MANIFEST.slug,
      issueNumber: CONCRETE_AND_LIGHT_MANIFEST.issueNumber,
      title: CONCRETE_AND_LIGHT_MANIFEST.title,
      subtitle: CONCRETE_AND_LIGHT_MANIFEST.subtitle,
      description: CONCRETE_AND_LIGHT_MANIFEST.description,
      format: CONCRETE_AND_LIGHT_MANIFEST.format,
      publishedAt: CONCRETE_AND_LIGHT_MANIFEST.publishedAt,
      pageCount: CONCRETE_AND_LIGHT_MANIFEST.pages.length,
      coverThumb: "/fixtures/concrete-and-light/cover-thumb.webp",
      previewSpreadThumbs: [
        "/fixtures/concrete-and-light/02-thumb.webp",
        "/fixtures/concrete-and-light/05-thumb.webp",
      ],
      paperStock: CONCRETE_AND_LIGHT_STOCK,
      accentColor: "#B84A39",
      revision: CONCRETE_AND_LIGHT_MANIFEST.revision,
    },
  ],
};

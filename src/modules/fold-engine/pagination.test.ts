import { describe, expect, it } from "vitest";
import type { ZineManifest, ZinePage } from "../zine-catalog/types";
import {
  buildBookLeaves,
  buildBookSpreads,
  buildSinglePages,
  formatSpreadLabel,
  getCrossGutterPair,
  pageToViewIndex,
  viewIndexToPageNumber,
} from "./pagination";

function makePage(
  id: string,
  pageNumber: number | null,
  layout: ZinePage["layout"] = "single",
): ZinePage {
  return {
    id,
    pageNumber,
    layout,
    alt: `Page ${id}`,
    asset:
      layout === "blank"
        ? undefined
        : { full: `/fixtures/test/${id}.svg`, width: 740, height: 1046 },
  };
}

function makeManifest(pageCount: number, opts?: { withIfc?: boolean; withBack?: boolean }): ZineManifest {
  const pages: ZinePage[] = Array.from({ length: pageCount }, (_, i) => {
    const num = i + 1;
    const id = String(num).padStart(2, "0");
    let layout: ZinePage["layout"] = "single";
    if (num === 4 && pageCount >= 5) layout = "spread-left";
    if (num === 5 && pageCount >= 5) layout = "spread-right";
    return makePage(id, num, layout);
  });

  return {
    slug: "test-issue",
    issueNumber: 1,
    title: "Test Issue",
    description: "Editorial test fixture",
    format: "A5",
    publishedAt: "2026-01-01",
    revision: 1,
    paperStock: {
      shaderPreset: "matte-cotton",
      tint: "#F6F4EE",
      stageBg: "#0C0C0B",
    },
    cover: makePage("cover", null),
    insideFront: opts?.withIfc === false ? undefined : makePage("inside-front", null),
    pages,
    backCover: opts?.withBack === false ? undefined : makePage("back", null),
  };
}

describe("pagination — canonical bookbinding leaves & spreads", () => {
  it("maps 10 interior pages + cover/IFC/back into canonical spreads", () => {
    const manifest = makeManifest(10, { withIfc: true, withBack: true });
    const leaves = buildBookLeaves(manifest);
    const spreads = buildBookSpreads(leaves);

    // Leaf 0 (cover/ifc), Leaves 1..5 (01/02 .. 09/10), Leaf 6 (inside-back/back)
    expect(leaves).toHaveLength(7);
    expect(leaves[0].front.id).toBe("cover");
    expect(leaves[0].back.id).toBe("inside-front");
    expect(leaves[1].front.id).toBe("01");
    expect(leaves[1].back.id).toBe("02");
    expect(leaves[2].front.id).toBe("03");
    expect(leaves[2].back.id).toBe("04");
    expect(leaves[5].front.id).toBe("09");
    expect(leaves[5].back.id).toBe("10");
    expect(leaves[6].front.layout).toBe("blank");
    expect(leaves[6].back.id).toBe("back");

    // Spread 0..7
    expect(spreads).toHaveLength(8);
    expect([spreads[0].left, spreads[0].right?.id]).toEqual([null, "cover"]);
    expect([spreads[1].left?.id, spreads[1].right?.id]).toEqual(["inside-front", "01"]);
    expect([spreads[2].left?.id, spreads[2].right?.id]).toEqual(["02", "03"]);
    expect([spreads[3].left?.id, spreads[3].right?.id]).toEqual(["04", "05"]);
    expect(spreads[3].isCrossGutterSpread).toBe(true);
    expect([spreads[6].left?.id, spreads[6].right?.layout]).toEqual(["10", "blank"]);
    expect([spreads[7].left?.id, spreads[7].right]).toEqual(["back", null]);
  });

  it("synthesizes blank inside-front stock when insideFront is omitted", () => {
    const manifest = makeManifest(4, { withIfc: false, withBack: true });
    const leaves = buildBookLeaves(manifest);
    expect(leaves[0].back.layout).toBe("blank");
    expect(leaves[0].back.id).toBe("inside-front");
  });

  it("places remaining odd interior page on front of final back-cover leaf", () => {
    const manifest = makeManifest(5, { withIfc: true, withBack: true });
    const leaves = buildBookLeaves(manifest);
    const spreads = buildBookSpreads(leaves);

    // Leaf 0 (cover/ifc), Leaf 1 (01/02), Leaf 2 (03/04), Leaf 3 (05/back)
    expect(leaves).toHaveLength(4);
    expect(leaves[3].front.id).toBe("05");
    expect(leaves[3].back.id).toBe("back");
    expect(leaves[3].isBackCover).toBe(true);

    expect([spreads[3].left?.id, spreads[3].right?.id]).toEqual(["04", "05"]);
    expect([spreads[4].left?.id, spreads[4].right]).toEqual(["back", null]);
  });
});

describe("pagination — desktop/mobile deep-link parity", () => {
  it("maps ?p=N consistently across spread and single modes", () => {
    // Cover
    expect(pageToViewIndex(0, "spread", 10)).toBe(0);
    expect(pageToViewIndex(0, "single", 10)).toBe(0);

    // Page 1 -> Spread 1 ([ifc, 01]), Single 1 (Page 01)
    expect(pageToViewIndex(1, "spread", 10)).toBe(1);
    expect(pageToViewIndex(1, "single", 10)).toBe(1);

    // Pages 2 & 3 -> Spread 2 ([02, 03])
    expect(pageToViewIndex(2, "spread", 10)).toBe(2);
    expect(pageToViewIndex(3, "spread", 10)).toBe(2);

    // Page 5 -> Spread 3 ([04, 05]) on desktop and index 5 (Page 05) on mobile
    expect(pageToViewIndex(5, "spread", 10)).toBe(3);
    expect(pageToViewIndex(5, "single", 10)).toBe(5);

    // Clamping out-of-range deep links
    expect(pageToViewIndex(-4, "spread", 10)).toBe(0);
    expect(pageToViewIndex(99, "spread", 10)).toBe(6);
    expect(pageToViewIndex(99, "single", 10)).toBe(10);
  });

  it("round-trips viewIndexToPageNumber cleanly", () => {
    const manifest = makeManifest(10);
    const singlePages = buildSinglePages(manifest);
    expect(singlePages[5].id).toBe("05");

    expect(viewIndexToPageNumber(0, "spread", manifest)).toBeNull();
    expect(viewIndexToPageNumber(1, "spread", manifest)).toBe(1);
    expect(viewIndexToPageNumber(3, "spread", manifest)).toBe(4);
    expect(viewIndexToPageNumber(7, "spread", manifest)).toBeNull();

    expect(viewIndexToPageNumber(0, "single", manifest)).toBeNull();
    expect(viewIndexToPageNumber(5, "single", manifest)).toBe(5);
  });

  it("resolves cross-gutter spread pairs from either half", () => {
    const manifest = makeManifest(10);
    const p4 = manifest.pages[3];
    const p5 = manifest.pages[4];
    const p1 = manifest.pages[0];

    expect(getCrossGutterPair(manifest, p4)).toEqual({ left: p4, right: p5 });
    expect(getCrossGutterPair(manifest, p5)).toEqual({ left: p4, right: p5 });
    expect(getCrossGutterPair(manifest, p1)).toBeNull();
  });

  it("formats spread labels cleanly", () => {
    const manifest = makeManifest(10);
    const spreads = buildBookSpreads(buildBookLeaves(manifest));
    expect(formatSpreadLabel(spreads[0])).toBe("Cover");
    expect(formatSpreadLabel(spreads[1])).toBe("01");
    expect(formatSpreadLabel(spreads[2])).toBe("02–03");
    expect(formatSpreadLabel(spreads[7])).toBe("Back");
  });
});

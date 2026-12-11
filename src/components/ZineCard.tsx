import { useRef, useState } from "react";
import { usePaperStock, usePaperStockContext } from "../modules/paper-surface";
import type { ZineCatalogEntry } from "../modules/zine-catalog";

export interface ZineCardProps {
  entry: ZineCatalogEntry;
  priority?: boolean;
  onOpen: (
    entry: ZineCatalogEntry,
    rect: DOMRect,
    triggerEl: HTMLButtonElement | null,
  ) => void;
  onPrewarm?: (slug: string) => void;
}

function formatPublishMonth(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

function unlockSoundLazy(): void {
  void import("../modules/foley-audio").then((m) => m.zineSoundEngine.unlock());
}

export function ZineCard({
  entry,
  priority = false,
  onOpen,
  onPrewarm,
}: ZineCardProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const coverShellRef = useRef<HTMLDivElement | null>(null);
  const [peeksActivated, setPeeksActivated] = useState(false);

  const paperCtx = usePaperStockContext();
  const { coverUrl, isBaked } = usePaperStock(entry.paperStock.shaderPreset, {
    skipBake: true,
  });

  const [leftPeekThumb, rightPeekThumb] = entry.previewSpreadThumbs;
  const grainOpacity = entry.paperStock.grainOpacity ?? 0.35;

  const handlePointerDown = () => {
    unlockSoundLazy();
  };

  const handleClick = () => {
    unlockSoundLazy();
    const target = coverShellRef.current ?? triggerRef.current;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    onOpen(entry, rect, triggerRef.current);
  };

  const handlePrewarm = () => {
    if (!peeksActivated) {
      setPeeksActivated(true);
    }
    paperCtx?.requestBake(entry.paperStock.shaderPreset, { priority: "idle" });
    void import("../routes/ReaderRoute");
    onPrewarm?.(entry.slug);
  };

  return (
    <article className="zine-shelf-item flex flex-col">
      <button
        ref={triggerRef}
        type="button"
        data-zine-slug={entry.slug}
        onPointerDown={handlePointerDown}
        onPointerEnter={handlePrewarm}
        onFocus={handlePrewarm}
        onClick={handleClick}
        className="zine-card-trigger group"
      >
        {/* Physical Book Cover Frame inside uniform bottom-aligned shelf slot */}
        <div className="zine-book-slot">
          <div className="zine-book-stage" data-format={entry.format}>
            {/* Static ambient shadows (opacity-only transition on hover) */}
            <div className="zine-shadow-rest" aria-hidden="true" />
            <div className="zine-shadow-lift" aria-hidden="true" />

          {/* Peeking inner-page previews; inner images lazy-mount on hover/focus */}
          {leftPeekThumb ? (
            <div
              className="zine-peek-sheet zine-peek-sheet-left"
              aria-hidden="true"
            >
              {peeksActivated ? (
                <img
                  src={leftPeekThumb}
                  alt=""
                  width={560}
                  height={792}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  className="h-full w-full object-cover select-none"
                />
              ) : null}
            </div>
          ) : null}

          {rightPeekThumb ? (
            <div
              className="zine-peek-sheet zine-peek-sheet-right"
              aria-hidden="true"
            >
              {peeksActivated ? (
                <img
                  src={rightPeekThumb}
                  alt=""
                  width={560}
                  height={792}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  className="h-full w-full object-cover select-none"
                />
              ) : null}
            </div>
          ) : null}

          {/* Primary Cover Board */}
          <div
            ref={coverShellRef}
            className="zine-cover-shell"
            style={{ backgroundColor: entry.paperStock.tint }}
          >
            <img
              src={entry.coverThumb}
              alt=""
              width={560}
              height={792}
              fetchPriority={priority ? "high" : "auto"}
              decoding="async"
              draggable={false}
              className="block h-full w-full object-cover select-none"
            />

            {/* Paper texture grain inside flat isolated 2D face */}
            {coverUrl ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  backgroundImage: `url("${coverUrl}")`,
                  backgroundSize: isBaked ? "cover" : "128px 128px",
                  backgroundRepeat: isBaked ? "no-repeat" : "repeat",
                  backgroundPosition: "center",
                  mixBlendMode: "multiply",
                  opacity: grainOpacity,
                }}
              />
            ) : null}

            {/* Left-edge physical spine crease highlight */}
            <div className="zine-spine-crease" aria-hidden="true" />
          </div>
        </div>
      </div>

        {/* Clean Metadata Hierarchy (title first, quiet details below — zero eyebrow) */}
        <div className="mt-4 flex flex-col gap-1 px-0.5">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="truncate text-[0.9375rem] font-semibold leading-[1.35] text-[var(--color-ink)]">
              {entry.title}
            </h2>
            <span className="shrink-0 text-[0.75rem] font-normal text-[var(--color-ink-muted)] [font-variant-numeric:tabular-nums]">
              {entry.pageCount} pp · {entry.format}
            </span>
          </div>

          <p className="line-clamp-2 text-[0.8125rem] font-normal leading-[1.45] text-[var(--color-ink-muted)]">
            {entry.subtitle ?? entry.description}
          </p>

          <span className="mt-0.5 text-[0.75rem] font-normal text-[var(--color-ink-faint)] [font-variant-numeric:tabular-nums]">
            {formatPublishMonth(entry.publishedAt)}
          </span>
        </div>
      </button>
    </article>
  );
}

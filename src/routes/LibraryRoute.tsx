import { Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { ZineCard } from "../components/ZineCard";
import { useStageTransition } from "../modules/stage-transition";
import {
  getCatalogSource,
  type ZineCatalogEntry,
  type ZineFormat,
} from "../modules/zine-catalog";

type FormatFilter = "ALL" | ZineFormat;
type SortMode = "recent" | "issue";

const ISO_216_PORTRAIT_RATIO = 1 / Math.SQRT2;

const FORMAT_OPTIONS: { value: FormatFilter; label: string }[] = [
  { value: "ALL", label: "All" },
  { value: "A5", label: "A5" },
  { value: "A4", label: "A4" },
];

const SORT_OPTIONS: { value: SortMode; label: string }[] = [
  { value: "recent", label: "Recent" },
  { value: "issue", label: "Issue #" },
];

let cachedIssues: ZineCatalogEntry[] | null = null;

export function LibraryRoute() {
  const navigate = useNavigate();
  const { captureCoverOrigin } = useStageTransition();

  const [issues, setIssues] = useState<ZineCatalogEntry[]>(() => {
    if (cachedIssues) return cachedIssues;
    const initial = getCatalogSource().getInitialCatalog?.();
    if (initial) {
      cachedIssues = initial.issues;
      return initial.issues;
    }
    return [];
  });
  const [loading, setLoading] = useState(() => cachedIssues === null);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [formatFilter, setFormatFilter] = useState<FormatFilter>("ALL");
  const [sortMode, setSortMode] = useState<SortMode>("recent");

  useEffect(() => {
    let cancelled = false;
    const source = getCatalogSource();

    source
      .listIssues()
      .then((catalog) => {
        cachedIssues = catalog.issues;
        if (!cancelled) {
          setIssues(catalog.issues);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Unable to load zine shelf.",
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const visibleIssues = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    const filtered = issues.filter((issue) => {
      if (formatFilter !== "ALL" && issue.format !== formatFilter) {
        return false;
      }
      if (!query) return true;

      const haystack = [
        issue.title,
        issue.subtitle ?? "",
        issue.description,
        issue.format,
        `no. ${String(issue.issueNumber).padStart(2, "0")}`,
        `issue ${issue.issueNumber}`,
      ]
        .join(" ")
        .toLowerCase();

      return haystack.includes(query);
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === "issue") {
        return a.issueNumber - b.issueNumber;
      }
      const timeDiff = Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
      if (!Number.isNaN(timeDiff) && timeDiff !== 0) {
        return timeDiff;
      }
      return b.issueNumber - a.issueNumber;
    });
  }, [issues, searchQuery, formatFilter, sortMode]);

  const handleOpenIssue = (
    entry: ZineCatalogEntry,
    rect: DOMRect,
    triggerEl: HTMLButtonElement | null,
  ) => {
    captureCoverOrigin(
      entry.slug,
      rect,
      entry.coverThumb,
      ISO_216_PORTRAIT_RATIO,
      triggerEl,
    );
    navigate(`/zine/${entry.slug}`);
  };

  const handlePrewarm = (slug: string) => {
    getCatalogSource().prewarmIssue?.(slug);
  };

  const hasActiveFilters =
    formatFilter !== "ALL" || searchQuery.trim().length > 0;

  return (
    <div className="min-h-dvh w-full bg-[var(--color-canvas)] text-[var(--color-ink)]">
      <div className="flex min-h-dvh w-full flex-col px-6 pb-14 pt-4 md:px-10">
        <h1 className="sr-only">Zine Shelf</h1>

        {/* Whisper-Minimal Full-Width Top Utility Bar */}
        <header
          aria-label="Shelf controls"
          className="mb-8 flex flex-col gap-3 border-b border-[var(--color-hairline)] pb-3.5 sm:flex-row sm:items-center sm:justify-between md:mb-10"
        >
          {/* Left: Subtle Search Input */}
          <div className="relative flex h-8 w-full items-center sm:max-w-[300px]">
            <Search
              aria-hidden="true"
              strokeWidth={1.5}
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--color-ink-muted)]"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search zines"
              aria-label="Search zines"
              className="zine-search-input h-8 w-full rounded-full border border-transparent bg-[var(--color-canvas-subtle)] pl-8 pr-7 text-[0.8125rem] font-normal text-[var(--color-ink)] placeholder:text-[var(--color-ink-muted)] focus:border-[var(--color-hairline)] focus:bg-[var(--color-paper)] focus:outline-none"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="zine-pill-btn absolute right-1.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-[var(--color-ink-muted)] hover:bg-[var(--color-canvas-subtle)] hover:text-[var(--color-ink)]"
              >
                <X strokeWidth={1.5} className="h-3 w-3" />
              </button>
            ) : null}
          </div>

          {/* Right: Compact Format Filter, Sort, and Subtle Count */}
          <div className="flex h-8 w-full items-center justify-between gap-x-2.5 whitespace-nowrap sm:w-auto sm:justify-end sm:gap-x-3.5">
            <div
              role="group"
              aria-label="Filter by paper format"
              className="inline-flex h-8 items-center gap-0.5"
            >
              {FORMAT_OPTIONS.map((option) => {
                const isActive = formatFilter === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setFormatFilter(option.value)}
                    className={`zine-pill-btn h-8 cursor-pointer rounded-full px-2.5 text-[0.75rem] font-medium leading-none sm:px-3 ${
                      isActive
                        ? "bg-[var(--color-canvas-subtle)] text-[var(--color-ink)]"
                        : "bg-transparent text-[var(--color-ink-muted)] hover:bg-[var(--color-canvas-subtle)]/60 hover:text-[var(--color-ink)]"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>

            <span
              aria-hidden="true"
              className="h-3.5 w-px shrink-0 bg-[var(--color-hairline)]"
            />

            <div className="flex h-8 items-center gap-1">
              <span className="mr-0.5 hidden text-[0.75rem] font-normal tracking-[0.02em] text-[var(--color-ink-muted)] sm:inline">
                Sort
              </span>
              <div
                role="group"
                aria-label="Sort issues"
                className="inline-flex h-8 items-center gap-0.5"
              >
                {SORT_OPTIONS.map((option) => {
                  const isActive = sortMode === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setSortMode(option.value)}
                      className={`zine-pill-btn h-8 cursor-pointer rounded-full px-2.5 text-[0.75rem] font-medium leading-none ${
                        isActive
                          ? "bg-[var(--color-canvas-subtle)] text-[var(--color-ink)]"
                          : "bg-transparent text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <span
              aria-hidden="true"
              className="hidden h-3.5 w-px shrink-0 bg-[var(--color-hairline)] sm:inline-block"
            />

            <span className="text-[0.75rem] font-normal tracking-[0.02em] text-[var(--color-ink-muted)] [font-variant-numeric:tabular-nums]">
              {loading
                ? "Loading…"
                : `${visibleIssues.length} ${visibleIssues.length === 1 ? "issue" : "issues"}`}
            </span>
          </div>
        </header>

        {/* Full-Width Curated Book Grid */}
        <main className="w-full flex-1">
          {error ? (
            <div
              role="alert"
              className="rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-6 py-8 text-center"
            >
              <p className="text-[0.9375rem] font-medium text-[var(--color-ink)]">
                Could not load zines
              </p>
              <p className="mt-1.5 text-[0.875rem] font-normal text-[var(--color-ink-muted)]">
                {error}
              </p>
            </div>
          ) : loading ? (
            <div
              aria-label="Loading zine shelf"
              className="grid grid-cols-1 gap-x-8 gap-y-12 sm:grid-cols-2 md:grid-cols-3 md:gap-x-10 lg:grid-cols-4 xl:grid-cols-5"
            >
              {[0, 1].map((slot) => (
                <div key={slot} className="flex flex-col">
                  <div className="aspect-[1/1.41421356] w-full rounded-[1.5px_4px_4px_1.5px] bg-[var(--color-canvas-subtle)]" />
                  <div className="mt-5 h-3 w-20 rounded bg-[var(--color-canvas-subtle)]" />
                  <div className="mt-2.5 h-5 w-44 rounded bg-[var(--color-canvas-subtle)]" />
                </div>
              ))}
            </div>
          ) : visibleIssues.length === 0 ? (
            <div className="py-20 text-center">
              <p className="text-[0.9375rem] font-medium text-[var(--color-ink)]">
                No matching zines
              </p>
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={() => {
                    setFormatFilter("ALL");
                    setSearchQuery("");
                  }}
                  className="zine-pill-btn mt-4 cursor-pointer rounded-full bg-[var(--color-canvas-subtle)] px-4 py-2 text-[0.75rem] font-medium text-[var(--color-ink)] hover:bg-[var(--color-canvas-subtle)]/80"
                >
                  Clear filters
                </button>
              ) : null}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-x-8 gap-y-12 sm:grid-cols-2 md:grid-cols-3 md:gap-x-10 lg:grid-cols-4 xl:grid-cols-5">
              {visibleIssues.map((entry, idx) => (
                <ZineCard
                  key={entry.slug}
                  entry={entry}
                  priority={idx < 4}
                  onOpen={handleOpenIssue}
                  onPrewarm={handlePrewarm}
                />
              ))}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

/**
 * Cloudflare Worker entrypoint for Digital Zine.
 *
 * Static assets are served by Workers Static Assets (`env.ASSETS`).
 * For `/zine/:slug` navigation requests, when `ZINE_CDN_URL` is configured,
 * this Worker fetches the issue manifest and injects per-issue OpenGraph and
 * Twitter Card metadata into the SPA shell using `HTMLRewriter`.
 */

interface AssetFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

interface WorkerEnv {
  ASSETS: AssetFetcher;
  ZINE_CDN_URL?: string;
}

interface ManifestMeta {
  title?: string;
  subtitle?: string;
  description?: string;
  cover?: {
    asset?: {
      full?: string;
      mobile?: string;
    };
  };
}

interface HtmlRewriterElement {
  append(content: string, options?: { html?: boolean }): void;
  remove(): void;
}

interface HtmlRewriterInstance {
  on(
    selector: string,
    handlers: { element(el: HtmlRewriterElement): void },
  ): HtmlRewriterInstance;
  transform(response: Response): Response;
}

declare const HTMLRewriter: new () => HtmlRewriterInstance;

const ZINE_ROUTE_RE = /^\/zine\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\/?$/i;

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function resolveAssetUrl(cdnBase: string, assetPath?: string): string | null {
  if (!assetPath) return null;
  if (/^https?:\/\//i.test(assetPath)) return assetPath;
  const normalizedBase = cdnBase.replace(/\/+$/, "");
  const normalizedPath = assetPath.replace(/^\/+/, "");
  return `${normalizedBase}/${normalizedPath}`;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const assetResponse = await env.ASSETS.fetch(request);

    if (request.method !== "GET" && request.method !== "HEAD") {
      return assetResponse;
    }

    const cdnUrl = env.ZINE_CDN_URL?.trim();
    if (!cdnUrl) {
      return assetResponse;
    }

    const url = new URL(request.url);
    const match = ZINE_ROUTE_RE.exec(url.pathname);
    if (!match) {
      return assetResponse;
    }

    const contentType = assetResponse.headers.get("content-type") ?? "";
    if (!assetResponse.ok || !contentType.includes("text/html")) {
      return assetResponse;
    }

    const slug = match[1].toLowerCase();
    const cdnBase = cdnUrl.replace(/\/+$/, "");
    const manifestUrl = `${cdnBase}/zines/${slug}/manifest.json`;

    try {
      const manifestRes = await fetch(manifestUrl, {
        signal: AbortSignal.timeout(1500),
      });
      if (!manifestRes.ok) {
        return assetResponse;
      }

      const manifest = (await manifestRes.json()) as ManifestMeta;
      const title = manifest.title?.trim();
      if (!title) {
        return assetResponse;
      }

      const description =
        manifest.description?.trim() ||
        manifest.subtitle?.trim() ||
        `Read ${title} in the Digital Zine archive.`;
      const imageUrl = resolveAssetUrl(
        cdnBase,
        manifest.cover?.asset?.mobile ?? manifest.cover?.asset?.full,
      );

      const metaTags = [
        `<meta property="og:type" content="article" />`,
        `<meta property="og:title" content="${escapeAttr(title)}" />`,
        `<meta property="og:description" content="${escapeAttr(description)}" />`,
        `<meta property="og:url" content="${escapeAttr(url.href)}" />`,
        `<meta name="twitter:card" content="${imageUrl ? "summary_large_image" : "summary"}" />`,
        `<meta name="twitter:title" content="${escapeAttr(title)}" />`,
        `<meta name="twitter:description" content="${escapeAttr(description)}" />`,
      ];

      if (imageUrl) {
        metaTags.push(
          `<meta property="og:image" content="${escapeAttr(imageUrl)}" />`,
          `<meta name="twitter:image" content="${escapeAttr(imageUrl)}" />`,
        );
      }

      return new HTMLRewriter()
        .on(
          'meta[property^="og:"], meta[name^="twitter:"]',
          {
            element(el) {
              el.remove();
            },
          },
        )
        .on("head", {
          element(el) {
            el.append(`\n    ${metaTags.join("\n    ")}\n  `, { html: true });
          },
        })
        .transform(assetResponse);
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "og-meta injection failed; falling back to static asset",
          slug,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return assetResponse;
    }
  },
};

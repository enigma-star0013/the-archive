import type React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { Link } from "react-router";
import type { OutgoingLink } from "../types";

const schema: any = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    img: [...(defaultSchema.attributes?.img || []), ["alt"], ["src"], ["title"], ["loading"], ["width"], ["height"]],
  },
  protocols: {
    ...(defaultSchema.protocols || {}),
    href: [...((defaultSchema.protocols?.href as string[]) || []), "wikilink"],
  },
};

function normTitle(input: string): string {
  return (input || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function preprocessWikilinks(source: string): string {
  return (source || "").replace(/\[\[([^\[\]\n\r]+?)\]\]/g, (_m, inner: string) => {
    const raw = String(inner).trim();
    if (!raw) return _m;
    return `[${raw}](wikilink:${encodeURIComponent(raw)})`;
  });
}

export function MarkdownView({ source, outgoingLinks = [], containerRef, onScroll }: { source: string; outgoingLinks?: OutgoingLink[]; containerRef?: React.Ref<HTMLDivElement>; onScroll?: React.UIEventHandler<HTMLDivElement> }) {
  const resolvedByNorm = new Map<string, { id: string } | { unresolved: true }>();
  for (const l of outgoingLinks) {
    resolvedByNorm.set(l.target_norm, l.target_note_id && l.target_live ? { id: l.target_note_id } : { unresolved: true });
  }
  return (
    <div ref={containerRef} onScroll={onScroll} className="rendered" data-testid="rendered-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, schema]]}
        urlTransform={(url) => url}
        components={{
          a({ href, children, ...props }) {
            if (href && href.startsWith("wikilink:")) {
              const raw = decodeURIComponent(href.slice("wikilink:".length));
              const r = resolvedByNorm.get(normTitle(raw));
              if (r && "id" in r) {
                return <Link to={`/notes/${r.id}`} className="wikilink" {...(props as any)}>{children}</Link>;
              }
              return <span className="wikilink unresolved" title="Unresolved note link" {...(props as any)}>{children}<span aria-hidden="true"> ?</span></span>;
            }
            return <a href={href} {...props}>{children}</a>;
          },
          img({ src, alt, ...props }) {
            const safeSrc = src && (src.startsWith("/api/media/") || src.startsWith("http://") || src.startsWith("https://")) ? src : "";
            return (
              <span className="md-image">
                <img src={safeSrc} alt={alt || ""} loading="lazy" {...(props as any)} />
                {alt ? <span className="md-image-caption meta">{alt}</span> : null}
              </span>
            );
          },
        }}
      >
        {preprocessWikilinks(source || "")}
      </ReactMarkdown>
    </div>
  );
}

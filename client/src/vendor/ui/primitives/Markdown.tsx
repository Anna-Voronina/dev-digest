import React from "react";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const SAFE_PROTOCOLS = /^(https?:|mailto:)/i;

/** Embeddings, overrides and isolates, which change the direction text is drawn in. */
const DIRECTION_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;

/**
 * Only absolute http(s)/mailto links, or relative/anchor ones, survive.
 * `defaultUrlTransform` already drops `javascript:`; this also drops `data:`,
 * `vbscript:`, `file:` and anything else unexpected.
 */
export function safeUrlTransform(url: string): string {
  const cleaned = defaultUrlTransform(url);
  if (!cleaned) return "";
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(cleaned);
  return !hasScheme || SAFE_PROTOCOLS.test(cleaned) ? cleaned : "";
}

type MarkdownVariant = "inline" | "document";

const INLINE_CODE_STYLE: React.CSSProperties = {
  fontSize: "0.92em",
  padding: "1px 6px",
  borderRadius: 4,
  background: "var(--bg-hover)",
  color: "var(--accent-text)",
};

const HEADING_STYLE: React.CSSProperties = {
  fontWeight: 700,
  letterSpacing: "-0.01em",
  color: "var(--text-primary)",
};

const LIST_STYLE: React.CSSProperties = {
  margin: "6px 0",
  paddingLeft: 20,
  display: "flex",
  flexDirection: "column",
  gap: 4,
};

const TABLE_CELL_STYLE: React.CSSProperties = {
  border: "1px solid var(--border)",
  padding: "6px 10px",
  textAlign: "left",
};

/** The text a reader sees inside a link, formatting included. */
function extractText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }

  if (Array.isArray(node)) {
    return node.map(extractText).join("");
  }

  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }

  return "";
}

/**
 * The same content without direction controls, for inside a link: a box can't protect
 * against one in its own text. Done on the parsed text, where entities are decoded.
 */
function removeDirectionControls(node: React.ReactNode): React.ReactNode {
  if (typeof node === "string") {
    return node.replace(DIRECTION_CONTROLS, "");
  }

  if (Array.isArray(node)) {
    return React.Children.map(node, removeDirectionControls);
  }

  if (React.isValidElement<{ children?: React.ReactNode }>(node) && node.props.children !== undefined) {
    return React.cloneElement(node, undefined, removeDirectionControls(node.props.children));
  }

  return node;
}

/**
 * A box of its own that always reads left to right. A direction override (U+202E,
 * also as an entity) earlier in the paragraph or inside the link text can't reach
 * into it, so an address is never drawn backwards. `unicode-bidi: isolate` isn't
 * enough: deep nesting exceeds its limit.
 */
const LTR_BOX_STYLE: React.CSSProperties = {
  display: "inline-block",
  direction: "ltr",
  maxWidth: "100%",
  verticalAlign: "top",
  overflowWrap: "anywhere",
};

/**
 * Whether the link text already is the address, also without the scheme that autolinks add.
 * Nothing is decoded on purpose: a bare URL with non-ASCII letters is followed by its
 * percent-encoded address, which exposes look-alike letters.
 */
function checkIsAddressShown(children: React.ReactNode, href: string): boolean {
  const text = extractText(children);

  return [text, `mailto:${text}`, `http://${text}`].includes(href);
}

/** A fenced or indented code block: it has a language class or, unlike inline code, ends with a newline. */
function checkIsBlockCode(className: string | undefined, children: React.ReactNode): boolean {
  if (className && className.startsWith("language-")) {
    return true;
  }

  return String(children).endsWith("\n");
}

/**
 * Block elements for a whole Markdown document, such as a skill body. Values
 * follow the design's skill preview (`MarkdownPreview` in screen_skills.jsx).
 * Tailwind's preflight strips heading sizes and list markers, so each one is
 * set here explicitly.
 */
const DOCUMENT_COMPONENTS: Components = {
  h1: ({ children }) => <h1 style={{ ...HEADING_STYLE, fontSize: 20, margin: "4px 0 10px" }}>{children}</h1>,
  h2: ({ children }) => <h2 style={{ ...HEADING_STYLE, fontSize: 15.5, margin: "18px 0 8px" }}>{children}</h2>,
  h3: ({ children }) => <h3 style={{ ...HEADING_STYLE, fontSize: 13.5, margin: "18px 0 8px" }}>{children}</h3>,
  h4: ({ children }) => <h4 style={{ ...HEADING_STYLE, fontSize: 13, margin: "14px 0 6px" }}>{children}</h4>,
  h5: ({ children }) => <h5 style={{ ...HEADING_STYLE, fontSize: 13, margin: "14px 0 6px" }}>{children}</h5>,
  h6: ({ children }) => <h6 style={{ ...HEADING_STYLE, fontSize: 13, margin: "14px 0 6px" }}>{children}</h6>,
  p: ({ children }) => (
    <p style={{ fontSize: 13, lineHeight: 1.6, color: "var(--text-secondary)", margin: "8px 0" }}>{children}</p>
  ),
  ul: ({ children }) => <ul style={{ ...LIST_STYLE, listStyleType: "disc" }}>{children}</ul>,
  ol: ({ children }) => <ol style={{ ...LIST_STYLE, listStyleType: "decimal" }}>{children}</ol>,
  li: ({ children }) => (
    <li style={{ fontSize: 13, lineHeight: 1.55, color: "var(--text-secondary)" }}>{children}</li>
  ),
  pre: ({ children }) => (
    <pre
      className="mono"
      style={{
        margin: "10px 0",
        padding: "12px 14px",
        fontSize: 12,
        lineHeight: 1.6,
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        overflowX: "auto",
        color: "var(--text-primary)",
      }}
    >
      {children}
    </pre>
  ),
  code: ({ className, children }) => {
    if (checkIsBlockCode(className, children)) {
      return <code className="mono">{children}</code>;
    }

    return (
      <code className="mono" style={INLINE_CODE_STYLE}>
        {children}
      </code>
    );
  },
  blockquote: ({ children }) => (
    <blockquote
      style={{
        margin: "10px 0",
        padding: "2px 12px",
        borderLeft: "3px solid var(--border-strong)",
        color: "var(--text-secondary)",
      }}
    >
      {children}
    </blockquote>
  ),
  hr: () => <hr style={{ margin: "16px 0", border: "none", borderTop: "1px solid var(--border)" }} />,
  table: ({ children }) => (
    // A wide table scrolls in this box, so its words aren't broken to make it fit.
    <div style={{ overflowX: "auto", overflowWrap: "normal", margin: "10px 0" }}>
      <table style={{ borderCollapse: "collapse", fontSize: 12.5 }}>{children}</table>
    </div>
  ),
  th: ({ children }) => <th style={{ ...TABLE_CELL_STYLE, fontWeight: 600 }}>{children}</th>,
  td: ({ children }) => <td style={TABLE_CELL_STYLE}>{children}</td>,
};

/** An HTML comment, also one that is never closed. The group keeps it when splitting. */
const HTML_COMMENT = /(<!--[\s\S]*?(?:-->|$))/;

/** The nodes that hold blocks, so HTML directly inside them stands alone. */
const BLOCK_PARENT_TYPES = new Set(["root", "blockquote", "listItem", "footnoteDefinition"]);

const COMMENT_STYLE = "font-size:11.5px;color:var(--text-secondary);white-space:pre-wrap";

/** The part of a Markdown syntax node that the comment plugin reads and writes. */
interface IMarkdownNode {
  type: string;
  value?: string;
  children?: IMarkdownNode[];
  data?: { hName: string; hProperties: object; hChildren: object[] };
}

/** The text of a piece of HTML, with each comment in a box of its own. All of it stays text. */
function buildCommentedText(html: string): object[] {
  // Splitting by a group puts the comments at the odd positions.
  return html.split(HTML_COMMENT).flatMap<object>((value, index) => {
    if (!value) {
      return [];
    }

    const text = { type: "text", value };

    return index % 2 === 0
      ? [text]
      : [{ type: "element", tagName: "span", properties: { className: ["mono"], style: COMMENT_STYLE }, children: [text] }];
  });
}

function markComments(parent: IMarkdownNode): void {
  for (const node of parent.children ?? []) {
    if (node.type !== "html" || !node.value?.includes("<!--")) {
      markComments(node);
      continue;
    }

    const isBlock = BLOCK_PARENT_TYPES.has(parent.type);

    // A type of its own, so the node becomes this element and not raw HTML.
    node.type = "htmlWithComment";
    node.data = {
      hName: isBlock ? "div" : "span",
      hProperties: isBlock ? { style: "margin:8px 0" } : {},
      hChildren: buildCommentedText(node.value),
    };
  }
}

/** Shows HTML comments as comments. They are never hidden: a review model reads them too. */
function remarkShowComments() {
  return markComments;
}

/**
 * Markdown renderer (replaces prototype mdLite). Inline + GFM.
 *
 * `variant="inline"` (default) styles only inline text, for short fragments
 * such as a finding's rationale. `variant="document"` also styles headings,
 * lists, code blocks, quotes and tables, for a whole document such as a skill.
 * It also shows HTML comments in small gray monospace text, and wraps long words.
 *
 * `showLinkAddresses` writes each link's full address after its text, so it is
 * visible before a click. Use it for text a model wrote: a manipulated answer
 * could carry private text in an address.
 *
 * `resolveLink` turns each safe link's address into the one that is opened, for example
 * to send a repository document's relative links to its host.
 *
 * Renders UNTRUSTED text — LLM rationale (which can be steered by prompt
 * injection in a PR diff), PR comments, repository docs. S4
 * (security hardening): an `<img>` would make the browser fetch an
 * attacker-chosen URL the moment the text is shown, and a URL can carry
 * whatever context the model was tricked into writing into it. Images are
 * therefore rendered as inert text with their URL visible, never loaded.
 */
export function Markdown({
  children,
  variant = "inline",
  showLinkAddresses = false,
  resolveLink,
}: {
  children?: string | null;
  variant?: MarkdownVariant;
  showLinkAddresses?: boolean;
  resolveLink?: (href: string) => string;
}) {
  if (!children) return null;
  const isDocument = variant === "document";
  const documentComponents = isDocument ? DOCUMENT_COMPONENTS : {};
  return (
    <div
      className="dd-md"
      // A long word in a document, such as a path in code, wraps instead of widening the page.
      style={{ fontSize: "inherit", lineHeight: 1.55, ...(isDocument ? { overflowWrap: "anywhere" } : {}) }}
    >
      <ReactMarkdown
        remarkPlugins={isDocument ? [remarkGfm, remarkShowComments] : [remarkGfm]}
        urlTransform={safeUrlTransform}
        components={{
          img: ({ alt, src }) => {
            // The alt text can be part of a link, and it is an attribute, not a child.
            const shownAlt = showLinkAddresses ? alt?.replace(DIRECTION_CONTROLS, "") : alt;

            return (
              <span className="mono" data-testid="md-image-placeholder" style={{ color: "var(--text-secondary)" }}>
                [image{shownAlt ? `: ${shownAlt}` : ""}]{typeof src === "string" && src ? ` (${src})` : ""}
              </span>
            );
          },
          p: ({ children }) => <p style={{ margin: "0 0 10px" }}>{children}</p>,
          strong: ({ children }) => (
            <strong style={{ fontWeight: 650, color: "var(--text-primary)" }}>{children}</strong>
          ),
          code: ({ children }) => (
            <code className="mono" style={INLINE_CODE_STYLE}>
              {children}
            </code>
          ),
          a: ({ children, href: safeHref }) => {
            // `safeUrlTransform` leaves an empty address for a link that isn't safe.
            const href = safeHref && resolveLink ? resolveLink(safeHref) : safeHref;
            const link = (
              <a
                href={href || undefined}
                target="_blank"
                rel="noopener noreferrer nofollow"
                style={{
                  color: "var(--accent-text)",
                  textDecoration: "underline",
                  ...(showLinkAddresses ? LTR_BOX_STYLE : {}),
                }}
              >
                {showLinkAddresses ? removeDirectionControls(children) : children}
              </a>
            );

            // `href` is the address the link opens.
            if (!showLinkAddresses || !href || checkIsAddressShown(children, href)) {
              return link;
            }

            // The outer box keeps the pair together, link first: without it, text around two
            // links can reorder the boxes, and one link's address stands next to the other.
            // The inner boxes keep right-to-left letters in the link text out of the address.
            return (
              <span style={LTR_BOX_STYLE}>
                {link}{" "}
                <span className="mono" style={{ ...LTR_BOX_STYLE, color: "var(--text-secondary)" }}>
                  ({href})
                </span>
              </span>
            );
          },
          ...documentComponents,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

import { parse, HTMLElement, NodeType, type Node } from "node-html-parser";
import { DdbClient } from "../api/client.js";
import { ENDPOINTS } from "../api/endpoints.js";
import { HttpError } from "../resilience/index.js";

const LIBRARY_TTL = 10 * 60 * 1000;
const CHAPTER_TTL = 30 * 60 * 1000;

export const DEFAULT_MAX_CHARS = 12_000;
export const MIN_MAX_CHARS = 1_000;
export const MAX_MAX_CHARS = 50_000;

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/i;
const ANCHOR_RE = /^[A-Za-z0-9_-]+$/;

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NAV", "HEADER", "FOOTER", "IMG", "SVG", "NOSCRIPT", "BUTTON", "FIGURE"]);
const HEADING_RE = /^H([1-6])$/;

function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

function clean(s: string): string {
  return s.replace(/ /g, " ").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Library listing
// ---------------------------------------------------------------------------

export interface LibraryBook {
  title: string;
  slug: string;
  ownership: string;
}

export function parseLibrary(html: string): LibraryBook[] {
  const root = parse(html);
  const books: LibraryBook[] = [];
  const seen = new Set<string>();
  for (const card of root.querySelectorAll("[data-testid='sourceCard']")) {
    const link = card.querySelector("a[class*='SourceCard_sourceTitle']") ?? card.querySelector("a[href*='/sources/']");
    const href = link?.getAttribute("href") ?? "";
    const m = href.match(/\/sources\/(?:dnd\/)?([^/?#]+)/);
    if (!link || !m || seen.has(m[1])) continue;
    seen.add(m[1]);
    books.push({
      title: clean(link.text),
      slug: m[1],
      ownership: clean(card.querySelector("p[class*='SourceCard_sourceSubtitle']")?.text ?? ""),
    });
  }
  return books;
}

export async function listLibrary(client: DdbClient) {
  const html = await client.getText(ENDPOINTS.library.sourcebooks(), "library:sourcebooks", LIBRARY_TTL);
  const books = parseLibrary(html);
  if (books.length === 0) {
    return textResult("No sourcebooks found. Your session may have expired; run `npm run setup` to log in again.");
  }
  const lines = [`Sourcebooks in your library (${books.length}):`, ""];
  for (const b of books) {
    lines.push(`- ${b.title} — slug: \`${b.slug}\`${b.ownership ? ` (${b.ownership})` : ""}`);
  }
  lines.push("", "Use read_book with a slug to see its chapters, then again with a chapter slug to read it.");
  return textResult(lines.join("\n"));
}

// ---------------------------------------------------------------------------
// Table of contents
// ---------------------------------------------------------------------------

export interface TocEntry {
  slug: string;
  title: string;
  anchors: { id: string; title: string }[];
}

export function parseToc(html: string, bookSlug: string): TocEntry[] {
  const root = parse(html);
  const entries = new Map<string, TocEntry>();
  const prefix = new RegExp(`^/sources/(?:dnd/)?${bookSlug.replace(/[^a-z0-9-]/gi, "")}/([^/?#]+)(?:#(.+))?$`, "i");
  for (const a of root.querySelectorAll("a")) {
    const m = (a.getAttribute("href") ?? "").match(prefix);
    if (!m) continue;
    const title = clean(a.text);
    if (!title) continue;
    let entry = entries.get(m[1]);
    if (!entry) {
      entry = { slug: m[1], title, anchors: [] };
      entries.set(m[1], entry);
    }
    if (m[2] && !entry.anchors.some((x) => x.id === m[2])) {
      entry.anchors.push({ id: m[2], title });
    }
  }
  return [...entries.values()];
}

// ---------------------------------------------------------------------------
// Chapter rendering
// ---------------------------------------------------------------------------

export interface Block {
  level?: number; // heading level, when this block is a heading
  id?: string;
  text: string;
}

function inline(node: Node): string {
  if (node.nodeType === NodeType.TEXT_NODE) return node.rawText.replace(/\s+/g, " ");
  if (!(node instanceof HTMLElement)) return "";
  if (SKIP_TAGS.has(node.tagName)) return "";
  if (node.tagName === "BR") return "\n";
  const inner = node.childNodes.map(inline).join("");
  if (!inner.trim()) return inner;
  if (node.tagName === "STRONG" || node.tagName === "B") return `**${inner.trim()}** `;
  if (node.tagName === "EM" || node.tagName === "I") return `*${inner.trim()}* `;
  return inner;
}

const BLOCK_TAGS = new Set([
  "DIV", "SECTION", "ARTICLE", "ASIDE", "BLOCKQUOTE", "UL", "OL", "DL", "TABLE", "THEAD", "TBODY",
  "P", "LI", "DD", "DT", "TR", "H1", "H2", "H3", "H4", "H5", "H6", "FIGCAPTION", "CAPTION",
]);

function renderTable(table: HTMLElement, captionIsHeading = false): string {
  const rows: string[] = [];
  const caption = table.querySelector("caption");
  if (caption && !captionIsHeading) rows.push(`**${clean(caption.text)}**`);
  let first = true;
  for (const tr of table.querySelectorAll("tr")) {
    const cells = tr.querySelectorAll("th, td").map((c) => clean(inline(c)).replace(/\|/g, "/"));
    if (cells.length === 0) continue;
    rows.push(`| ${cells.join(" | ")} |`);
    if (first) {
      rows.push(`| ${cells.map(() => "---").join(" | ")} |`);
      first = false;
    }
  }
  return rows.join("\n");
}

function walk(node: Node, blocks: Block[]): void {
  if (!(node instanceof HTMLElement)) {
    if (node.nodeType === NodeType.TEXT_NODE) {
      const t = clean(node.rawText);
      if (t) blocks.push({ text: t });
    }
    return;
  }
  if (SKIP_TAGS.has(node.tagName)) return;

  const h = node.tagName.match(HEADING_RE);
  if (h) {
    const text = clean(inline(node));
    if (text) blocks.push({ level: Number(h[1]), id: node.getAttribute("id") || undefined, text });
    return;
  }
  if (node.tagName === "TABLE") {
    // Some tables carry their section heading (with an anchor id) inside the caption.
    const captionHeading = node.querySelector("caption")?.querySelector("h1, h2, h3, h4, h5, h6");
    if (captionHeading) {
      const text = clean(inline(captionHeading));
      if (text) {
        blocks.push({ level: Number(captionHeading.tagName[1]), id: captionHeading.getAttribute("id") || undefined, text });
      }
    }
    const t = renderTable(node, !!captionHeading);
    if (t) blocks.push({ text: t });
    return;
  }
  if (node.tagName === "LI") {
    const t = clean(inline(node));
    if (t) blocks.push({ text: `- ${t}` });
    return;
  }
  if (node.tagName === "P" || node.tagName === "FIGCAPTION" || node.tagName === "DT" || node.tagName === "DD") {
    const t = clean(inline(node));
    if (t) blocks.push({ text: t });
    return;
  }
  // Container: recurse. A container with only inline children is rendered as one block.
  const hasBlockChild = node.childNodes.some((c) => c instanceof HTMLElement && (BLOCK_TAGS.has(c.tagName) || c.querySelector("p, h1, h2, h3, h4, h5, h6, table, li")));
  if (!hasBlockChild) {
    const t = clean(inline(node));
    if (t) blocks.push({ text: t });
    return;
  }
  for (const child of node.childNodes) walk(child, blocks);
}

export function renderChapterBlocks(html: string): Block[] {
  const root = parse(html);
  const container =
    root.querySelector(".p-article-content") ?? root.querySelector("article") ?? null;
  if (!container) return [];
  const blocks: Block[] = [];
  walk(container, blocks);
  return blocks;
}

function blocksToText(blocks: Block[]): string {
  return blocks
    .map((b) => (b.level ? `${"#".repeat(b.level)} ${b.text}${b.id ? ` {#${b.id}}` : ""}` : b.text))
    .join("\n\n");
}

/** Keep the heading with the given id and everything under it. */
export function sliceSection(blocks: Block[], sectionId: string): Block[] | null {
  const start = blocks.findIndex((b) => b.level && b.id === sectionId);
  if (start === -1) return null;
  const level = blocks[start].level!;
  let end = blocks.length;
  for (let i = start + 1; i < blocks.length; i++) {
    const l = blocks[i].level;
    if (l && l <= level) {
      end = i;
      break;
    }
  }
  return blocks.slice(start, end);
}

// ---------------------------------------------------------------------------
// read_book
// ---------------------------------------------------------------------------

export interface ReadBookParams {
  book: string;
  chapter?: string;
  section?: string;
  offset?: number;
  maxChars?: number;
}

export async function readBook(client: DdbClient, params: ReadBookParams) {
  try {
    return await readBookInner(client, params);
  } catch (error) {
    if (error instanceof HttpError && (error.statusCode === 404 || error.statusCode === 403)) {
      const what = params.chapter ? `chapter "${params.chapter}" of "${params.book}"` : `book "${params.book}"`;
      return textResult(
        `Could not open ${what} (${error.statusCode}). Check the slug with list_library${params.chapter ? " / read_book" : ""}, and that it is in your library.`,
      );
    }
    throw error;
  }
}

async function readBookInner(client: DdbClient, params: ReadBookParams) {
  const book = params.book.trim();
  if (!SLUG_RE.test(book)) {
    return textResult(`Invalid book slug "${params.book}". Use list_library to find valid slugs (e.g. "scag").`);
  }

  // `chapter` may be given as "chapter-slug#SectionId"
  let chapter = params.chapter?.trim() || undefined;
  let section = params.section?.trim() || undefined;
  if (chapter?.includes("#")) {
    const [c, s] = chapter.split("#", 2);
    chapter = c || undefined;
    section = section ?? (s || undefined);
  }
  if (chapter && !SLUG_RE.test(chapter)) {
    return textResult(`Invalid chapter slug "${params.chapter}". Call read_book with only the book to see its chapters.`);
  }
  if (section && !ANCHOR_RE.test(section)) {
    return textResult(`Invalid section id "${section}".`);
  }
  if (section && !chapter) {
    return textResult("A section id needs a chapter. Pass chapter as well.");
  }

  if (!chapter) {
    const html = await client.getText(ENDPOINTS.library.book(book), `book-toc:${book}`, CHAPTER_TTL);
    const toc = parseToc(html, book);
    if (toc.length === 0) {
      return textResult(`No chapters found for "${book}". Check the slug with list_library, and that the book is in your library.`);
    }
    const lines = [`Chapters in ${book}:`, ""];
    for (const c of toc) {
      lines.push(`- ${c.title} — chapter: \`${c.slug}\``);
      for (const a of c.anchors) lines.push(`    - ${a.title} — section: \`${a.id}\``);
    }
    lines.push("", "Call read_book with book and chapter (optionally section) to read it.");
    return textResult(lines.join("\n"));
  }

  const html = await client.getText(ENDPOINTS.library.chapter(book, chapter), `book-chapter:${book}:${chapter}`, CHAPTER_TTL);
  let blocks = renderChapterBlocks(html);
  if (blocks.length === 0) {
    return textResult(
      `No readable content for ${book}/${chapter}. The book may not be in your library, or the chapter slug is wrong.`,
    );
  }
  if (section) {
    const sliced = sliceSection(blocks, section);
    if (!sliced) {
      const ids = blocks.filter((b) => b.level && b.id).map((b) => b.id).slice(0, 120).join(", ");
      return textResult(`Section "${section}" not found in ${book}/${chapter}. Available section ids: ${ids}`);
    }
    blocks = sliced;
  }

  const full = blocksToText(blocks);
  const max = Math.min(MAX_MAX_CHARS, Math.max(MIN_MAX_CHARS, Math.floor(params.maxChars ?? DEFAULT_MAX_CHARS)));
  const offset = Math.max(0, Math.floor(params.offset ?? 0));
  if (offset >= full.length && full.length > 0) {
    return textResult(`Offset ${offset} is past the end (${full.length} characters).`);
  }
  const slice = full.slice(offset, offset + max);
  const end = offset + slice.length;
  const header = `${book}/${chapter}${section ? `#${section}` : ""}`;
  const footer =
    end < full.length
      ? `\n\n[Characters ${offset + 1}–${end} of ${full.length}. Call again with offset=${end} to continue.]`
      : `\n\n[Characters ${offset + 1}–${end} of ${full.length}. End of ${section ? "section" : "chapter"}.]`;
  return textResult(`# ${header}\n\n${slice}${footer}`);
}

// ---------------------------------------------------------------------------
// search_book
// ---------------------------------------------------------------------------

export const SEARCH_MAX_CHAPTERS = 40;
export const SEARCH_DEFAULT_RESULTS = 10;
export const SEARCH_MAX_RESULTS = 25;
const SNIPPET_RADIUS = 110;

export interface SearchBookParams {
  book: string;
  query: string;
  maxResults?: number;
}

export interface SearchHit {
  chapter: string;
  section?: string;
  sectionTitle?: string;
  snippet: string;
}

export function findHits(blocks: Block[], chapter: string, needle: string): SearchHit[] {
  const lower = needle.toLowerCase();
  const hits: SearchHit[] = [];
  let section: { id?: string; text: string } | undefined;
  for (const b of blocks) {
    if (b.level) {
      if (b.id) section = { id: b.id, text: b.text };
      // A heading that matches counts as a hit on its own.
    }
    const idx = b.text.toLowerCase().indexOf(lower);
    if (idx === -1) continue;
    const start = Math.max(0, idx - SNIPPET_RADIUS);
    const end = Math.min(b.text.length, idx + needle.length + SNIPPET_RADIUS);
    hits.push({
      chapter,
      section: section?.id,
      sectionTitle: section?.text,
      snippet: `${start > 0 ? "…" : ""}${b.text.slice(start, end)}${end < b.text.length ? "…" : ""}`,
    });
  }
  return hits;
}

/**
 * Search one owned book for a term. Reads the book's chapters on demand (cached)
 * and returns only short snippets with where to read more; it never returns whole chapters.
 */
export async function searchBook(client: DdbClient, params: SearchBookParams) {
  const book = params.book.trim();
  const query = params.query.trim();
  if (!SLUG_RE.test(book)) {
    return textResult(`Invalid book slug "${params.book}". Use list_library to find valid slugs.`);
  }
  if (query.length < 3) {
    return textResult("Search text must be at least 3 characters.");
  }
  const maxResults = Math.min(SEARCH_MAX_RESULTS, Math.max(1, Math.floor(params.maxResults ?? SEARCH_DEFAULT_RESULTS)));

  try {
    const tocHtml = await client.getText(ENDPOINTS.library.book(book), `book-toc:${book}`, CHAPTER_TTL);
    const toc = parseToc(tocHtml, book).slice(0, SEARCH_MAX_CHAPTERS);
    if (toc.length === 0) {
      return textResult(`No chapters found for "${book}". Check the slug with list_library.`);
    }

    const hits: SearchHit[] = [];
    let total = 0;
    let unreadable = 0;
    for (const entry of toc) {
      let blocks: Block[];
      try {
        const html = await client.getText(
          ENDPOINTS.library.chapter(book, entry.slug),
          `book-chapter:${book}:${entry.slug}`,
          CHAPTER_TTL,
        );
        blocks = renderChapterBlocks(html);
      } catch {
        unreadable++;
        continue;
      }
      const found = findHits(blocks, entry.slug, query);
      total += found.length;
      for (const h of found) if (hits.length < maxResults) hits.push(h);
    }

    if (total === 0) {
      return textResult(`No matches for "${query}" in ${book}.${unreadable ? ` (${unreadable} chapter(s) could not be read.)` : ""}`);
    }
    const lines = [`${total} match(es) for "${query}" in ${book}; showing ${hits.length}:`, ""];
    for (const h of hits) {
      const where = h.section ? `${h.chapter}#${h.section}${h.sectionTitle ? ` (${h.sectionTitle})` : ""}` : h.chapter;
      lines.push(`- **${where}**`, `  ${h.snippet}`);
    }
    if (total > hits.length) lines.push("", `${total - hits.length} more not shown; narrow the search text or raise max_results.`);
    lines.push("", "Use read_book with the chapter and section ids above to read in full.");
    if (unreadable) lines.push(`(${unreadable} chapter(s) could not be read.)`);
    return textResult(lines.join("\n"));
  } catch (error) {
    if (error instanceof HttpError && (error.statusCode === 404 || error.statusCode === 403)) {
      return textResult(`Could not open book "${book}" (${error.statusCode}). Check the slug with list_library.`);
    }
    throw error;
  }
}

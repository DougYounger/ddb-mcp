import { describe, it, expect, beforeEach, vi } from "vitest";
import { listLibrary, readBook, searchBook, findHits, parseLibrary, parseToc, sliceSection, renderChapterBlocks } from "../../src/tools/library.js";
import { DdbClient } from "../../src/api/client.js";
import { HttpError } from "../../src/resilience/index.js";

const libraryHtml = `
<html><body>
  <div data-testid="sourceCard">
    <a class="SourceCard_sourceTitle__x1" href="/sources/dnd/scag">Sword Coast Adventurer’s Guide</a>
    <p class="SourceCard_sourceSubtitle__y2">Purchased</p>
  </div>
  <div data-testid="sourceCard">
    <a class="SourceCard_sourceTitle__x1" href="/sources/dnd/phb-2024">Player's Handbook (2024)</a>
    <p class="SourceCard_sourceSubtitle__y2">Shared with me</p>
  </div>
  <div data-testid="sourceCard">
    <a class="SourceCard_sourceTitle__x1" href="/sources/dnd/scag">Sword Coast Adventurer’s Guide</a>
  </div>
</body></html>`;

const tocHtml = `
<html><body>
  <a href="/sources/scag/welcome-to-the-realms">Welcome to the Realms</a>
  <a href="/sources/scag/welcome-to-the-realms#TheGodsofFaerun">The Gods of Faerûn</a>
  <a href="/sources/scag/races-of-the-realms">Races of the Realms</a>
  <a href="/sources/phb/other-book">Not this book</a>
  <a href="/sources/scag/welcome-to-the-realms">Welcome to the Realms</a>
</body></html>`;

const chapterHtml = `
<html><body>
  <header><h2>Site nav heading</h2></header>
  <article class="p-article">
    <div class="p-article-content">
      <h1 id="Ch1">Chapter 1: Welcome</h1>
      <p>Intro with <strong>bold</strong> and <em>italic</em> text.</p>
      <h2 id="Coast">The Sword Coast</h2>
      <p>Coast text.</p>
      <h3 id="Alliance">The Lords’ Alliance</h3>
      <p>Alliance text.</p>
      <h2 id="Toril">Toril</h2>
      <ul><li>First item</li><li>Second item</li></ul>
      <table><caption>Gods</caption><thead><tr><th>God</th><th>Domain</th></tr></thead>
        <tbody><tr><td>Kelemvor</td><td>Death</td></tr></tbody></table>
      <script>alert(1)</script>
    </div>
  </article>
</body></html>`;

describe("library parsing", () => {
  it("parses owned books and de-duplicates", () => {
    const books = parseLibrary(libraryHtml);
    expect(books).toEqual([
      { title: "Sword Coast Adventurer’s Guide", slug: "scag", ownership: "Purchased" },
      { title: "Player's Handbook (2024)", slug: "phb-2024", ownership: "Shared with me" },
    ]);
  });

  it("parses chapters and anchors for one book only", () => {
    const toc = parseToc(tocHtml, "scag");
    expect(toc.map((t) => t.slug)).toEqual(["welcome-to-the-realms", "races-of-the-realms"]);
    expect(toc[0].anchors).toEqual([{ id: "TheGodsofFaerun", title: "The Gods of Faerûn" }]);
  });

  it("renders chapter content without nav or scripts", () => {
    const blocks = renderChapterBlocks(chapterHtml);
    const text = blocks.map((b) => b.text).join("\n");
    expect(text).not.toContain("Site nav heading");
    expect(text).not.toContain("alert");
    expect(text).toContain("**bold**");
    expect(text).toContain("- First item");
    expect(text).toContain("| Kelemvor | Death |");
  });

  it("slices a section up to the next heading of equal or higher level", () => {
    const blocks = renderChapterBlocks(chapterHtml);
    const coast = sliceSection(blocks, "Coast")!;
    expect(coast.map((b) => b.text)).toEqual(["The Sword Coast", "Coast text.", "The Lords’ Alliance", "Alliance text."]);
    expect(sliceSection(blocks, "Alliance")!.map((b) => b.text)).toEqual(["The Lords’ Alliance", "Alliance text."]);
    expect(sliceSection(blocks, "Missing")).toBeNull();
  });
});

describe("library tools", () => {
  let getText: ReturnType<typeof vi.fn>;
  let client: DdbClient;

  beforeEach(() => {
    getText = vi.fn();
    client = { getText } as unknown as DdbClient;
  });

  const text = (r: { content: { text: string }[] }) => r.content[0].text;

  it("listLibrary lists slugs", async () => {
    getText.mockResolvedValue(libraryHtml);
    const out = text(await listLibrary(client));
    expect(out).toContain("`scag`");
    expect(out).toContain("`phb-2024`");
    expect(getText.mock.calls[0][0]).toContain("/en/library?type=sourcebooks");
  });

  it("listLibrary reports an empty/expired result", async () => {
    getText.mockResolvedValue("<html></html>");
    expect(text(await listLibrary(client))).toContain("No sourcebooks found");
  });

  it("readBook without chapter shows the table of contents", async () => {
    getText.mockResolvedValue(tocHtml);
    const out = text(await readBook(client, { book: "scag" }));
    expect(out).toContain("`welcome-to-the-realms`");
    expect(out).toContain("`TheGodsofFaerun`");
    expect(getText.mock.calls[0][0]).toBe("https://www.dndbeyond.com/sources/dnd/scag");
  });

  it("readBook returns chapter text with heading ids", async () => {
    getText.mockResolvedValue(chapterHtml);
    const out = text(await readBook(client, { book: "scag", chapter: "welcome" }));
    expect(out).toContain("## The Sword Coast {#Coast}");
    expect(out).toContain("End of chapter");
    expect(getText.mock.calls[0][0]).toBe("https://www.dndbeyond.com/sources/dnd/scag/welcome");
  });

  it("accepts chapter#Section and returns only that section", async () => {
    getText.mockResolvedValue(chapterHtml);
    const out = text(await readBook(client, { book: "scag", chapter: "welcome#Alliance" }));
    expect(out).toContain("Alliance text.");
    expect(out).not.toContain("Coast text.");
    expect(out).toContain("End of section");
  });

  it("pages with offset and clamps max_chars", async () => {
    const long = `<div class="p-article-content"><p>${"a".repeat(3000)}</p></div>`;
    getText.mockResolvedValue(long);
    const first = text(await readBook(client, { book: "b", chapter: "c", maxChars: 10 })); // clamped to 1000
    expect(first).toContain("Characters 1–1000 of 3000");
    expect(first).toContain("offset=1000");
    const next = text(await readBook(client, { book: "b", chapter: "c", maxChars: 1000, offset: 2000 }));
    expect(next).toContain("Characters 2001–3000 of 3000");
    expect(next).toContain("End of chapter");
    const past = text(await readBook(client, { book: "b", chapter: "c", offset: 99999 }));
    expect(past).toContain("past the end");
  });

  it("reports unknown sections with available ids", async () => {
    getText.mockResolvedValue(chapterHtml);
    const out = text(await readBook(client, { book: "scag", chapter: "welcome", section: "Nope" }));
    expect(out).toContain("not found");
    expect(out).toContain("Coast");
  });

  it("rejects slugs that could alter the URL", async () => {
    expect(text(await readBook(client, { book: "../etc" }))).toContain("Invalid book slug");
    expect(text(await readBook(client, { book: "scag", chapter: "a/b" }))).toContain("Invalid chapter slug");
    expect(text(await readBook(client, { book: "scag", chapter: "a", section: "x y" }))).toContain("Invalid section id");
    expect(text(await readBook(client, { book: "scag", section: "x" }))).toContain("needs a chapter");
    expect(getText).not.toHaveBeenCalled();
  });

  it("reports empty chapter content", async () => {
    getText.mockResolvedValue("<html><body>nothing</body></html>");
    expect(text(await readBook(client, { book: "scag", chapter: "x" }))).toContain("No readable content");
  });
});

const captionHeadingHtml = `<div class="p-article-content">
  <h3 id="Gods">Gods</h3><p>Intro.</p>
  <table><caption><h4 id="DwarvenPantheon">The Dwarven Pantheon</h4></caption>
    <thead><tr><th>Deity</th><th>Domain</th></tr></thead>
    <tbody><tr><td>Moradin</td><td>Creation</td></tr></tbody></table>
  <h3 id="After">After</h3><p>Later.</p></div>`;

describe("table caption headings", () => {
  it("exposes a heading placed inside a table caption as its own section", () => {
    const blocks = renderChapterBlocks(captionHeadingHtml);
    const sec = sliceSection(blocks, "DwarvenPantheon")!;
    expect(sec.map((b) => b.text)).toEqual(["The Dwarven Pantheon", "| Deity | Domain |\n| --- | --- |\n| Moradin | Creation |"]);
  });
});

describe("friendly errors and search", () => {
  const text = (r: { content: { text: string }[] }) => r.content[0].text;

  it("turns a 404 into a readable message", async () => {
    const client = { getText: vi.fn().mockRejectedValue(new HttpError("nope", 404)) } as unknown as DdbClient;
    expect(text(await readBook(client, { book: "zzz" }))).toContain('Could not open book "zzz" (404)');
    expect(text(await searchBook(client, { book: "zzz", query: "moradin" }))).toContain("Could not open book");
  });

  it("findHits returns snippets with the nearest section", () => {
    const blocks = renderChapterBlocks(chapterHtml);
    const hits = findHits(blocks, "welcome", "alliance text");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ chapter: "welcome", section: "Alliance" });
  });

  it("searchBook scans chapters, caps results and never returns full chapters", async () => {
    const chapterBody = (word: string) =>
      `<div class="p-article-content"><h2 id="S">Sec</h2><p>${"x ".repeat(300)}Moradin ${word} ${"y ".repeat(300)}</p><p>Moradin again</p></div>`;
    const getText = vi.fn(async (url: string) => {
      if (url.endsWith("/sources/dnd/b")) return '<a href="/sources/b/one">One</a><a href="/sources/b/two">Two</a>';
      return chapterBody(url.endsWith("one") ? "first" : "second");
    });
    const client = { getText } as unknown as DdbClient;
    const out = text(await searchBook(client, { book: "b", query: "moradin", maxResults: 3 }));
    expect(out).toContain("4 match(es)");
    expect(out).toContain("showing 3");
    expect(out).toContain("one#S (Sec)");
    expect(out).toContain("1 more not shown");
    expect(out.length).toBeLessThan(2000);
  });

  it("searchBook validates input and reports no matches", async () => {
    const getText = vi.fn(async (url: string) =>
      url.endsWith("/sources/dnd/b") ? '<a href="/sources/b/one">One</a>' : '<div class="p-article-content"><p>nothing</p></div>');
    const client = { getText } as unknown as DdbClient;
    expect(text(await searchBook(client, { book: "b", query: "ab" }))).toContain("at least 3");
    expect(text(await searchBook(client, { book: "../x", query: "abc" }))).toContain("Invalid book slug");
    expect(text(await searchBook(client, { book: "b", query: "moradin" }))).toContain("No matches");
  });
});

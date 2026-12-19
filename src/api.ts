import { requestUrl } from "obsidian";
import type { BookMeta, Provider, SearchMode } from "./types";

type Mode = Exclude<SearchMode, "auto">;

const stripIsbn = (s: string) => s.replace(/[-\s]/g, "");
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function looksLikeIsbn(q: string): boolean {
  return /^(\d{9}[\dXx]|\d{13})$/.test(stripIsbn(q));
}

/** Searches the preferred provider first and falls back to the other if there are no hits. */
export async function searchBooks(
  query: string,
  mode: SearchMode,
  provider: Provider,
  googleKey?: string
): Promise<BookMeta[]> {
  const q = query.trim();
  if (!q) return [];
  const m: Mode = mode === "auto" ? (looksLikeIsbn(q) ? "isbn" : "all") : mode;
  const order = provider === "openlibrary" ? [openLibrary, googleBooks] : [googleBooks, openLibrary];

  for (const fn of order) {
    try {
      const hits = await fn(q, m, googleKey);
      if (hits.length) return hits;
    } catch (e) {
      console.warn("[book-shelf] provider failed", e);
    }
  }
  return [];
}

// ---------- response shapes (only the fields we read) ----------

interface OLDoc {
  key?: string;
  title?: string;
  subtitle?: string;
  author_name?: string[];
  first_publish_year?: number;
  isbn?: string[];
  number_of_pages_median?: number;
  cover_i?: number;
  publisher?: string[];
  subject?: string[];
}

interface GVolume {
  id?: string;
  volumeInfo?: {
    title?: string;
    subtitle?: string;
    authors?: string[];
    publisher?: string;
    publishedDate?: string;
    pageCount?: number;
    description?: string;
    categories?: string[];
    industryIdentifiers?: { type: string; identifier: string }[];
    imageLinks?: { thumbnail?: string; smallThumbnail?: string };
  };
}

type TextOrValue = string | { value?: string } | undefined;
const textOf = (v: TextOrValue): string | undefined => (typeof v === "string" ? v : v?.value);

// ---------- text helpers ----------

const NOISE = /accessible|daisy|large type|open library|reading level|new york times|nyt|lending|overdrive|internet archive|protected/i;

/** Open Library subjects are noisy; keep a few short, readable genre-like ones. */
export function cleanGenres(list: string[] | undefined, max = 4): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list ?? []) {
    const g = raw.trim();
    if (!g || g.length > 30 || NOISE.test(g) || /[:\d]/.test(g)) continue;
    const key = g.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(g.charAt(0).toUpperCase() + g.slice(1));
    if (out.length >= max) break;
  }
  return out;
}

function stripHtml(s?: string): string | undefined {
  if (!s) return undefined;
  const t = s
    .replace(/<br\s*\/?>|<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return t || undefined;
}

function cleanBio(s?: string): string | undefined {
  if (!s) return undefined;
  let t = s.replace(/\r/g, "").split(/\n-{3,}|\n\[\d+\]:/)[0] ?? "";
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\[\d+\]/g, "$1").replace(/\(\s*\)/g, "").replace(/\*+/g, "").trim();
  if (!t) return undefined;
  return t.length > 1800 ? t.slice(0, 1800).replace(/\s+\S*$/, "") + "…" : t;
}

// ---------- providers ----------

export async function openLibrary(q: string, mode: Mode): Promise<BookMeta[]> {
  const p = new URLSearchParams({
    limit: "20",
    fields: "key,title,subtitle,author_name,first_publish_year,isbn,number_of_pages_median,cover_i,publisher,subject",
  });
  if (mode === "title") p.set("title", q);
  else if (mode === "author") p.set("author", q);
  else if (mode === "isbn") p.set("isbn", stripIsbn(q));
  else p.set("q", q); // "all": matches title and author together

  const res = await requestUrl({ url: `https://openlibrary.org/search.json?${p}` });
  const docs = ((res.json as { docs?: OLDoc[] }).docs ?? []);

  return docs
    .filter((d): d is OLDoc & { title: string } => !!d.title)
    .map((d): BookMeta => {
      const isbns = d.isbn;
      const isbn = mode === "isbn" ? stripIsbn(q) : isbns?.find((i) => i.length === 13) ?? isbns?.[0];
      // default=false makes the API 404 instead of returning a 1x1 placeholder.
      const coverUrl = d.cover_i
        ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg?default=false`
        : isbn
        ? `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`
        : undefined;
      return {
        title: d.title,
        subtitle: d.subtitle,
        authors: d.author_name ?? [],
        isbn,
        publisher: d.publisher?.[0],
        year: d.first_publish_year,
        pages: d.number_of_pages_median,
        genres: cleanGenres(d.subject),
        coverUrl,
        source: "openlibrary",
        sourceId: d.key,
      };
    });
}

export async function googleBooks(q: string, mode: Mode, key?: string): Promise<BookMeta[]> {
  const prefix = { all: "", title: "intitle:", author: "inauthor:", isbn: "isbn:" }[mode];
  const p = new URLSearchParams({
    q: prefix + (mode === "isbn" ? stripIsbn(q) : q),
    maxResults: "20",
    printType: "books",
  });
  if (key) p.set("key", key);

  const res = await requestUrl({ url: `https://www.googleapis.com/books/v1/volumes?${p}` });
  const items = ((res.json as { items?: GVolume[] }).items ?? []);

  return items
    .filter((it): it is GVolume & { volumeInfo: NonNullable<GVolume["volumeInfo"]> & { title: string } } => !!it.volumeInfo?.title)
    .map((it): BookMeta => {
      const v = it.volumeInfo;
      const ids = v.industryIdentifiers ?? [];
      const isbn = (ids.find((i) => i.type === "ISBN_13") ?? ids.find((i) => i.type === "ISBN_10"))?.identifier;
      const thumb = v.imageLinks?.thumbnail ?? v.imageLinks?.smallThumbnail;
      const cats: string[] = [];
      (v.categories ?? []).forEach((c) => cats.push(...c.split("/")));
      return {
        title: v.title,
        subtitle: v.subtitle,
        authors: v.authors ?? [],
        isbn,
        publisher: v.publisher,
        year: v.publishedDate ? parseInt(v.publishedDate, 10) || undefined : undefined,
        pages: v.pageCount || undefined,
        description: stripHtml(v.description),
        genres: cleanGenres(cats),
        coverUrl: thumb?.replace("http://", "https://").replace("&edge=curl", "").replace("zoom=1", "zoom=2"),
        source: "google",
        sourceId: it.id,
      };
    });
}

// ---------- book details (summary, genres) ----------

export interface Details {
  summary?: string;
  genres?: string[];
}

async function workDescription(key: string): Promise<string | undefined> {
  const res = await requestUrl({ url: `https://openlibrary.org${key}.json`, throw: false });
  if (res.status !== 200) return undefined;
  const data = res.json as { description?: TextOrValue } | null;
  return stripHtml(textOf(data?.description));
}

/** Finds a summary and genres. Returns null if every request failed (e.g. offline). */
export async function lookupDetails(
  title: string,
  authors: string[],
  isbn: string | undefined,
  googleKey?: string
): Promise<Details | null> {
  const mode: Mode = isbn ? "isbn" : "all";
  const q = isbn ?? `${title} ${authors[0] ?? ""}`.trim();
  const pick = (hits: BookMeta[]) => hits.find((h) => norm(h.title).startsWith(norm(title))) ?? hits[0];
  const out: Details = {};
  let ok = false;

  try {
    const h = pick(await googleBooks(q, mode, googleKey));
    ok = true;
    if (h) {
      out.summary = h.description;
      out.genres = h.genres;
    }
  } catch { /* try the other provider */ }

  if (!out.summary || !out.genres?.length) {
    try {
      const h = pick(await openLibrary(q, mode));
      ok = true;
      if (h) {
        if (!out.genres?.length) out.genres = h.genres;
        if (!out.summary && h.sourceId?.startsWith("/works/")) out.summary = await workDescription(h.sourceId);
      }
    } catch { /* keep what we have */ }
  }
  return ok ? out : null;
}

// ---------- author info (bio, photo) ----------

export interface AuthorInfo {
  bio?: string;
  /** Candidate photo URLs, best first. */
  photoUrls: string[];
}

const WRITER = /writer|author|novelist|poet|playwright|journalist|essayist|historian|scholar|professor|philosopher|screenwriter|biographer|critic|scientist|physician|psychologist/i;

/** Looks up an author on Open Library, then Wikipedia. Returns null if every request failed. */
export async function lookupAuthor(name: string): Promise<AuthorInfo | null> {
  const out: AuthorInfo = { photoUrls: [] };
  let ok = false;

  try {
    const s = await requestUrl({ url: `https://openlibrary.org/search/authors.json?q=${encodeURIComponent(name)}` });
    ok = true;
    const doc = ((s.json as { docs?: { key?: string; name?: string }[] }).docs ?? []).find((d) => norm(d.name ?? "") === norm(name));
    if (doc?.key) {
      out.photoUrls.push(`https://covers.openlibrary.org/a/olid/${doc.key}-L.jpg?default=false`);
      const a = await requestUrl({ url: `https://openlibrary.org/authors/${doc.key}.json`, throw: false });
      if (a.status === 200) out.bio = cleanBio(textOf((a.json as { bio?: TextOrValue }).bio));
    }
  } catch { /* fall through to Wikipedia */ }

  try {
    const title = encodeURIComponent(name.replace(/ /g, "_"));
    const w = await requestUrl({ url: `https://en.wikipedia.org/api/rest_v1/page/summary/${title}`, throw: false });
    if (w.status === 200) {
      ok = true;
      const j = w.json as {
        type?: string;
        description?: string;
        extract?: string;
        thumbnail?: { source?: string };
        originalimage?: { source?: string };
      };
      if (j.type === "standard" && WRITER.test(j.description ?? "")) {
        if (!out.bio) out.bio = cleanBio(j.extract);
        const img = j.thumbnail?.source ?? j.originalimage?.source;
        if (img) out.photoUrls.push(img);
      }
    }
  } catch { /* ignore */ }

  return ok ? out : null;
}

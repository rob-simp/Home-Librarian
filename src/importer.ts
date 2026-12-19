import type { BookStore, ImportExtra } from "./store";
import type { Book, BookMeta, Status } from "./types";
import { toISO } from "./log";

export type Field =
  | "title" | "author" | "isbn" | "pages" | "year" | "publisher" | "status" | "owned" | "rating"
  | "dateAdded" | "dateStarted" | "dateFinished" | "genre" | "shelf" | "review" | "summary";

export interface FieldDef {
  key: Field;
  label: string;
  /** Header names to look for, best match first. */
  patterns: RegExp[];
}

export const FIELDS: FieldDef[] = [
  { key: "title", label: "Title", patterns: [/^title$/i, /^book( title| name)?$/i, /^name$/i] },
  { key: "author", label: "Author", patterns: [/^author$/i, /^authors$/i, /^author name$/i, /^writer$/i] },
  { key: "isbn", label: "ISBN", patterns: [/^isbn[\s_-]?13$/i, /^isbn[\s_-]?10$/i, /^isbn$/i] },
  { key: "pages", label: "Pages", patterns: [/^number of pages$/i, /^pages$/i, /^page count$/i, /^# ?pages$/i, /^length$/i] },
  { key: "year", label: "Year published", patterns: [/^year published$/i, /^publication year$/i, /^original publication year$/i, /^publish year$/i, /^year$/i, /^published$/i] },
  { key: "publisher", label: "Publisher", patterns: [/^publisher$/i] },
  { key: "status", label: "Status", patterns: [/^exclusive shelf$/i, /^(reading |read |shelf )?status$/i, /^state$/i] },
  { key: "owned", label: "Owned", patterns: [/^owned( copies)?$/i, /^own$/i, /^i own$/i] },
  { key: "rating", label: "Rating", patterns: [/^my rating$/i, /^rating$/i, /^stars$/i, /^score$/i] },
  { key: "dateAdded", label: "Date added", patterns: [/^date added$/i, /^added$/i] },
  { key: "dateStarted", label: "Date started", patterns: [/^date started$/i, /^started$/i, /^start date$/i] },
  { key: "dateFinished", label: "Date finished", patterns: [/^date read$/i, /^date finished$/i, /^finished$/i, /^finish date$/i, /^date completed$/i, /^completed$/i] },
  { key: "genre", label: "Genre", patterns: [/^genres?$/i, /^categor(y|ies)$/i, /^subjects?$/i] },
  { key: "shelf", label: "Shelf", patterns: [/^bookshelves$/i, /^shelves$/i, /^shelf$/i, /^collections?$/i, /^tags?$/i] },
  { key: "review", label: "Review or notes", patterns: [/^my review$/i, /^review$/i, /^notes?$/i, /^comments?$/i] },
  { key: "summary", label: "Summary", patterns: [/^description$/i, /^summary$/i, /^blurb$/i] },
];

/** Column index for each field, if one is chosen. */
export type Mapping = Partial<Record<Field, number>>;

export interface Detection {
  goodreads: boolean;
  mapping: Mapping;
}

/** Guesses which column holds what, from the header row. */
export function detect(headers: string[]): Detection {
  const used = new Set<number>();
  const mapping: Mapping = {};
  for (const f of FIELDS) {
    for (const p of f.patterns) {
      const i = headers.findIndex((h, idx) => !used.has(idx) && p.test(h.trim()));
      if (i >= 0) {
        mapping[f.key] = i;
        used.add(i);
        break;
      }
    }
  }
  const has = (re: RegExp) => headers.some((h) => re.test(h.trim()));
  const goodreads = has(/^book id$/i) && has(/^exclusive shelf$/i);
  // Goodreads "Bookshelves" are free-form tags, so it's left for the user to opt in.
  if (goodreads) delete mapping.shelf;
  return { goodreads, mapping };
}

// ---------------------------------------------------------------- value parsing

export function guessStatus(v: string): Status {
  const s = v.trim().toLowerCase();
  if (/^(to[\s_-]?(be[\s_-])?read|tbr|want( to read)?|wishlist|wish list|unread|not started|planned|backlog|queue)$/.test(s)) return "To Be Read";
  if (/(currently|reading|in progress|started|ongoing)/.test(s)) return "Currently Reading";
  if (/^(read|finished|done|completed?|yes|y)$/.test(s)) return "Read";
  return "To Be Read";
}

export function cleanIsbn(v: string): string | undefined {
  const s = v.replace(/[^0-9Xx]/g, "").toUpperCase();
  return s.length === 10 || s.length === 13 ? s : undefined;
}

/** Turns "2023/05/14", "5/14/2023", "14 May 2023" and similar into YYYY-MM-DD. */
export function parseDate(v: string): string | undefined {
  const s = v.trim();
  if (!s) return undefined;
  const ymd = (y: number, m: number, d: number) => {
    const dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? toISO(dt) : undefined;
  };
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return ymd(Number(m[1]), Number(m[2]), Number(m[3]));
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    return a > 12 ? ymd(Number(m[3]), b, a) : ymd(Number(m[3]), a, b); // month first unless the first number can't be a month
  }
  const t = new Date(s);
  return Number.isNaN(t.getTime()) ? undefined : toISO(t);
}

const truthy = (v: string) => /^(y|yes|true|x|owned?|✓|1)$/i.test(v.trim()) || Number(v) > 0;

// ---------------------------------------------------------------- rows to books

export interface ImportItem {
  row: number;
  title: string;
  authors: string[];
  isbn?: string;
  pages?: number;
  year?: number;
  publisher?: string;
  status: Status;
  owned: boolean;
  rating?: number;
  dateAdded?: string;
  dateStarted?: string;
  dateFinished?: string;
  genres: string[];
  shelf?: string;
  favorite: boolean;
  review?: string;
  summary?: string;
}

export interface BuildOptions {
  mapping: Mapping;
  statusMap: Record<string, Status>;
  defaultStatus: Status;
  goodreads: boolean;
}

const GR_SHELVES = new Set(["read", "currently-reading", "to-read"]);

export function buildItems(headers: string[], rows: string[][], o: BuildOptions): { items: ImportItem[]; noTitle: number } {
  const m = o.mapping;
  const extraAuthors = o.goodreads ? headers.findIndex((h) => /^additional authors$/i.test(h.trim())) : -1;
  const isbnFallback = headers.findIndex((h, i) => i !== m.isbn && /isbn/i.test(h));
  const items: ImportItem[] = [];
  let noTitle = 0;

  rows.forEach((r, n) => {
    const get = (k: Field) => (m[k] === undefined ? "" : (r[m[k]] ?? "").trim());
    const title = get("title");
    if (!title) {
      noTitle++;
      return;
    }

    let authors = get("author")
      .split(/\s*;\s*|\s+&\s+/)
      .map((a) => a.trim())
      .filter(Boolean);
    if (extraAuthors >= 0) authors = [...authors, ...(r[extraAuthors] ?? "").split(",").map((a) => a.trim()).filter(Boolean)];

    const rawStatus = get("status");
    const status = rawStatus ? o.statusMap[rawStatus.toLowerCase()] ?? guessStatus(rawStatus) : o.defaultStatus;

    let rating: number | undefined = Number(get("rating").replace(",", "."));
    if (!Number.isFinite(rating) || rating <= 0) rating = undefined;
    else rating = rating > 5 && rating <= 10 ? Math.round(rating / 2) : Math.min(5, Math.round(rating));

    const pages = parseInt(get("pages").replace(/[,.\s]/g, ""), 10);
    const year = parseInt((get("year").match(/\d{4}/) ?? [""])[0], 10);

    const genres = get("genre").split(/\s*[;,|]\s*/).map((g) => g.trim()).filter(Boolean);

    // Shelf: first tag that isn't a Goodreads status shelf. A "favorites" tag becomes a favorite.
    const tags = get("shelf").split(/\s*,\s*/).map((t) => t.trim()).filter(Boolean);
    const favorite = tags.some((t) => /^favou?rites?$/i.test(t));
    const shelf = tags.find((t) => !GR_SHELVES.has(t.toLowerCase()) && !/^favou?rites?$/i.test(t));

    const review = get("review").replace(/<br\s*\/?>/gi, "\n").trim();

    items.push({
      row: n + 2,
      title,
      authors,
      isbn: cleanIsbn(get("isbn")) ?? (isbnFallback >= 0 ? cleanIsbn(r[isbnFallback] ?? "") : undefined),
      pages: Number.isFinite(pages) && pages > 0 ? pages : undefined,
      year: Number.isFinite(year) && year > 1000 && year < 2200 ? year : undefined,
      publisher: get("publisher") || undefined,
      status,
      owned: get("owned") ? truthy(get("owned")) : false,
      rating,
      dateAdded: parseDate(get("dateAdded")),
      dateStarted: parseDate(get("dateStarted")),
      dateFinished: parseDate(get("dateFinished")),
      genres,
      shelf,
      favorite,
      review: review || undefined,
      summary: get("summary") || undefined,
    });
  });
  return { items, noTitle };
}

export function distinctValues(rows: string[][], col: number, max = 60): string[] {
  const seen = new Set<string>();
  for (const r of rows) {
    const v = (r[col] ?? "").trim();
    if (v) seen.add(v.toLowerCase());
    if (seen.size >= max) break;
  }
  return [...seen];
}

// ---------------------------------------------------------------- duplicates and running

export type DuplicateMode = "skip" | "update" | "import";

const norm = (s: string) => s.toLowerCase().replace(/\s*\(.*\)\s*$/, "").replace(/[^a-z0-9]/g, ""); // ignores "(Series, #2)"
const keyOf = (title: string, author?: string) => `${norm(title)}|${norm(author ?? "")}`;

export interface Plan {
  fresh: ImportItem[];
  /** Already in your library. */
  existing: { item: ImportItem; book: Book }[];
  /** Repeated inside the file itself. */
  repeats: ImportItem[];
}

export function plan(items: ImportItem[], books: Book[], mode: DuplicateMode): Plan {
  if (mode === "import") return { fresh: items, existing: [], repeats: [] };
  const byIsbn = new Map<string, Book>();
  const byKey = new Map<string, Book>();
  books.forEach((b) => {
    if (b.isbn) byIsbn.set(b.isbn.replace(/[^0-9Xx]/g, "").toUpperCase(), b);
    byKey.set(keyOf(b.title, b.authors[0]), b);
  });
  const seenIsbn = new Set<string>();
  const seenKey = new Set<string>();
  const out: Plan = { fresh: [], existing: [], repeats: [] };
  for (const item of items) {
    const k = keyOf(item.title, item.authors[0]);
    const book = (item.isbn && byIsbn.get(item.isbn)) || byKey.get(k);
    if (book) out.existing.push({ item, book });
    else if ((item.isbn && seenIsbn.has(item.isbn)) || seenKey.has(k)) out.repeats.push(item);
    else {
      out.fresh.push(item);
      if (item.isbn) seenIsbn.add(item.isbn);
      seenKey.add(k);
    }
  }
  return out;
}

const toMeta = (i: ImportItem): BookMeta => ({
  title: i.title,
  authors: i.authors,
  isbn: i.isbn,
  publisher: i.publisher,
  year: i.year,
  pages: i.pages,
  description: i.summary,
  genres: i.genres.length ? i.genres : undefined,
  source: "openlibrary",
});

const toExtra = (i: ImportItem, importedOn: string): ImportExtra => ({
  rating: i.rating,
  dateAdded: i.dateAdded,
  dateStarted: i.dateStarted,
  dateFinished: i.dateFinished,
  shelf: i.shelf,
  favorite: i.favorite,
  review: i.review,
  imported: importedOn,
});

export interface ImportResult {
  created: { file: import("obsidian").TFile; item: ImportItem }[];
  updated: number;
  failed: { item: ImportItem; error: string }[];
  cancelled: boolean;
}

export async function runImport(
  store: BookStore,
  p: Plan,
  mode: DuplicateMode,
  importedOn: string,
  progress: (done: number, total: number) => void,
  cancelled: () => boolean
): Promise<ImportResult> {
  const res: ImportResult = { created: [], updated: 0, failed: [], cancelled: false };
  const updates = mode === "update" ? p.existing : [];
  const total = p.fresh.length + updates.length;
  let done = 0;

  const step = async (fn: () => Promise<void>, item: ImportItem) => {
    try {
      await fn();
    } catch (e) {
      res.failed.push({ item, error: e instanceof Error ? e.message : String(e) });
    }
    done++;
    if (done % 15 === 0) {
      progress(done, total);
      await new Promise((r) => window.setTimeout(r, 0)); // let the UI breathe on big files
    }
  };

  for (const item of p.fresh) {
    if (cancelled()) {
      res.cancelled = true;
      break;
    }
    await step(async () => {
      const file = await store.add(toMeta(item), item.status, item.owned, null, toExtra(item, importedOn));
      res.created.push({ file, item });
    }, item);
  }
  for (const { item, book } of updates) {
    if (cancelled()) {
      res.cancelled = true;
      break;
    }
    await step(async () => {
      await store.updateFromImport(book.file, toMeta(item), item.status, item.owned, toExtra(item, importedOn));
      res.updated++;
    }, item);
  }
  progress(done, total);
  return res;
}

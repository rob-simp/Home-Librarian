import { App, TFile, normalizePath, requestUrl } from "obsidian";
import { Book, BookMeta, Settings, Status, STATUSES, normalizeStatus } from "./types";
import { normalizeImage } from "./images";
import { hex2 } from "./compat";
import { today } from "./log";

const yq = (v: unknown) => JSON.stringify(v); // JSON strings/arrays are valid YAML

/** Note properties as Obsidian hands them over: values are unknown until checked. */
type FM = Record<string, unknown>;
const asString = (v: unknown): string | undefined => {
  if (typeof v === "string") return v === "" ? undefined : v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return undefined;
};
const asNumber = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const strs = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.filter((x): x is string | number => typeof x === "string" || typeof x === "number").map(String);
  const one = asString(v);
  return one ? [one] : [];
};
const safeName = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, 100);
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n/;

export interface ImportExtra {
  rating?: number;
  dateAdded?: string;
  dateStarted?: string;
  dateFinished?: string;
  shelf?: string;
  favorite?: boolean;
  review?: string;
  /** Date of the import; its presence marks the note as imported and skips "today" defaults. */
  imported?: string;
}

export interface LookupResult {
  summary?: string;
  genres?: string[];
  authorName?: string;
  authorBio?: string;
  authorPhoto?: ArrayBuffer;
  /** Only set when every lookup completed, so a failed attempt is retried next time. */
  markChecked: boolean;
}

export class BookStore {
  private migrating = false;

  constructor(private app: App, private getSettings: () => Settings) {}

  /** Markdown files inside the books folder. */
  private candidates(): TFile[] {
    const folder = normalizePath(this.getSettings().folder);
    return this.app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(folder + "/"));
  }

  /** Reads one note as a Book, or null if it isn't a book note. */
  getBook(file: TFile): Book | null {
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!fm || fm.type !== "book") return null;
    return {
      file,
      title: asString(fm.title) ?? file.basename,
      authors: strs(fm.authors),
      isbn: asString(fm.isbn),
      pages: asNumber(fm.pages) || undefined,
      year: asNumber(fm.year) || undefined,
      status: normalizeStatus(fm.status),
      owned: fm.owned === true,
      rating: asNumber(fm.rating) || undefined,
      cover: asString(fm.cover),
      spineColor: asString(fm.spine_color),
      summary: asString(fm.summary),
      genres: strs(fm.genres),
      currentPage: asNumber(fm.current_page) || undefined,
      authorBio: asString(fm.author_bio),
      authorPhoto: asString(fm.author_photo),
      infoChecked: fm.info_checked === true,
      favorite: fm.favorite === true,
      shelf: asString(fm.shelf),
      genre: asString(fm.genre),
      order: asNumber(fm.order),
      added: asString(fm.date_added),
      coffeeTable: fm.coffee_table === true,
      readingLog: strs(fm.reading_log),
      started: asString(fm.date_started),
      finished: asString(fm.date_finished),
      coverChecked: fm.cover_checked === true,
    };
  }

  list(): Book[] {
    const out: Book[] = [];
    for (const f of this.candidates()) {
      const b = this.getBook(f);
      if (b) out.push(b);
    }
    return out;
  }

  findByIsbn(isbn?: string): Book | undefined {
    if (!isbn) return undefined;
    return this.list().find((b) => b.isbn === isbn);
  }

  /**
   * Creates a book note.
   * `cover`: undefined = download the provider's cover, null = no cover, ArrayBuffer = use this image.
   */
  async add(meta: BookMeta, status: Status, owned: boolean, cover?: ArrayBuffer | null, extra: ImportExtra = {}): Promise<TFile> {
    const s = this.getSettings();
    await this.ensureFolder(s.folder);

    const base = safeName(meta.authors[0] ? `${meta.title} - ${meta.authors[0]}` : meta.title);
    let path = normalizePath(`${s.folder}/${base}.md`);
    for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${s.folder}/${base} (${i}).md`);

    let saved: { path: string; color?: string } | null = null;
    if (cover instanceof ArrayBuffer) saved = await this.saveImage(`${s.coverFolder}/${base}.jpg`, cover, true);
    else if (cover === undefined && meta.coverUrl) saved = await this.saveCover(meta.coverUrl, base);

    const fm: [string, unknown][] = [
      ["type", "book"],
      ["title", meta.title],
      ["subtitle", meta.subtitle],
      ["authors", meta.authors],
      ["isbn", meta.isbn],
      ["publisher", meta.publisher],
      ["year", meta.year],
      ["pages", meta.pages],
      ["genres", meta.genres?.length ? meta.genres : undefined],
      // With exactly one tag there's nothing to choose between, so it becomes the main genre.
      ["genre", meta.genres?.length === 1 ? meta.genres[0] : undefined],
      ["shelf", extra.shelf],
      ["summary", meta.description],
      ["status", status],
      ["owned", owned],
      ["rating", extra.rating],
      ["favorite", extra.favorite ? true : undefined],
      ["cover", saved?.path],
      ["spine_color", saved?.color],
      ["source_id", meta.sourceId],
      ["date_added", extra.dateAdded ?? today()],
      ["date_started", extra.dateStarted ?? (!extra.imported && status === "Currently Reading" ? today() : undefined)],
      ["date_finished", extra.dateFinished ?? (!extra.imported && status === "Read" ? today() : undefined)],
      ["imported", extra.imported],
    ];
    const yaml = fm
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => `${k}: ${yq(v)}`) // JSON is valid YAML: strings are quoted, numbers and booleans stay bare
      .join("\n");

    const body = [saved ? `![[${saved.path}|200]]\n` : "", extra.review ? `## Review\n${extra.review}\n` : "", "## Notes\n"].join("\n");
    return this.app.vault.create(path, `---\n${yaml}\n---\n\n${body}`);
  }

  /** Merges an imported row into a book that's already in the library: imported values win, empty fields are filled. */
  async updateFromImport(file: TFile, meta: BookMeta, status: Status, owned: boolean, extra: ImportExtra) {
    await this.app.fileManager.processFrontMatter(file, (fm: FM) => {
      fm.status = status;
      if (owned) fm.owned = true;
      if (extra.rating) fm.rating = extra.rating;
      if (extra.favorite) fm.favorite = true;
      if (extra.shelf) fm.shelf = extra.shelf;
      if (extra.dateStarted) fm.date_started = extra.dateStarted;
      if (extra.dateFinished) fm.date_finished = extra.dateFinished;
      if (meta.pages && !fm.pages) fm.pages = meta.pages;
      if (meta.year && !fm.year) fm.year = meta.year;
      if (meta.publisher && !fm.publisher) fm.publisher = meta.publisher;
      if (meta.isbn && !fm.isbn) fm.isbn = meta.isbn;
      if (meta.description && !fm.summary) fm.summary = meta.description;
      if (meta.genres?.length && !strs(fm.genres).length) fm.genres = meta.genres;
      fm.imported = extra.imported;
    });
  }

  /** Fills empty fields from a search result (used after an import to add covers' companions: pages, genres, summary). */
  async fillFromHit(file: TFile, hit: BookMeta) {
    await this.app.fileManager.processFrontMatter(file, (fm: FM) => {
      if (hit.pages && !fm.pages) fm.pages = hit.pages;
      if (hit.year && !fm.year) fm.year = hit.year;
      if (hit.publisher && !fm.publisher) fm.publisher = hit.publisher;
      if (hit.isbn && !fm.isbn) fm.isbn = hit.isbn;
      if (hit.description && !fm.summary) fm.summary = hit.description;
      if (hit.genres?.length && !strs(fm.genres).length) fm.genres = hit.genres;
      const tags = strs(fm.genres);
      if (!fm.genre && tags.length === 1) fm.genre = tags[0];
    });
  }

  async markCoverChecked(file: TFile) {
    await this.updateBook(file, { cover_checked: true });
  }

  async setStatus(file: TFile, status: Status, date: string = today()) {
    await this.app.fileManager.processFrontMatter(file, (fm: FM) => {
      fm.status = status;
      if (status === "Currently Reading" && !fm.date_started) fm.date_started = date;
      if (status === "Read") fm.date_finished = date;
    });
  }

  async setCoffeeTable(file: TFile, v: boolean) {
    await this.updateBook(file, { coffee_table: v ? true : undefined });
  }

  /**
   * The one place progress is recorded: updates the current page, adds a reading-log entry for the
   * pages read, and starts the book (status and start date) if it was still To Be Read.
   * A lower page than before is treated as a correction and logs nothing.
   */
  async recordProgress(file: TFile, o: { mode: "page" | "pages"; value: number; date: string }) {
    const b = this.getBook(file);
    if (!b) return null;
    const cur = b.currentPage ?? 0;
    let page = Math.max(0, Math.round(o.mode === "page" ? o.value : cur + o.value));
    if (b.pages) page = Math.min(page, b.pages);
    const delta = Math.max(0, page - cur);
    const startedNow = page > 0 && b.status === "To Be Read";

    await this.app.fileManager.processFrontMatter(file, (fm: FM) => {
      if (page > 0) fm.current_page = page;
      else delete fm.current_page;
      if (delta > 0) {
        const log = strs(fm.reading_log);
        log.push(`${o.date}: ${delta}`);
        fm.reading_log = log.sort();
      }
      if (startedNow) fm.status = "Currently Reading";
      if (page > 0 && (startedNow || b.status === "Currently Reading") && !fm.date_started) fm.date_started = o.date;
    });
    return { page, delta, startedNow, reachedEnd: !!b.pages && page >= b.pages && b.status !== "Read", book: b };
  }

  /** Changes the pages of one reading-log entry, or deletes it when pages is null. */
  async editLogEntry(file: TFile, raw: string, pages: number | null) {
    await this.app.fileManager.processFrontMatter(file, (fm: FM) => {
      const log = strs(fm.reading_log);
      const i = log.indexOf(raw);
      if (i < 0) return;
      if (pages === null) log.splice(i, 1);
      else log[i] = `${raw.slice(0, 10)}: ${pages}`;
      if (log.length) fm.reading_log = log;
      else delete fm.reading_log;
    });
  }

  async setOwned(file: TFile, owned: boolean) {
    await this.app.fileManager.processFrontMatter(file, (fm: FM) => {
      fm.owned = owned;
    });
  }

  async setFavorite(file: TFile, v: boolean) {
    await this.updateBook(file, { favorite: v ? true : undefined });
  }

  async setShelf(file: TFile, name: string | undefined) {
    await this.updateBook(file, { shelf: name });
  }

  async setGenre(file: TFile, name: string | undefined) {
    await this.updateBook(file, { genre: name });
  }

  async renameShelf(from: string, to: string) {
    for (const b of this.list()) if (b.shelf === from) await this.updateBook(b.file, { shelf: to });
  }

  async deleteShelf(name: string) {
    for (const b of this.list()) if (b.shelf === name) await this.updateBook(b.file, { shelf: undefined });
  }

  /** Renames a main genre, and the matching tag where a book has it. */
  async renameGenre(from: string, to: string) {
    for (const b of this.list()) {
      if (b.genre !== from) continue;
      await this.updateBook(b.file, { genre: to, genres: b.genres.map((g) => (g === from ? to : g)) });
    }
  }

  /** Clears the main genre (books move to Unsorted); the genre tags are left alone. */
  async deleteGenre(name: string) {
    for (const b of this.list()) if (b.genre === name) await this.updateBook(b.file, { genre: undefined });
  }

  /** Sets properties; undefined, empty strings and empty lists remove the property. */
  async updateBook(file: TFile, patch: Record<string, unknown>) {
    await this.app.fileManager.processFrontMatter(file, (fm: FM) => {
      for (const k of Object.keys(patch)) {
        const v = patch[k];
        if (v === undefined || v === "" || (Array.isArray(v) && !v.length)) delete fm[k];
        else fm[k] = v;
      }
    });
  }

  // ---------- covers and photos ----------

  /** Replaces a book's cover (data) or removes it (null), keeping the note, embed and spine colour in sync. */
  async setCover(file: TFile, data: ArrayBuffer | null) {
    const old = this.getBook(file)?.cover;

    if (data === null) {
      await this.app.fileManager.processFrontMatter(file, (fm: FM) => {
        delete fm.cover;
        delete fm.spine_color;
        fm.cover_checked = true; // removed on purpose, so "Fetch missing covers" leaves it alone
      });
      if (old) {
        await this.app.vault.process(file, (c) => removeEmbed(c, old));
        await this.trashIfUnused(old);
      }
      return;
    }

    const folder = this.getSettings().coverFolder;
    let path = normalizePath(`${folder}/${safeName(file.basename)}.jpg`);
    for (let i = 2; this.app.vault.getAbstractFileByPath(path) && path !== old; i++) {
      path = normalizePath(`${folder}/${safeName(file.basename)} (${i}).jpg`);
    }
    const saved = await this.saveImage(path, data, false);
    await this.app.fileManager.processFrontMatter(file, (fm: FM) => {
      fm.cover = saved.path;
      delete fm.cover_checked;
      if (saved.color) fm.spine_color = saved.color;
      else delete fm.spine_color;
    });
    await this.app.vault.process(file, (c) =>
      old && c.includes(`![[${old}`) ? c.split(`![[${old}`).join(`![[${saved.path}`) : insertEmbed(c, saved.path)
    );
    if (old && old !== saved.path) await this.trashIfUnused(old);
  }

  /** Saves or removes the author's photo (stored once per author name). */
  async setAuthorPhoto(file: TFile, authorName: string, data: ArrayBuffer | null) {
    if (data === null) {
      await this.updateBook(file, { author_photo: undefined });
      return;
    }
    const saved = await this.saveImage(this.authorPath(authorName), data, false);
    await this.updateBook(file, { author_photo: saved.path });
  }

  /** Writes looked-up details, filling only fields that are still empty so manual edits are never overwritten. */
  async applyLookup(file: TFile, r: LookupResult) {
    let photo: string | undefined;
    if (r.authorPhoto && r.authorName) photo = (await this.saveImage(this.authorPath(r.authorName), r.authorPhoto, false)).path;
    await this.app.fileManager.processFrontMatter(file, (fm: FM) => {
      if (r.summary && !fm.summary) fm.summary = r.summary;
      if (r.genres?.length && !strs(fm.genres).length) fm.genres = r.genres;
      const tags = strs(fm.genres);
      if (!fm.genre && tags.length === 1) fm.genre = tags[0];
      if (r.authorBio && !fm.author_bio) fm.author_bio = r.authorBio;
      if (photo && !fm.author_photo) fm.author_photo = photo;
      if (r.markChecked) fm.info_checked = true;
    });
  }

  private authorPath(name: string) {
    return normalizePath(`${this.getSettings().coverFolder}/Authors/${safeName(name)}.jpg`);
  }

  /** Saves image bytes at a path (overwriting if allowed) and samples a colour from them. */
  private async saveImage(path: string, data: ArrayBuffer, unique: boolean): Promise<{ path: string; color?: string }> {
    path = normalizePath(path);
    await this.ensureFolder(path.split("/").slice(0, -1).join("/"));
    if (unique) {
      const ext = path.replace(/\.jpg$/, "");
      for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++) path = `${ext} (${i}).jpg`;
    }
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) await this.app.vault.modifyBinary(existing, data);
    else await this.app.vault.createBinary(path, data);
    return { path, color: await dominantColor(data) };
  }

  private async trashIfUnused(path: string) {
    if (this.list().some((b) => b.cover === path)) return;
    const f = this.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) await this.app.fileManager.trashFile(f);
  }

  // ---------- migration from v0.0.1 ----------

  async migrate() {
    if (this.migrating) return;
    this.migrating = true;
    try {
      const s = this.getSettings();
      const oldFolder = normalizePath(`${s.folder}/covers`);
      const newFolder = normalizePath(s.coverFolder);

      for (const file of this.candidates()) {
        const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
        if (!fm || fm.type !== "book") continue;

        const status = normalizeStatus(fm.status);
        const statusChanged = !STATUSES.includes(fm.status as Status);

        let cover: string | undefined;
        const current = asString(fm.cover) ?? "";
        if (current.startsWith(oldFolder + "/") && oldFolder !== newFolder) cover = await this.moveCover(current, newFolder);

        if (statusChanged || (cover && cover !== current)) {
          await this.app.fileManager.processFrontMatter(file, (f: FM) => {
            if (statusChanged) f.status = status;
            if (cover) f.cover = cover;
          });
        }
      }
      await this.removeIfEmpty(oldFolder);
    } catch (e) {
      console.warn("[book-shelf] migration failed", e);
    } finally {
      this.migrating = false;
    }
  }

  private async moveCover(path: string, newFolder: string): Promise<string | undefined> {
    const target = normalizePath(`${newFolder}/${path.split("/").pop()}`);
    if (this.app.vault.getAbstractFileByPath(target)) return target;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return undefined;
    await this.ensureFolder(newFolder);
    await this.app.fileManager.renameFile(file, target);
    return target;
  }

  private async removeIfEmpty(path: string) {
    try {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(path))) return;
      const listing = await adapter.list(path);
      if (!listing.files.length && !listing.folders.length) await adapter.rmdir(path, false);
    } catch {
      /* leave it alone */
    }
  }

  private async ensureFolder(path: string) {
    let cur = "";
    for (const part of normalizePath(path).split("/").filter(Boolean)) {
      cur = cur ? `${cur}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(cur)) await this.app.vault.createFolder(cur);
    }
  }

  /** Downloads a provider cover into the vault and samples a spine colour from it. */
  private async saveCover(url: string, slug: string): Promise<{ path: string; color?: string } | null> {
    try {
      const res = await requestUrl({ url, throw: false });
      if (res.status !== 200 || res.arrayBuffer.byteLength < 2000) return null; // tiny = placeholder
      const data = (await normalizeImage(res.arrayBuffer)) ?? res.arrayBuffer;
      return await this.saveImage(`${this.getSettings().coverFolder}/${slug}.jpg`, data, true);
    } catch (e) {
      console.warn("[book-shelf] cover download failed", e);
      return null;
    }
  }
}

function removeEmbed(content: string, path: string): string {
  const esc = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return content.replace(new RegExp(`!\\[\\[${esc}(\\|[^\\]]*)?\\]\\]\\r?\\n?`, "g"), "");
}

function insertEmbed(content: string, path: string): string {
  const embed = `\n![[${path}|200]]\n`;
  const m = content.match(FRONTMATTER);
  return m ? content.slice(0, m[0].length) + embed + content.slice(m[0].length) : embed + content;
}

/** Saturation-weighted average colour of a downscaled image. */
async function dominantColor(buf: ArrayBuffer): Promise<string | undefined> {
  try {
    const bmp = await createImageBitmap(new Blob([buf]));
    const c = createEl("canvas");
    c.width = c.height = 24;
    const ctx = c.getContext("2d");
    if (!ctx) return undefined;
    ctx.drawImage(bmp, 0, 0, 24, 24);
    const d = ctx.getImageData(0, 0, 24, 24).data;
    let r = 0, g = 0, b = 0, w = 0;
    for (let i = 0; i < d.length; i += 4) {
      const pr = d[i] ?? 0, pg = d[i + 1] ?? 0, pb = d[i + 2] ?? 0;
      const max = Math.max(pr, pg, pb);
      const min = Math.min(pr, pg, pb);
      const sat = (max - min) / (max || 1);
      const wt = 0.1 + sat * sat;
      r += pr * wt; g += pg * wt; b += pb * wt; w += wt;
    }
    const hex = (n: number) => hex2(n / w);
    return `#${hex(r)}${hex(g)}${hex(b)}`;
  } catch {
    return undefined;
  }
}

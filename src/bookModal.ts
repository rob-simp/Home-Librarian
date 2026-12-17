import { App, EventRef, Modal, Notice, TFile } from "obsidian";
import { lookupAuthor, lookupDetails } from "./api";
import { bookColor, shade, textOn } from "./colors";
import { changeCover, ImagePickerModal } from "./imageModal";
import { fetchImage, normalizeImage } from "./images";
import type BookShelfPlugin from "./main";
import { today } from "./log";
import { TextPrompt } from "./modals";
import type { LookupResult } from "./store";
import { Book, STATUSES, Status } from "./types";

const FLY_MS = 560; // book travels from the shelf to the centre
const OPEN_MS = 950; // cover swings open

const num = (v: string) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const list = (v: string) => v.split(",").map((s) => s.trim()).filter(Boolean);
type Fields = {
  title?: HTMLInputElement;
  authors?: HTMLInputElement;
  genres?: HTMLInputElement;
  main?: HTMLSelectElement;
  pages?: HTMLInputElement;
  summary?: HTMLTextAreaElement;
  page?: HTMLInputElement;
};
const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

/**
 * The open book. Clicking a book on the shelf lifts it off, carries it to the centre,
 * and swings the cover open: author on the left page, the book's details on the right.
 */
export class BookModal extends Modal {
  private editing = false;
  private closing = false;
  private opened = false;
  private looking = false;
  private promptFinish = false;
  private logMode: "page" | "pages" = "page";
  private bioInput: HTMLTextAreaElement | null = null;
  private timers: number[] = [];
  private ref?: EventRef;
  private sourceKey: string | null = null;
  private stageEl!: HTMLElement;
  private flyEl!: HTMLElement;
  private leftEl!: HTMLElement;
  private rightEl!: HTMLElement;
  private coverEl!: HTMLElement;
  private frontEl!: HTMLElement;
  private readonly reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  constructor(app: App, private plugin: BookShelfPlugin, private file: TFile, private source?: HTMLElement) {
    super(app);
  }

  private get store() {
    return this.plugin.store;
  }

  private later(ms: number, fn: () => void) {
    this.timers.push(window.setTimeout(fn, ms));
  }

  // ---------------------------------------------------------------- lifecycle

  onOpen() {
    const book = this.store.getBook(this.file);
    if (!book) {
      super.close();
      return;
    }
    this.containerEl.addClass("bs-bookmodal");
    this.modalEl.addClass("bs-modal");
    if (this.reduced) this.containerEl.addClass("no-motion");

    this.stageEl = this.contentEl.createDiv({ cls: "bs-stage" });
    this.flyEl = this.stageEl.createDiv({ cls: "bs-fly" });
    const spread = this.flyEl.createDiv({ cls: "bs-spread" });
    this.leftEl = spread.createDiv({ cls: "bs-pageL" });
    this.rightEl = spread.createDiv({ cls: "bs-pageR" });
    this.coverEl = spread.createDiv({ cls: "bs-cover3d" });
    this.frontEl = this.coverEl.createDiv({ cls: "bs-face front" });
    this.coverEl.createDiv({ cls: "bs-face back" });

    this.render();
    this.opened = true;
    this.sourceKey = this.source?.getAttribute("data-case") ?? null;
    this.source?.addClass("bs-pulled");

    this.ref = this.app.metadataCache.on("changed", (f) => {
      if (f.path === this.file.path && !this.editing) this.render();
    });

    requestAnimationFrame(() => this.start());
    void this.ensureInfo();
  }

  onClose() {
    this.opened = false;
    this.timers.forEach((t) => window.clearTimeout(t));
    if (this.ref) this.app.metadataCache.offref(this.ref);
    this.liveSource()?.removeClass("bs-pulled");
    this.source?.removeClass("bs-pulled");
    this.contentEl.empty();
  }

  /** Esc, a click outside, and our own buttons all come through here: play the animation backwards first. */
  close() {
    if (this.closing) return;
    this.closing = true;
    this.timers.forEach((t) => window.clearTimeout(t));
    this.timers = [];

    const cont = this.containerEl;
    const finish = () => super.close();
    if (this.reduced || !this.opened) return finish();

    const live = this.liveSource();
    live?.addClass("bs-pulled");

    cont.removeClass("is-landed");
    cont.removeClass("is-ready");
    this.later(60, () => cont.removeClass("is-open"));
    this.later(60 + OPEN_MS - 120, () => {
      const src = live?.getBoundingClientRect();
      if (src && src.width > 0) this.flyEl.style.transform = this.flyTransform(src);
      else this.flyEl.style.opacity = "0";
      cont.removeClass("is-in");
    });
    this.later(60 + OPEN_MS - 120 + FLY_MS, finish);
  }

  // ---------------------------------------------------------------- animation

  /** The closed cover occupies the right half of the stage, centred. This maps it onto a shelf rect. */
  private flyTransform(src: DOMRect): string {
    const stage = this.stageEl.getBoundingClientRect();
    const cw = stage.width / 2;
    const dx = src.left + src.width / 2 - (stage.left + stage.width / 2);
    const dy = src.top + src.height / 2 - (stage.top + stage.height / 2);
    return `translate(${dx}px, ${dy}px) scale(${src.width / cw}, ${src.height / stage.height})`;
  }

  private start() {
    const cont = this.containerEl;
    if (this.reduced) {
      cont.addClass("is-in", "is-open", "is-ready", "is-landed");
      return;
    }
    const src = this.source?.getBoundingClientRect();
    if (src && src.width > 0) this.flyEl.style.transform = this.flyTransform(src);
    else this.flyEl.style.opacity = "0";

    void this.flyEl.offsetWidth; // commit the start position before animating
    this.flyEl.addClass("is-moving");
    this.flyEl.style.transform = "";
    this.flyEl.style.opacity = "";
    cont.addClass("is-in");

    this.later(FLY_MS, () => {
      cont.addClass("is-open");
      this.later(OPEN_MS * 0.6, () => cont.addClass("is-ready"));
      this.later(OPEN_MS, () => cont.addClass("is-landed"));
    });
  }

  private liveSource(): HTMLElement | null {
    const path = `[data-path="${CSS.escape(this.file.path)}"]`;
    const keyed = this.sourceKey ? `[data-case="${CSS.escape(this.sourceKey)}"]` : "";
    return document.querySelector<HTMLElement>(`.bs-root ${path}${keyed}`) ?? document.querySelector<HTMLElement>(`.bs-root ${path}`);
  }

  // ---------------------------------------------------------------- rendering

  private render() {
    const book = this.store.getBook(this.file);
    if (!book) return;
    const color = bookColor(book.title, book.spineColor);
    this.containerEl.style.setProperty("--bk", color);
    this.containerEl.style.setProperty("--bk-deep", shade(color, -0.22));
    this.containerEl.style.setProperty("--bk-ink", textOn(color));
    this.renderCover(book, color);
    this.renderLeft(book);
    this.renderRight(book);
  }

  private renderCover(b: Book, color: string) {
    this.frontEl.empty();
    const f = b.cover ? this.app.vault.getAbstractFileByPath(b.cover) : null;
    if (f instanceof TFile) {
      this.frontEl.createEl("img", { attr: { src: this.app.vault.getResourcePath(f), alt: b.title } });
    } else {
      this.frontEl.style.backgroundColor = color;
      this.frontEl.style.color = textOn(color);
      this.frontEl.createDiv({ cls: "bs-face-title", text: b.title });
      if (b.authors[0]) this.frontEl.createDiv({ cls: "bs-face-author", text: b.authors[0] });
    }
  }

  private renderLeft(b: Book) {
    this.leftEl.empty();
    this.bioInput = null;
    const p = this.leftEl.createDiv({ cls: "bs-panel" });
    const name = b.authors[0];
    if (!name) {
      p.createDiv({ cls: "bs-muted", text: "No author listed. Use Edit to add one." });
      return;
    }

    const top = p.createDiv({ cls: "bs-author-top" });
    const photo = top.createDiv({ cls: "bs-author-photo" });
    const pf = b.authorPhoto ? this.app.vault.getAbstractFileByPath(b.authorPhoto) : null;
    if (pf instanceof TFile) photo.createEl("img", { attr: { src: this.app.vault.getResourcePath(pf), alt: name } });
    else photo.createSpan({ cls: "bs-initials", text: initials(name) });

    const who = top.createDiv({ cls: "bs-author-who" });
    who.createDiv({ cls: "bs-label", text: "About the author" });
    who.createEl("h3", { text: name });
    who.createEl("button", { cls: "bs-linkbtn", text: pf ? "Change photo" : "Add photo" }).addEventListener("click", () =>
      new ImagePickerModal(this.app, {
        title: "Author photo",
        allowRemove: !!pf,
        onPick: (r) => this.store.setAuthorPhoto(this.file, name, r.kind === "remove" ? null : r.data),
      }).open()
    );

    if (this.editing) {
      const ta = p.createEl("textarea", { cls: "bs-edit-area" });
      ta.value = b.authorBio ?? "";
      ta.rows = 10;
      ta.placeholder = "A short summary of the author";
      this.bioInput = ta;
    } else if (b.authorBio) {
      b.authorBio.split(/\n{2,}/).forEach((para) => p.createEl("p", { text: para }));
    } else {
      p.createDiv({
        cls: "bs-muted",
        text: this.looking ? "Looking up the author…" : "No author summary found. Use Edit to add one.",
      });
    }
  }

  private renderRight(b: Book) {
    this.rightEl.empty();
    const p = this.rightEl.createDiv({ cls: "bs-panel" });
    const f: Fields = {};

    // --- header: title, author, actions
    const head = p.createDiv({ cls: "bs-bk-head" });
    const titles = head.createDiv({ cls: "bs-bk-titles" });
    if (this.editing) {
      f.title = titles.createEl("input", { type: "text", cls: "bs-edit bs-edit-title" });
      f.title.value = b.title;
      f.authors = titles.createEl("input", { type: "text", cls: "bs-edit", attr: { placeholder: "Authors, separated by commas" } });
      f.authors.value = b.authors.join(", ");
    } else {
      titles.createEl("h2", { cls: "bs-bk-title", text: b.title });
      titles.createDiv({ cls: "bs-bk-author", text: b.authors.join(", ") || "Unknown author" });
    }

    const actions = head.createDiv({ cls: "bs-bk-actions" });
    if (this.editing) {
      actions.createEl("button", { cls: "mod-cta", text: "Save" }).addEventListener("click", () => void this.save(b, f));
      actions.createEl("button", { text: "Cancel" }).addEventListener("click", () => {
        this.editing = false;
        this.render();
      });
    } else {
      actions.createEl("button", { text: "Edit" }).addEventListener("click", () => {
        this.editing = true;
        this.render();
      });
      actions.createEl("button", { text: "Open note" }).addEventListener("click", () => {
        void this.app.workspace.getLeaf("tab").openFile(this.file);
        this.close();
      });
    }

    // --- progress sits right under the title
    this.renderProgress(p, b, f);

    if (this.promptFinish && b.status !== "Read") {
      const bar = p.createDiv({ cls: "bs-prompt" });
      bar.createSpan({ text: "You've reached the last page. Mark this book as Read?" });
      bar.createEl("button", { cls: "mod-cta", text: "Mark as Read" }).addEventListener("click", async () => {
        this.promptFinish = false;
        await this.changeStatus(b, "Read");
      });
      bar.createEl("button", { text: "Not yet" }).addEventListener("click", () => {
        this.promptFinish = false;
        this.render();
      });
    }

    // --- status, shelf, ownership, favorite
    const row = p.createDiv({ cls: "bs-bk-row" });
    const sel = row.createEl("select", { cls: "dropdown", attr: { "aria-label": "Status" } });
    STATUSES.forEach((x) => sel.add(new Option(x, x)));
    sel.value = b.status;
    sel.addEventListener("change", () => void this.changeStatus(b, sel.value as Status));

    const shelves = this.plugin.allShelves();
    const shelfSel = row.createEl("select", { cls: "dropdown", attr: { "aria-label": "Shelf" } });
    shelfSel.add(new Option("No shelf", ""));
    shelves.forEach((n) => shelfSel.add(new Option(n, n)));
    shelfSel.add(new Option("+ New shelf…", "__new"));
    shelfSel.value = b.shelf ?? "";
    shelfSel.addEventListener("change", () => {
      if (shelfSel.value !== "__new") return void this.store.setShelf(this.file, shelfSel.value || undefined);
      shelfSel.value = b.shelf ?? "";
      new TextPrompt(this.app, {
        title: "New shelf",
        placeholder: "Shelf name",
        cta: "Create",
        onSubmit: async (name) => {
          this.plugin.addShelfName(name);
          await this.store.setShelf(this.file, name);
        },
      }).open();
    });

    const own = row.createEl("label", { cls: "bs-owned-inline" });
    const check = own.createEl("input", { type: "checkbox" });
    check.checked = b.owned;
    check.addEventListener("change", () => void this.store.setOwned(this.file, check.checked));
    own.createSpan({ text: "I own this" });

    const star = row.createEl("button", { cls: "bs-star", text: b.favorite ? "★ Favorite" : "☆ Favorite", attr: { "aria-pressed": String(b.favorite) } });
    star.toggleClass("is-on", b.favorite);
    star.addEventListener("click", () => void this.store.setFavorite(this.file, !b.favorite));

    const table = row.createEl("button", { cls: "bs-star", text: "Coffee table", attr: { "aria-pressed": String(b.coffeeTable) } });
    table.toggleClass("is-on", b.coffeeTable);
    table.addEventListener("click", () => void this.store.setCoffeeTable(this.file, !b.coffeeTable));

    if (this.looking) row.createSpan({ cls: "bs-looking", text: "Looking up details…" });
    if (this.editing) {
      row.createEl("button", { cls: "bs-linkbtn", text: "Change cover" }).addEventListener("click", () => changeCover(this.plugin, this.file));
    }

    // --- genre and total pages
    const facts = p.createDiv({ cls: "bs-facts-grid" });
    const g = facts.createDiv();
    g.createDiv({ cls: "bs-label", text: "Genre" });
    if (this.editing) {
      f.genres = g.createEl("input", { type: "text", cls: "bs-edit", attr: { placeholder: "Fantasy, Adventure" } });
      f.genres.value = b.genres.join(", ");
      g.createDiv({ cls: "bs-label bs-label-gap", text: "Main genre (used to group the shelf)" });
      const main = g.createEl("select", { cls: "dropdown bs-main-genre" });
      f.main = main;
      const fill = () => {
        const keep = main.value || b.genre || "";
        const tags = [...new Set([...list(f.genres!.value), ...(b.genre ? [b.genre] : [])])];
        main.empty();
        main.add(new Option("Unsorted (no main genre)", ""));
        tags.forEach((t) => main.add(new Option(t, t)));
        main.value = tags.includes(keep) ? keep : "";
      };
      fill();
      f.genres.addEventListener("input", fill);
    } else {
      const tags = [...new Set([...(b.genre ? [b.genre] : []), ...b.genres])];
      if (tags.length) {
        const chips = g.createDiv({ cls: "bs-chips" });
        tags.forEach((x) => {
          const chip = chips.createSpan({ cls: "bs-chip", text: x, attr: { role: "button", tabindex: "0", title: x === b.genre ? "Main genre. Click to clear." : "Click to make this the main genre" } });
          chip.toggleClass("is-main", x === b.genre);
          const toggle = () => void this.store.setGenre(this.file, x === b.genre ? undefined : x);
          chip.addEventListener("click", toggle);
          chip.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), toggle()));
        });
        g.createDiv({ cls: "bs-hint", text: b.genre ? "Filled chip = main genre" : "Click a genre to make it the main one" });
      } else {
        g.createDiv({ cls: "bs-muted", text: "Not set" });
      }
    }
    const pg = facts.createDiv();
    pg.createDiv({ cls: "bs-label", text: "Pages" });
    if (this.editing) {
      f.pages = pg.createEl("input", { type: "number", cls: "bs-edit", attr: { min: "1" } });
      f.pages.value = b.pages ? String(b.pages) : "";
    } else {
      pg.createDiv({ text: b.pages ? String(b.pages) : "Not set", cls: b.pages ? "" : "bs-muted" });
    }

    // --- summary
    const sum = p.createDiv();
    sum.createDiv({ cls: "bs-label", text: "Summary" });
    if (this.editing) {
      f.summary = sum.createEl("textarea", { cls: "bs-edit-area" });
      f.summary.rows = 7;
      f.summary.value = b.summary ?? "";
    } else if (b.summary) {
      b.summary.split(/\n{2,}/).forEach((para) => sum.createEl("p", { cls: "bs-summary", text: para }));
    } else {
      sum.createDiv({ cls: "bs-muted", text: this.looking ? "Looking up a summary…" : "No summary yet. Use Edit to add one." });
    }
  }

  private renderProgress(p: HTMLElement, b: Book, f: Fields) {
    const prog = p.createDiv({ cls: "bs-progress" });
    prog.createDiv({ cls: "bs-label", text: "Progress" });
    const cur = b.currentPage ?? 0;
    const pct = b.pages ? Math.min(100, Math.round((cur / b.pages) * 100)) : 0;
    const bar = prog.createDiv({ cls: "bs-bar" });
    bar.createSpan().style.width = `${pct}%`;
    prog.createDiv({
      cls: "bs-progress-text",
      text: b.pages ? `Page ${cur} of ${b.pages} (${pct}%)` : cur ? `On page ${cur}. Add the total page count to see a progress bar.` : "Add the total page count to track progress.",
    });

    const r = prog.createDiv({ cls: "bs-log" });
    if (this.editing) {
      r.createSpan({ text: "Current page" });
      f.page = r.createEl("input", { type: "number", cls: "bs-edit", attr: { min: "0" } });
      f.page.value = cur ? String(cur) : "";
      return;
    }
    const seg = r.createDiv({ cls: "bs-seg bs-seg-small" });
    const input = r.createEl("input", { type: "number", cls: "bs-edit bs-log-input", attr: { min: "0", placeholder: this.logMode === "page" ? "page number" : "pages" } });
    ([["page", "I'm on page"], ["pages", "I read"]] as const).forEach(([m, label]) => {
      const btn = seg.createEl("button", { text: label });
      btn.toggleClass("is-active", this.logMode === m);
      btn.addEventListener("click", () => {
        this.logMode = m;
        seg.querySelectorAll("button").forEach((x) => x.removeClass("is-active"));
        btn.addClass("is-active");
        input.placeholder = m === "page" ? "page number" : "pages";
      });
    });
    const go = async () => {
      const n = Number(input.value);
      if (!Number.isFinite(n) || input.value === "") return;
      await this.logProgress(b, n);
    };
    r.createEl("button", { cls: "mod-cta", text: "Update" }).addEventListener("click", go);
    input.addEventListener("keydown", (e) => e.key === "Enter" && go());
  }

  // ---------------------------------------------------------------- actions

  private async save(b: Book, f: Fields) {
    if (!f.title || !f.authors || !f.genres || !f.main || !f.pages || !f.summary || !f.page) return;
    const total = num(f.pages.value);
    let cur = num(f.page.value);
    if (total && cur && cur > total) cur = total;
    await this.store.updateBook(this.file, {
      title: f.title.value.trim() || b.title,
      authors: list(f.authors.value),
      genres: list(f.genres.value),
      genre: f.main.value || undefined,
      pages: total,
      summary: f.summary.value.trim(),
      current_page: cur,
      author_bio: this.bioInput?.value.trim(),
    });
    this.editing = false;
    this.render();
  }

  private async changeStatus(b: Book, status: Status) {
    await this.store.setStatus(this.file, status);
    if (status === "Read" && b.pages && (b.currentPage ?? 0) < b.pages) {
      await this.store.updateBook(this.file, { current_page: b.pages });
    }
  }

  private async logProgress(_b: Book, n: number) {
    const res = await this.store.recordProgress(this.file, { mode: this.logMode, value: n, date: today() });
    if (!res) return;
    if (res.startedNow) new Notice("Moved to Currently Reading.");
    if (res.reachedEnd) this.promptFinish = true;
    this.render();
  }

  /** Fills in a missing summary, genres, author bio and photo the first time a book is opened. */
  private async ensureInfo() {
    const b = this.store.getBook(this.file);
    if (!b || b.infoChecked) return;

    // Notes from v0.0.2 kept the summary in the body under "## Description".
    if (!b.summary) {
      const body = await this.app.vault.cachedRead(this.file);
      const m = body.match(/## Description\s*\n([\s\S]*?)(?=\n## |\s*$)/);
      if (m?.[1].trim()) await this.store.updateBook(this.file, { summary: m[1].trim() });
    }

    const fresh = this.store.getBook(this.file) ?? b;
    const name = fresh.authors[0];
    const needDetails = !fresh.summary || !fresh.genres.length;
    const needAuthor = !!name && (!fresh.authorBio || !fresh.authorPhoto);
    if (!needDetails && !needAuthor) return;

    this.looking = true;
    if (this.opened && !this.editing) this.render();

    let complete = true;
    const result: LookupResult = { authorName: name, markChecked: false };
    try {
      if (needDetails) {
        const d = await lookupDetails(fresh.title, fresh.authors, fresh.isbn, this.plugin.settings.googleApiKey);
        if (d) Object.assign(result, { summary: d.summary, genres: d.genres });
        else complete = false;
      }
      if (needAuthor && name) {
        const a = await lookupAuthor(name);
        if (a) {
          result.authorBio = a.bio;
          if (!fresh.authorPhoto) {
            for (const url of a.photoUrls) {
              const raw = await fetchImage(url);
              const img = raw ? await normalizeImage(raw, 600) : null;
              if (img) {
                result.authorPhoto = img;
                break;
              }
            }
          }
        } else complete = false;
      }
      result.markChecked = complete;
      await this.store.applyLookup(this.file, result);
    } catch (e) {
      console.warn("[book-shelf] lookup failed", e);
    } finally {
      this.looking = false;
      if (this.opened && !this.editing) this.render();
    }
  }
}

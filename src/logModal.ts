import { App, Modal, Notice, TFile } from "obsidian";
import { parseEntries, today } from "./log";
import type BookShelfPlugin from "./main";
import { Book } from "./types";

const ORDER = { "Currently Reading": 0, "To Be Read": 1, Read: 2 } as const;

/** Quick daily log: pick a book, say how much you read or what page you're on. */
export class LogReadingModal extends Modal {
  private selected?: Book;
  private mode: "pages" | "page";
  private query = "";
  private listEl!: HTMLElement;
  private hintEl!: HTMLElement;
  private numEl!: HTMLInputElement;
  private dateEl!: HTMLInputElement;

  constructor(app: App, private plugin: BookShelfPlugin, private opts: { date?: string; file?: TFile } = {}) {
    super(app);
    this.mode = plugin.settings.logMode;
  }

  onOpen() {
    this.modalEl.addClass("bs-logmodal");
    this.titleEl.setText("Log reading");

    const books = this.sortedBooks();
    if (!books.length) {
      this.contentEl.createEl("p", { text: "Add a book first, then you can log your reading." });
      return;
    }
    this.selected = books.find((b) => b.file.path === this.opts.file?.path) ?? books[0];

    const filter = this.contentEl.createEl("input", { type: "search", cls: "bs-log-filter", attr: { placeholder: "Find a book" } });
    filter.addEventListener("input", () => {
      this.query = filter.value.toLowerCase();
      this.renderList();
    });
    this.listEl = this.contentEl.createDiv({ cls: "bs-log-list" });

    const entry = this.contentEl.createDiv({ cls: "bs-log-entry" });
    const seg = entry.createDiv({ cls: "bs-seg bs-seg-small" });
    ([["pages", "I read"], ["page", "I'm now on page"]] as const).forEach(([m, label]) => {
      const b = seg.createEl("button", { text: label });
      b.toggleClass("is-active", this.mode === m);
      b.addEventListener("click", () => {
        this.mode = m;
        seg.querySelectorAll("button").forEach((x) => x.removeClass("is-active"));
        b.addClass("is-active");
        this.updateHint();
        this.numEl.focus();
      });
    });
    this.numEl = entry.createEl("input", { type: "number", cls: "bs-log-num", attr: { min: "0" } });
    this.numEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") void this.submit();
    });
    this.dateEl = entry.createEl("input", { type: "date", cls: "bs-log-date" });
    this.dateEl.value = this.opts.date ?? today();
    this.dateEl.max = today();

    this.hintEl = this.contentEl.createDiv({ cls: "bs-hint bs-log-hint" });
    const row = this.contentEl.createDiv({ cls: "bs-picker-row" });
    row.createEl("button", { cls: "mod-cta", text: "Log" }).addEventListener("click", () => void this.submit());
    row.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());

    this.renderList();
    this.updateHint();
    this.numEl.focus();
  }

  onClose() {
    this.contentEl.empty();
  }

  /** Currently Reading first (most recently logged on top), then To Be Read, then Read. */
  private sortedBooks(): Book[] {
    const books = this.plugin.store.list();
    const last = new Map<string, string>();
    for (const e of parseEntries(books)) if (e.date > (last.get(e.book.file.path) ?? "")) last.set(e.book.file.path, e.date);
    return books.sort(
      (a, b) =>
        ORDER[a.status] - ORDER[b.status] ||
        (last.get(b.file.path) ?? "").localeCompare(last.get(a.file.path) ?? "") ||
        a.title.localeCompare(b.title)
    );
  }

  private renderList() {
    this.listEl.empty();
    const q = this.query;
    const rows = this.sortedBooks().filter((b) => !q || `${b.title} ${b.authors.join(" ")}`.toLowerCase().includes(q)).slice(0, 60);
    if (!rows.length) this.listEl.createDiv({ cls: "bs-muted", text: "No matching books." });
    rows.forEach((b) => {
      const row = this.listEl.createDiv({ cls: "bs-log-row" });
      row.toggleClass("is-selected", b.file.path === this.selected?.file.path);
      const thumb = row.createDiv({ cls: "bs-log-thumb" });
      const f = b.cover ? this.app.vault.getAbstractFileByPath(b.cover) : null;
      if (f instanceof TFile) thumb.createEl("img", { attr: { src: this.app.vault.getResourcePath(f), alt: "" } });
      const text = row.createDiv({ cls: "bs-log-text" });
      text.createDiv({ cls: "bs-row-title", text: b.title });
      text.createDiv({ cls: "bs-row-author", text: b.authors[0] ?? "Unknown author" });
      row.createDiv({
        cls: "bs-row-year",
        text: b.pages ? `p. ${b.currentPage ?? 0} of ${b.pages}` : b.currentPage ? `p. ${b.currentPage}` : b.status === "Read" ? "Read" : "",
      });
      row.addEventListener("click", () => {
        this.selected = b;
        this.renderList();
        this.updateHint();
        this.numEl.focus();
      });
    });
  }

  private updateHint() {
    const b = this.selected;
    this.numEl.placeholder = this.mode === "pages" ? "pages" : "page number";
    if (!b) return;
    const cur = b.currentPage ?? 0;
    this.hintEl.setText(
      this.mode === "pages"
        ? `Adds to the page you're on now (${cur}${b.pages ? ` of ${b.pages}` : ""}).`
        : `You're currently on page ${cur}. A lower number is treated as a correction and isn't logged.`
    );
  }

  private async submit() {
    const b = this.selected;
    const n = Number(this.numEl.value);
    if (!b || this.numEl.value === "" || !Number.isFinite(n) || n < 0 || (this.mode === "pages" && n < 1)) {
      new Notice(this.mode === "pages" ? "Enter how many pages you read." : "Enter the page you're on.");
      return;
    }
    const date = this.dateEl.value || today();
    const res = await this.plugin.store.recordProgress(b.file, { mode: this.mode, value: n, date });
    if (!res) return;

    this.plugin.settings.logMode = this.mode;
    this.plugin.saveSettingsSoon();

    if (res.delta > 0) new Notice(`Logged ${res.delta} page${res.delta === 1 ? "" : "s"} for "${b.title}".`);
    else new Notice(`Updated "${b.title}" to page ${res.page}. Nothing new to log.`);
    if (res.startedNow) new Notice("Moved to Currently Reading.");

    if (res.reachedEnd) {
      this.contentEl.empty();
      this.contentEl.createEl("p", { text: `You've reached the last page of "${b.title}". Mark it as Read?` });
      const row = this.contentEl.createDiv({ cls: "bs-picker-row" });
      row.createEl("button", { cls: "mod-cta", text: "Mark as Read" }).addEventListener("click", () => {
        void this.plugin.store.setStatus(b.file, "Read", date).then(() => this.close());
      });
      row.createEl("button", { text: "Not yet" }).addEventListener("click", () => this.close());
      return;
    }
    this.close();
  }
}

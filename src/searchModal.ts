import { App, Modal, Notice } from "obsidian";
import { searchBooks } from "./api";
import type BookShelfPlugin from "./main";
import { ImagePickerModal } from "./imageModal";
import { BookMeta, STATUSES, Status } from "./types";

/**
 * A frosted overlay: the bookshelf stays visible behind it as soft blurred shapes,
 * and only a large heading-style input and borderless result rows float on top.
 */
export class BookSearchModal extends Modal {
  private hits: BookMeta[] = [];
  private selected = 0;
  private seq = 0;
  private timer?: number;
  private step: "search" | "confirm" = "search";
  private inputEl!: HTMLInputElement;
  private listEl!: HTMLElement;
  /** undefined = use the provider's cover, null = no cover, buffer = a cover the user supplied. */
  private cover: ArrayBuffer | null | undefined;
  private blobUrl?: string;
  private coverSlot!: HTMLElement;

  constructor(app: App, private plugin: BookShelfPlugin) {
    super(app);
  }

  onOpen() {
    this.containerEl.addClass("bs-overlay");
    this.modalEl.addClass("bs-modal");

    this.inputEl = this.contentEl.createEl("input", {
      type: "text",
      cls: "bs-big-input",
      attr: {
        placeholder: "A title, an author",
        spellcheck: "false",
        "aria-label": "Search by title, author or ISBN",
      },
    });
    this.listEl = this.contentEl.createDiv({ cls: "bs-results" });

    this.inputEl.addEventListener("input", () => {
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => void this.search(), 350);
    });
    this.inputEl.addEventListener("keydown", (e) => this.onKey(e));
    this.inputEl.focus();
  }

  onClose() {
    if (this.blobUrl) URL.revokeObjectURL(this.blobUrl);
    window.clearTimeout(this.timer);
    this.seq++; // drop any in-flight search
    this.contentEl.empty();
  }

  private onKey(e: KeyboardEvent) {
    if (this.step !== "search" || !this.hits.length) {
      if (e.key === "Enter") {
        window.clearTimeout(this.timer);
        void this.search();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      this.select(Math.min(this.hits.length - 1, this.selected + 1), true);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      this.select(Math.max(0, this.selected - 1), true);
    } else if (e.key === "Enter") {
      e.preventDefault();
      this.pick(this.selected);
    }
  }

  private async search() {
    const q = this.inputEl.value.trim();
    const id = ++this.seq;
    this.step = "search";
    this.hits = [];
    this.listEl.empty();
    if (!q) return;

    this.listEl.createDiv({ cls: "bs-note", text: "Searching…" });
    const s = this.plugin.settings;
    const hits = await searchBooks(q, "auto", s.provider, s.googleApiKey);
    if (id !== this.seq) return; // a newer search replaced this one

    this.hits = hits;
    this.selected = 0;
    this.renderResults();
  }

  private renderResults() {
    this.listEl.empty();
    if (!this.hits.length) {
      this.listEl.createDiv({ cls: "bs-note", text: "No books found. Try fewer words, or search by ISBN." });
      return;
    }
    this.hits.forEach((h, i) => {
      const row = this.listEl.createDiv({ cls: "bs-row" });
      this.thumb(row, h, "bs-thumb");

      const text = row.createDiv({ cls: "bs-row-text" });
      text.createDiv({ cls: "bs-row-title", text: h.title });
      text.createDiv({ cls: "bs-row-author", text: h.authors.join(", ") || "Unknown author" });
      row.createDiv({ cls: "bs-row-year", text: h.year ? String(h.year) : "" });

      row.addEventListener("mouseenter", () => this.select(i, false));
      row.addEventListener("click", () => this.pick(i));
    });
    this.select(0, false);
  }

  private select(i: number, scroll: boolean) {
    this.selected = i;
    const rows = Array.from(this.listEl.querySelectorAll<HTMLElement>(".bs-row"));
    rows.forEach((r, idx) => r.toggleClass("is-selected", idx === i));
    if (scroll) rows[i]?.scrollIntoView({ block: "nearest" });
  }

  private thumb(parent: HTMLElement, h: BookMeta, cls: string): HTMLElement {
    const box = parent.createDiv({ cls });
    if (!h.coverUrl) return box;
    const url = cls === "bs-thumb" ? h.coverUrl.replace("-L.jpg", "-M.jpg") : h.coverUrl;
    const img = box.createEl("img", { attr: { src: url, loading: "lazy", alt: "" } });
    img.addEventListener("error", () => img.remove()); // keep the blank placeholder
    return box;
  }

  private pick(i: number) {
    const h = this.hits[i];
    if (!h) return;
    const dupe = this.plugin.store.findByIsbn(h.isbn);
    if (dupe) {
      new Notice(`"${dupe.title}" is already on your shelf.`);
      return;
    }
    this.confirm(h);
  }

  /** After picking a result: choose where it goes. */
  private confirm(h: BookMeta) {
    this.step = "confirm";
    this.cover = undefined;
    this.listEl.empty();
    const panel = this.listEl.createDiv({ cls: "bs-confirm" });
    this.coverSlot = panel.createDiv({ cls: "bs-confirm-cover-slot" });
    this.renderConfirmCover(h);

    const side = panel.createDiv({ cls: "bs-confirm-side" });
    side.createDiv({ cls: "bs-confirm-title", text: h.subtitle ? `${h.title}: ${h.subtitle}` : h.title });
    side.createDiv({ cls: "bs-row-author", text: h.authors.join(", ") || "Unknown author" });
    const facts = [h.year, h.publisher, h.pages ? `${h.pages} pages` : null].filter(Boolean).join(", ");
    if (facts) side.createDiv({ cls: "bs-facts", text: facts });
    if (h.description) side.createDiv({ cls: "bs-desc", text: h.description });

    const owned = side.createEl("label", { cls: "bs-owned" });
    const check = owned.createEl("input", { type: "checkbox" });
    owned.createSpan({ text: "I own this book" });

    const choices = side.createDiv({ cls: "bs-choices" });
    let toBeRead: HTMLButtonElement | undefined;
    STATUSES.forEach((s) => {
      const b = choices.createEl("button", { cls: "bs-choice", text: s });
      if (s === "To Be Read") toBeRead = b;
      b.addEventListener("click", () => void this.addAs(h, s, check.checked));
    });

    side.createEl("button", { cls: "bs-back", text: "Back to results" }).addEventListener("click", () => {
      this.step = "search";
      this.renderResults();
      this.inputEl.focus();
    });
    toBeRead?.focus();
  }

  /** A clickable cover: shows the provider's image, or an "Add cover" slot when there isn't one. */
  private renderConfirmCover(h: BookMeta) {
    this.coverSlot.empty();
    const box = this.coverSlot.createDiv({ cls: "bs-confirm-cover is-button", attr: { role: "button", tabindex: "0", "aria-label": "Change cover" } });
    box.createSpan({ cls: "bs-cover-hint", text: "Add cover" });

    let src: string | undefined;
    if (this.cover) {
      if (this.blobUrl) URL.revokeObjectURL(this.blobUrl);
      this.blobUrl = URL.createObjectURL(new Blob([this.cover]));
      src = this.blobUrl;
    } else if (this.cover === undefined) {
      src = h.coverUrl;
    }
    if (src) {
      box.addClass("has-image");
      const img = box.createEl("img", { attr: { src, alt: "" } });
      img.addEventListener("error", () => {
        img.remove();
        box.removeClass("has-image");
      });
    }

    const open = () =>
      new ImagePickerModal(this.app, {
        title: "Book cover",
        allowRemove: !!src,
        onPick: (r) => {
          this.cover = r.kind === "remove" ? null : r.data;
          this.renderConfirmCover(h);
        },
      }).open();
    box.addEventListener("click", open);
    box.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      open();
    });
  }

  private async addAs(h: BookMeta, status: Status, owned: boolean) {
    try {
      await this.plugin.store.add(h, status, owned, this.cover);
      new Notice(`Added "${h.title}" as ${status}.`);
      this.close();
    } catch (e) {
      console.error(e);
      new Notice("Couldn't add the book. Check the developer console for details.");
    }
  }
}

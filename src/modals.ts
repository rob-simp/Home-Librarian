import { App, Modal, SuggestModal, TFile } from "obsidian";
import type BookShelfPlugin from "./main";

/** A small "type a name" dialog, used to create and rename shelves and genres. */
export class TextPrompt extends Modal {
  constructor(
    app: App,
    private opts: { title: string; value?: string; placeholder?: string; cta?: string; onSubmit: (v: string) => void | Promise<void> }
  ) {
    super(app);
  }

  onOpen() {
    this.titleEl.setText(this.opts.title);
    const input = this.contentEl.createEl("input", { type: "text", cls: "bs-prompt-input", attr: { placeholder: this.opts.placeholder ?? "" } });
    input.value = this.opts.value ?? "";
    const submit = () => {
      const v = input.value.trim();
      if (!v) return;
      this.close();
      void this.opts.onSubmit(v);
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") submit();
    });
    const row = this.contentEl.createDiv({ cls: "bs-picker-row" });
    row.createEl("button", { cls: "mod-cta", text: this.opts.cta ?? "Save" }).addEventListener("click", submit);
    row.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    input.focus();
    input.select();
  }

  onClose() {
    this.contentEl.empty();
  }
}

export class ConfirmModal extends Modal {
  constructor(app: App, private opts: { title: string; message: string; cta: string; onConfirm: () => void | Promise<void> }) {
    super(app);
  }

  onOpen() {
    this.titleEl.setText(this.opts.title);
    this.contentEl.createEl("p", { text: this.opts.message });
    const row = this.contentEl.createDiv({ cls: "bs-picker-row" });
    row.createEl("button", { cls: "mod-warning", text: this.opts.cta }).addEventListener("click", () => {
      this.close();
      void this.opts.onConfirm();
    });
    row.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
  }

  onClose() {
    this.contentEl.empty();
  }
}

interface Choice {
  label: string;
  value: string | null;
}

/** Pick from a list, optionally creating a new entry by typing it. */
class ChoiceModal extends SuggestModal<Choice> {
  constructor(
    app: App,
    private opts: { placeholder: string; items: string[]; current?: string; noneLabel?: string; allowNew?: boolean; onChoose: (v: string | null) => void | Promise<void> }
  ) {
    super(app);
    this.setPlaceholder(opts.placeholder);
  }

  getSuggestions(query: string): Choice[] {
    const q = query.trim().toLowerCase();
    const out: Choice[] = [];
    if (this.opts.noneLabel && !q) out.push({ label: this.opts.noneLabel, value: null });
    this.opts.items
      .filter((i) => i.toLowerCase().includes(q))
      .forEach((i) => out.push({ label: i === this.opts.current ? `${i} (current)` : i, value: i }));
    if (this.opts.allowNew && q && !this.opts.items.some((i) => i.toLowerCase() === q)) {
      out.push({ label: `Create "${query.trim()}"`, value: query.trim() });
    }
    return out;
  }

  renderSuggestion(c: Choice, el: HTMLElement) {
    el.setText(c.label);
  }

  onChooseSuggestion(c: Choice) {
    void this.opts.onChoose(c.value);
  }
}

/** "Move to shelf…" */
export function pickShelf(plugin: BookShelfPlugin, file: TFile) {
  const book = plugin.store.getBook(file);
  new ChoiceModal(plugin.app, {
    placeholder: "Choose a shelf, or type a new name",
    items: plugin.allShelves(),
    current: book?.shelf,
    noneLabel: "No shelf",
    allowNew: true,
    onChoose: async (v) => {
      if (v) plugin.addShelfName(v);
      await plugin.store.setShelf(file, v ?? undefined);
    },
  }).open();
}

/** "Set genre…": one main genre per book, chosen from its tags or typed. */
export function pickGenre(plugin: BookShelfPlugin, file: TFile) {
  const book = plugin.store.getBook(file);
  const items = [...new Set([...(book?.genres ?? []), ...plugin.allGenres()])];
  new ChoiceModal(plugin.app, {
    placeholder: "Choose the main genre, or type one",
    items,
    current: book?.genre,
    noneLabel: "Unsorted (no main genre)",
    allowNew: true,
    onChoose: (v) => plugin.store.setGenre(file, v ?? undefined),
  }).open();
}

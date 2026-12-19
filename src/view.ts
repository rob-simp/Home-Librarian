import { ItemView, Menu, Notice, Setting, TFile, WorkspaceLeaf, debounce, setIcon } from "obsidian";
import { BookModal } from "./bookModal";
import { bookColor, hash, textOn, WOODS, woodVars } from "./colors";
import { FetchCoversModal, ImportModal } from "./importModal";
import { LogReadingModal } from "./logModal";
import { renderSummary, SummaryState } from "./summary";
import { changeCover } from "./imageModal";
import { dragHasImage, imageFromDrop } from "./images";
import type BookShelfPlugin from "./main";
import { ConfirmModal, pickGenre, pickShelf, TextPrompt } from "./modals";
import { BookSearchModal } from "./searchModal";
import { Book, GroupBy, SortBy, Spacing, STATUSES, Status, TableStyle, ViewMode } from "./types";

export const VIEW_TYPE = "book-shelf-view";
const BOOK_MIME = "application/x-bookshelf-path";

/** Space between books, in px, for each view mode. */
const GAPS: Record<ViewMode, Record<Spacing, number>> = {
  covers: { tight: 6, normal: 14, loose: 26 },
  spines: { tight: 0, normal: 2, loose: 10 },
};
/** Typical book width in px, used to shrink books so a fixed number fits on a row. */
const BASE_W: Record<ViewMode, number> = { covers: 118, spines: 44 };

/** One bookcase on screen. */
interface Case {
  id: string;
  title: string;
  kind: "favorites" | "status" | "shelf" | "genre" | "author" | "all" | "table";
  /** What dropping a book here assigns (a status, shelf or genre name; "" clears it). */
  value?: string;
  books: Book[];
  placeholder?: string;
}

export class ShelfView extends ItemView {
  private statusFilter: Status | "all" = "all";
  private ownedOnly = false;
  private query = "";
  private panelOpen = false;

  private tab: "shelves" | "summary" = "shelves";
  private summary: SummaryState = { period: "90" };
  private tabBtns: Record<string, HTMLElement> = {};
  private shelvesEl!: HTMLElement;
  private summaryEl!: HTMLElement;
  private casesEl!: HTMLElement;
  private panelEl!: HTMLElement;
  private manageEl!: HTMLElement;
  private ownedBtn!: HTMLElement;
  private modeBtns: Record<string, HTMLElement> = {};
  private sortSel!: HTMLSelectElement;

  constructor(leaf: WorkspaceLeaf, private plugin: BookShelfPlugin) {
    super(leaf);
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Bookshelf"; }
  getIcon() { return "library"; }

  private get s() {
    return this.plugin.settings;
  }

  async onOpen() {
    const el = this.contentEl;
    el.empty();
    el.addClass("bs-root");

    this.buildTabs(el);
    this.shelvesEl = el.createDiv({ cls: "bs-tab" });
    this.summaryEl = el.createDiv({ cls: "bs-tab bs-summary" });

    this.buildToolbar(this.shelvesEl);
    this.buildPanel(this.shelvesEl);
    this.casesEl = this.shelvesEl.createDiv({ cls: "bs-cases" });

    this.applyLook();
    this.renderCases();
    this.setTab("shelves");

    const refresh = debounce(() => {
      this.renderCases();
      this.renderManage();
      if (this.tab === "summary") this.renderSummaryTab();
    }, 300, true);
    this.registerEvent(this.app.metadataCache.on("changed", refresh));
    this.registerEvent(this.app.vault.on("delete", refresh));
    this.registerEvent(this.app.vault.on("rename", refresh));

    const ro = new ResizeObserver(() => this.applyLook());
    ro.observe(el);
    this.register(() => ro.disconnect());
  }

  private buildTabs(el: HTMLElement) {
    const bar = el.createDiv({ cls: "bs-tabs" });
    const seg = bar.createDiv({ cls: "bs-seg" });
    (["shelves", "summary"] as const).forEach((t) => {
      const b = seg.createEl("button", { text: t === "shelves" ? "Shelves" : "Summary" });
      this.tabBtns[t] = b;
      b.addEventListener("click", () => this.setTab(t));
    });
    const log = bar.createEl("button", { cls: "bs-logbtn mod-cta", attr: { "aria-label": "Log reading" } });
    setIcon(log, "notebook-pen");
    log.createSpan({ text: "Log reading" });
    log.addEventListener("click", () => new LogReadingModal(this.app, this.plugin).open());
  }

  private setTab(t: "shelves" | "summary") {
    this.tab = t;
    Object.keys(this.tabBtns).forEach((k) => this.tabBtns[k]?.toggleClass("is-active", k === t));
    this.shelvesEl.toggleClass("is-hidden", t !== "shelves");
    this.summaryEl.toggleClass("is-hidden", t !== "summary");
    if (t === "summary") this.renderSummaryTab();
  }

  private renderSummaryTab() {
    renderSummary(this.summaryEl, this.plugin, this.summary, () => this.renderSummaryTab());
  }

  // ------------------------------------------------------------------ look

  /** Applies the wood theme, book size, spacing and sconces. These are only CSS variables, so no re-render is needed. */
  private applyLook() {
    const s = this.s;
    const root = this.contentEl;
    root.setCssProps(woodVars(s.theme, s.customWood));
    root.toggleClass("no-sconces", !s.sconces);

    const mode = s.viewMode;
    root.setCssProps({ "--gap": `${GAPS[mode][s.spacing]}px` });

    let scale = s.sizeScale;
    if (s.perRow > 0) {
      // Shrink books if needed so the chosen number fits on a row.
      const inner = Math.max(240, root.clientWidth - 40 - 44 - 36);
      scale = Math.min(scale, (inner / s.perRow / BASE_W[mode]) * 0.9);
    }
    root.setCssProps({ "--scale": String(Math.max(0.3, scale)), "--per-row": String(s.perRow || 1) });
    root.toggleClass("has-per-row", s.perRow > 0);
  }

  // ------------------------------------------------------------------ toolbar and panel

  private buildToolbar(el: HTMLElement) {
    const bar = el.createDiv({ cls: "bs-toolbar" });
    const s = this.s;

    const search = bar.createEl("input", { type: "search", cls: "bs-filter", attr: { placeholder: "Filter your books" } });
    search.addEventListener("input", () => {
      this.query = search.value;
      this.renderCases();
    });

    const status = bar.createEl("select", { cls: "dropdown", attr: { "aria-label": "Show" } });
    status.add(new Option("All books", "all"));
    STATUSES.forEach((x) => status.add(new Option(x, x)));
    status.addEventListener("change", () => {
      this.statusFilter = status.value as Status | "all";
      this.renderCases();
    });

    this.ownedBtn = bar.createEl("button", { text: "Owned" });
    this.ownedBtn.addEventListener("click", () => {
      this.ownedOnly = !this.ownedOnly;
      this.ownedBtn.toggleClass("mod-cta", this.ownedOnly);
      this.renderCases();
    });

    const group = bar.createEl("select", { cls: "dropdown", attr: { "aria-label": "Group by" } });
    ([["status", "Group: Status"], ["shelf", "Group: Shelf"], ["genre", "Group: Genre"], ["author", "Group: Author"], ["none", "Group: None"]] as const).forEach(
      ([v, l]) => group.add(new Option(l, v))
    );
    group.value = s.groupBy;
    group.addEventListener("change", () => {
      s.groupBy = group.value as GroupBy;
      this.plugin.saveSettingsSoon();
      this.renderCases();
    });

    this.sortSel = bar.createEl("select", { cls: "dropdown", attr: { "aria-label": "Sort by" } });
    ([["title", "Sort: Title"], ["author", "Sort: Author"], ["added", "Sort: Date added"], ["rating", "Sort: Rating"], ["pages", "Sort: Pages"], ["manual", "Sort: Manual"]] as const).forEach(
      ([v, l]) => this.sortSel.add(new Option(l, v))
    );
    this.sortSel.value = s.sortBy;
    this.sortSel.addEventListener("change", () => {
      s.sortBy = this.sortSel.value as SortBy;
      this.plugin.saveSettingsSoon();
      this.renderCases();
    });

    const seg = bar.createDiv({ cls: "bs-seg" });
    (["covers", "spines"] as const).forEach((m) => {
      const b = seg.createEl("button", { text: m === "covers" ? "Covers" : "Spines" });
      this.modeBtns[m] = b;
      b.toggleClass("is-active", s.viewMode === m);
      b.addEventListener("click", () => {
        s.viewMode = m;
        Object.keys(this.modeBtns).forEach((k) => this.modeBtns[k]?.toggleClass("is-active", k === m));
        this.plugin.saveSettingsSoon();
        this.applyLook();
        this.renderCases();
      });
    });

    const cust = bar.createEl("button", { cls: "bs-customize-btn", attr: { "aria-label": "Customize shelves" } });
    setIcon(cust, "sliders-horizontal");
    cust.createSpan({ text: "Customize" });
    cust.addEventListener("click", () => {
      this.panelOpen = !this.panelOpen;
      this.panelEl.toggleClass("is-open", this.panelOpen);
      cust.toggleClass("is-active", this.panelOpen);
    });

    const add = bar.createEl("button", { cls: "mod-cta bs-add", attr: { "aria-label": "Add book" } });
    setIcon(add, "plus");
    add.createSpan({ text: "Add book" });
    add.addEventListener("click", () => new BookSearchModal(this.app, this.plugin).open());
  }

  /** The customize drawer. Controls update the shelves live. */
  private buildPanel(el: HTMLElement) {
    const s = this.s;
    this.panelEl = el.createDiv({ cls: "bs-customize" });
    const save = () => this.plugin.saveSettingsSoon();

    const style = this.panelEl.createDiv({ cls: "bs-cust-col" });
    style.createDiv({ cls: "bs-cust-title", text: "Style" });
    // Wood presets in alphabetical order, with the custom color last.
    const woodName = (k: string) => WOODS[k]?.name ?? k;
    const woodOptions: Record<string, string> = {};
    Object.keys(WOODS)
      .sort((a, b) => woodName(a).localeCompare(woodName(b)))
      .forEach((k) => (woodOptions[k] = woodName(k)));
    woodOptions.custom = "Custom color";
    let colorRow: Setting;
    new Setting(style).setName("Wood").addDropdown((d) =>
      d
        .addOptions(woodOptions)
        .setValue(s.theme)
        .onChange((v) => {
          s.theme = v as typeof s.theme;
          colorRow.settingEl.toggleClass("bs-hidden", v !== "custom");
          save();
          this.applyLook();
        })
    );
    colorRow = new Setting(style).setName("Wood color").addColorPicker((cp) =>
      cp.setValue(s.customWood).onChange((v) => {
        s.customWood = v;
        save();
        this.applyLook();
      })
    );
    colorRow.settingEl.toggleClass("bs-hidden", s.theme !== "custom");
    new Setting(style).setName("Wall sconces").setDesc("Brass lights beside each bookcase").addToggle((t) =>
      t.setValue(s.sconces).onChange((v) => {
        s.sconces = v;
        save();
        this.applyLook();
      })
    );

    const size = this.panelEl.createDiv({ cls: "bs-cust-col" });
    size.createDiv({ cls: "bs-cust-title", text: "Size and spacing" });
    new Setting(size).setName("Book size").addSlider((sl) =>
      sl
        .setLimits(70, 150, 5)
        .setValue(Math.round(s.sizeScale * 100))
        .setDynamicTooltip()
        .onChange((v) => {
          s.sizeScale = v / 100;
          save();
          this.applyLook();
        })
    );
    new Setting(size).setName("Spacing").addDropdown((d) =>
      d
        .addOptions({ tight: "Tight", normal: "Normal", loose: "Loose" })
        .setValue(s.spacing)
        .onChange((v) => {
          s.spacing = v as Spacing;
          save();
          this.applyLook();
        })
    );
    const perRow: Record<string, string> = { "0": "Auto-fit" };
    for (let n = 3; n <= 16; n++) perRow[String(n)] = `${n} books`;
    new Setting(size).setName("Books per row").addDropdown((d) =>
      d
        .addOptions(perRow)
        .setValue(String(s.perRow))
        .onChange((v) => {
          s.perRow = Number(v);
          save();
          this.applyLook();
        })
    );
    new Setting(size).setName("Coffee table").setDesc("Books marked Coffee Table sit on a table below the shelves").addToggle((t) =>
      t.setValue(s.showCoffeeTable).onChange((v) => {
        s.showCoffeeTable = v;
        save();
        this.renderCases();
      })
    );
    new Setting(size).setName("Table arrangement").addDropdown((d) =>
      d
        .addOptions({ tidy: "Tidy", casual: "Casual", scattered: "Scattered" })
        .setValue(s.tableStyle)
        .onChange((v) => {
          s.tableStyle = v as TableStyle;
          save();
          this.renderCases();
        })
    );
    new Setting(size).setName("Favorites shelf").setDesc("Show a Favorites bookcase at the top").addToggle((t) =>
      t.setValue(s.showFavorites).onChange((v) => {
        s.showFavorites = v;
        save();
        this.renderCases();
      })
    );

    const lib = this.panelEl.createDiv({ cls: "bs-cust-col" });
    lib.createDiv({ cls: "bs-cust-title", text: "Library" });
    new Setting(lib).setName("Import from CSV").setDesc("Goodreads, Google Sheets or Excel exports").addButton((b) =>
      b.setButtonText("Import…").onClick(() => new ImportModal(this.app, this.plugin).open())
    );
    new Setting(lib).setName("Fetch missing covers").setDesc("Looks up covers and missing details").addButton((b) =>
      b.setButtonText("Fetch…").onClick(() => new FetchCoversModal(this.app, this.plugin).open())
    );

    this.manageEl = this.panelEl.createDiv({ cls: "bs-cust-col bs-manage" });
    this.renderManage();
  }

  /** Create, rename and delete shelves and genres. */
  private renderManage() {
    const el = this.manageEl;
    el.empty();
    const books = this.plugin.store.list();

    el.createDiv({ cls: "bs-cust-title", text: "Shelves" });
    const shelves = this.plugin.allShelves();
    if (!shelves.length) el.createDiv({ cls: "bs-muted", text: "No custom shelves yet." });
    shelves.forEach((name) =>
      this.manageRow(el, name, books.filter((b) => b.shelf === name).length, "shelf")
    );
    const add = el.createDiv({ cls: "bs-manage-add" });
    const input = add.createEl("input", { type: "text", attr: { placeholder: "New shelf" } });
    const create = () => {
      const v = input.value.trim();
      if (!v) return;
      if (shelves.some((n) => n.toLowerCase() === v.toLowerCase())) return void new Notice("That shelf already exists.");
      this.plugin.addShelfName(v);
      this.renderManage();
      this.renderCases();
    };
    add.createEl("button", { text: "Add" }).addEventListener("click", create);
    input.addEventListener("keydown", (e) => e.key === "Enter" && create());

    el.createDiv({ cls: "bs-cust-title bs-cust-gap", text: "Genres" });
    const genres = this.plugin.allGenres();
    if (!genres.length) el.createDiv({ cls: "bs-muted", text: "Genres appear here once you choose a main genre for a book." });
    genres.forEach((name) => this.manageRow(el, name, books.filter((b) => b.genre === name).length, "genre"));
  }

  private manageRow(parent: HTMLElement, name: string, count: number, kind: "shelf" | "genre") {
    const row = parent.createDiv({ cls: "bs-manage-row" });
    row.createSpan({ cls: "bs-manage-name", text: name });
    row.createSpan({ cls: "bs-manage-count", text: String(count) });

    const rename = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": `Rename ${name}` } });
    setIcon(rename, "pencil");
    rename.addEventListener("click", () =>
      new TextPrompt(this.app, {
        title: kind === "shelf" ? "Rename shelf" : "Rename genre",
        value: name,
        onSubmit: async (to) => {
          if (to === name) return;
          if (kind === "shelf") await this.plugin.renameShelf(name, to);
          else await this.plugin.store.renameGenre(name, to);
          this.renderManage();
        },
      }).open()
    );

    const del = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": `Delete ${name}` } });
    setIcon(del, "trash-2");
    del.addEventListener("click", () =>
      new ConfirmModal(this.app, {
        title: kind === "shelf" ? "Delete shelf" : "Delete genre",
        message:
          kind === "shelf"
            ? `Delete the shelf "${name}"? Its ${count} book${count === 1 ? "" : "s"} stay in your library and become unshelved.`
            : `Remove "${name}" as a main genre? Its ${count} book${count === 1 ? "" : "s"} move to Unsorted. Genre tags are kept.`,
        cta: "Delete",
        onConfirm: async () => {
          if (kind === "shelf") await this.plugin.deleteShelf(name);
          else await this.plugin.store.deleteGenre(name);
          this.renderManage();
        },
      }).open()
    );
  }

  // ------------------------------------------------------------------ grouping and sorting

  private sort(books: Book[]): Book[] {
    const byAuthor = (a: Book, b: Book) => (a.authors[0] ?? "").localeCompare(b.authors[0] ?? "") || a.title.localeCompare(b.title);
    const cmp: Record<SortBy, (a: Book, b: Book) => number> = {
      title: (a, b) => a.title.localeCompare(b.title),
      author: byAuthor,
      added: (a, b) => (b.added ?? "").localeCompare(a.added ?? "") || byAuthor(a, b),
      rating: (a, b) => (b.rating ?? 0) - (a.rating ?? 0) || byAuthor(a, b),
      pages: (a, b) => (a.pages ?? 1e9) - (b.pages ?? 1e9) || byAuthor(a, b),
      manual: (a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || byAuthor(a, b),
    };
    return [...books].sort(cmp[this.s.sortBy]);
  }

  private buildCases(books: Book[]): Case[] {
    const s = this.s;
    const sorted = this.sort(books);
    const out: Case[] = [];

    if (s.showFavorites) {
      const fav = sorted.filter((b) => b.favorite);
      if (fav.length) out.push({ id: "favorites", title: "Favorites", kind: "favorites", books: fav });
    }

    switch (s.groupBy) {
      case "status":
        for (const st of STATUSES) {
          const g = sorted.filter((b) => b.status === st);
          if (g.length) out.push({ id: `status:${st}`, title: st, kind: "status", value: st, books: g });
        }
        break;
      case "shelf": {
        const unfiltered = !this.query && this.statusFilter === "all" && !this.ownedOnly;
        for (const name of this.plugin.allShelves()) {
          const g = sorted.filter((b) => b.shelf === name);
          if (g.length || unfiltered) out.push({ id: `shelf:${name}`, title: name, kind: "shelf", value: name, books: g, placeholder: "Drag books here" });
        }
        const none = sorted.filter((b) => !b.shelf);
        if (none.length) out.push({ id: "shelf:", title: "Unshelved", kind: "shelf", value: "", books: none });
        break;
      }
      case "genre": {
        const found = new Set<string>();
        sorted.forEach((b) => b.genre && found.add(b.genre));
        const names = Array.from(found).sort((a, b) => a.localeCompare(b));
        for (const name of names) out.push({ id: `genre:${name}`, title: name, kind: "genre", value: name, books: sorted.filter((b) => b.genre === name) });
        const none = sorted.filter((b) => !b.genre);
        if (none.length) out.push({ id: "genre:", title: "Unsorted", kind: "genre", value: "", books: none });
        break;
      }
      case "author": {
        const names = [...new Set(sorted.map((b) => b.authors[0] ?? ""))].sort((a, b) => (a || "~").localeCompare(b || "~"));
        for (const name of names) out.push({ id: `author:${name}`, title: name || "Unknown author", kind: "author", books: sorted.filter((b) => (b.authors[0] ?? "") === name) });
        break;
      }
      default:
        out.push({ id: "all", title: "All books", kind: "all", books: sorted });
    }
    return out;
  }

  // ------------------------------------------------------------------ rendering

  private renderCases() {
    const el = this.casesEl;
    el.empty();

    const all = this.plugin.store.list();
    const q = this.query.toLowerCase();
    const books = all
      .filter((b) => this.statusFilter === "all" || b.status === this.statusFilter)
      .filter((b) => !this.ownedOnly || b.owned)
      .filter((b) => !q || `${b.title} ${b.authors.join(" ")}`.toLowerCase().includes(q));

    if (!all.length) {
      const empty = el.createDiv({ cls: "bs-empty-state" });
      empty.createEl("p", { text: "Your shelf is empty." });
      const row = empty.createDiv({ cls: "bs-picker-row bs-center" });
      row.createEl("button", { text: "Add your first book", cls: "mod-cta" })
        .addEventListener("click", () => new BookSearchModal(this.app, this.plugin).open());
      row.createEl("button", { text: "Import from CSV" })
        .addEventListener("click", () => new ImportModal(this.app, this.plugin).open());
      return;
    }
    // Books marked Coffee Table leave the shelves and sit on the table instead.
    const tableOn = this.s.showCoffeeTable;
    const tableBooks = tableOn ? this.sort(books.filter((b) => b.coffeeTable)) : [];
    const cases = this.buildCases(tableOn ? books.filter((b) => !b.coffeeTable) : books);
    if (!cases.length && !tableBooks.length) {
      el.createDiv({ cls: "bs-empty-state" }).createEl("p", { text: "No books match these filters." });
      return;
    }
    cases.forEach((c) => this.renderCase(el, c));
    if (tableOn) this.renderTable(el, tableBooks);
  }

  private renderCase(parent: HTMLElement, c: Case) {
    const mode = this.s.viewMode;
    const box = parent.createDiv({ cls: "bs-case" });

    const crown = box.createDiv({ cls: "bs-crown" });
    this.sconce(crown, "left");
    const plate = crown.createDiv({ cls: "bs-nameplate" });
    plate.createSpan({ text: (c.kind === "favorites" ? "★ " : "") + c.title });
    plate.createSpan({ cls: "bs-count", text: String(c.books.length) });
    this.sconce(crown, "right");

    const shelf = box.createDiv({ cls: `bs-shelf bs-${mode}` });
    if (!c.books.length) shelf.createDiv({ cls: "bs-case-empty", text: c.placeholder ?? "No books" });
    c.books.forEach((b) => this.renderBook(shelf, b, mode, c));
    box.createDiv({ cls: "bs-base" });

    // Drop a book anywhere on a bookcase (including its heading) to move it there.
    box.addEventListener("dragover", (e) => {
      if (!e.dataTransfer?.types.includes(BOOK_MIME)) return;
      e.preventDefault();
      box.addClass("is-drop");
    });
    box.addEventListener("dragleave", (e) => {
      if (!box.contains(e.relatedTarget as Node | null)) box.removeClass("is-drop");
    });
    box.addEventListener("drop", (e) => {
      const path = e.dataTransfer?.getData(BOOK_MIME);
      if (!path) return;
      e.preventDefault();
      this.clearDropMarks();
      void this.moveBook(path, c, null, true);
    });
  }

  /** A brass wall light with its glow. */
  private sconce(parent: HTMLElement, side: "left" | "right") {
    const w = parent.createDiv({ cls: `bs-sconce ${side}` });
    w.createDiv({ cls: "bs-glow" });
    const svg = w.createSvg("svg", { attr: { viewBox: "0 0 36 58", width: "36", height: "58", "aria-hidden": "true" } });
    const shape = (tag: "rect" | "path" | "ellipse" | "circle", cls: string, attr: Record<string, string>) =>
      svg.createSvg(tag, { cls, attr });
    shape("rect", "brass", { x: "13", y: "2", width: "10", height: "16", rx: "2.5" });
    shape("rect", "dark", { x: "16.5", y: "18", width: "3", height: "7" });
    shape("rect", "brass", { x: "9", y: "24", width: "18", height: "4", rx: "2" });
    shape("path", "glass", { d: "M10 28 Q18 25 26 28 L24 46 Q18 50 12 46 Z" });
    shape("ellipse", "flame", { cx: "18", cy: "38", rx: "2.2", ry: "4.5" });
    shape("circle", "brass", { cx: "18", cy: "52", r: "2.6" });
  }

  private renderBook(shelf: HTMLElement, b: Book, mode: ViewMode, c: Case) {
    const slot = shelf.createDiv({ cls: "bs-slot" });
    const item = mode === "covers" ? this.coverEl(slot, b) : this.spineEl(slot, b);
    this.wireBook(item, slot, b, c);
  }

  /** Click, right-click and drag behaviour shared by books on the shelves and on the table. */
  private wireBook(item: HTMLElement, marker: HTMLElement, b: Book, c: Case) {
    const tip = `${b.title}${b.authors.length ? ` by ${b.authors.join(", ")}` : ""}`;
    item.setAttr("aria-label", tip);
    item.setAttr("title", tip);
    item.setAttr("data-path", b.file.path);
    item.setAttr("data-case", c.id);
    item.setAttr("draggable", "true");
    if (b.owned) item.addClass("is-owned");

    // Pull the book off the shelf and open it.
    item.addEventListener("click", () => new BookModal(this.app, this.plugin, b.file, item).open());
    item.addEventListener("contextmenu", (e) => this.menu(e, b));

    // Dragging a book: reorder within its bookcase, or move it to another (or onto the table).
    item.addEventListener("dragstart", (e) => {
      e.dataTransfer?.setData(BOOK_MIME, b.file.path);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      item.addClass("is-dragging");
      window.setTimeout(() => this.contentEl.addClass("is-dragging-book"), 0); // reveals an empty table as a drop target
    });
    item.addEventListener("dragend", () => {
      item.removeClass("is-dragging");
      this.contentEl.removeClass("is-dragging-book");
      this.clearDropMarks();
    });

    item.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types.includes(BOOK_MIME)) {
        e.preventDefault();
        e.stopPropagation();
        const r = marker.getBoundingClientRect();
        const after = e.clientX > r.left + r.width / 2;
        marker.toggleClass("drop-before", !after);
        marker.toggleClass("drop-after", after);
        marker.closest(".bs-case, .bs-table")?.addClass("is-drop");
        return;
      }
      if (!dragHasImage(e.dataTransfer)) return;
      e.preventDefault();
      item.addClass("is-dragover");
    });
    item.addEventListener("dragleave", () => {
      marker.removeClass("drop-before", "drop-after");
      item.removeClass("is-dragover");
    });
    item.addEventListener("drop", (e) => {
      const path = e.dataTransfer?.getData(BOOK_MIME);
      if (path) {
        e.preventDefault();
        e.stopPropagation();
        const after = marker.hasClass("drop-after");
        this.clearDropMarks();
        void this.moveBook(path, c, b.file.path, after);
        return;
      }
      e.preventDefault();
      item.removeClass("is-dragover");
      void this.dropCover(e.dataTransfer, b);
    });
  }

  // ------------------------------------------------------------------ coffee table

  /** A wooden coffee table under all the shelves, with covers lying flat, some in short stacks. */
  private renderTable(parent: HTMLElement, books: Book[]) {
    const c: Case = { id: "table", title: "Coffee Table", kind: "table", books };
    const wrap = parent.createDiv({ cls: "bs-table-wrap" });
    wrap.toggleClass("is-empty", !books.length);
    const table = wrap.createDiv({ cls: "bs-table" });
    const top = table.createDiv({ cls: "bs-table-top" });

    const amp = { tidy: 1.2, casual: 4.5, scattered: 9 }[this.s.tableStyle];
    const overlap = { tidy: 0, casual: 8, scattered: 18 }[this.s.tableStyle];
    const lift = this.s.tableStyle === "scattered" ? 22 : 0;

    // Group books into piles. Piles get taller (up to 4) as the table fills up.
    const n = books.length;
    const cap = n <= 8 ? 2 : n <= 16 ? 3 : 4;
    const chance = n <= 8 ? 4 : n <= 16 ? 6 : 9; // out of 12
    const piles: Book[][] = [];
    for (let i = 0; i < n; ) {
      const lead = books[i];
      if (!lead) break;
      const h = hash(lead.file.path);
      const size = n >= 3 && h % 12 < chance ? Math.min(2 + ((h >> 5) % (cap - 1)), n - i) : 1;
      piles.push(books.slice(i, i + size));
      i += size;
    }

    piles.forEach((pile) => {
      const lead = pile[0];
      if (!lead) return;
      const h = hash(lead.file.path);
      const el = top.createDiv({ cls: "bs-pile" });
      el.setCssProps({ "--n": String(pile.length), "--rot": `${(((h % 2001) / 1000 - 1) * amp).toFixed(2)}deg` });
      el.setCssStyles({
        marginLeft: `${-((h >> 3) % (overlap + 1))}px`,
        marginTop: lift ? `${((h >> 7) % (lift * 2 + 1)) - lift}px` : "0",
      });
      pile.forEach((b, j) => {
        const item = this.coverEl(el, b);
        item.addClass("bs-tbook");
        item.setCssProps({
          "--i": String(j),
          "--r": `${((((hash(b.file.path) >> 2) % 1001) / 500 - 1) * (amp * 0.5 + 0.6)).toFixed(2)}deg`,
        });
        this.wireBook(item, item, b, c);
      });
    });

    const edge = table.createDiv({ cls: "bs-table-edge" });
    const plate = edge.createDiv({ cls: "bs-nameplate bs-table-plate" });
    plate.createSpan({ text: "Coffee Table" });
    plate.createSpan({ cls: "bs-count", text: String(n) });
    table.createDiv({ cls: "bs-table-leg left" });
    table.createDiv({ cls: "bs-table-leg right" });

    table.addEventListener("dragover", (e) => {
      if (!e.dataTransfer?.types.includes(BOOK_MIME)) return;
      e.preventDefault();
      table.addClass("is-drop");
    });
    table.addEventListener("dragleave", (e) => {
      if (!table.contains(e.relatedTarget as Node | null)) table.removeClass("is-drop");
    });
    table.addEventListener("drop", (e) => {
      const path = e.dataTransfer?.getData(BOOK_MIME);
      if (!path) return;
      e.preventDefault();
      this.clearDropMarks();
      void this.moveBook(path, c, null, true);
    });
  }

  /** An image dropped onto a book becomes its cover. */
  private async dropCover(dt: DataTransfer | null, b: Book) {
    const buf = await imageFromDrop(dt);
    if (!buf) {
      new Notice("That didn't work as an image.");
      return;
    }
    await this.plugin.store.setCover(b.file, buf);
    new Notice("Cover updated.");
  }

  private clearDropMarks() {
    this.contentEl.querySelectorAll(".drop-before, .drop-after, .is-drop").forEach((n) => n.removeClass("drop-before", "drop-after", "is-drop"));
  }

  private coverEl(slot: HTMLElement, b: Book): HTMLElement {
    const el = slot.createDiv({ cls: "bs-book bs-cover" });
    const file = b.cover ? this.app.vault.getAbstractFileByPath(b.cover) : null;
    if (file instanceof TFile) {
      const img = el.createEl("img", { attr: { src: this.app.vault.getResourcePath(file), loading: "lazy", alt: b.title } });
      img.draggable = false; // drag the book, not the picture
    } else {
      this.fallbackColor(el, b);
      el.addClass("no-image");
      el.createSpan({ cls: "bs-cover-title", text: b.title });
    }
    return el;
  }

  private spineEl(slot: HTMLElement, b: Book): HTMLElement {
    const h = hash(b.title);
    const width = b.pages ? Math.min(64, Math.max(24, 18 + b.pages / 14)) : 34;
    const height = 176 + (h % 34);
    const el = slot.createDiv({ cls: "bs-book bs-spine" });
    el.setCssStyles({ width: `calc(${Math.round(width)}px * var(--scale))`, height: `calc(${height}px * var(--scale))` });
    this.fallbackColor(el, b);
    el.createSpan({ cls: "bs-spine-title", text: b.title });
    if (b.authors[0]) el.createSpan({ cls: "bs-spine-author", text: b.authors[0].split(" ").pop() ?? "" });
    return el;
  }

  private fallbackColor(el: HTMLElement, b: Book) {
    const bg = bookColor(b.title, b.spineColor);
    el.setCssStyles({ backgroundColor: bg, color: textOn(bg) });
  }

  // ------------------------------------------------------------------ moving books

  /** Puts a book into a bookcase, and optionally at a specific spot in it. */
  private async moveBook(path: string, c: Case, targetPath: string | null, after: boolean) {
    const moved = this.plugin.store.list().find((b) => b.file.path === path);
    if (!moved) return;
    const inCase = c.books.some((b) => b.file.path === path);
    if (inCase && !targetPath) return; // dropped on its own bookcase: nothing to do
    if (targetPath === path) return;

    if (!inCase && !(await this.assign(moved, c))) return;
    if (!targetPath) return;

    const list = c.books.filter((b) => b.file.path !== path);
    let idx = list.length;
    const i = list.findIndex((b) => b.file.path === targetPath);
    if (i >= 0) idx = after ? i + 1 : i;
    await this.placeAt(list, moved, idx);
  }

  private async assign(b: Book, c: Case): Promise<boolean> {
    const st = this.plugin.store;
    if (c.kind === "table") {
      await st.setCoffeeTable(b.file, true);
      return true;
    }
    // Leaving the table puts the book back on the shelves first.
    if (b.coffeeTable) await st.setCoffeeTable(b.file, false);
    switch (c.kind) {
      case "favorites": await st.setFavorite(b.file, true); return true;
      case "status": await st.setStatus(b.file, c.value as Status); return true;
      case "shelf": await st.setShelf(b.file, c.value || undefined); return true;
      case "genre": await st.setGenre(b.file, c.value || undefined); return true;
      default:
        if (b.coffeeTable) return true; // author and "All books" groups just take it back off the table
        new Notice("Books can't be moved into this group.");
        return false;
    }
  }

  /** Gives the moved book an `order` between its new neighbours, numbering the bookcase first if it has no order yet. */
  private async placeAt(list: Book[], moved: Book, idx: number) {
    const st = this.plugin.store;
    let orders: number[];
    if (list.some((b) => b.order === undefined)) {
      orders = list.map((_, i) => (i + 1) * 1000);
      await Promise.all(list.map((b, i) => st.updateBook(b.file, { order: orders[i] })));
    } else {
      orders = list.map((b) => b.order as number);
    }
    const prev = idx > 0 ? orders[idx - 1] ?? 0 : (orders[0] ?? 2000) - 2000;
    const next = idx < orders.length ? orders[idx] ?? prev + 2000 : prev + 2000;
    await st.updateBook(moved.file, { order: (prev + next) / 2 });

    if (this.s.sortBy !== "manual") {
      this.s.sortBy = "manual";
      this.sortSel.value = "manual";
      this.plugin.saveSettingsSoon();
      new Notice("Switched to manual order.");
    }
  }

  private menu(e: MouseEvent, b: Book) {
    e.preventDefault();
    const m = new Menu();
    STATUSES.forEach((s) =>
      m.addItem((i) => i.setTitle(s).setChecked(b.status === s).onClick(() => this.plugin.store.setStatus(b.file, s)))
    );
    m.addSeparator();
    m.addItem((i) => i.setTitle("Favorite").setIcon("star").setChecked(b.favorite).onClick(() => this.plugin.store.setFavorite(b.file, !b.favorite)));
    m.addItem((i) => i.setTitle("Coffee table").setIcon("coffee").setChecked(b.coffeeTable).onClick(() => this.plugin.store.setCoffeeTable(b.file, !b.coffeeTable)));
    m.addItem((i) => i.setTitle("I own this").setChecked(b.owned).onClick(() => this.plugin.store.setOwned(b.file, !b.owned)));
    m.addItem((i) => i.setTitle(b.shelf ? `Move to shelf… (${b.shelf})` : "Move to shelf…").setIcon("library").onClick(() => pickShelf(this.plugin, b.file)));
    m.addItem((i) => i.setTitle(b.genre ? `Set genre… (${b.genre})` : "Set genre…").setIcon("tag").onClick(() => pickGenre(this.plugin, b.file)));
    m.addItem((i) => i.setTitle("Change cover…").setIcon("image").onClick(() => changeCover(this.plugin, b.file)));
    m.addSeparator();
    m.addItem((i) => i.setTitle("Open note").setIcon("file-text").onClick(() => this.app.workspace.getLeaf("tab").openFile(b.file)));
    m.showAtMouseEvent(e);
  }
}

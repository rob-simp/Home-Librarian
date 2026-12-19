import { Plugin, WorkspaceLeaf, debounce } from "obsidian";
import { FetchCoversModal, ImportModal } from "./importModal";
import { LogReadingModal } from "./logModal";
import { registerStatusButton } from "./noteHeader";
import { BookSearchModal } from "./searchModal";
import { BookShelfSettingTab } from "./settings";
import { BookStore } from "./store";
import { DEFAULT_SETTINGS, Settings } from "./types";
import { ShelfView, VIEW_TYPE } from "./view";

export default class BookShelfPlugin extends Plugin {
  settings!: Settings;
  store!: BookStore;
  saveSettingsSoon = debounce(() => void this.saveSettings(), 400, true);

  async onload() {
    await this.loadSettings();
    this.store = new BookStore(this.app, () => this.settings);

    this.registerView(VIEW_TYPE, (leaf: WorkspaceLeaf) => new ShelfView(leaf, this));
    this.addRibbonIcon("library", "Open bookshelf", () => this.openShelf());
    this.addRibbonIcon("notebook-pen", "Log reading", () => new LogReadingModal(this.app, this).open());

    this.addCommand({ id: "open-shelf", name: "Open bookshelf", callback: () => this.openShelf() });
    this.addCommand({ id: "log-reading", name: "Log reading", callback: () => new LogReadingModal(this.app, this).open() });
    this.addCommand({ id: "import-csv", name: "Import books from CSV", callback: () => new ImportModal(this.app, this).open() });
    this.addCommand({ id: "fetch-covers", name: "Fetch missing covers", callback: () => new FetchCoversModal(this.app, this).open() });
    this.addCommand({ id: "add-book", name: "Add book", callback: () => this.addBook() });

    this.addSettingTab(new BookShelfSettingTab(this.app, this));
    registerStatusButton(this);

    // Upgrade v0.0.1 notes. Runs once the layout is ready, and again when the
    // metadata cache finishes indexing in case notes weren't readable yet.
    let ranAfterIndex = false;
    this.app.workspace.onLayoutReady(() => void this.store.migrate());
    this.registerEvent(
      this.app.metadataCache.on("resolved", () => {
        if (ranAfterIndex) return;
        ranAfterIndex = true;
        void this.store.migrate();
      })
    );
  }

  /** Opens the bookshelf first so the frosted search always has your library behind it. */
  async addBook() {
    await this.openShelf();
    new BookSearchModal(this.app, this).open();
  }

  async openShelf() {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    const leaf = existing ?? this.app.workspace.getLeaf("tab");
    if (!existing) await leaf.setViewState({ type: VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  async loadSettings() {
    const data = (await this.loadData()) as Partial<Settings> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
    this.settings.shelfNames = [...(data?.shelfNames ?? [])];

    // v0.0.1 saved "Books/covers" as the covers folder; move to the new default.
    if (data && (data.settingsVersion ?? 1) < 2) {
      if (this.settings.coverFolder === "Books/covers") this.settings.coverFolder = DEFAULT_SETTINGS.coverFolder;
      this.settings.settingsVersion = 2;
      await this.saveSettings();
    }
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  // ---------- custom shelves and genres ----------

  /** Named shelves plus any shelf names found on books. */
  allShelves(): string[] {
    const names = [...this.settings.shelfNames];
    for (const b of this.store.list()) if (b.shelf && !names.includes(b.shelf)) names.push(b.shelf);
    return names;
  }

  /** Main genres currently in use, A to Z. */
  allGenres(): string[] {
    const genres = new Set<string>();
    this.store.list().forEach((b) => b.genre && genres.add(b.genre));
    return Array.from(genres).sort((a, b) => a.localeCompare(b));
  }

  addShelfName(name: string) {
    if (!this.settings.shelfNames.includes(name)) {
      this.settings.shelfNames.push(name);
      this.saveSettingsSoon();
    }
  }

  async renameShelf(from: string, to: string) {
    await this.store.renameShelf(from, to);
    this.settings.shelfNames = this.settings.shelfNames.map((n) => (n === from ? to : n));
    if (!this.settings.shelfNames.includes(to)) this.settings.shelfNames.push(to);
    await this.saveSettings();
  }

  async deleteShelf(name: string) {
    await this.store.deleteShelf(name);
    this.settings.shelfNames = this.settings.shelfNames.filter((n) => n !== name);
    await this.saveSettings();
  }
}

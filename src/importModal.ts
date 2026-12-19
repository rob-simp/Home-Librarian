import { App, Modal, Notice, TFile } from "obsidian";
import { searchBooks } from "./api";
import { parseCSV } from "./csv";
import { buildItems, detect, distinctValues, DuplicateMode, FIELDS, guessStatus, ImportResult, Mapping, plan, runImport } from "./importer";
import { fetchImage, normalizeImage } from "./images";
import { today } from "./log";
import type BookShelfPlugin from "./main";
import { BookMeta, STATUSES, Status } from "./types";

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
const key = (s: string) => s.toLowerCase().replace(/\s*\(.*\)\s*$/, "").replace(/[^a-z0-9]/g, "");

/** Import books from a CSV file: Goodreads, Google Sheets or Excel exports. */
export class ImportModal extends Modal {
  private headers: string[] = [];
  private rows: string[][] = [];
  private fileName = "";
  private goodreads = false;
  private mapping: Mapping = {};
  private statusMap: Record<string, Status> = {};
  private defaultStatus: Status = "To Be Read";
  private dup: DuplicateMode = "skip";
  private stop = false;
  private previewEl!: HTMLElement;
  private statusBox!: HTMLElement;

  constructor(app: App, private plugin: BookShelfPlugin) {
    super(app);
  }

  onOpen() {
    this.modalEl.addClass("bs-importmodal");
    this.titleEl.setText("Import books from CSV");
    this.stepFile();
  }

  onClose() {
    this.stop = true;
    this.contentEl.empty();
  }

  // ------------------------------------------------------------ step 1: choose a file

  private stepFile() {
    const el = this.contentEl;
    el.empty();
    el.createEl("p", { text: "Choose a CSV file exported from Goodreads, Google Sheets or Excel." });

    const drop = el.createDiv({ cls: "bs-drop", attr: { tabindex: "0" } });
    drop.setText("Drop a CSV file here");
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.addClass("is-over"); });
    drop.addEventListener("dragleave", () => drop.removeClass("is-over"));
    drop.addEventListener("drop", (e) => {
      e.preventDefault();
      drop.removeClass("is-over");
      const f = e.dataTransfer?.files[0];
      if (f) void this.load(f);
    });

    const row = el.createDiv({ cls: "bs-picker-row" });
    row.createEl("button", { cls: "mod-cta", text: "Choose file" }).addEventListener("click", () => {
      const input = createEl("input", { type: "file" });
      input.accept = ".csv,.tsv,.txt,text/csv,text/plain";
      input.addEventListener("change", () => input.files?.[0] && void this.load(input.files[0]));
      input.click();
    });

    const how = el.createEl("details", { cls: "bs-how" });
    how.createEl("summary", { text: "How do I export a CSV?" });
    const ul = how.createEl("ul");
    ul.createEl("li", { text: "Goodreads: My Books > Import and export > Export Library." });
    ul.createEl("li", { text: "Google Sheets: File > Download > Comma-separated values (.csv)." });
    ul.createEl("li", { text: "Excel: File > Save As > CSV UTF-8 (Comma delimited)." });
  }

  private async load(file: File) {
    const text = await file.text();
    const rows = parseCSV(text);
    if (rows.length < 2) {
      new Notice("That file has no book rows. Check that it's a CSV with a header row.");
      return;
    }
    this.fileName = file.name;
    this.headers = (rows[0] ?? []).map((h) => h.trim());
    this.rows = rows.slice(1);
    const d = detect(this.headers);
    this.goodreads = d.goodreads;
    this.mapping = d.mapping;
    this.statusMap = {};
    this.stepMap(text.includes("\uFFFD"));
  }

  // ------------------------------------------------------------ step 2: map columns, preview

  private stepMap(badEncoding: boolean) {
    const el = this.contentEl;
    el.empty();

    el.createDiv({
      cls: "bs-hint",
      text: `${this.fileName}: ${this.rows.length} row${this.rows.length === 1 ? "" : "s"}. ${
        this.goodreads ? "Goodreads export detected, so the columns are matched for you." : "Check that each field points at the right column."
      }`,
    });
    if (badEncoding) el.createDiv({ cls: "bs-warn", text: "Some characters look garbled. If so, re-export as CSV UTF-8 and try again." });

    const mapBox = el.createEl("details", { cls: "bs-how" });
    mapBox.open = !this.goodreads;
    mapBox.createEl("summary", { text: "Columns" });
    const grid = mapBox.createDiv({ cls: "bs-map" });
    FIELDS.forEach((f) => {
      grid.createDiv({ cls: "bs-map-label", text: f.label + (f.key === "title" ? " *" : "") });
      const sel = grid.createEl("select", { cls: "dropdown" });
      sel.add(new Option("Not imported", ""));
      this.headers.forEach((h, i) => sel.add(new Option(h || `Column ${i + 1}`, String(i))));
      sel.value = this.mapping[f.key] === undefined ? "" : String(this.mapping[f.key]);
      sel.addEventListener("change", () => {
        if (sel.value === "") delete this.mapping[f.key];
        else this.mapping[f.key] = Number(sel.value);
        if (f.key === "status") this.renderStatusMap();
        this.updatePreview();
      });
    });

    this.statusBox = el.createDiv({ cls: "bs-status-map" });
    this.renderStatusMap();

    const opts = el.createDiv({ cls: "bs-map" });
    opts.createDiv({ cls: "bs-map-label", text: "If a book is already in your library" });
    const dupSel = opts.createEl("select", { cls: "dropdown" });
    dupSel.add(new Option("Skip it", "skip"));
    dupSel.add(new Option("Update the existing note", "update"));
    dupSel.add(new Option("Import it again anyway", "import"));
    dupSel.value = this.dup;
    dupSel.addEventListener("change", () => {
      this.dup = dupSel.value as DuplicateMode;
      this.updatePreview();
    });

    this.previewEl = el.createDiv({ cls: "bs-preview" });
    this.updatePreview();
  }

  /** One dropdown per distinct status value in the file, plus a default for blanks. */
  private renderStatusMap() {
    const box = this.statusBox;
    box.empty();
    box.createDiv({ cls: "bs-sum-title", text: "Status" });
    const grid = box.createDiv({ cls: "bs-map" });

    const col = this.mapping.status;
    if (col !== undefined) {
      const values = distinctValues(this.rows, col);
      values.forEach((v) => {
        if (!this.statusMap[v]) this.statusMap[v] = guessStatus(v);
        grid.createDiv({ cls: "bs-map-label", text: `"${v}" becomes` });
        const s = grid.createEl("select", { cls: "dropdown" });
        STATUSES.forEach((x) => s.add(new Option(x, x)));
        s.value = this.statusMap[v];
        s.addEventListener("change", () => {
          this.statusMap[v] = s.value as Status;
          this.updatePreview();
        });
      });
    }
    grid.createDiv({ cls: "bs-map-label", text: col === undefined ? "Status for every book" : "Status when blank" });
    const def = grid.createEl("select", { cls: "dropdown" });
    STATUSES.forEach((x) => def.add(new Option(x, x)));
    def.value = this.defaultStatus;
    def.addEventListener("change", () => {
      this.defaultStatus = def.value as Status;
      this.updatePreview();
    });
  }

  private compute() {
    const built = buildItems(this.headers, this.rows, {
      mapping: this.mapping,
      statusMap: this.statusMap,
      defaultStatus: this.defaultStatus,
      goodreads: this.goodreads,
    });
    const p = plan(built.items, this.plugin.store.list(), this.dup);
    return { ...built, p };
  }

  private updatePreview() {
    const el = this.previewEl;
    el.empty();
    if (this.mapping.title === undefined) {
      el.createDiv({ cls: "bs-warn", text: "Choose which column holds the title." });
      return;
    }
    const { items, noTitle, p } = this.compute();
    const toCreate = p.fresh.length;
    const toUpdate = this.dup === "update" ? p.existing.length : 0;

    const bits = [`${toCreate} new book${toCreate === 1 ? "" : "s"}`];
    if (toUpdate) bits.push(`${toUpdate} to update`);
    if (this.dup === "skip" && p.existing.length) bits.push(`${p.existing.length} already in your library (skipped)`);
    if (p.repeats.length) bits.push(`${p.repeats.length} repeated in the file (skipped)`);
    if (noTitle) bits.push(`${noTitle} row${noTitle === 1 ? "" : "s"} without a title (skipped)`);
    el.createDiv({ cls: "bs-preview-sum", text: bits.join(" · ") });

    const tbl = el.createEl("table", { cls: "bs-preview-table" });
    const head = tbl.createEl("tr");
    ["Title", "Author", "Status", "Rating", "Pages"].forEach((h) => head.createEl("th", { text: h }));
    items.slice(0, 6).forEach((i) => {
      const tr = tbl.createEl("tr");
      tr.createEl("td", { text: i.title });
      tr.createEl("td", { text: i.authors.join(", ") });
      tr.createEl("td", { text: i.status });
      tr.createEl("td", { text: i.rating ? "★".repeat(i.rating) : "" });
      tr.createEl("td", { text: i.pages ? String(i.pages) : "" });
    });
    if (items.length > 6) el.createDiv({ cls: "bs-hint", text: `…and ${items.length - 6} more` });

    const row = el.createDiv({ cls: "bs-picker-row" });
    const go = row.createEl("button", { cls: "mod-cta", text: toCreate + toUpdate ? `Import ${toCreate + toUpdate} book${toCreate + toUpdate === 1 ? "" : "s"}` : "Nothing to import" });
    go.disabled = toCreate + toUpdate === 0;
    go.addEventListener("click", () => void this.run());
    row.createEl("button", { text: "Choose a different file" }).addEventListener("click", () => this.stepFile());
    row.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
  }

  // ------------------------------------------------------------ step 3 and 4: run and report

  private async run() {
    const { p } = this.compute();
    const el = this.contentEl;
    el.empty();
    el.createEl("p", { text: "Importing…" });
    const bar = el.createDiv({ cls: "bs-bar" });
    const fill = bar.createSpan();
    const label = el.createDiv({ cls: "bs-hint" });
    el.createDiv({ cls: "bs-picker-row" }).createEl("button", { text: "Stop" }).addEventListener("click", () => (this.stop = true));

    const res = await runImport(
      this.plugin.store,
      p,
      this.dup,
      today(),
      (d, t) => {
        fill.setCssProps({ "--bs-fill": `${t ? (d / t) * 100 : 100}%` });
        label.setText(`${d} of ${t}`);
      },
      () => this.stop
    );
    this.stop = false;
    this.report(res);
  }

  private report(res: ImportResult) {
    const el = this.contentEl;
    el.empty();
    el.createEl("p", {
      text: `${res.cancelled ? "Stopped. " : ""}Imported ${res.created.length} book${res.created.length === 1 ? "" : "s"}${res.updated ? `, updated ${res.updated}` : ""}${
        res.failed.length ? `, ${res.failed.length} failed` : ""
      }.`,
    });
    if (res.failed.length) {
      const ul = el.createEl("ul", { cls: "bs-warn" });
      res.failed.slice(0, 8).forEach((f) => ul.createEl("li", { text: `Row ${f.item.row} (${f.item.title}): ${f.error}` }));
    }

    if (res.created.length) {
      el.createEl("p", { cls: "bs-hint", text: "Imports from a file have no covers. I can look them up now, along with page counts, genres and summaries. It runs in the background, a book at a time." });
    }
    const row = el.createDiv({ cls: "bs-picker-row" });
    if (res.created.length) {
      row.createEl("button", { cls: "mod-cta", text: "Fetch covers and details" }).addEventListener("click", () => {
        const targets = res.created.map((c) => ({ file: c.file, title: c.item.title, authors: c.item.authors, isbn: c.item.isbn }));
        this.close();
        new FetchCoversModal(this.app, this.plugin, targets).open();
      });
    }
    row.createEl("button", { text: "Done" }).addEventListener("click", () => this.close());
  }
}

export interface CoverTarget {
  file: TFile;
  title: string;
  authors: string[];
  isbn?: string;
}

/** Looks up covers (and missing pages, genres and summaries) one book at a time, politely. */
export class FetchCoversModal extends Modal {
  private stop = false;
  private retry = false;

  /** With no targets, it finds every book that has no cover yet. */
  constructor(app: App, private plugin: BookShelfPlugin, private targets?: CoverTarget[]) {
    super(app);
  }

  onOpen() {
    this.modalEl.addClass("bs-importmodal");
    this.titleEl.setText("Fetch covers and details");
    if (this.targets) return void this.start();

    const el = this.contentEl;
    el.createEl("p", { text: "Look up covers for books that don't have one, and fill in missing page counts, genres and summaries." });
    const lab = el.createEl("label", { cls: "bs-owned-inline" });
    const cb = lab.createEl("input", { type: "checkbox" });
    lab.createSpan({ text: "Also retry books I've tried before or removed a cover from" });
    cb.addEventListener("change", () => (this.retry = cb.checked));
    const row = el.createDiv({ cls: "bs-picker-row" });
    row.createEl("button", { cls: "mod-cta", text: "Start" }).addEventListener("click", () => void this.start());
    row.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
  }

  onClose() {
    this.stop = true;
    this.contentEl.empty();
  }

  private async start() {
    const targets: CoverTarget[] =
      this.targets ??
      this.plugin.store
        .list()
        .filter((b) => !b.cover && (this.retry || !b.coverChecked))
        .map((b) => ({ file: b.file, title: b.title, authors: b.authors, isbn: b.isbn }));

    const el = this.contentEl;
    el.empty();
    if (!targets.length) {
      el.createEl("p", { text: "Every book already has a cover." });
      el.createDiv({ cls: "bs-picker-row" }).createEl("button", { text: "Done" }).addEventListener("click", () => this.close());
      return;
    }

    const status = el.createEl("p", { text: "Starting…" });
    const bar = el.createDiv({ cls: "bs-bar" });
    const fill = bar.createSpan();
    const tally = el.createDiv({ cls: "bs-hint" });
    const row = el.createDiv({ cls: "bs-picker-row" });
    const stopBtn = row.createEl("button", { text: "Stop" });
    stopBtn.addEventListener("click", () => (this.stop = true));

    let found = 0;
    let i = 0;
    for (const t of targets) {
      if (this.stop) break;
      status.setText(`Looking up "${t.title}"…`);
      fill.setCssProps({ "--bs-fill": `${(i / targets.length) * 100}%` });
      tally.setText(`${i} of ${targets.length} · covers found: ${found}`);
      if (await this.fetchOne(t)) found++;
      i++;
      await sleep(450); // be gentle with the lookup services
    }

    fill.setCssProps({ "--bs-fill": "100%" });
    status.setText(this.stop ? "Stopped." : "Done.");
    tally.setText(`Found covers for ${found} of ${i} book${i === 1 ? "" : "s"}. For the rest, right-click a book and choose Change cover.`);
    stopBtn.setText("Close");
    stopBtn.addEventListener("click", () => this.close());
    this.stop = false;
  }

  private async fetchOne(t: CoverTarget): Promise<boolean> {
    const s = this.plugin.settings;
    try {
      const hits = await searchBooks(t.isbn ?? `${t.title} ${t.authors[0] ?? ""}`, "auto", s.provider, s.googleApiKey);
      // When searching by title, skip results that are clearly a different book.
      const ok = (h: BookMeta) => !!t.isbn || key(h.title).includes(key(t.title)) || key(t.title).includes(key(h.title));
      const candidates = hits.filter(ok);

      const first = candidates[0];
      if (first) await this.plugin.store.fillFromHit(t.file, first);

      for (const h of candidates.filter((c) => c.coverUrl).slice(0, 3)) {
        const raw = await fetchImage(h.coverUrl as string);
        const img = raw ? await normalizeImage(raw) : null;
        if (img) {
          await this.plugin.store.setCover(t.file, img);
          return true;
        }
      }
      if (hits.length) await this.plugin.store.markCoverChecked(t.file); // no answer at all (e.g. offline) is retried next time
    } catch (e) {
      console.warn("[book-shelf] cover lookup failed", e);
    }
    return false;
  }
}

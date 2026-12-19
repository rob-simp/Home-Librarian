import { App, EventRef, Modal, TFile } from "obsidian";
import { addDays, daysBetween, fmtDate, LogEntry, parseEntries, parseISO, today } from "./log";
import { LogReadingModal } from "./logModal";
import type BookShelfPlugin from "./main";
import { Book } from "./types";

export type Period = "30" | "90" | "365" | "year" | "all";
export interface SummaryState {
  period: Period;
}

const PERIODS: [Period, string][] = [["30", "Last 30 days"], ["90", "Last 90 days"], ["365", "Last 12 months"], ["year", "This year"], ["all", "All time"]];
const CELL = 14;

const num = (n: number) => (n >= 100 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, ""));

/** The Summary tab: pages per day, a shaded reading calendar, and when each book was started and finished. */
export function renderSummary(el: HTMLElement, plugin: BookShelfPlugin, state: SummaryState, rerender: () => void) {
  el.empty();
  const books = plugin.store.list();
  const entries = parseEntries(books);
  const end = today();

  let start: string;
  switch (state.period) {
    case "30": start = addDays(end, -29); break;
    case "90": start = addDays(end, -89); break;
    case "365": start = addDays(end, -364); break;
    case "year": start = `${end.slice(0, 4)}-01-01`; break;
    default: start = entries.length ? entries.map((e) => e.date).sort()[0] ?? end : end;
  }
  if (start > end) start = end;
  const days = daysBetween(start, end) + 1;

  const inRange = entries.filter((e) => e.date >= start && e.date <= end);
  const byDay = new Map<string, LogEntry[]>();
  inRange.forEach((e) => byDay.set(e.date, [...(byDay.get(e.date) ?? []), e]));
  const total = inRange.reduce((n, e) => n + e.pages, 0);
  const daysRead = byDay.size;

  // ---- header and averages
  const head = el.createDiv({ cls: "bs-sum-head" });
  head.createEl("h2", { text: "Reading summary" });
  const sel = head.createEl("select", { cls: "dropdown", attr: { "aria-label": "Period" } });
  PERIODS.forEach(([v, l]) => sel.add(new Option(l, v)));
  sel.value = state.period;
  sel.addEventListener("change", () => {
    state.period = sel.value as Period;
    rerender();
  });

  const stats = el.createDiv({ cls: "bs-stats" });
  const main = stats.createDiv({ cls: "bs-stat bs-stat-main" });
  main.createDiv({ cls: "bs-stat-num", text: num(total / days) });
  main.createDiv({ cls: "bs-stat-label", text: `pages per day, over ${days} day${days === 1 ? "" : "s"}` });
  main.createDiv({
    cls: "bs-stat-sub",
    text: daysRead ? `${num(total / daysRead)} pages per day on the ${daysRead} day${daysRead === 1 ? "" : "s"} you read` : "No reading logged in this period yet",
  });
  const finished = books.filter((b) => b.finished && b.finished >= start && b.finished <= end).length;
  const started = books.filter((b) => b.started && b.started >= start && b.started <= end).length;
  ([["Total pages", String(total)], ["Days read", `${daysRead} of ${days}`], ["Books started", String(started)], ["Books finished", String(finished)]] as const).forEach(([l, v]) => {
    const c = stats.createDiv({ cls: "bs-stat" });
    c.createDiv({ cls: "bs-stat-num bs-stat-small", text: v });
    c.createDiv({ cls: "bs-stat-label", text: l });
  });

  // ---- calendar
  const cal = el.createDiv({ cls: "bs-cal-wrap" });
  cal.createDiv({ cls: "bs-sum-title", text: "Pages read each day" });
  const frame = cal.createDiv({ cls: "bs-cal" });

  const labels = frame.createDiv({ cls: "bs-cal-days" });
  ["", "Mon", "", "Wed", "", "Fri", ""].forEach((t) => labels.createDiv({ text: t }));

  const scroller = frame.createDiv({ cls: "bs-cal-scroll" });
  const gridStart = addDays(start, -parseISO(start).getDay()); // weeks start on Sunday
  const cols = Math.ceil((daysBetween(gridStart, end) + 1) / 7);

  const months = scroller.createDiv({ cls: "bs-cal-months" });
  months.setCssStyles({ gridTemplateColumns: `repeat(${cols}, ${CELL}px)` });
  let lastMonth = -1;
  let lastCol = -10;
  for (let c = 0; c < cols; c++) {
    const m = parseISO(addDays(gridStart, c * 7)).getMonth();
    if (m !== lastMonth && c - lastCol >= 3) {
      const lab = months.createDiv({ text: parseISO(addDays(gridStart, c * 7)).toLocaleDateString(undefined, { month: "short" }) });
      lab.setCssStyles({ gridColumn: `${c + 1} / span 3` });
      lastCol = c;
    }
    lastMonth = m;
  }

  const max = Math.max(1, ...[...byDay.values()].map((es) => es.reduce((n, e) => n + e.pages, 0)));
  const grid = scroller.createDiv({ cls: "bs-cal-grid" });
  grid.setCssStyles({ gridAutoColumns: `${CELL}px`, gridTemplateRows: `repeat(7, ${CELL}px)` });
  for (let i = 0; i < cols * 7; i++) {
    const d = addDays(gridStart, i);
    const cell = grid.createDiv({ cls: "bs-cell" });
    if (d < start || d > end) {
      cell.addClass("is-out");
      continue;
    }
    const es = byDay.get(d) ?? [];
    const pages = es.reduce((n, e) => n + e.pages, 0);
    cell.addClass(`l${pages ? Math.min(4, Math.ceil((pages / max) * 4)) : 0}`);
    const titles = [...new Set(es.map((e) => e.book.title))].join(", ");
    cell.setAttr("title", pages ? `${fmtDate(d)}: ${pages} page${pages === 1 ? "" : "s"}${titles ? ` (${titles})` : ""}` : `${fmtDate(d)}: no reading logged`);
    cell.addEventListener("click", () => new DayModal(plugin.app, plugin, d).open());
  }
  window.requestAnimationFrame(() => (scroller.scrollLeft = scroller.scrollWidth)); // latest days in view

  const legend = cal.createDiv({ cls: "bs-cal-legend" });
  legend.createSpan({ text: "Less" });
  [0, 1, 2, 3, 4].forEach((l) => legend.createDiv({ cls: `bs-cell l${l}` }));
  legend.createSpan({ text: "More" });
  legend.createEl("button", { cls: "bs-linkbtn", text: "+ Log reading" }).addEventListener("click", () => new LogReadingModal(plugin.app, plugin).open());

  // ---- started and finished
  renderTimeline(el, plugin, books, entries);
}

function renderTimeline(el: HTMLElement, plugin: BookShelfPlugin, books: Book[], entries: LogEntry[]) {
  const first = new Map<string, string>();
  for (const e of entries) if (e.date < (first.get(e.book.file.path) ?? "9999")) first.set(e.book.file.path, e.date);

  const rows = books
    .filter((b) => b.started || b.finished || first.has(b.file.path))
    .sort((a, b) => (b.started ?? first.get(b.file.path) ?? b.finished ?? "").localeCompare(a.started ?? first.get(a.file.path) ?? a.finished ?? ""));

  const box = el.createDiv({ cls: "bs-tl-wrap" });
  box.createDiv({ cls: "bs-sum-title", text: "Started and finished" });
  if (!rows.length) {
    box.createDiv({ cls: "bs-muted", text: "Start logging and your books will appear here with their start and finish dates." });
    return;
  }
  const list = box.createDiv({ cls: "bs-tl" });
  const end = today();

  for (const b of rows) {
    const row = list.createDiv({ cls: "bs-tl-row" });
    const thumb = row.createDiv({ cls: "bs-log-thumb" });
    const f = b.cover ? plugin.app.vault.getAbstractFileByPath(b.cover) : null;
    if (f instanceof TFile) thumb.createEl("img", { attr: { src: plugin.app.vault.getResourcePath(f), alt: "" } });

    const text = row.createDiv({ cls: "bs-tl-title" });
    text.createDiv({ cls: "bs-row-title", text: b.title });
    text.createDiv({ cls: "bs-row-author", text: b.authors[0] ?? "Unknown author" });

    const dateField = (label: string, value: string | undefined, key: "date_started" | "date_finished") => {
      const wrap = row.createDiv({ cls: "bs-tl-field" });
      wrap.createDiv({ cls: "bs-label", text: label });
      const input = wrap.createEl("input", { type: "date" });
      input.value = value ?? "";
      input.addEventListener("change", () => void plugin.store.updateBook(b.file, { [key]: input.value || undefined }));
    };
    dateField("Started", b.started, "date_started");
    dateField("Finished", b.finished, "date_finished");

    const dur = row.createDiv({ cls: "bs-tl-dur" });
    if (b.started && b.finished) dur.setText(`${daysBetween(b.started, b.finished) + 1} days`);
    else if (b.started && b.status === "Currently Reading") dur.setText(`${daysBetween(b.started, end) + 1} days so far`);
    else dur.setText(b.status === "Currently Reading" ? "In progress" : "");
    if (b.pages) dur.createDiv({ cls: "bs-hint", text: `${b.pages} pages` });
  }
}

/** All reading logged on one day, with the pages editable. */
class DayModal extends Modal {
  private ref?: EventRef;

  constructor(app: App, private plugin: BookShelfPlugin, private date: string) {
    super(app);
  }

  onOpen() {
    this.modalEl.addClass("bs-logmodal");
    this.titleEl.setText(fmtDate(this.date));
    this.ref = this.app.metadataCache.on("changed", () => this.renderList());
    this.renderList();
  }

  onClose() {
    if (this.ref) this.app.metadataCache.offref(this.ref);
    this.contentEl.empty();
  }

  private renderList() {
    const el = this.contentEl;
    el.empty();
    const es = parseEntries(this.plugin.store.list()).filter((e) => e.date === this.date);
    if (!es.length) el.createDiv({ cls: "bs-muted", text: "Nothing logged on this day." });

    es.forEach((e) => {
      const row = el.createDiv({ cls: "bs-day-row" });
      row.createSpan({ cls: "bs-day-title", text: e.book.title });
      const input = row.createEl("input", { type: "number", attr: { min: "1" } });
      input.value = String(e.pages);
      row.createSpan({ cls: "bs-muted", text: "pages" });
      input.addEventListener("change", () => {
        const n = Math.round(Number(input.value));
        if (n >= 1) void this.plugin.store.editLogEntry(e.book.file, e.raw, n);
      });
      const del = row.createEl("button", { cls: "bs-linkbtn", text: "Delete" });
      del.addEventListener("click", () => void this.plugin.store.editLogEntry(e.book.file, e.raw, null));
    });

    const row = el.createDiv({ cls: "bs-picker-row" });
    row.createEl("button", { text: "Add entry" }).addEventListener("click", () => {
      this.close();
      new LogReadingModal(this.app, this.plugin, { date: this.date }).open();
    });
    row.createEl("button", { text: "Done" }).addEventListener("click", () => this.close());
  }
}

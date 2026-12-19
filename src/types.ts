import type { TFile } from "obsidian";

/** These exact strings are what gets stored in each note's `status` property. */
export type Status = "Currently Reading" | "To Be Read" | "Read";
/** Shelf, filter and menu order. */
export const STATUSES: Status[] = ["Currently Reading", "To Be Read", "Read"];

export type SearchMode = "auto" | "all" | "title" | "author" | "isbn";
export type Provider = "openlibrary" | "google";
export type ViewMode = "covers" | "spines";
export type GroupBy = "status" | "shelf" | "genre" | "author" | "none";
export type SortBy = "title" | "author" | "added" | "rating" | "pages" | "manual";
export type ShelfTheme = "cherry" | "mahogany" | "walnut" | "oak" | "redoak" | "pine" | "ebony" | "cedar" | "custom";
export type TableStyle = "tidy" | "casual" | "scattered";
export type Spacing = "tight" | "normal" | "loose";

/** Maps current and legacy (v0.0.1) values onto the three statuses. */
export function normalizeStatus(v: unknown): Status {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (s === "read" || s === "finished" || s === "done") return "Read";
  if (s === "reading" || s === "currently reading" || s === "in progress") return "Currently Reading";
  return "To Be Read"; // "want", "to be read", or anything unrecognised
}

/** What an API returns for a search hit. */
export interface BookMeta {
  title: string;
  subtitle?: string;
  authors: string[];
  isbn?: string;
  publisher?: string;
  year?: number;
  pages?: number;
  description?: string;
  genres?: string[];
  coverUrl?: string;
  source: Provider;
  sourceId?: string;
}

/** A book that lives in the vault as a note. */
export interface Book {
  file: TFile;
  title: string;
  authors: string[];
  isbn?: string;
  pages?: number;
  year?: number;
  status: Status;
  owned: boolean;
  rating?: number;
  /** Vault path of the downloaded cover image. */
  cover?: string;
  spineColor?: string;
  summary?: string;
  genres: string[];
  currentPage?: number;
  authorBio?: string;
  /** Vault path of the saved author photo. */
  authorPhoto?: string;
  /** True once details and author info have been looked up, so we don't retry on every open. */
  infoChecked: boolean;
  favorite: boolean;
  /** Custom shelf name (at most one). */
  shelf?: string;
  /** The single genre used for grouping; `genres` holds all the tags. */
  genre?: string;
  /** Manual sort key. */
  order?: number;
  added?: string;
  coffeeTable: boolean;
  /** Raw "YYYY-MM-DD: pages" entries. */
  readingLog: string[];
  started?: string;
  finished?: string;
  /** A cover lookup already came up empty (or the cover was removed on purpose). */
  coverChecked: boolean;
}

export interface Settings {
  folder: string;
  coverFolder: string;
  provider: Provider;
  googleApiKey: string;
  viewMode: ViewMode;
  settingsVersion: number;
  theme: ShelfTheme;
  customWood: string;
  sconces: boolean;
  /** Book size multiplier, 0.7 to 1.5. */
  sizeScale: number;
  spacing: Spacing;
  /** Books per row; 0 fits as many as the pane allows. */
  perRow: number;
  groupBy: GroupBy;
  sortBy: SortBy;
  showFavorites: boolean;
  /** Custom shelves, in display order. */
  shelfNames: string[];
  showCoffeeTable: boolean;
  tableStyle: TableStyle;
  /** Last choice in the quick log: pages read, or the page you are now on. */
  logMode: "pages" | "page";
}

export const DEFAULT_SETTINGS: Settings = {
  folder: "Books",
  coverFolder: "Book Covers",
  provider: "openlibrary",
  googleApiKey: "",
  viewMode: "covers",
  settingsVersion: 2,
  theme: "cherry",
  customWood: "#7a3b24",
  sconces: true,
  sizeScale: 1,
  spacing: "normal",
  perRow: 0,
  groupBy: "status",
  sortBy: "author",
  showFavorites: true,
  shelfNames: [],
  showCoffeeTable: true,
  tableStyle: "casual",
  logMode: "pages",
};

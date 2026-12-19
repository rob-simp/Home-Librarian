import { pad2 } from "./compat";
import type { Book } from "./types";

// Dates are plain local "YYYY-MM-DD" strings. (toISOString would give tomorrow's date on an evening in US time zones.)
const pad = pad2;
export const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => toISO(new Date());
export const parseISO = (s: string) => {
  const parts = s.split("-").map(Number);
  return new Date(parts[0] ?? 1970, (parts[1] ?? 1) - 1, parts[2] ?? 1);
};
export const addDays = (s: string, n: number) => {
  const d = parseISO(s);
  d.setDate(d.getDate() + n);
  return toISO(d);
};
export const daysBetween = (a: string, b: string) => Math.round((parseISO(b).getTime() - parseISO(a).getTime()) / 86400000);
export const fmtDate = (s: string, withYear = true) =>
  parseISO(s).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(withYear ? { year: "numeric" as const } : {}) });

/** One logged reading session. Stored on the book as the string "YYYY-MM-DD: pages". */
export interface LogEntry {
  book: Book;
  date: string;
  pages: number;
  raw: string;
}

const ENTRY = /^\s*(\d{4}-\d{2}-\d{2})\s*[:|,]\s*(\d+)/;

export function parseEntries(books: Book[]): LogEntry[] {
  const out: LogEntry[] = [];
  for (const book of books) {
    for (const raw of book.readingLog) {
      const m = raw.match(ENTRY);
      if (m && m[1] && m[2]) out.push({ book, date: m[1], pages: Number(m[2]), raw });
    }
  }
  return out;
}

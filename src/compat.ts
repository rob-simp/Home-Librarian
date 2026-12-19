/**
 * Small helpers that keep the code building under the older TypeScript library settings
 * (ES2016) used by Obsidian's sample plugin template, which has no padStart, Object.entries or flatMap.
 */

/** Two-digit hex for a 0 to 255 channel value. */
export const hex2 = (n: number): string => {
  const h = Math.max(0, Math.min(255, Math.round(n))).toString(16);
  return h.length < 2 ? `0${h}` : h;
};

/** Zero-pads a small number to two digits. */
export const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

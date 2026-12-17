export const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Black or white text, whichever reads better on the given #rrggbb background. */
export function textOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.58 ? "#1d1a16" : "#f7f2e8";
}

export function hslToHex(h: number, s: number, l: number): string {
  s /= 100; l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return "#" + [f(0), f(8), f(4)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Mixes a colour toward black (amt < 0) or white (amt > 0). */
export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const target = amt < 0 ? 0 : 255;
  const p = Math.abs(amt);
  const mix = (c: number) => Math.round(c + (target - c) * p);
  return "#" + [n >> 16, (n >> 8) & 255, n & 255].map((c) => mix(c).toString(16).padStart(2, "0")).join("");
}

/** The one colour used for a book's spine, cover fallback and the inside of its open page. */
export function bookColor(title: string, spineColor?: string): string {
  return spineColor && /^#[0-9a-f]{6}$/i.test(spineColor) ? spineColor : hslToHex(hash(title) % 360, 38, 36);
}

/** Blends hex colour `a` toward hex colour `b` by p (0..1). */
export function mix(a: string, b: string, p: number): string {
  const x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16);
  const ch = (sh: number) => Math.round(((x >> sh) & 255) * (1 - p) + ((y >> sh) & 255) * p);
  return "#" + [ch(16), ch(8), ch(0)].map((c) => c.toString(16).padStart(2, "0")).join("");
}

export interface WoodDef {
  name: string;
  base: string;
  /** Override for the highlight colour where the default warm blend doesn't suit the wood. */
  light?: string;
}

export const WOODS: Record<string, WoodDef> = {
  cherry: { name: "Cherry", base: "#9b4a2c" },
  mahogany: { name: "Mahogany", base: "#5a2417" },
  walnut: { name: "Walnut", base: "#5b4232" },
  oak: { name: "Oak", base: "#b58a52" },
  redoak: { name: "Red oak", base: "#a9624a" },
  pine: { name: "Pine", base: "#d6b47a" },
  ebony: { name: "Ebony", base: "#2b2623", light: "#51453d" },
  cedar: { name: "Cedar", base: "#a56a3d" },
};

/** CSS variables for a bookcase made from a wood preset, or from the custom colour. */
export function woodVars(theme: string, custom: string): Record<string, string> {
  const def = WOODS[theme];
  const base = def?.base ?? custom;
  return {
    "--wood": base,
    "--wood-light": def?.light ?? mix(base, "#f0b27a", 0.3),
    "--wood-dark": mix(base, "#000000", 0.3),
    "--wood-deep": mix(base, "#000000", 0.52),
    "--back": mix(base, "#000000", 0.7),
  };
}

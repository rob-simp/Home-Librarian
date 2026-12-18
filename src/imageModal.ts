import { App, Modal, Notice, TFile } from "obsidian";
import type BookShelfPlugin from "./main";
import { fetchImage, imageFromDrop, normalizeImage, pickImageFile } from "./images";

export type ImageResult = { kind: "image"; data: ArrayBuffer } | { kind: "remove" };

interface PickerOptions {
  title: string;
  allowRemove: boolean;
  onPick: (r: ImageResult) => void | Promise<void>;
}

/** One dialog for every way of supplying an image: upload, paste, link or drop. */
export class ImagePickerModal extends Modal {
  private msgEl!: HTMLElement;

  constructor(app: App, private opts: PickerOptions) {
    super(app);
  }

  onOpen() {
    this.modalEl.addClass("bs-picker");
    this.titleEl.setText(this.opts.title);

    const drop = this.contentEl.createDiv({ cls: "bs-drop", attr: { tabindex: "0" } });
    drop.setText("Drop an image here, or click and press Ctrl/Cmd + V to paste");
    drop.addEventListener("dragover", (e) => {
      e.preventDefault();
      drop.addClass("is-over");
    });
    drop.addEventListener("dragleave", () => drop.removeClass("is-over"));
    drop.addEventListener("drop", (e) => {
      e.preventDefault();
      drop.removeClass("is-over");
      void imageFromDrop(e.dataTransfer).then((buf) => this.finish(buf));
    });
    drop.addEventListener("paste", (e) => {
      const item = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith("image/"));
      const file = item?.getAsFile();
      if (!file) return;
      e.preventDefault();
      void file
        .arrayBuffer()
        .then((buf) => normalizeImage(buf))
        .then((img) => this.finish(img));
    });

    const row = this.contentEl.createDiv({ cls: "bs-picker-row" });
    row.createEl("button", { text: "Upload image" }).addEventListener("click", () => {
      void pickImageFile().then(async (f) => {
        if (f) await this.finish(await normalizeImage(await f.arrayBuffer()));
      });
    });
    row.createEl("button", { text: "Paste from clipboard" }).addEventListener("click", () => void this.pasteFromClipboard(drop));

    const urlRow = this.contentEl.createDiv({ cls: "bs-url-row" });
    const url = urlRow.createEl("input", { type: "text", attr: { placeholder: "Or paste an image link (https://…)" } });
    const useUrl = () => {
      const raw = url.value.trim();
      if (!raw) return;
      this.say("Downloading…");
      void fetchImage(raw)
        .then((buf) => (buf ? normalizeImage(buf) : null))
        .then((img) => this.finish(img));
    };
    urlRow.createEl("button", { text: "Use link" }).addEventListener("click", useUrl);
    url.addEventListener("keydown", (e) => {
      if (e.key === "Enter") useUrl();
    });

    this.msgEl = this.contentEl.createDiv({ cls: "bs-picker-msg" });

    if (this.opts.allowRemove) {
      this.contentEl.createEl("button", { cls: "bs-linkbtn", text: "Remove image" }).addEventListener("click", () => {
        void Promise.resolve(this.opts.onPick({ kind: "remove" })).then(() => this.close());
      });
    }
    drop.focus();
  }

  private say(msg: string) {
    this.msgEl.setText(msg);
  }

  private async pasteFromClipboard(drop: HTMLElement) {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) {
          const blob = await item.getType(type);
          return this.finish(await normalizeImage(await blob.arrayBuffer()));
        }
      }
      this.say("There's no image on the clipboard.");
    } catch {
      this.say("Couldn't read the clipboard. Click the box above and press Ctrl/Cmd + V instead.");
      drop.focus();
    }
  }

  private async finish(buf: ArrayBuffer | null) {
    if (!buf) {
      this.say("That didn't work as an image. Try another file or link.");
      return;
    }
    await this.opts.onPick({ kind: "image", data: buf });
    this.close();
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** Shared "Change cover" action used by the shelf menu, the note header and the open book. */
export function changeCover(plugin: BookShelfPlugin, file: TFile) {
  const book = plugin.store.getBook(file);
  new ImagePickerModal(plugin.app, {
    title: "Change cover",
    allowRemove: !!book?.cover,
    onPick: async (r) => {
      await plugin.store.setCover(file, r.kind === "remove" ? null : r.data);
      new Notice(r.kind === "remove" ? "Cover removed." : "Cover updated.");
    },
  }).open();
}

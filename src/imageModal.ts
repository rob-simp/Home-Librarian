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
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.addClass("is-over"); });
    drop.addEventListener("dragleave", () => drop.removeClass("is-over"));
    drop.addEventListener("drop", async (e) => {
      e.preventDefault();
      drop.removeClass("is-over");
      this.finish(await imageFromDrop(e.dataTransfer));
    });
    drop.addEventListener("paste", async (e) => {
      const item = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith("image/"));
      const file = item?.getAsFile();
      if (!file) return;
      e.preventDefault();
      this.finish(await normalizeImage(await file.arrayBuffer()));
    });

    const row = this.contentEl.createDiv({ cls: "bs-picker-row" });
    row.createEl("button", { text: "Upload image" }).addEventListener("click", async () => {
      const f = await pickImageFile();
      if (f) this.finish(await normalizeImage(await f.arrayBuffer()));
    });
    row.createEl("button", { text: "Paste from clipboard" }).addEventListener("click", () => this.pasteFromClipboard(drop));

    const urlRow = this.contentEl.createDiv({ cls: "bs-url-row" });
    const url = urlRow.createEl("input", { type: "text", attr: { placeholder: "Or paste an image link (https://…)" } });
    const useUrl = async () => {
      const raw = url.value.trim();
      if (!raw) return;
      this.say("Downloading…");
      const buf = await fetchImage(raw);
      this.finish(buf ? await normalizeImage(buf) : null);
    };
    urlRow.createEl("button", { text: "Use link" }).addEventListener("click", useUrl);
    url.addEventListener("keydown", (e) => e.key === "Enter" && useUrl());

    this.msgEl = this.contentEl.createDiv({ cls: "bs-picker-msg" });

    if (this.opts.allowRemove) {
      this.contentEl.createEl("button", { cls: "bs-linkbtn", text: "Remove image" }).addEventListener("click", async () => {
        await this.opts.onPick({ kind: "remove" });
        this.close();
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

import { App, PluginSettingTab, Setting } from "obsidian";
import type BookShelfPlugin from "./main";
import type { Provider } from "./types";
import { DEFAULT_SETTINGS } from "./types";

/** One copy of the wording, shared by the declarative (Obsidian 1.13+) and classic tabs. */
const COPY = {
  folder: { name: "Books folder", desc: "Each book is a note in this folder." },
  coverFolder: { name: "Covers folder", desc: "Downloaded cover images are stored here." },
  provider: { name: "Search provider", desc: "The other provider is used as a fallback when there are no results." },
  googleApiKey: { name: "Google Books API key", desc: "Optional. Raises the rate limit for Google Books searches." },
};
const PROVIDERS = { openlibrary: "Open Library", google: "Google Books" };

const notEmpty = (message: string) => (v: unknown) => (typeof v === "string" && v.trim() ? undefined : message);

export class BookShelfSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: BookShelfPlugin) {
    super(app, plugin);
  }

  /**
   * Obsidian 1.13 and later render the tab from this, and index it for the settings search.
   * The literal types ("text" as const) let it match Obsidian's types when they have this API,
   * and it still compiles when an older copy of the types is installed.
   */
  getSettingDefinitions() {
    return [
      {
        ...COPY.folder,
        control: { type: "text" as const, key: "folder", placeholder: DEFAULT_SETTINGS.folder, validate: notEmpty("Enter a folder name.") },
      },
      {
        ...COPY.coverFolder,
        control: { type: "text" as const, key: "coverFolder", placeholder: DEFAULT_SETTINGS.coverFolder, validate: notEmpty("Enter a folder name.") },
      },
      {
        ...COPY.provider,
        control: { type: "dropdown" as const, key: "provider", defaultValue: DEFAULT_SETTINGS.provider, options: PROVIDERS },
      },
      {
        ...COPY.googleApiKey,
        control: { type: "text" as const, key: "googleApiKey" },
      },
    ];
  }

  /** The classic tab, used by Obsidian versions before 1.13. */
  display() {
    const { containerEl: el } = this;
    el.empty();
    const s = this.plugin.settings;
    const save = () => this.plugin.saveSettings();

    new Setting(el)
      .setName(COPY.folder.name)
      .setDesc(COPY.folder.desc)
      .addText((t) => t.setValue(s.folder).onChange(async (v) => ((s.folder = v.trim() || DEFAULT_SETTINGS.folder), save())));

    new Setting(el)
      .setName(COPY.coverFolder.name)
      .setDesc(COPY.coverFolder.desc)
      .addText((t) =>
        t.setValue(s.coverFolder).onChange(async (v) => ((s.coverFolder = v.trim() || DEFAULT_SETTINGS.coverFolder), save()))
      );

    new Setting(el)
      .setName(COPY.provider.name)
      .setDesc(COPY.provider.desc)
      .addDropdown((d) =>
        d
          .addOptions(PROVIDERS)
          .setValue(s.provider)
          .onChange(async (v) => ((s.provider = v as Provider), save()))
      );

    new Setting(el)
      .setName(COPY.googleApiKey.name)
      .setDesc(COPY.googleApiKey.desc)
      .addText((t) => t.setValue(s.googleApiKey).onChange(async (v) => ((s.googleApiKey = v.trim()), save())));
  }
}

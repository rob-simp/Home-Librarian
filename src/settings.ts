import { App, PluginSettingTab, Setting } from "obsidian";
import type BookShelfPlugin from "./main";
import type { Provider } from "./types";

export class BookShelfSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: BookShelfPlugin) {
    super(app, plugin);
  }

  display() {
    const { containerEl: el } = this;
    el.empty();
    const s = this.plugin.settings;
    const save = () => this.plugin.saveSettings();

    new Setting(el)
      .setName("Books folder")
      .setDesc("Each book is a note in this folder.")
      .addText((t) => t.setValue(s.folder).onChange(async (v) => ((s.folder = v.trim() || "Books"), save())));

    new Setting(el)
      .setName("Covers folder")
      .setDesc("Downloaded cover images are stored here.")
      .addText((t) => t.setValue(s.coverFolder).onChange(async (v) => ((s.coverFolder = v.trim() || "Books/covers"), save())));

    new Setting(el)
      .setName("Search provider")
      .setDesc("The other provider is used as a fallback when there are no results.")
      .addDropdown((d) =>
        d
          .addOptions({ openlibrary: "Open Library", google: "Google Books" })
          .setValue(s.provider)
          .onChange(async (v) => ((s.provider = v as Provider), save()))
      );

    new Setting(el)
      .setName("Google Books API key")
      .setDesc("Optional. Raises the rate limit for Google Books searches.")
      .addText((t) => t.setValue(s.googleApiKey).onChange(async (v) => ((s.googleApiKey = v.trim()), save())));
  }
}

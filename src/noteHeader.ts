import { MarkdownView, Menu } from "obsidian";
import type BookShelfPlugin from "./main";
import { changeCover } from "./imageModal";
import { STATUSES } from "./types";

/**
 * Obsidian can't turn a property into a dropdown, so each book note gets a
 * status button in its header that opens one and writes the property for you.
 */
export function registerStatusButton(plugin: BookShelfPlugin) {
  const { workspace, metadataCache } = plugin.app;
  const buttons = new WeakMap<MarkdownView, HTMLElement>();

  const sync = () => {
    workspace.getLeavesOfType("markdown").forEach((leaf) => {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) return;

      const book = view.file ? plugin.store.getBook(view.file) : null;
      let btn = buttons.get(view);

      if (!book) {
        btn?.remove();
        buttons.delete(view);
        return;
      }

      if (!btn || !btn.isConnected) {
        btn = view.addAction("book-open", "Book status", (evt) => {
          const file = view.file;
          const current = file ? plugin.store.getBook(file) : null;
          if (!file || !current) return;
          const menu = new Menu();
          STATUSES.forEach((s) =>
            menu.addItem((i) =>
              i.setTitle(s).setChecked(current.status === s).onClick(() => plugin.store.setStatus(file, s))
            )
          );
          menu.addSeparator();
          menu.addItem((i) =>
            i.setTitle("I own this").setChecked(current.owned).onClick(() => plugin.store.setOwned(file, !current.owned))
          );
          menu.addItem((i) =>
            i.setTitle("Favorite").setChecked(current.favorite).onClick(() => plugin.store.setFavorite(file, !current.favorite))
          );
          menu.addItem((i) =>
            i.setTitle("Coffee table").setChecked(current.coffeeTable).onClick(() => plugin.store.setCoffeeTable(file, !current.coffeeTable))
          );
          menu.addItem((i) => i.setTitle("Change cover…").setIcon("image").onClick(() => changeCover(plugin, file)));
          menu.showAtMouseEvent(evt);
        });
        buttons.set(view, btn);
      }
      btn.setAttr("aria-label", `Status: ${book.status}`);
    });
  };

  plugin.registerEvent(workspace.on("file-open", sync));
  plugin.registerEvent(workspace.on("active-leaf-change", sync));
  plugin.registerEvent(workspace.on("layout-change", sync));
  plugin.registerEvent(metadataCache.on("changed", sync));
  workspace.onLayoutReady(sync);
}

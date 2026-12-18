# Book Shelf (Obsidian plugin) v0.0.6

Track books you own, are reading, want to read, or have read. Search by title, author or ISBN, pull metadata and the cover, and browse your library on shelves as covers or spines.

## Run it
```bash
npm install
npm run dev          # watches and writes main.js
```
Copy (or symlink) `manifest.json`, `main.js`, `styles.css` into
`<vault>/.obsidian/plugins/book-shelf/`, then enable it in Settings > Community plugins.

## What's new in 0.0.6
- **Import from CSV** (command, Customize panel, or the empty-shelf screen). Works with Goodreads exports (columns are matched automatically), and with Google Sheets or Excel exports (File > Download > CSV, or Save As > CSV UTF-8). Comma, semicolon and tab-separated files are all read, including quoted fields with line breaks.
- **Column matching.** English headers such as Title, Author, ISBN, Pages, Status, Rating, Date finished and Genre are detected; anything else can be chosen from a dropdown. Free-text statuses ("Finished", "TBR", "Want to read") are mapped to your three statuses, and you can change any mapping.
- **Goodreads details:** ISBNs are cleaned, rating, owned copies, dates added and read, reviews (in the note body) and additional authors are imported. Tick Bookshelves in the column list to use it for shelves (a "favorites" tag becomes a favorite).
- **Preview and duplicates.** See what will be imported before anything is created. Books already in your library (matched by ISBN, then title and author) are skipped by default, or you can update the existing note or import anyway.
- **Imported notes** get an `imported` date property. Date Read becomes the finish date; no reading-log entries are invented.
- **Fetch covers and details.** After an import (or any time, with *Fetch missing covers*), covers, page counts, genres and summaries are looked up one book at a time, with progress and a Stop button.
- Wood presets are now listed alphabetically.

## What's new in 0.0.5
- **More woods:** Walnut, Oak, Red oak, Pine, Ebony and Cedar, alongside Cherry, Mahogany and a custom color.
- **Reading log.** Every logged session is stored in the book's note as a `reading_log` list of `"YYYY-MM-DD: pages"` entries, so it is visible and editable. Dates use your local time zone.
- **Quick daily log** (ribbon icon, the "Log reading" command, or the button at the top of the bookshelf): pick a book (Currently Reading first), choose *I read N pages* or *I'm now on page N*, set the date if you're backfilling, and log it. A lower page than before is treated as a correction and isn't logged. Logging a To Be Read book starts it and sets its start date, and reaching the last page offers to mark it Read. The open book's page logging uses the same code, so both write to the same log.
- **Summary tab.** Pages per day over the period you choose (total divided by all days, with the average over reading days only beneath it), plus total pages, days read, and books started and finished. Below that is a calendar where days you read more are darker, shaded in your wood color. Click a day to edit or delete its entries or add one. A timeline lists each book's start and finish dates, which you can edit.
- **Coffee table.** Mark a book *Coffee table* (right-click menu, the open book, or the note header menu) and it comes off the shelves and lies on a table under all the bookcases, with covers flat, slightly rotated, and some in short stacks. Drag books onto the table to mark them, or off it onto a bookcase to put them back. The Customize panel has a toggle (when off, flagged books return to their shelves) and a Tidy / Casual / Scattered arrangement setting.

## What's new in 0.0.4
- **Library bookcases.** Each group is a framed bookcase with crown molding, a brass nameplate, beveled planks over a recessed back panel, and a pair of brass wall sconces with a warm glow. Wood presets: **Cherry**, **Mahogany**, or a **custom color**. Sconces can be turned off.
- **Customize panel** (toolbar > Customize): wood, sconces, book size (70% to 150%), spacing (tight, normal, loose), books per row (auto-fit or a fixed number), and the Favorites shelf. Changes apply live.
- **Group by** Status, Shelf, Genre, Author or None. **Sort by** Title, Author, Date added, Rating, Pages or Manual.
- **Favorites:** star a book (right-click menu, the open book, or the note header menu). Favorites get their own bookcase at the top, and a book is shown in at most two bookcases: its main one plus Favorites.
- **Custom shelves:** one per book, stored in a `shelf` property. Assign from the right-click menu ("Move to shelf…"), the open book, by dragging a book onto a bookcase (including its heading), or by editing the property.
- **Main genre:** a `genre` property used for grouping. Pick it by clicking a genre chip in the open book, in Edit mode, or with "Set genre…" in the right-click menu. Books with several tags stay in "Unsorted" until you choose; a book with a single tag gets it automatically.
- **Drag to reorder** within a bookcase (saved in an `order` property; switches Sort to Manual). Drag onto another bookcase to move the book there.
- **Manage shelves and genres** (rename, delete, create) from the Customize panel; renames update every affected note.
- **Open book:** progress bar and page logging now sit at the top of the right page.

## What's new in 0.0.3
- **Open book.** Click a book on the shelf: it lifts off, travels to the centre, and the cover swings open. Left page: author photo and summary. Right page: title, status, genre, total pages, summary, a progress bar and a way to log pages ("I'm on page" or "I read"). **Open note** opens the note in a new tab. The cover and page edges use the same colour as the book's spine.
- **Everything is editable.** Press Edit to change title, authors, genre, page total, summary, current page and the author bio. Looked-up values only fill empty fields, so your edits are never overwritten.
- **Author info and summaries** are looked up the first time you open a book (Open Library, with Wikipedia as a fallback for author bio and photo) and saved into the note's properties, so they work offline afterward.
- **Progress** is saved as `current_page`. Logging pages on a *To Be Read* book moves it to *Currently Reading*; reaching the last page offers to mark it *Read*.
- **Manual covers.** *Change cover* is in the shelf's right-click menu, the book note's header menu, and the open book's Edit mode. It supports upload, paste (button or Ctrl/Cmd+V), an image link, or drag and drop, and you can drop an image straight onto a book on the shelf. In the add-book step, click the cover slot to supply one before adding. The spine colour is re-sampled when a cover changes.
- Author photos are stored in `Book Covers/Authors/`.
- Respects "reduce motion": the animation is skipped.

## What's new in 0.0.2
- **Frosted search.** *Add book* opens your bookshelf and floats a large search field over it. Your library shows through as soft blurred shapes. Arrow keys move through results, Enter picks one, then choose a status and whether you own it.
- **Status values:** `Currently Reading`, `To Be Read`, `Read`. The same labels are used in the property, shelf headings, filter and menus. Shelf order is Currently Reading, To Be Read, Read.
- **Status button in book notes.** Obsidian can't turn a property into a dropdown, so each book note has a book icon in its header that opens one.
- **Covers folder** is now `Book Covers/` at the vault root (change it in settings), outside `Books/`.
- **Automatic upgrade from 0.0.1:** old status values are converted, covers in `Books/covers/` are moved to the new folder, and each note's `cover` path is updated.

## How it works
- **One note per book** in `Books/` with frontmatter:
  `type, title, authors, isbn, pages, year, genres, genre, summary, status, owned, favorite, coffee_table, shelf, order, current_page, reading_log, rating, imported, cover_checked, cover, spine_color, author_bio, author_photo, date_added, date_started, date_finished`.
  Plain Markdown, so Dataview, Bases and Properties all work on them.
- **Search** (`src/api.ts`): Open Library first, Google Books as fallback (switchable in settings). ISBNs are auto-detected. Note that Open Library returns works, so its year is the first publication year; Google Books returns individual editions with their own years.
- **Covers** are downloaded into the vault so the shelf works offline. A colour is sampled from each and saved as `spine_color`.
- **Shelf view** (`src/view.ts`): spine width scales with page count. Right-click a book to change status or toggle owned.

## Ideas for next steps
- Barcode scanning on mobile; Goodreads CSV import
- Custom shelves and drag-to-reorder
- Series grouping, ratings, reading progress on spines
- Refresh metadata command; manual cover override

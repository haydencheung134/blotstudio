# Settings and shortcuts

`Settings` holds the choices that apply to the whole app. It has 13 pages: `General`, `Appearance`, `Keyboard shortcuts` and `Tutorials`; under `Images`, `Import`, `Display`, `Ladders` and `Antibodies`; under `Figures`, `Export`, `Signing` and `Text prediction`; under `Library`, `Storage` and `AI assistants`.

Open it with the gear in the top bar. The pages are listed on the left; click one, or use the Up and Down arrow keys (Home and End jump to the first and last). The first time in a session it opens at `Appearance`, later at the page you used last. The X at the top right, or Esc, closes it. Changes apply at once; there is no save button.

`Find a setting`, above the list, searches page names, settings and the words in their choices. The matching settings stand under a link to their page and can be used right there. Esc empties the search box first; a second Esc closes the window.

![The Settings window on its Appearance page](../images/settings.png)

## General

The version, who made BlotStudio, the licence and a `GitHub` link. `Cite BlotStudio` has `Copy citation`, which copies the sentence Created in BlotStudio (with your version number) and nothing else. Below it, two examples, `In the methods` and `In a figure caption`, show where the sentence can stand. The `Cite` button in the top bar shows the same.

The switch `Playful greetings` (on by default) lets the welcome page show a different line at each start of BlotStudio; off, it always says `Welcome to BlotStudio.` See [Home and the welcome page](welcome.md).

## Appearance

- **Theme:** five pictures, `Light Modern`, `Dark Modern`, `Light+`, `Dark+` and `System` (follows your computer's light or dark setting). The theme changes the app's colours only. Figures, exports and image pixels are never themed.
- **Speed:** `Off`, `Fades only`, `Standard`, `Relaxed` (the default, slower) or `Slow`, with a small preview. Choose `Standard` to make movements fast. Hover colours, dragging, zoom, typing and the image itself are never slowed.
- **Follow Windows** (on by default): only fades when Animation effects are turned off in Windows. With `Off` or `Fades only` it is greyed.
- **Editor background:** `White` or `Match the theme`, the area around a figure in `Assemble`.

BlotStudio draws no spelling underlines.

## Keyboard shortcuts

The same list as in [All keyboard shortcuts](#all-keyboard-shortcuts) below, read only.

## Tutorials

One row for each tour, with what it covers and a `Start` button. `The basics` also has `Start at`, to begin at a later step. A tour uses a sample library of made-up blots; your own library opens again, unchanged, when you leave it. The `?` button at the right end of the top bar starts tours too. They are not available inside a review package. Every tour is written out in the [Tutorial](../tutorial.md).

## Import

- `Watch a folder`: turn on `Import new files automatically`, choose the `Folder`, and choose where the files go with `Into`.
- `Experimental formats`: also reads scanner files, such as a Typhoon `.gel`, that have not yet been checked against the instrument's own export. Images imported that way are marked as an unconfirmed format. Off, those files import as before.

## Display

- `Histogram` (the graph with Min, Gamma and Max handles) and `Brightness and Contrast` (sliders). At least one stays on.
- `Details under the histogram` adds the share of black and white pixels, the display range and gamma.

## Ladders

The ladders the ladder list shows. Tick a ladder to list it; search by name, maker or code, or filter with `All`, `Protein`, `DNA` and `RNA`; click a row to see it beside the table. `Use the default 10` goes back to the first ten. See [Choose which ladders are listed](mw-markers.md#choose-which-ladders-are-listed).

## Antibodies

Your own list of antibodies, kept on this computer and shared by every library. Its entries are offered when you type in a crop's `Antibody` section.

- `Import list (CSV)` adds a CSV file with a header row: antibody (or name, target), product code (or catalogue number), supplier (or vendor).
- `Replace` loads a CSV file in place of the whole list.
- `Clear` empties it after you confirm.

## Export

- **Figures.** `Background` (`Transparent` or `White`) for copied figures and PNG files; `PDF page`; `Keep a Figures folder in the library`, with `Write all figures now`.
- **Figure Passports.** `Verify passport` checks a saved figure, a `passport.json` or an Open Blot package (`.openblot.zip`) against its files and this library, and shows its signature. `Save offline verifier` saves a web page that editors and reviewers can use without BlotStudio. Every saved or copied figure gets a passport in the library's `passports` folder; there is no switch for this.
- **Review packages.** `Include names, comments and file paths` and `Include every channel` decide what goes into a review package.

See [Figure Passport and review packages](passport-and-review-packages.md).

## Signing

Your signing key: `Create signing key`, `Import key backup`, `Export public key`, `Export key backup`, `Delete signing key` and the switch `Sign everything I export`. See [Publishing a figure others can check](publishing.md#signing).

## Text prediction

`Suggest text while I type` turns suggestions on or off. Below it, choose the fields that should suggest: `Protein name`, `Entry name`, `Figure title`, `Image set title`, `Channel title`, `Cell text` and `Tags`.

## Storage

Shows the space the open library takes, as one bar: `Original files`, `Database` (shown as `Database and backups` when there are backups) and `Caches` (decoded scans, previews and thumbnails, gallery pictures).

- `Size limit`: `Automatic` or `Set a limit` in GB. When the caches go over the limit, the previews and decoded scans used least recently are removed; they are rebuilt when needed.
- `Clear caches` deletes all caches after you confirm. Images open more slowly once while they are rebuilt.
- `Release when idle`: `Off`, 2, 5 (the default), 10, 15 or 30 minutes. Clicks, keys, scrolling and edits count as use. See [Open on two computers](../install.md#open-on-two-computers).
- `Restore from a folder` appears when stored files are missing, and `Rename files` gives older stored originals readable names.
- `Clean-up of old versions is paused while another copy of the library is in its folder.` shows while a second copy of the database (for example `project-LAPTOP.sqlite`) is in the library folder: old versions of originals are then kept.

Originals, the database and backups are never touched by clearing caches.

## AI assistants

The switch `Let AI assistants read my libraries` (off until you turn it on); only then does the page show what assistants may see and suggest, how to connect an AI app, and the log of what they asked for. See [AI assistants](ai-assistants.md).

## All keyboard shortcuts

The `Keyboard shortcuts` page of `Settings` shows this list, grouped by where each key works. `Ctrl` is the Control key (Cmd on a Mac).

![The Keyboard shortcuts page of Settings](../images/settings-and-shortcuts-shortcuts.png)

**Everywhere**

| Keys | What it does |
| --- | --- |
| Ctrl+Z | Undo the last change (not while you type in a text field) |
| Ctrl+Shift+Z | Redo the change you undid |
| Ctrl+Y | Redo, in the Gallery |
| Ctrl+Shift+F | Search the library, from any tab |
| Alt+1 | Turn Quantify on for the open image and arm the Region tool |
| Escape | Close a menu or a dialog, or leave the tool you are using (in Quantify it clears the region selection first) |

**Prepare**

| Keys | What it does |
| --- | --- |
| Ctrl+O | Move focus to the Import strip |
| Ctrl+A | Select every crop and mark on the image |
| Ctrl+C | Copy the selected crop |
| Ctrl+V | Paste the copied crop |
| Ctrl+Shift+S | Save the selected crop as a new image |
| Ctrl+Shift+C | Copy the selected crop as an image |
| Ctrl+= | Zoom the image in |
| Ctrl+- | Zoom the image out |
| Ctrl+0 | Fit the image to the window |
| Delete | Delete the selected crop or mark (asks first; a locked crop must be unlocked) |
| Arrow keys | Move the selected crop by a step (Shift: a bigger step) |
| Alt+drag | Drag a copy of the crop, not the crop |
| Enter | Close the molecular weight ladder window (the tool goes off, the marks stay) |

**Quantify**

| Keys | What it does |
| --- | --- |
| Alt+2 | Copy the one selected region to the next lane, to its right (Signal) |
| Ctrl+A | Select every region of the image (Signal and Background) |
| Ctrl+C | Copy the selected regions |
| Ctrl+V | Paste the copied regions (as Signal) |
| Delete | Delete the selected regions (asks first) |
| Arrow keys | Move the selected regions as one group by a step (Shift: a bigger step) |
| Alt+drag | Drag a copy of the region, not the region |

**Assemble**

| Keys | What it does |
| --- | --- |
| Ctrl+Z | Undo the last change to the figure (figure grid, not while you type) |
| Ctrl+A | Select every cell of the figure |
| Ctrl+B | Bold the selected cell text |
| Ctrl+I | Italic the selected cell text |
| Ctrl+U | Underline the selected cell text |
| Ctrl+Shift+> | Grow the selected text one size |
| Ctrl+Shift+< | Shrink the selected text one size |
| Ctrl+C | Copy the selected shape or cell |
| Ctrl+V | Paste the copied shape or cell |
| Delete | Delete the selected shape (a text box or a line) |
| Enter | Edit the text of the selected cell (F2 does the same) |

The figure toolbar's tooltips name a few more keys: Ctrl+M merges cells, Ctrl+Shift+M splits them, and Ctrl+G shows or hides the grid lines.

## Good to know

- **Where settings are kept.** The app's settings (theme, the folders you used, AI access) are stored for your Windows account in `%APPDATA%\BlotStudio`, not in the library. The antibody catalogue is kept there too, so every library shares it.
- **Settings in a library.** Things that belong to your data (crops, figures, display settings of an image) are kept in the library and travel with it.
- **The `Cite` button** in the top bar shows the sentence to put in a paper, with `Copy citation`, two examples and the licence, and what else to state when you publish a figure made with BlotStudio.

## See also

- [Install and first start](../install.md)
- [AI assistants](ai-assistants.md)
- [AI assistant tools](ai-tools.md)
- [Figure Passport and review packages](passport-and-review-packages.md)
- [Questions and answers](../faq.md)

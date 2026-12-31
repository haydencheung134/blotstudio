# Settings and shortcuts

`Settings` holds the choices that apply to the whole app: the welcome page's greeting, the look and animation speed, what a save writes, signing, the display panel, storage, instrument formats, the antibody catalogue, the ladder list, AI access, the tutorial and text prediction. It also lists every keyboard shortcut.

Open it with the gear in the top bar. The pages are listed on the left; click one, or use the Up and Down arrow keys (Home and End jump to the first and last). The first time in a session it opens at `Appearance`, later at the page you used last. `Close` or Esc closes it. Changes apply at once; there is no save button.

![The Settings window on its Appearance page](../images/settings.png)

## General

`General` shows the version, who made BlotStudio, a `GitHub` link, the licence and the statement to put in a paper. It has one setting: `Playful greetings` (on by default) lets the welcome page show a different line at each start of BlotStudio; off, it always says `Welcome to BlotStudio.` See [Home and the welcome page](welcome.md).

## Appearance

Choose a theme: `Light Modern`, `Dark Modern`, `Light+`, `Dark+` or `System` (follows your computer's light or dark setting). The theme changes the app's colours only. Figures, exports and image pixels are never themed.

`Motion` turns movements on, down or off. `Animation speed` under it sets how long movements take: `Standard`, `Relaxed` (the default, slower) or `Slow`. Choose `Standard` to make them fast. With `Motion` set to `Reduced` or `Off`, the speed is greyed because it has no effect. Hover colours, dragging, zoom, typing and the image itself are never slowed.

BlotStudio draws no spelling underlines.

## Save

- Every saved or copied figure gets a Figure Passport in the library's `passports` folder. There is no switch for this.
- `Verify passport` checks a saved figure, a `passport.json` or an Open Blot package (`.openblot.zip`) against its files and this library, and shows its signature.
- `Save offline verifier` saves a web page that editors and reviewers can use to check passports and review packages without BlotStudio.
- `Include names, comments and file paths (open review)` and `Review packages: include every channel of a used image set` decide what goes into a review package.

See [Figure Passport and review packages](passport-and-review-packages.md).

## Signing

Your signing key: `Create signing key`, `Import key backup`, `Export public key`, `Export key backup`, `Delete signing key` and the setting `Sign everything I export`. See [Publishing a figure others can check](publishing.md#signing).

## Display

- Tick `Histogram` (the graph with Min, Gamma and Max handles), `Brightness and Contrast` (sliders), or both. At least one stays ticked.
- `Show display details` adds the share of clipped pixels and the line that states the display range and gamma under the histogram.

## Storage

Shows the space the open library takes: `Original files`, `Database`, `Backups` and `Caches` (decoded scans, previews and thumbnails, gallery pictures).

- `Cache size limit (GB)`: leave it empty for `Automatic`, or type a number. When the caches go over the limit, the previews and decoded scans used least recently are removed; they are rebuilt when needed.
- `Clear caches` deletes all caches after you confirm. Images open more slowly once while they are rebuilt.
- `Release the library when idle`: `Off`, 2, 5 (the default), 10, 15 or 30 minutes. Clicks, keys, scrolling and edits count as use. See [Open on two computers](../install.md#open-on-two-computers).
- `Clean-up of old versions is paused while another copy of the library is in its folder.` shows while a second copy of the database (for example `project-LAPTOP.sqlite`) is in the library folder: old versions of originals are then kept.

Originals, the database and backups are never touched by either.

## Instrument file formats

`Experimental instrument formats` reads some scanner files, such as a Typhoon `.gel`, with a newer reader that has not yet been checked against the instrument's own export. Images imported that way are marked as an unconfirmed format. Off, those files import as before.

## Antibody catalogue

Your own list of antibodies, kept on this computer and shared by every library. Its entries are offered when you type in a crop's `Antibody` section.

- `Import list (CSV)` adds a CSV file with a header row: antibody (or name, target), product code (or catalogue number), supplier (or vendor).
- `Replace` loads a CSV file in place of the whole list.
- `Clear` empties it after you confirm.

## Ladders

The ladders the ladder list shows. Tick a ladder to list it; search by name, maker or code, or filter with `All`, `Protein`, `DNA` and `RNA`; click a row to see it beside the table. "Use the default 10" goes back to the first ten. See [Choose which ladders are listed](mw-markers.md#choose-which-ladders-are-listed).

## AI assistants

The switch `Allow AI assistants to read my libraries`, what assistants may use, how to connect an AI app, and the log of what they asked for. See [AI assistants](ai-assistants.md).

## Tutorial

Choose a step of `The basics` under `Start at` and press `Start tutorial`. The tutorial uses a sample library of made-up blots; your own library opens again, unchanged, when you leave it. The `?` button at the right end of the top bar starts it too, with the list of all tours. It is not available inside a review package. Every tour is written out in the [Tutorial](../tutorial.md).

## Keyboard shortcuts

The same list as in [All keyboard shortcuts](#all-keyboard-shortcuts) below, read only.

## Text prediction

`Enable text prediction` turns suggestions on or off. Below it, tick the fields that should suggest: `Protein name`, `Entry name`, `Figure title`, `Image set title`, `Channel title`, `Cell text` and `Tags`.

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
- **The `Cite` button** in the top bar opens general guidance on what to state when you publish a figure made with BlotStudio.

## See also

- [Install and first start](../install.md)
- [AI assistants](ai-assistants.md)
- [AI assistant tools](ai-tools.md)
- [Figure Passport and review packages](passport-and-review-packages.md)
- [Questions and answers](../faq.md)

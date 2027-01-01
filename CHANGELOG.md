# Changelog

All notable changes to BlotStudio are listed here, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Dates are the day the installer was built; where a version's boundary is unclear the date is marked `(approximate)`.

## [0.3.14] - 2026-12-31

A library opened in 0.3.14 is upgraded (database version 37) and from then on needs 0.3.14 or newer. BlotStudio first saves a backup of the database as it was (`project.sqlite.pre-v37.bak`) next to it. A library from 0.3.11 also gets a second copy, `project.sqlite.pre-v36.bak`; keep the `pre-v37` one if you want to go back.

### Added
- DNA ladders in bp and kb: 16 ladders from Bio-Rad (100 bp, 1 kb, EZ Load 100 bp, EZ Load 1 kb), NEB (100 bp, 1 kb, 1 kb Plus, Quick-Load 100 bp, Quick-Load 1 kb Extend) and Thermo Fisher GeneRuler (50 bp, 100 bp, 100 bp Plus, 1 kb, 1 kb Plus, Low Range, Ultra Low Range).
- RNA ladders in nt: Thermo Fisher RiboRuler Low Range and High Range.
- Nine Thermo Fisher protein ladders (kDa): HiMark Pre-stained, HiMark Unstained, iBright Prestained, MagicMark XP Western, PageRuler Plus Prestained, PageRuler Unstained, PageRuler Unstained Broad Range, SeeBlue Pre-stained and Spectra Multicolor Broad Range.
- Sizes in kDa, kb, bp or nt, also for marks you type by hand. Each ladder uses the unit printed on its reference sheet. On a DNA image you can switch between bp and kb; every mark changes in one undo step.
- `Settings > Ladders`: a table of every ladder with its maker, product code, type and sizes, a search, and a preview. Tick the ones you want in the ladder list.
- `Size unit` when you right-click a crop in a figure or its size labels: write the unit beside, above or below the labels, after every number, or not at all. It belongs to that crop, a choice that does not fit is greyed with the reason, and `Use for every crop` gives all crops the same.
- `Find a setting` in Settings: type a word and use the matching settings where they are.
- `Tutorials` in Settings: every tour with its own `Start`.
- New movements: tabs slide in from their side, the contrast handles glide after `Auto`, and after an export a line runs round the figure and the button reads `Exported`.
- The licence, in words you can read, in `Settings > General` and in the Cite window, with two examples of where a citation can stand.
- A Code signing policy page (`docs/code-signing.md`).

### Changed
- Settings is redesigned: 13 pages in groups, one size for every page, one row per setting with switches and short choices, themes shown as pictures, and an X to close. `Save` is now `Export`; `Experimental formats` moved to `Import`; the Figures folder moved to `Export`; `Antibody catalogue` is now `Antibodies`.
- Motion is one choice, `Speed`: `Off`, `Fades only`, `Standard`, `Relaxed` or `Slow`, with `Follow Windows`. Animations are slower by default (`Relaxed`); choose `Standard` for the old speed.
- A new ladder window and new blot labels. The unit stands once above the sizes, placed and waiting sizes are easy to tell apart, and crowded sizes are spread apart. On the blot a label holds only its number, and on an image without a crop it stands left of its dot.
- The ladder list has a `Protein` / `DNA` / `RNA` switch at its top and shows ten ladders at first. Tick the others in `Settings > Ladders`.
- One unit family per image: kDa, nt and bp / kb do not mix on one image, and the ladders that do not fit are greyed out.
- New figures write the unit once beside their size labels. Figures you already have look as before until you choose a `Size unit`.
- The citation now reads `Created in BlotStudio <version>.`
- A release workflow on GitHub (`.github/workflows/release.yml`) can build the installer from the public source code.
- Contributions are licensed under GPL-3.0 only, like the project.

### Fixed
- With the Ladder tool a click on the image always does something: it places the next size even close beside a mark or on its line, and a click that cannot place says why.
- The arrow of `Finish` opens its menu again after `Save as`, Escape and other entries that only closed the list.
- BlotStudio no longer uses the network by itself: it could download a spelling dictionary, and it looked for a proxy at start. Spelling underlines are gone with the dictionary.
- Quick clicks on a ladder place one size after the other instead of the same size again.
- The pictures on the welcome page are turned together with their blot, and the Gallery star has the right colour.
- The letter O on the `Original` colour swatch is centred.

## [0.3.11] - 2026-12-26

### Added
- Licence: GPL-3.0.
- Cite statement: the Cite dialog and Settings > General show a short statement to put in a paper, with a `Created with BlotStudio <version>` line and a Copy button (it shows `Copied` for 2 seconds).
- About block at the top of Settings > General: the logo, BlotStudio, the version, who made it and a GitHub link.
- Arrows between the step cards on the welcome page and the Assemble start page.

### Changed
- The selected tab's shape now slides to the tab you open instead of jumping.
- The Cite button in the top bar is the quotation-mark icon again.
- The full BlotStudio logo is used at every size, including the smallest icons and the reader pages.
- The welcome page's star now sits at the upper right of the Gallery card's picture.
- The Assemble details panel hides on the start page, when no figure is open.

### Fixed
- No flash when a resized row or column is released: the cell no longer jumps back to its old size for a moment.
- The save status in the top bar shows as soon as the library opens, not only after the first save.
- The ladder window's list is readable again and its Done button is blue.
- The arrows between the three steps on the Assemble start page are back, and step 2's handle arrows are in place.

## [0.3.10] - 2026-12-25

### Added
- Welcome page inside Prepare: when no image is open, Prepare shows the welcome page in its canvas (dropping files on it still imports them). The Home button brings it back, and the pager at the bottom moves between page 1 (Prepare) and page 2 (the Assemble start page). The separate start-up welcome screen and its `Show the welcome page at start` setting are gone.
- Symbols group in the Shapes tab: the figure symbols are now inserted from there.
- `Open last opened figure` button on the Assemble start page.
- Icons for border width and border height in the Borders menu.

### Changed
- New top bar: the tabs look like folder tabs joined to the page below, and the buttons on the right (My library, Undo, Redo, Search, Clipboard, Recycle Bin, Settings, Cite, ?) are quieter. On narrow windows only the library name shortens, and the save status hides below 1280 px.
- Livelier tab icons: on hover the Assemble cells fly in, the Gallery cards fan out and Prepare moves a little more (no movement when motion is reduced or off).
- New BlotStudio logo, with the small version used for small icons and page headers.
- The welcome and Assemble start page illustrations move while the pointer moves over them and settle when it stops.
- Assemble start page fixes: bands in the pictures have equal length, the step 2 picture shows rotate and zoom more clearly, the buttons wrap on a narrow window, and the page is centred when it fits.
- Finish menu: the file format row is back at the bottom under a `File format` header, and entries that follow the format show it at their right edge.

### Fixed
- Insert symbol: pressing a symbol now puts it in the selected cell (before, the click cleared the selection first). The old toolbar button is replaced by the Symbols group in Shapes.

## [0.3.9] - 2026-12-25

### Added
- Replicates and statistics in Quantify: rows can be put in groups (`Set group…`), blots can be added together (`Add another blot…`) and a `Control group` chosen. The new Statistics section shows the mean, SD and SEM of each group, Welch's t-test or a one-way ANOVA with Tukey's test, and a chart of mean bars, error bars, replicate dots and significance brackets. The results go into the passport, the Open Blot package and the legend text.
- Convert an old figure with an AI assistant: a connected assistant can look at a picture of an old figure and suggest it as a new BlotStudio figure. The suggestion shows as a `New figure` card with a preview, and nothing is made until you press Accept (one undo step). `Convert an old figure with AI` explains the three steps.
- Finish: the result toast has `Show figure` and `Show passport`, and Save to library, Save as and Copy show a working toast at once, so there is no pause after pressing them.
- Open in File Explorer links in the Library index open a file's folder from the index page.
- A new tour, `Review a figure`, opens a sample review package and walks through checking it. The Finish step of the tours now says where the files went.
- Drag to resize in the cell size menu: drag a column or row border to change its size. Spacing can now be set for a range of columns, with `Reset spacing`.
- Arrow head size in the Shapes tab, and smaller handles on screen.
- Insert symbol: a small grid of 15 figure symbols (pointers, asterisks, hash, dagger, dots, circle, star) to put in a cell.
- Sample key: adds a Code | Description table to a figure; it also goes into the legend text and the passport.
- Image sets of mixed sizes: actions that copy settings across a set now skip images of a different size and say which were skipped.
- Home button and welcome page: the house button at the left of the tab strip opens a welcome page with the three steps, a greeting, search, Open shared file, Connect AI and `Start the tutorial`. Settings > General has `Show the welcome page at start` and `Playful greetings`.
- Assemble start page: Assemble now opens on a page with `New figure`, `From template`, the three steps, the main tools and their shortcuts.

### Changed
- One colour scheme across the app: secondary text, selected and pressed states all use the same few colours in every theme.
- New BlotStudio logo, with a simpler version for small icon sizes.
- The tabs are now called Prepare, Assemble and Gallery, each with its own icon that moves a little on hover (not when motion is reduced or off).
- Bracket buttons show a small picture of the bracket.
- The library schema is now version 35 (groups for quantification rows and column spacing per figure); older libraries are updated when opened.

## [0.3.8] - 2026-12-24

### Added
- Open Blot package: `Export Open Blot package` in the Finish menu writes a figure as one `.openblot.zip` for a data repository. It holds the figure, each panel's picture, the recipe that rebuilds it, the measurements, the source images and a README, and a short dialog asks for Title, Creators (with ORCID iD), Description, Licence and Keywords. The format is written up as a draft standard in docs/openblot/SPEC.md, with schemas in schemas/.
- Signing: Settings > Signing creates an Ed25519 signing key. Exported figures, sidecars and packages can be signed (`Sign everything I export`, or `Sign this package` in the dialog), and Verify shows whether the signature is valid and who signed.
- Interactive figure: `Export interactive figure (HTML)` writes one HTML file that opens offline in any browser, shows the figure and its panels, rebuilds each panel from its source and checks the measurements. A separate offline verifier page checks an Open Blot package. Verify in the app also accepts a `.openblot.zip`.
- Detector-level clipping: the Clipping overlay and the quantification now check every pixel of the full-resolution image for values stuck at the detector's limit, including a flat plateau below the file's maximum, and paint them magenta. The result is shown as a line and badge, and it goes into the passport and the figure legend.
- Duplicate image: an image (with its crops and their settings) can be duplicated from the canvas or crop card right-click menu, and an import that finds a duplicate can bring it in as a copy. The library schema is now version 34; the copy records which image it came from.

### Changed
- New BlotStudio logo (lanes of bands on a blue tile) for the app and window icon, the installer, the README and the interactive figure and verifier pages.

## [0.3.7] - 2026-12-24

### Changed
- Cell text entry bar: it stays one line tall (32 px) and its text, caret and typed text line up. Several lines (Shift+Enter) scroll a whole line at a time with the mouse wheel, and the caret's line is always the one shown. The blinking invite inside a selected cell is gone; the placeholder is the bar's.
- Cell size: Column width, Row height, Row spacing and Column spacing each have a new icon (drawn from the user's sketch) with its word beside it. `+ Column` uses the same icon as `Add column right`.
- Rotate text: `Other angle` is now `Angle`, with no divider before 0°, 90° and 270°; `Reset anchor` is a button.
- Gallery: the top strip is three groups, with the selection controls in the middle at the strip's centre; the `Tick figures to copy them` hint is gone. The size bar is back to its old length and grows leftwards, so the middle does not move.
- Import strip: the path field, places list and a browse-folder button are one joined control; back / forward / up are bare arrows. The separate Explorer button is gone.
- Rotate text: anchored rotated text now sits a small fixed 2 pt gap inside the border it is pinned to (measured to the nearest letter), or 2 pt past the end of a tick mark that points into the cell. It used to sit one font size inside. Existing anchored labels move closer to their border. Text that is not anchored, or not rotated, is unchanged.
- Rotate text list: `Other angle` comes first, then the quick angles 0°, 90° and 270° under a divider, then `Anchor text` with `Position of text` (was `Pin`) and `To position in cell` (was `To`). New icon: an A turned on a slope with its underline.
- Brackets: positive now points into the cell on every edge; brackets on top borders made before 0.3.7 point the other way.
- Brackets on left and right borders now show their end ticks (they used to lie along the line). The Borders presets show which sides are painted (pressed, or dashed when only some are); clicking a pressed one removes those borders.

### Fixed
- The `Tick marks` button works again in My Figures: hover previews it, a click keeps it open, and the selection stays.

## [0.3.6] - 2026-12-23

### Added
- Watch a folder (Settings > Import): new scans saved into a chosen folder are imported by themselves once each file is complete, into a library folder you pick. A card says what was imported (also files added while BlotStudio was closed) with `Go to new import` and `Done`, and the idle pill offers `Import now` for files that arrived while paused.
- Undo and Redo are split buttons: the ▾ part lists the last 10 actions by name (`Merge cells`, `Add row(s)`, `Move or resize crop` and the rest) and goes back or forward to the one you choose.
- A new `Tick marks` button in the figure toolbar holds the four side toggles and Tick length, which moved out of Borders.
- Gallery: selection controls (Copy, Save, star, `Move to Recycle Bin`, `Clear`) sit in the top strip, with Undo from the toast.
- Import strip: a button that opens the current folder in Explorer.
- Pixels at the file's maximum value (65,535 for 16-bit, 255 for 8-bit instrument data) are counted and painted by the Clipping overlay as likely saturated in the scan, when the file states no saturation value.

### Changed
- New icons, chosen by the user from a set of options, across the figure toolbar (Lock, Add row / Add column, Merge, Split, `Rotate text`, Borders, Cell size, Tick marks), the Gallery, the import strip and Cite. Every icon-only button has its name as a tooltip and for screen readers.
- `Rotate text` is one button with a list: 0°, 90°, 270° and Other angle.
- The Finish and Gallery copy / save menus are shorter, with one `PNG SVG TIFF PDF` row shared by both. Right-click menus work with the arrow keys.
- The top bar shows the saved state beside Library, and `?` is the one tutorial button.
- The import path bar is one joined control, and back / forward / up are a joined group of three.
- Clicking an image set's row or icon no longer opens it; the arrow still does.
- Dropdowns and text fields use the interface font.
- `Figure editor background` (`White, classic` / `Grey, themed`) applies at once.
- The caret and placeholder in a cell being edited line up with the drawn text.

### Fixed
- Library files with very long paths (200 characters or more) open on Windows.

## [0.3.5] - 2026-12-22

### Changed
- Buttons, menu entries and right-click entries that open a dialog no longer end in dots: `Share`, `Save to another folder`, `Go to source`, `Verify passport`, `Create review package`, `Apply to channel(s)` and the rest (about 100 labels). Progress and status texts (`Loading…`, `Saving…`, `Waiting for OneDrive…`) and the hints inside text fields (`Search…`) keep theirs. The tutorial, the in-app help and the guides use the new names.
- Every button has one look: primary, secondary, quiet and danger variants in two sizes, with the same hover, pressed, focus and disabled states everywhere. Dialog buttons are on the right with the main action last and `Cancel` just before it.
- Surfaces sit in layers on one grey scale per theme (page, panel, raised, lifted) and every colour in the interface comes from a theme token. The accent is lighter in the dark themes so the open-figure bar and accent text read at 4.5:1 or better.
- Motion follows one set of rules: short durations, nothing slower than before, nothing that eases while you drag. A new `Motion` setting in Settings > Appearance offers `Follow Windows` (the default), `Reduced` and `Off`.
- Motion now explains what changed: menus grow from the button or the point that opened them, dialogs and toasts fade in and everything closes with a short fade, all usable from the first frame. `Copy` buttons say `Copied` for a moment instead of showing a toast. A new row, column, pasted cells, imported images, a new crop or figure, a share's items and whatever Undo or Redo changed flash once. A dragged item lifts with a shadow, thumbnails fade in as they arrive, and `Loading…` appears only when loading takes longer than 300 ms.

## [0.3.4] - 2026-12-21

### Added
- Figures can be saved as PDF: `PDF` in the Format row of `Finish ▾` (`Save to library · PDF`, `Save to another folder… · PDF`) and `Save as PDF` in the Gallery for a selection or an album, one figure per page. Text stays text and lines stay sharp at any zoom. `Settings > Save > PDF page size` chooses `Figure size` or `A4 portrait`.
- Readable files on disk: new stored originals are named after the scanner file (`pERK blot -- <id>.r<…>.tif`), so File Explorer search finds them. `Settings > Storage > Give stored files readable names…` renames the ones you already have, once, with a log of every rename.
- `Library index.html` in the library folder: one page that opens in any browser, also on another computer through OneDrive, showing the image folders with small pictures, dates and instruments, and links to the original files and the saved figures.
- A `Figures` folder in the library: each figure saved into the library is also written there as PDF and PNG, in the same folders as My Figures (`Settings > Storage > Keep a Figures folder in the library`, with `Write all figures now`).
- Share an editable copy: `Share…` on a figure, a folder, an album, an image or an image set makes a share folder with the PDF, the figures as PNG, the raw files, the full passport and a `.blotshare` file. The person you send it to adds it to their own library with `Add to library` (double-click the `.blotshare`, use `Open shared file…`, or drag the folder onto the window): it arrives as ordinary, editable items with a `Shared from <library> on <date>` line and a `shared` tag you can remove. `Look inside` opens it view only first.
- Double-clicking a `.blotshare` or `.blotreview` file in File Explorer opens it in BlotStudio (the running window if it is already open).
- A share made by a newer BlotStudio can still be added: what this version does not know is left out, and the dialog lists it.

### Changed
- An image set dragged over an image row shows that it cannot be dropped there.
- The figure open in My Figures has a thin accent bar at its left; the row picked with the arrow keys keeps the full highlight.
- The toolbar's `+ Row` and `+ Column` add one row or column for each row or column you selected, in one undo step.
- AI assistants: a panel close-up with only `Images` ticked returns the bare panel; band peaks are measured from the higher neighbouring dip; suggestions for a locked item are refused; suggestions from two assistants at once no longer overwrite each other.
- Before adding a share, BlotStudio checks every raw file, the free space and the file itself, and says plainly what is wrong (a changed or missing file, a file still only in OneDrive's cloud, not enough space, or a file that is not a share). Nothing is added until everything is right.

### Fixed
- The idle pill reads `Library idle: released` when BlotStudio has let the library go.
- The path bar's `Browse for a folder to show here` button has its own icon, a folder with an arrow into it.

## [0.3.3] - 2026-12-20

### Added
- `Settings > Save > Figure background`: `Transparent` (the default) or `White` for copied figures and saved PNG files. A transparent figure pastes transparent into Word and PowerPoint and is never black; TIFF is always white.
- AI assistants can read a figure as data (where every panel, label, lane, kDa mark, border, bracket and chart sits), look closer at one panel or one region of a figure, estimate the kDa of a band, give the profile and peaks of a lane of a figure panel, list the facts for a methods paragraph, search with filters (instrument, dates, bit depth, antibody, used in a figure, locked, quantified, folder) and compare quantification values side by side.
- AI assistants can suggest renames, notes, tags and entry or protein names. `Settings > AI assistants > Suggest changes` turns it on; the suggestions wait in the title bar as `Suggestions (<n>)` and nothing changes until you press `Accept` (or `Accept all`, one undo step) or `Reject`.

### Changed
- In My Figures, rows, columns and cells you select together are handled together: inserting rows or columns, moving rows, splitting merged cells, row spacing, width and height, and paste into several cells each act on everything selected and take one `Undo`.
- A figure PNG made for an assistant's picture, the hover preview and review packages stays on white.

## [0.3.2] - 2026-12-20

### Added
- When a library is already open on another computer, BlotStudio says so before it opens it (`This library is open on another computer`, with `Cancel` and `Open anyway`), and a banner `Also open on …` shows while both computers have it open.
- `Release the library when idle` in `Settings > Storage` (5 minutes by default, or `Off`): after that time without use, after a minute minimised, or when the computer goes to sleep, BlotStudio lets the library go so another computer can use it safely, and shows `Paused: library free for other computers`. Click or press a key to carry on; if the library was changed on another computer meanwhile, it loads again.
- `Waiting for OneDrive to bring the newest version…` when another computer saved a newer version that has not arrived yet; it goes on by itself as soon as the file is there.
- An image whose stored file has gone missing shows `Stored file missing` instead of a blank, and can be put back: `Replace image…` with the same original offers `Restore`, and `Settings > Storage` has `Restore from a folder…` for many images at once.
- `Show in File Explorer` in the Import strip, and on the right-click menu of its folders and files.
- A `log x` button above the display histogram shows its x axis on a log scale.
- Both browsers, the image library and My Figures, work with the keyboard: Up and Down move the selection, Right and Left open and close folders, Enter opens, F2 renames and Delete moves the selection to the Recycle Bin.
- My Figures has a `+ New folder` button beside its search box, like the image library.
- A user guide, questions and answers, and a tutorial page in the `docs` folder.

### Changed
- When BlotStudio lets a library go (at quit, when switching library, or when idle), it leaves a note with a fingerprint of the database in the library folder, so a computer that opens the library later knows whether to wait for the sync app. The note never blocks anyone.
- Clicks, key presses and scrolling in the window count as use for `Release the library when idle`, as edits do; moving the mouse alone does not.
- Columns of a figure are selected like rows: columns picked with Ctrl stay selected for the right-click menu, and `Delete column` deletes them all in one undo step. A new column shows up faster.
- The lines of a centred row in a figure cell share one baseline, so a word with a descender no longer sits higher than its neighbours.
- The tick numbers under the display histogram sit closer under the axis, are 12 px, and never overlap each other or the Min / Max handles.
- Messages about a second copy of the library name the sync app generically: `A sync app (for example OneDrive) kept a second version of this library`.
- `Settings > Storage` says `Clean-up of old versions is paused while another copy of the library is in its folder.` while such a copy is there.
- Opening a library with a large second copy of its database is faster: a copy that was already checked and has not changed is not checked again.
- Wording: `Delete row` (was `Remove row`), `regions` everywhere (was "quantification areas"), and texts that named the wrong place, for example `Use Undo in the top bar.`, the crop pane's `Edited` column and the tutorial step `Choose dark bands`.

### Fixed
- Original files are no longer deleted while two copies of the library's database share one folder (for example a sync conflict copy). This was why some images lost their stored file.
- A figure cell that an old merge or split had left impossible to click is repaired when the figure opens.
- In `Settings`, the page list no longer keeps a focus ring on `Appearance` after you click another page.
- A folder dragged over an image in the image library now shows that it cannot be dropped there.

## [0.3.1] - 2026-12-15

### Added
- When a sync app such as OneDrive keeps a second copy of a library's database, BlotStudio now says so plainly. A dialog at open (and a banner while the library is open) shows what each version holds and lets you open either one, or swap them; nothing is deleted.
- `Borders` now works on any selection of cells, not only one rectangle: `Outside`, `Inside`, `All` and the sides follow the shape you picked, as in a spreadsheet, and one undo takes them back.
- Dragging an image over an image set, or a figure over a My Figures folder, now outlines the place it will land (and shows when a drop is refused).

### Changed
- `Settings` shows one page at a time, with a list of pages on the left. The window is wider and nothing is cut off at smaller window sizes.
- In `Settings`, under `AI assistants`, the Claude Code line and its `Copy command` button show only when Claude Desktop is chosen.
- `Reset` on a raw image without instrument values returns to the automatic window it was imported with.
- The `Turn` demonstration in the tutorial moves more clearly, and the arrow and close buttons in the Gallery strip are centred.

### Fixed
- Several tutorial steps that could fail on a slow computer now work reliably.

## [0.3.0] - 2026-12-14

### Added
- A review package can be redrawn and compared: `Re-draw and compare` redraws every figure from the package's library and compares it with the picture in the package, and shows what differs.
- Every figure's passport is now kept in the library's `passports` folder automatically; no question and no switch. `Get Figure Passport…` still writes a full copy wherever you choose.
- A single offline page, `BlotStudio passport verifier.html`, checks review packages, exported figures and passport folders without BlotStudio. `Save offline verifier…` in `Settings` writes it.
- `Create review package…` keeps private data out by default: no file paths, no scanner user names or comments.
- The files describing a passport and a package are described by JSON Schemas shipped with the app.
- A `▾` on the MW marker and Region selectors, and new tutorial steps that use them.

### Changed
- `Finish ▾` has one `Copy` entry that follows the file type you chose.
- The crop tool selector has a `▾` like the other tools, and one click opens a folder in My Figures.
- The first time you tick `Figures and charts` for AI assistants, the figure pictures are prepared by themselves. `How to connect` is shorter.
- Wording in passports, legends and `Verify` is more honest about what a check can and cannot show (for example for 8-bit or lossy sources).
- Text on the `Finish ▾` chips and the Verify window is easier to read.

### Fixed
- A figure's passport is now one file per figure, overwritten when you save again, instead of a new copy each time.
- A review package no longer gets caches or version marks written into it when it is opened.

## [0.2.3] - 2026-12-13

### Added
- AI assistants can read your library, read-only. `Settings`, `AI assistants` has the switch (off by default), a list of what assistants may use, `Add to` for Claude Desktop, Codex and the ChatGPT desktop app, GitHub Copilot, Cursor and Gemini CLI, and `Show log` for every call made.
- Assistants can search the library, read saved quantification tables and figure text, find crops by antibody and, if you allow it, see pictures of your figures.
- `Finish ▾` replaces the separate Export and Copy buttons: copy as image or SVG, save to the library with its passport, save to another folder, create a review package.
- A workflow map on the empty canvas, with `Start the tutorial` and `Import images`, and the version number under it.
- A tutorial picker with several tours: The basics, Drawing regions, Quantification, Molecular weight ladder, Files and folders and Reviewing, each with a demonstration cursor that shows the step once.
- An antibody record on each crop (antibody, product code, dilution, supplier) with suggestions from earlier entries.
- Every PNG figure carries a 300 dpi tag.
- `Go to source…` on a crop jumps to the image it came from.

### Changed
- Review packages open view-only, with a pill in the title bar and the unique identifier in the Library window.
- The title bar shows the library name on wide windows and `Saved` times in steps; Alt no longer shows a menu bar; `Alt+1` quantifies and `Alt+2` copies a region across lanes.
- A single click opens an image set, crop cards no longer cut off their crop and the crop pane works at narrow widths.
- Merged cells in a figure behave like a spreadsheet when you insert, delete or copy through them.

### Fixed
- An invisible `Finish ▾` button, a cut-off toast button and several title-bar sizes.
- A blank window after certain merged-cell edits.
- The `Quantify` error after selecting all and undoing.

## [0.2.2] - 2026-12-09 (approximate)

### Added
- Instrument files: Typhoon `.gel`, `.img` with `.inf` and `.set`, Bio-Rad `.1sc`, `.scn` and `.mscn`, LI-COR scan archives and Thermo iBright TIFFs, all read at their real bit depth.
- A display panel for 16-bit and floating point images: a histogram with three handles, `Auto`, brightness and contrast, a clipping overlay and a saturation badge.
- A Figure Passport for every exported figure (sources, settings, hashes) with a readable report, and `Verify` to check a figure against its files.
- Review packages: one `.blotreview` file for a paper's figures, opened view-only, where a reviewer can explore the measurements without changing anything.
- A Gallery tab of finished figures with search, grouping and a viewer.
- Opening files from Windows: `Open with` and default handlers for scanner files, one running app, and TIFF export.
- App themes (`Light Modern`, `Dark Modern`, `Light+`, `Dark+` and `System`).
- Replace image, with a permanent record of what was replaced; new figure shapes; cropping that is part of the figure itself, with figure locks.

### Changed
- Quantification reads the data it claims to read; results for 16-bit and floating point images were corrected.
- Figure PNGs are sharper and sit on white in every theme.
- Plain error messages and one name for each thing across the app; the tab is called `Import and Label`.

### Fixed
- A deleted image can now be imported again.
- Large libraries open and scroll faster.

## [0.1.0] - 2026-11 (approximate)

### Added
- Search across the whole library (`Ctrl+Shift+F`), and a search bar above every list.
- A molecular weight ladder tool for annotating a whole ladder quickly.
- Text suggestions with greyed ghost text for protein names, entry names and figure labels.
- Rotate and flip an image, copy and paste all edits between images, and hide a crop on a chosen channel.
- Several crops can be selected together, and MW marks attach to the selected crops.
- A figure `Details` strip for notes and tags, and Excel-style keyboard movement in the figure grid.
- An Import strip built into the window, and type icons in every list.

### Changed
- A crop browser with sortable columns, thumbnails and four views.
- `Upload` became `Import` throughout.

## [0.0.x] - 2026-08 to 2026-10 (approximate)

### Added
- Libraries you choose, create and switch between, in an ordinary folder you can move.
- Import of images and image sets with channels, tints and a composite view.
- Crops (rectangle, line and 2-Line Area), name bubbles, and MW marks.
- My Figures: a grid of cells with merge, split, text, fonts, borders, brackets, shapes and arrows, fill handle, copy and paste.
- Crops in cells with independent pan, zoom and rotation.
- Export to PNG and SVG, copy to the clipboard, a Recycle Bin and citation guidance.

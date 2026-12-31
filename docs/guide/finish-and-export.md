# Finish and export

When a figure is ready, `Finish ▾` turns it into files and pictures: it saves the figure into the library, copies it for another program, saves it into a folder of your choice, or packs it for a reviewer. Every saved or copied figure also gets a Figure Passport.

`Finish` sits at the top right of the figure grid in `Assemble`. The button has two parts: `Finish` itself does the main action, and the small arrow opens the list.

![The Finish menu open, listing Save to library, Copy, Save as, Create review package, Share, Get Figure Passport and Copy legend text](../images/finish-menu.png)

## Save a figure to the library

1. Open the figure in `Assemble`.
2. Press `Finish`.

That saves the figure in the format chosen at the top of the list (PNG at first) into the library's `Exports` folder, with its Figure Passport. A message `Saved to the library` says where the figure and its passport went, with `Show figure` (File Explorer with the file selected), `Show passport` (the figure's passport folder) and `Save a copy elsewhere`.

The same action is the first entry of the list, `Save to library`.

## Choose PNG, SVG or TIFF

1. Open `Finish ▾`.
2. In the `File format` row at the bottom of the list, choose `PNG`, `SVG`, `TIFF` or `PDF`. The chosen format is highlighted and the list stays open.

The choice is remembered, and `Save to library`, `Copy` and `Save as` all use it. These entries show the current format at their right edge (for example `Copy` and `PDF`), so you can see what a click will write; entries that do not use the format show nothing there. The `Gallery` right-click menu has the same row and the same hints, and shares the same choice.

| Format | What you get |
| --- | --- |
| PNG | A picture at three times the figure's screen size, tagged 300 dpi. Good for slides, documents and most journals. |
| SVG | A vector drawing: text and lines stay sharp at any size and can be edited in a drawing program. The crops inside are pictures. |
| TIFF | The same pixels as the PNG, lossless (LZW), RGB on white, 300 dpi. For journals that ask for TIFF. |
| PDF | A vector page: text stays text, lines and shapes stay sharp, and the crops inside are pictures at their own resolution. The page is the figure's own size. Saving several Gallery figures as one PDF puts one figure on each page. |

Each saved PNG, SVG or TIFF carries a copy of its passport facts inside the file, so the file can be checked later even away from the library. With a signing key and `Sign everything I export` on, PNG and SVG files carry a signature too, and a TIFF or PDF gets a `.signature.json` file beside it (see [Signing](publishing.md#signing)).

## Save a figure into another folder

1. Open `Finish ▾` and choose `Save as` (it saves in the format chosen in the `File format` row at the bottom of the list).
2. Pick the folder and the name.

The file goes where you chose; its passport is still written into the library's `passports` folder.

## Copy a figure into another program

1. Open `Finish ▾` and choose `Copy`. With SVG chosen it copies a vector drawing; with PNG, TIFF or PDF chosen it copies a picture.
2. Paste it into PowerPoint, Word, Slack or a drawing program.

A copy also writes the figure's passport into the library.

`Background` in `Settings > Export` chooses what is behind a copied figure and a saved PNG file: `Transparent` (the default; cells without their own fill and the space around the figure show what is behind them, so a copy pasted on a dark slide stays clean) or `White`. A cell's own fill, text, crops and lines are the same either way. TIFF is always white, SVG has no background, and the figure page in the editor stays white. Other things you can copy:

- `Copy legend text` puts a figure legend and a methods paragraph on the clipboard, written from what BlotStudio knows about the figure (sources, display settings, scaling).
- On an image, right-click a crop and choose `Copy as image` (Ctrl+Shift+C) for a picture of that crop alone.
- In Quantify, `Copy as image` under the bar graph copies the chart.

## Get the full passport with the source files

`Finish ▾` > `Get Figure Passport` asks for a folder and writes a complete passport there: the passport files and a copy of every source image the figure uses. Use it when someone needs the originals behind a figure. See [Figure Passport and review packages](passport-and-review-packages.md).

## Export for a journal or a data repository

- `Export Open Blot package` opens the window `Export for a data repository` and writes one `.openblot.zip` with the figure, the original scans, the raw pixel values, the steps behind each panel, the measurements and a list of every file's SHA-256. It can be signed.
- `Export interactive figure (HTML)` writes one web page that anyone opens in a browser to see the figure and rebuild each panel from the raw data.

Both are explained in [Publishing a figure others can check](publishing.md).

## Save or copy several figures at once

The `Gallery` tab shows every figure of the library as it will be saved.

1. Press `Select` and tick the figures you want.
2. Use the controls that appear at the right end of the strip at the top (the search, `Sort` and `Group` stay at the left, and the size bar, the window views and `Done` stay in the middle, where they do not move): the `Copy` menu (`Copy`, and `Copy as one image` for several figures or `Copy as SVG` for one), the `Save` menu (`As PNG files`, `As SVG files`, `As TIFF files` or `As one PDF file`), `Create review package` or `Share`. The star, `Move to Recycle Bin` and `Clear` buttons sit beside them.
3. Press `Done` to leave select mode.

Right-click a single figure in the `Gallery` for the same format row, then `Copy` and `Save as`, then `Open`, `Compare`, `Go to figure` and `Copy as one image`, then `Star`, `Share` and `Move to Recycle Bin`.

![The Gallery with the sample figure](../images/finish-and-export-gallery.png)

## Prepare a figure before saving

- Hide the grid lines (the gridlines button, Ctrl+G) to see exactly what will be saved.
- Grid lines are never part of the saved picture; the borders you set are.
- The `Gallery` shows each figure rendered the way it is saved: a quick final check.

## Good to know

- **The original files are never changed.** A save writes new files only: the figure picture and its passport.
- **Where files go.** `Save to library` writes into the library's `Exports` folder. The passport always goes into the library's `passports` folder, one folder per figure, replaced at the figure's next save or copy.
- **What is in the menu inside a review package.** Only `Copy` and `Re-draw and compare`; nothing can be saved into a package.
- **Citation.** The `Cite` button in the top bar gives the sentence `Copy citation` copies and lists what is worth stating when you publish (antibodies, ladder).

## See also

- [Figures](figures.md)
- [Figure Passport and review packages](passport-and-review-packages.md)
- [Publishing a figure others can check](publishing.md)
- [Quantification](quantification.md)

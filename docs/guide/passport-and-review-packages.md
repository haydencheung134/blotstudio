# Figure Passport and review packages

A Figure Passport is the record of how a figure was made: which original files it uses, where each crop sits on its image, the display settings, the scaling and the legend text. A review package puts a paper's figures, with the images and records behind them, into one file that a reviewer can open and check without the rest of your library.

## What a Figure Passport holds

BlotStudio writes a passport every time you save or copy a figure. There is no switch to turn this off. For each panel of the figure it records:

- the original file, by name and by its SHA-256 fingerprint, so any change to the file can be detected;
- the crop's box and angle on that image, and a fingerprint of the crop's pixels;
- the display settings (black and white points, gamma, inversion) and the orientation;
- how much the crop was scaled in the figure;
- the MW values shown next to each crop, the antibody record, and whether the image has quantification regions;
- a legend and a methods paragraph written from these facts.

## Where passports are kept

- **In the library.** Each figure has one folder in the library's `passports` folder, named after the figure. It holds `passport.json` (the facts), `legend.txt`, a readable report (`passport.html` and `passport.pdf`) and, in `crops`, a picture of each source image with the crops marked. The folder is replaced the next time you save or copy that figure.
- **Inside the saved file.** A saved PNG, SVG or TIFF carries a copy of the passport facts inside the file itself.
- **With the source files.** `Finish ▾` > `Get Figure Passport` writes the full passport to a folder you choose, together with a copy of every original file the figure uses. Send that folder when someone asks for the raw data behind a figure.

## Check a saved figure

1. Open `Settings` (the gear in the top bar) and choose `Save`.
2. Press `Verify passport`.
3. Pick a saved figure (PNG, SVG or TIFF) or a `passport.json`.

BlotStudio reads the passport and checks every fact it can against the file itself and against this library: the saved file's fingerprint, each original file, each crop's pixels. Each row says `Matches`, `Differs`, `Missing` or `Not checkable here`, with a summary at the top. `Copy report` copies the result; `Check again` runs it again.

A signed file also shows its signature: `Signed, unchanged since signing`, **Changed after signing: <n> file(s)**, `Signature does not match` or `Not signed`. You can pick an Open Blot package (`.openblot.zip`) too. See [Check a package](publishing.md#check-a-package).

The check only reads. It never changes the figure, the file or the library.

## Let someone else check a figure

People without BlotStudio (an editor, a reviewer, a co-author) can check passports in their web browser.

1. Open `Settings > Save` and press `Save offline verifier`.
2. Choose where to save it. BlotStudio says `Saved:` and the place.
3. Send the file `BlotStudio passport verifier.html` with the figures.

The page works offline in any current browser. It checks passports and review packages, and loads nothing from the internet.

## Create a review package

A review package is one `.blotreview` file holding the chosen figures, every image they use (with their crops, marks, regions and display settings), their passports, and plain PNG and SVG copies of each figure for readers without BlotStudio.

1. Open a figure in `My Figures`, open `Finish ▾` and choose `Create review package`. To pack several figures, select them in the `Gallery` (`Select`, then tick) and press `Create review package`, or right-click a `Gallery` album and choose `Create review package`.
2. Choose a name and a folder for the package.
3. When it is done, the window `Review package created` shows the package's unique identifier (SHA-256). `Copy hash` copies it. The same identifier is saved beside the package as a `.sha256.txt` file.

Creating a package locks its figures, so they stay as you sent them. Unlock a figure if you need to change it later; the package already sent does not change.

Two settings in `Settings > Save` decide what goes in:

- `Include names, comments and file paths (open review)`: off by default. Off, the package leaves out the folders of each file name, the scanner user name, scan comments and raw instrument metadata, so it suits a blinded review.
- `Review packages: include every channel of a used image set`: on, every channel of each image set a figure uses goes in; off, only the channels the figures need.

Your library is never changed by making a package, apart from the lock on its figures.

## Open a review package

1. Press the library button in the top bar (or start BlotStudio) to reach `BlotStudio — Open a library`.
2. Press `Open review package` and choose the `.blotreview` file.

BlotStudio first checks every file in the package against the package's own list of files. If anything was changed or is missing, a bar says so and lists the files; you can still look, but nothing in it should be trusted.

The package opens like a library, marked `View only` in the top bar. You can open images and sets, look at crops, MW marks and quantification, browse `My Figures` and the `Gallery`. The library button shows the package's details under `Open now: review package`, with its unique identifier (`Copy`) and `Close package`, which returns to your own library.

## What a reviewer can and cannot do

- **Explore.** A reviewer may change the display (Min, Max, gamma, Invert, tints) and move or redraw quantification regions to check the measurement. The label changes to `View only · Exploring`. Nothing is saved, and `Restore author's settings` puts everything back.
- **Re-draw.** `Re-draw and compare` (in the top bar and in `Finish ▾`) draws every figure again from the package's own images and compares it with the PNG in the package. Pixels that differ are shown in magenta. `Save report` saves the result.
- **Copy.** `Finish ▾` > `Copy` copies a figure.
- **Refused.** Importing, editing crops, marks, figures or names, `Replace image`, `Paste all edits`, the Recycle Bin, undo and redo, and the tutorial. These controls are hidden or disabled, with the tooltip `View only`. Nothing can be saved into a package: the package file is never written.

A package made by a newer BlotStudio is refused until the reviewer updates. One made by an older BlotStudio is upgraded in a working copy only; the package file stays as it was.

## Good to know

- **A passport is a record, not a lock.** It lets anyone see whether a figure still matches its sources. The protection of a package comes from sending it: once the journal holds your copy and its identifier, later changes can be seen.
- **Originals are never changed** by any of this.
- **Not in a package:** the rest of your library, the undo history, and the private scan fields unless you chose open review.

## See also

- [Tutorial: Reviewing](../tutorial/reviewing.md)
- [Finish and export](finish-and-export.md)
- [Publishing a figure others can check](publishing.md)
- [Figures](figures.md#lock-a-figure)
- [Settings and shortcuts](settings-and-shortcuts.md)
- [Questions and answers](../faq.md)

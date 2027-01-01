# <img src="docs/images/logo.svg" alt="" width="36" height="36" align="absmiddle"> <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/wordmark-dark.svg"><img src="docs/images/wordmark.svg" alt="BlotStudio" height="28" align="absmiddle"></picture>

BlotStudio is an offline desktop app that takes raw gel, blot and microscopy scans to publication-ready figures: you import the instrument files, crop and label them, build a figure grid and export it at 300 dpi, all on your own computer.

[Download BlotStudio for Windows](https://github.com/haydencheung134/blotstudio/releases)

The newest download is 0.3.11. This page describes 0.3.14, which is coming soon.

[Code signing policy](docs/code-signing.md)

![BlotStudio: from raw blot to finished figure, every band traceable. Crop, label, measure and lay out Western blots in one desktop app](docs/images/promo/hero.png)

## See it work

![An animation of BlotStudio: a blot with its size ladder and crop, the measurements, a finished figure, the Finish menu and the Gallery](docs/images/screens/walkthrough.gif)

The screenshots show version 0.3.14. The blots in them are made-up example data.

## A quick look

The coloured pictures are drawings that show the idea. The plain pictures under them are screenshots.

![Prepare: crop a tilted blot, click the ladder and measure each band from the original pixels](docs/images/promo/prepare.png)

![Screenshot: a blot in Prepare with size marks on the ladder and a crop around the bands](docs/images/screens/prepare.png)

![Screenshot: Quantify with a region on each band, a results table and profile plots](docs/images/screens/quantify.png)

![Assemble: drop crops into a grid like a spreadsheet, and size labels and protein names come with them](docs/images/promo/assemble.png)

![Screenshot: a finished figure with treatment labels, size marks and three proteins](docs/images/screens/assemble.png)

![Traceable: every band in a figure leads back to its raw scan, which is never changed](docs/images/promo/traceable.png)

![Gallery: search proteins, tags, notes and figure text, then compare up to four figures](docs/images/promo/gallery.png)

![Screenshot: the Gallery showing five figures, with filters for tags and proteins](docs/images/screens/gallery.png)

![Share: send the figure with its Figure Passport to co-authors and reviewers, or export it for slides and papers](docs/images/promo/share.png)

![Screenshot: the Finish menu, with save, copy, review package, share and export choices](docs/images/screens/finish.png)

## What it does

- **Import instrument files.** Bring in scanner files and ordinary images, one at a time or as a whole folder. Files that hold several channels become one image set.
- **Crop and adjust without changing the original.** Draw crops with the band tools, adjust black and white points and gamma, tint channels. The original file is never altered, and every change can be undone.
- **Mark molecular weights and sizes.** Place marks from protein (kDa), DNA (bp, kb) or RNA (nt) ladders on the image and BlotStudio uses them to label your crops.
- **Quantify bands.** Draw regions on the signal and the background, read the values and plot them as a chart in a figure.
- **Build figure grids.** Place crops in a grid of cells, merge cells, add labels, brackets, arrows and text, and keep figures in folders and as templates.
- **Finish and export at 300 dpi.** Save a figure as PNG, SVG, TIFF or PDF, copy it as an image, or save it into the library.
- **Check your own work.** Every saved figure gets a Figure Passport that records its sources and settings, and a review package bundles a paper's figures into one file that a reviewer can open and check without the rest of your library.
- **Publish a figure others can check.** Sign your exports with a key of your own, pack a figure with its original scans, raw pixel values and steps into an Open Blot package for a journal or a data repository, and make an interactive page where anyone rebuilds each panel and recomputes each measurement in a browser. The format is open.
- **Let an AI assistant read your library.** If you choose, an AI assistant such as Claude Desktop can read names, notes and numbers (and, if you allow it, pictures). It cannot change your library. If you also allow it, it can suggest a change, such as a new name or note, and nothing changes until you accept it.

## Publishing a figure others can check

`Finish ▾` > `Export Open Blot package` writes one `.openblot.zip` that holds the figure, each panel, the original scans, the raw pixel values each panel was cut from, the steps that make it from them, the measurements and the SHA-256 of every file. `Export interactive figure (HTML)` writes one web page that rebuilds each panel and recomputes each measurement in any browser, offline.

In `Settings`, `Signing` makes a key of your own. A signature shows that a file is unchanged since you signed it; it does not say who you are, so you publish the key's fingerprint where people know it is yours.

- [Publishing a figure others can check](docs/guide/publishing.md): signing, the package, the interactive figure and checking.
- [The Open Blot format](docs/openblot/README.md) and its [specification](docs/openblot/SPEC.md), for journals and people who make tools. Draft, under GPL-3.0-only. Anyone may write software that reads or writes the format.

## Supported files

BlotStudio reads these files. Instrument files are recognised by their contents, not only by their extension.

| File | What it is | How BlotStudio treats it |
| --- | --- | --- |
| `.gel` | Typhoon / Molecular Dynamics scan | Read at its full bit depth |
| `.img` with `.inf` | Typhoon scan and its information file | The `.inf` must be beside the `.img`; `.set` series are read too |
| `.1sc` | Bio-Rad Quantity One scan | Read at its full bit depth |
| `.scn`, `.mscn` | Bio-Rad Image Lab scan (`.mscn` can hold several channels) | One image, or one image set with a channel per image |
| `.zip` | LI-COR / Odyssey CLx scan archive | The `_700` and `_800` channels become one image set |
| `.tif`, `.tiff` | TIFF images (8-bit, 16-bit and floating point) | A folder of same-size channel TIFFs becomes one image set; Thermo iBright 16-bit TIFFs are grouped into one scan |
| `.png`, `.jpg`, `.jpeg` | Ordinary pictures | Imported as they are |
| `.svg` | Vector picture | Turned into a picture when imported |

Not supported: iBright `.g2i` files (BlotStudio says so and refuses them) and other instruments' formats that are not listed. If you have a file type you need, open a feature request (see [CONTRIBUTING.md](CONTRIBUTING.md)).

## Install

BlotStudio is built and tested on Windows 10 and 11.

1. Open this repository's **Releases** page and download the newest `BlotStudio Setup <version>.exe`.
2. Run it and follow the installer. You can choose the install folder.
3. **Windows may stop the installer with a blue "Windows protected your PC" window.** The installer is not signed yet, so SmartScreen does not know it. Press `More info`, then `Run anyway`.
4. Start BlotStudio and choose `Create new library`. The library is an ordinary folder you pick; it holds your database, copies of your originals and your saved figures. See [docs/install.md](docs/install.md) for the details, for moving a library and for keeping one in OneDrive.

macOS and Linux: not tested yet.

## Getting started

BlotStudio has a tutorial that walks you through a sample library, step by step. Press `Start the tutorial` on the welcome page, or the `?` button in the top bar, at any time. A written version with a picture for each view, which also covers the rest of the app step by step, is the [Tutorial](docs/tutorial/index.md) (one page for each tour and lesson). You can also read the help pages as a website at <https://haydencheung134.github.io/blotstudio/>. Short answers to common questions are in [docs/faq.md](docs/faq.md), and the other help pages are listed in [docs/README.md](docs/README.md).

## Privacy

BlotStudio keeps everything on your computer. From version 0.3.14, BlotStudio makes no network connections of its own: there is no update check, no telemetry and no crash reporting, and the app's pages are not allowed to load anything from the internet. A network log of the app at start showed no connections. Spelling underlines are off, so no dictionary is downloaded, and BlotStudio does not look for a proxy at start. (Version 0.3.11 and older can download a spelling dictionary and look for a proxy at start. They have no telemetry and need no account.) Only two things reach outside the app:

- If a link inside the app opens a web page, your normal browser opens it (the browser, not BlotStudio, then connects).
- AI assistant access is off until you turn it on in `Settings`, under `AI assistants`. It is a small read-only helper program that your AI app starts on your computer and talks to through standard input and output. It opens no network port. What is sent on to the AI app is whatever the assistant asks for and you have allowed, and that is then between you and that AI app.

## What it does not do

- It does not find lanes or bands by itself. You draw the crops and regions.
- It does not screen images for duplication or manipulation.
- It does not prove that an image is authentic. It records what was done to a file after it was imported.
- It does not make or change images with AI.
- Several people cannot edit one library at the same time.
- It does not read iBright `.g2i` files.

## Citing BlotStudio

If you publish a figure made with BlotStudio, write this sentence in the methods or in the figure caption, with the version you used:

`Created in BlotStudio <version>.`

The `Cite` button in the top bar shows it, and `Copy citation` copies it with your version number.

## Build from source

See [CONTRIBUTING.md](CONTRIBUTING.md) for what you need, how to build and run the app, and how to run the tests.

## Status

This text describes version 0.3.14. Download the newest release from the [releases page](https://github.com/haydencheung134/blotstudio/releases). BlotStudio is early software. It is tested on Windows only. The library format may still change; when a newer BlotStudio opens an older library it upgrades it automatically, and saves a backup copy of the database next to it first when the upgrade changes it. Keep your own backups of your originals and your library folder as well. See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## Licence

BlotStudio is released under the GNU General Public License, version 3 (GPL-3.0). The full text is in [LICENSE](LICENSE).

Copyright (C) 2026 Hayden Cheung

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, version 3.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public License for more details.

You should have received a copy of the GNU General Public License along with this program. If not, see <https://www.gnu.org/licenses/>.

## Acknowledgements

BlotStudio is built on open-source software. The packages it ships, and their licences, are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

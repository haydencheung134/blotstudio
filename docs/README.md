# <img src="images/logo.svg" alt="" width="36" height="36" align="absmiddle"> <img src="images/wordmark.svg" alt="BlotStudio" height="28" align="absmiddle"> help

These pages explain BlotStudio for a scientist who wants to get from raw scans to a finished figure. They describe BlotStudio 0.3.14. Names of buttons, tabs and menu entries are written exactly as they appear on screen, in `code style`.

Read them in this order, or jump to the one you need.

| Page | What it is for |
| --- | --- |
| [Install and first start](install.md) | Installing BlotStudio, the Windows SmartScreen warning, where your library lives, moving it, keeping it in OneDrive, upgrading and uninstalling. |
| [Code signing policy](code-signing.md) | How the installer is built and signed, who approves it, and what BlotStudio sends over the network. |
| [Tutorial](tutorial/index.md) | A written copy of the in-app tours, then step-by-step lessons for the rest of the app, AI assistants included, one page each with pictures. Best first read. |
| [Home and the welcome page](guide/welcome.md) | The Home button, the welcome page inside Prepare, pages 1 and 2, and the one setting for it. |
| [Library and import](guide/library-and-import.md) | Opening and creating libraries, importing instrument files, image sets, folders and the Recycle Bin. |
| [Crops and display](guide/crops-and-display.md) | Drawing crops, naming them, adjusting black and white points and gamma, channels and tints. |
| [Molecular weight markers](guide/mw-markers.md) | Placing MW marks and ladders and how they label your crops. |
| [Quantification](guide/quantification.md) | Regions on signal and background, reading values and plotting them. |
| [Figures](guide/figures.md) | The figure grid: placing crops, cells, labels, borders, shapes and charts. |
| [Finish and export](guide/finish-and-export.md) | `Finish ▾`: saving to the library, copying, exporting PNG, SVG and TIFF. |
| [Figure Passport and review packages](guide/passport-and-review-packages.md) | Recording how a figure was made, checking a saved figure, and sending a paper's figures to a reviewer. |
| [Publishing a figure others can check](guide/publishing.md) | Signing your exports, the Open Blot package for a data repository or a journal, the interactive figure, and checking a package. The open format itself is described in [The Open Blot format](openblot/README.md). |
| [Sharing an editable copy](guide/sharing.md) | Sending a figure or images to someone who works on them in their own library, adding a share you received, and what its messages mean. |
| [AI assistants](guide/ai-assistants.md) | Letting an AI assistant read your library, what it can see, and how to connect one. |
| [AI assistant tools](guide/ai-tools.md) | The list of what an assistant can ask for, tool by tool, and what each one returns. |
| [Settings and shortcuts](guide/settings-and-shortcuts.md) | Every page of `Settings` and the keyboard shortcuts. |
| [Colours](design/colours.md) | The one colour scheme the whole app uses. |
| [Questions and answers](faq.md) | About 70 short answers in ten topics: privacy, install and libraries, OneDrive and two computers, import and files, display, quantification and MW marks, figures and export, sharing and review, AI assistants, settings, troubleshooting. |

Other files in the repository: the [README](../README.md) gives the overview, the [CHANGELOG](../CHANGELOG.md) lists what changed in each version, and [CONTRIBUTING](../CONTRIBUTING.md) is for people who want to build BlotStudio from source.

## A quick look

The pictures below come from BlotStudio's own sample library.

**The welcome page** (in `Prepare`, when no image is selected) shows the path from image to checked figure, with the tabs `Prepare`, `Assemble` and `Gallery`.

![The welcome page inside Prepare: the image library on the left, a greeting and the three step cards in the middle](images/start-page.png)

**The image library** lists your images, folders and image sets. A folder or set opens with its triangle.

![The image library with a folder and an image set opened](images/image-library.png)

**Crop editing** happens on the image: the crop is the blue rectangle, and `Adjustments` on the right changes how the image is shown, never the file.

![A blot with a crop drawn around its band row, and the Adjustments panel on the right](images/crop-editing.png)

**The finish menu** (`Finish ▾`) saves, copies and checks a figure.

![The Finish menu open, listing Save to library, Copy, Save as, Create review package, Share, Get Figure Passport and Copy legend text](images/finish-menu.png)

**Settings** has one page for each group of choices, listed on the left.

![The Settings window on its Appearance page](images/settings.png)

## Words used in BlotStudio

The help pages use one word for each thing, the same word the app uses.

| Word | What it means |
| --- | --- |
| Library | The folder that holds your work: the database (`project.sqlite`), copies of your originals (`assets`), saved figures (`Exports`) and their passports (`passports`). |
| Original | The file you imported from your scanner or disk. BlotStudio only reads it and never changes it. |
| Import strip | The top of the `Prepare` tab: the files in a folder on your computer, ready to import. |
| Image library | The list under the Import strip of what is in the library: images, image sets and folders. |
| Image | One imported scan or picture (a single image). |
| Image set | Several channels, or several scans of one blot, kept together. It opens as one combined view. |
| Channel | One part of an image set, for example the 700 or the 800 channel of an infrared scan. |
| Folder | A folder of the image library or of the `Figure library`, for keeping things in order. |
| Crop | A named region of an image, usually one band row: what you place in a figure. It has an entry name and a protein name. |
| Entry name | The name that tells crops apart, such as an experiment, a sample or a date. |
| Display settings | Min, Max, gamma, Invert and tint: how an image looks on screen and in figures. They never change the original or a measurement. |
| MW mark | A size mark on a blot or gel, in kDa (protein), bp or kb (DNA) or nt (RNA), placed by hand or from a ladder. |
| Region | A box drawn in Quantify: a Signal region on a band or the one Background region. |
| Figure | A grid of cells in `Assemble` that holds crops, labels, shapes and charts. |
| Cell | One box of a figure's grid. Cells can be merged. |
| Crop pane | The `Crops` and `Shapes` lists next to the figure grid in `Assemble`. A crop there is shown as a crop card. |
| Template | A figure layout kept for new figures. |
| Gallery | The tab that shows every figure as it will be saved. |
| `Finish ▾` | The button above a figure that saves, copies or packs it. |
| Figure Passport | The record of how a figure was made, written each time you save or copy it. |
| Signature | A mark made with your signing key that shows a file is unchanged since you signed it. It does not say who you are. |
| Open Blot package | One `.openblot.zip` file with a figure, its original scans, the raw pixel values and the steps behind each panel, for a journal or a data repository. |
| Review package | One `.blotreview` file with chosen figures, their images and passports, for a reviewer to open view only. |
| Lock | A locked crop or figure cannot be changed until it is unlocked; a locked figure also freezes what it uses. |
| Recycle Bin | Where deleted images and figures wait until you restore them. |
| Top bar | The bar along the top of the window: `Home` and the tabs on the left; on the right My library, the save status, `Undo` and `Redo`, `Search`, `Clipboard`, `Recycle Bin`, `Settings`, `Cite` and the `?` (tutorial) button. |
| Tour | One guided walk of the tutorial, in a sample library of made-up blots. See the [Tutorial](tutorial/index.md). |

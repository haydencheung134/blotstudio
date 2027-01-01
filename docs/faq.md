# Questions and answers

Short answers to the questions new users ask most, grouped by topic. Each answer links to the page with the details; the [Tutorial](tutorial.md) shows the same things step by step.

- [About BlotStudio](#about-blotstudio) (6)
- [Install and library](#install-and-library) (9)
- [Images and files](#images-and-files) (9)
- [Crops and display](#crops-and-display) (4)
- [Quantification and MW markers](#quantification-and-mw-markers) (10)
- [Figures and export](#figures-and-export) (16)
- [Sharing and review](#sharing-and-review) (4)
- [AI assistants](#ai-assistants) (3)
- [Settings and help](#settings-and-help) (4)
- [Troubleshooting](#troubleshooting) (3)

## About BlotStudio

### What is BlotStudio for?

It takes raw gel, blot and microscopy scans to publication-ready figures on your own computer. You import the instrument files, crop and adjust them without changing the originals, mark molecular weights, quantify bands, build a figure grid and export it. Every saved figure records where its crops came from, so you or a reviewer can check it later. See the [README](../README.md#what-it-does).

### Does BlotStudio send my data anywhere?

No. From version 0.3.14, BlotStudio makes no network connections of its own: no update check, no telemetry, no crash reports, and no spelling dictionary download (it draws no spelling underlines). Version 0.3.11 and older also have no telemetry and need no account, but they can download a spelling dictionary and look for a network proxy at start. A link you press still opens your web browser. Your images, library and figures stay on your computer, or in a synced folder you chose yourself. The one exception is AI assistant access, which is off until you turn it on. It then answers only the AI app on your computer that you connected. See [Privacy](../README.md#privacy).

### Does it run on a Mac or on Linux?

Not yet. BlotStudio is built and tested on Windows 10 and 11 only. See [Install](install.md).

### Is BlotStudio free? Can I use the code?

Yes. BlotStudio is free and is released under the GNU General Public License, version 3 (GPL-3.0): you may use, study, change and share it, and a changed version you share must be under GPL-3.0 too. See [Licence](../README.md#licence).

### How do I update to a newer version?

Download the newer `BlotStudio Setup <version>.exe` and install it over the old one. Your libraries and settings stay. The first time the new version opens an older library, it upgrades the library and, when the change cannot be undone, saves a backup copy of the database first. See [Upgrading](install.md#upgrading).

### How do I build it from source or run the tests?

You need Windows 10 or 11 and Node.js 24 with npm. The steps are in [CONTRIBUTING.md](../CONTRIBUTING.md#build-and-run).

## Install and library

### Why does Windows warn about the installer?

The installer is not signed with a code-signing certificate yet, so Windows SmartScreen does not recognise it and shows `Windows protected your PC`. This is expected for an unsigned program. Press `More info`, then `Run anyway`. Download the installer only from the repository's Releases page. See [Install](install.md#install).

### Where is my library stored?

A library is an ordinary folder that you choose when you press `Create new library`. It holds `project.sqlite` (the database), `assets` (copies of your originals and pictures made from them), `Exports` (figures saved to the library) and `passports`. The app's own settings live separately, in `%APPDATA%\BlotStudio`. See [First start and your library](install.md#first-start-and-your-library).

### Can I keep my library in OneDrive?

Yes, with one rule: use the library on one computer at a time. Close BlotStudio on the first computer and let OneDrive finish syncing before you open the library on the second. See [Keeping a library in OneDrive](install.md#keeping-a-library-in-onedrive).

### What if the library is still open on my other computer?

BlotStudio tells you. When you open a library that another computer still has open, the dialog `This library is open on another computer` names that computer. Press `Cancel` (the usual choice), close BlotStudio there and try again, or press `Open anyway`. While both computers have it open, a banner says `Also open on <COMPUTER>`. If the other computer saved more recently and OneDrive has not brought that save yet, BlotStudio shows `Waiting for OneDrive to bring the newest version…` and goes on by itself when the file arrives. See [Open on two computers](install.md#open-on-two-computers).

### What does `Library idle: released` mean?

After a few minutes without use (5 by default), when the window has been minimised for a minute, or when the computer sleeps, BlotStudio lets go of the library so that another computer can open it safely. Nothing is lost. Click the pill, or click or press a key anywhere, to carry on; if the library was changed elsewhere in the meantime, BlotStudio loads it again. Set the time, or turn this off, with `Release when idle` in `Settings > Storage`. See [Open on two computers](install.md#open-on-two-computers).

### What does "This library has two versions" mean?

It means your sync app (OneDrive, Google Drive, Dropbox or iCloud) kept a second copy of the library's database next to the first, usually because the library was changed on two computers before syncing finished. BlotStudio uses only one copy and has deleted nothing. The dialog shows what each copy holds so you can choose `Open with project.sqlite` or `Use … instead`. BlotStudio cannot merge the two; work done only in the other copy has to be redone. See [Keeping a library in OneDrive](install.md#keeping-a-library-in-onedrive).

### Why was my library upgraded, or refused, when I opened it?

A newer BlotStudio upgrades an older library when it opens it, and shows `Library updated`. If the upgrade cannot be undone, it first saves a backup beside the database, named for example `project.sqlite.pre-v31.bak`. A library made by a newer BlotStudio is refused: install the newer version. A library can also be refused when the folder is gone, holds no `project.sqlite`, or is in use by another program; the message says which. See [Library and import](guide/library-and-import.md#good-to-know).

### How do I move a library to another computer?

Close BlotStudio, then copy or move the whole library folder, with everything in it. On the other computer, press `Open existing library` and choose the folder. Never move `project.sqlite` on its own. See [Moving a library](install.md#moving-a-library).

### How do I uninstall BlotStudio, and what stays behind?

Use `Apps` in Windows `Settings` (or `Add or remove programs`) and remove BlotStudio. That removes the program only: your libraries stay where they are, and so do the app's settings in `%APPDATA%\BlotStudio`. Delete those yourself if you want them gone. See [Uninstall](install.md#uninstall).

## Images and files

### Does BlotStudio change my original files?

No. When you import a file, BlotStudio copies it into the library and works on the copy; the file on your disk is only read. Crops, display settings, orientation, marks and regions are records in the library, and the copy in the library is never rewritten either. See [Crops and display](guide/crops-and-display.md#good-to-know).

### Which instrument files can I open?

Typhoon `.gel` and `.img` with `.inf`, Bio-Rad `.1sc`, `.scn` and `.mscn`, LI-COR / Odyssey `.zip` archives, TIFF (8-bit, 16-bit and floating point, including Thermo iBright TIFF exports), PNG, JPEG and SVG. Files are recognised by what is inside them. iBright `.g2i` files are refused. See [Which files can be imported](guide/library-and-import.md#which-files-can-be-imported).

### Can new scans be imported by themselves?

Yes. In `Settings > Import`, under `Watch a folder`, turn on `Import new files automatically`, press `Choose folder` (a folder outside the library, for example where your imager saves), and choose where they go with `Into`. New TIFF, PNG, JPEG, GIF and SVG files saved there are imported once each file is complete, and a card says `Imported <n> new files`; press `Go to new import` to open the newest, or `Done`. Files already in the folder when you choose it are left alone, subfolders are not watched, and instrument files such as `.gel` or `.scn` are counted on the card as needing `Import`. The setting is kept for each library.

### How do I put two channels of one blot together?

Import them together from an instrument file that holds both, or drag one image onto the other in the `Image library` to make an image set. The set opens as one combined view, and each channel keeps its own display settings and tint. See [Work with channels](guide/crops-and-display.md#work-with-channels).

### I deleted an image by mistake. Can I get it back?

Yes. Press the `Recycle Bin` button in the top bar (the bin icon) and press `Restore` next to the item. Ctrl+Z also undoes the last change. See [Delete and restore](guide/library-and-import.md#delete-and-restore).

### How do I find an image, crop or figure?

Press the magnifier in the top bar (`Search library`), or Ctrl+Shift+F from any tab, and type a few words. Every name, tag, note, crop and figure text is searched, and each word must match. `Images & sets`, `Folders`, `Figures`, `Crops` and `Figure text` narrow the results. See [Find something](guide/library-and-import.md#find-something).

### I rescanned a blot. Can I swap in the new file and keep my crops?

Yes. Open the image and, in `Transfer edits` on the right, press `Replace image` and pick the new file. It takes the old image's place with its crops and settings, and the old image moves to the Recycle Bin. When the sizes differ, `Keep pixel positions` or `Scale positions to fit` decides where the crops land. See [Replace an image](guide/library-and-import.md#replace-an-image).

### Why did my crop not appear on one channel of a set?

A set can hold scans of different pixel sizes, and BlotStudio never copies a crop or a mark between different sizes. The Channels panel says `Mixed sizes: things are not copied between different sizes`, and a message names the channel that was skipped. See [Image sets of different sizes](guide/crops-and-display.md#image-sets-of-different-sizes).

### Why does my duplicated image say **Copy of "<name>"**?

An image made with `Duplicate image`, or with `Import as a copy` when a file is already in the library, is a second image of the same file, and its details say which image it came from. The name is the original's current name, so it follows a rename. If the original is in the Recycle Bin the line says `Copy of a deleted image`. The copy and the original share one stored file, and a figure passport names the same SHA-256 for both. See [Duplicate an image](guide/library-and-import.md#duplicate-an-image).

## Crops and display

### Does changing the display range change my measurements?

No. Quantification is measured on the stored pixel values. Min, Max, gamma, `Invert` and tints only change what you see and what goes into figures. Whether bands are light or dark for measuring is set separately under `Bands are:`. See [Quantification](guide/quantification.md#tell-blotstudio-which-way-the-bands-go).

### How do I give several images the same display settings?

In `Transfer edits` on the right, press `Copy all edits` on the image that looks right, open the next image and press `Paste all edits`. A window lets you choose what to paste: the display, orientation, channel appearance, image tags, image resolution and the background region. See [Copy edits to another image](guide/crops-and-display.md#copy-edits-to-another-image).

### Can I record which antibody I used?

Yes. Each crop has an `Antibody` section with `Antibody`, `Product code`, `Supplier` and `Dilution`. As you type, BlotStudio suggests antibodies used before in this library, then entries from your own list in `Settings > Antibodies` (added with `Import list (CSV)`). The record goes into the Figure Passport of every figure that uses the crop. See [Record the antibody](guide/crops-and-display.md#record-the-antibody).

### What if my scan is clipped at the detector?

A band that is brighter than the scanner can record is stored flat at the top value, and its measured value is too low. BlotStudio counts these pixels in the full-resolution data and shows a magenta dot on the `Clipping` button, a line in the `Adjustments` panel and a legend chip with the overlay on. In Quantify a region that holds clipped pixels shows a warning mark, and `Copy table` has a `Detector-clipped px` column. Treat such a value as a lower bound and scan again with less exposure when you can. See [Pixels clipped at the detector](guide/crops-and-display.md#pixels-clipped-at-the-detector).

## Quantification and MW markers

### Why are my band values negative?

The bands are dark on a light background (a stain, film or absorbance), but BlotStudio is measuring them as light bands. Under `Bands are:` in the `Quantify` panel, choose `Dark`: the bands become peaks and the values positive. Choose `Bright` for fluorescence or chemiluminescence. This is separate from the display's `Invert`, which never changes a value. See [Tell BlotStudio which way the bands go](guide/quantification.md#tell-blotstudio-which-way-the-bands-go).

### How do I normalise to a loading control such as actin or GAPDH?

The control has to be a channel of the same image set. Open the set, click the control channel, turn on `Quantify` and press `Use as control`. Every other channel is then divided by the control's `Background Subtracted Value`, lane by lane, and the `Normalised` column fills in. The control channel needs its own Background region. See [Normalise to a loading control](guide/quantification.md#normalise-to-a-loading-control).

### How do I get the numbers into Excel?

Press `Copy table`: the whole `Quantification results` table, with its headings, pastes into Excel or another spreadsheet as cells. To copy only some rows, select them and press Ctrl+C. See [Read the numbers](guide/quantification.md#read-the-numbers).

### Can BlotStudio compare treated and control lanes with a test?

Yes. Give the lanes a group name (select their rows in the `Quantification results` table, right-click and choose `Set group…`), and the `Statistics` section under the table gives each group's mean, SD and SEM and tests the groups: Welch's t-test for two groups, one-way ANOVA with Tukey's HSD for three or more. The chart can show the groups with their replicates as dots and brackets with stars. See [Compare groups of replicates](guide/quantification.md#compare-groups-of-replicates).

### Can I pool the same experiment from several blots?

Yes. In `Statistics`, press `Add another blot…` and pick another quantified image that uses the same group names. Each group's `n` grows, and with a `Control group` chosen every value is first divided by the control mean on its own blot, so blots with different exposures pool fairly.

### Where did the other ladders go?

The ladder list shows the ladders you have ticked, and the one in use. Ten are ticked at first. Press `Choose ladders in Settings` at the end of the list, or open `Settings > Ladders`, and tick the ones you want. See [Choose which ladders are listed](guide/mw-markers.md#choose-which-ladders-are-listed).

### How do I show kb instead of bp?

Click the number on one of the marks, press the unit button inside the label and choose `kb`. Every mark of the image changes and the sizes stay the same; Ctrl+Z brings bp back. See [Units](guide/mw-markers.md#units).

### How do I print the unit in a figure?

New figures write it once beside the size labels. For an older figure, or to move it, right-click the crop or its size labels and choose `Size unit`. See [Size unit](guide/figures.md#size-unit).

### My ladder is not in the list. How do I mark it?

Check `Settings > Ladders` first: it may only need ticking. If BlotStudio does not have it, place the marks by hand. Hold the pointer on `MW marker`, choose `Manual`, click the band on the blot, type its size and press Enter. Repeat for each band you want labelled. BlotStudio has protein ladders from Bio-Rad, LI-COR, NEB and Thermo Fisher, DNA ladders from Bio-Rad, NEB and Thermo Fisher, and RNA ladders from Thermo Fisher. See [Place single marks by hand](guide/mw-markers.md#place-single-marks-by-hand).

### Can I use BlotStudio for DNA or RNA gels?

Yes, for size marks: there are DNA ladders (bp, kb) and RNA ladders (nt), and you can type a size by hand. The rest of the app still uses blot words, such as `MW marker` and `Molecular weight ladder`. An image holds one unit family only. See [Molecular weight markers](guide/mw-markers.md#units).

## Figures and export

### How do I export a figure at 300 dpi?

Open the figure, open `Finish ▾`, choose `Save to library` or `Save as`. The format row (`File format`) is at the bottom of the list: choose PNG or TIFF there first, or leave it as it is. PNG and TIFF are saved at 300 dpi; SVG is a vector drawing. See [Choose PNG, SVG or TIFF](guide/finish-and-export.md#choose-png-svg-or-tiff).

### Can I save a figure as a PDF?

Yes. Choose `PDF` in the same format row. The PDF is a vector page the size of the figure: text stays text, lines stay sharp, and the crops inside keep their own resolution. Saving several figures from the `Gallery` as one PDF puts one figure on each page. See [Choose PNG, SVG or TIFF](guide/finish-and-export.md#choose-png-svg-or-tiff).

### Why does my copied or PNG figure have a see-through background?

`Transparent` is the default, so a figure pasted on a dark slide has no white box around it. Cells with their own fill, the text, crops and lines look the same either way. To get white, set `Background` in `Settings > Export` to `White`. TIFF is always white. See [Copy a figure into another program](guide/finish-and-export.md#copy-a-figure-into-another-program).

### How do I put symbols, a sample key or different gaps in a figure?

Select a text cell and open the `Shapes` tab, then pick from its `Symbols` group for triangles, `*`, `**`, `#`, a dagger, circles and a star. Right-click a cell and choose `Sample key` for a `Code` and `Description` block under the lanes. In `Cell size`, `Drag to resize` changes a width or height by dragging a border, and with several rows or columns selected the spacing changes only between them (`Reset spacing` undoes that). See [Figures](guide/figures.md).

### Which way does a bracket on a border point?

Into the cell for a positive `Bracket` value, out of it for a negative one, on every side: a positive bracket on a right border reads `]`, on a left border `[`. In versions before 0.3.7 a positive value always pointed up the page, so a positive bracket on a top border made then now points down; change it to a negative value to point it up again. See [Add borders](guide/figures.md#add-borders).

### Why can I not move a crop or change an image's display?

The crop or image is used by a locked figure. The control's tooltip names the figure. Unlock the figure (`Unlock figure`), or drag the crop with `Make a copy` to work on a copy. A crop can also be locked on its own with `Lock region`. See [Lock a figure](guide/figures.md#lock-a-figure).

### Where did my saved figure and its passport go?

`Finish` saves the figure into the `Exports` folder of the library and its Figure Passport into the `passports` folder. The message that appears has `Show figure` (File Explorer with the file selected) and `Show passport` (the passport folder). `Library index.html` in the library folder lists them too, with an `Open in File Explorer` link next to each passport. See [Save a figure to the library](guide/finish-and-export.md#save-a-figure-to-the-library).

### What is a Figure Passport?

It is the record BlotStudio writes every time you save or copy a figure: which original files the figure uses (with their SHA-256 fingerprints), where each crop sits, the display settings, the scaling and a legend text. It is kept in the library's `passports` folder, and a copy of its facts is placed inside each saved PNG, SVG or TIFF. See [What a Figure Passport holds](guide/passport-and-review-packages.md#what-a-figure-passport-holds).

### How does someone check a Figure Passport?

In BlotStudio, open `Settings > Export`, press `Verify passport` and pick the saved figure or its `passport.json`; each fact is checked against the files and the library. Someone without BlotStudio can use the offline verifier page: press `Save offline verifier` on the same page and send them the file. It works in any browser, without the internet. See [Check a saved figure](guide/passport-and-review-packages.md#check-a-saved-figure).

### If I change a crop, do my figures change too?

Yes, every unlocked figure that uses it does. Figures use the crops themselves, not copies, so moving a crop or changing its image's display shows in each of those figures. Lock a figure to freeze it as it is. See [Figures](guide/figures.md#good-to-know).

### Can I reuse a figure's layout?

Yes. Right-click the figure in the `Figure library` and choose `New template from figure`. For the next figure, press `New figure ▾` and choose `From template`, or `Based on previous figure` for the layout of the figure you made last. See [Make a new figure](guide/figures.md#make-a-new-figure).

### What is an Open Blot package?

It is one `.openblot.zip` file that holds a figure and everything needed to check it: the figure, each panel, the original scans, the raw pixel values each panel was cut from, the steps that make each panel from them, the measurements and the SHA-256 of every file. It can be signed. Make one with `Finish ▾` > `Export Open Blot package`. The format is open, so other programs can read and write it. See [Publishing a figure others can check](guide/publishing.md) and the [format](openblot/README.md).

### Does a signature prove who I am?

No. A signature shows that the files are unchanged since signing and that they were signed with your key. It does not show who owns the key: the name and ORCID iD are what you typed. To tie the key to you, publish its fingerprint where people know it is yours, such as your lab page or ORCID profile, so a reader can compare it. See [Share the fingerprint](guide/publishing.md#share-the-fingerprint).

### Can a journal check my figure without BlotStudio?

Yes. The package is an ordinary zip file. Its `viewer.html` opens in any current browser, offline, and rebuilds each panel and recomputes each measurement. The offline verifier page (`Settings > Export`, `Save offline verifier`) checks the hashes and the signature. A journal that writes its own tool follows the open specification. See [Check a package](guide/publishing.md#check-a-package).

### What does **Rebuild** mean?

It is the tab of the interactive figure that makes a panel again from the raw pixel values and the recipe stored in the package, and compares the result with the published panel. The verdict `Rebuilt from the raw data: matches the published panel` means the panel really came from those values. The match is within a small tolerance, not bit for bit, because a web browser resamples with its own arithmetic. See [What a reader sees](guide/publishing.md#what-a-reader-sees).

### Can BlotStudio write the figure legend?

It writes a draft. `Finish ▾` > `Copy legend text` puts a figure legend and a methods paragraph on the clipboard, written from what BlotStudio knows about the figure: its sources, display settings and scaling. Check and complete it before you publish. See [Copy a figure into another program](guide/finish-and-export.md#copy-a-figure-into-another-program).

## Sharing and review

### How do I send figures to a reviewer without my whole library?

Make a review package: open `Finish ▾` and choose `Create review package`, or select several figures in the `Gallery` and press `Create review package`. The `.blotreview` file holds only those figures, the images they use and their passports, plus plain PNG and SVG copies. The reviewer opens it with `Open review package` and can look but not change anything. See [Create a review package](guide/passport-and-review-packages.md#create-a-review-package).

### What does the reviewer see in a review package?

The package opens like a library, marked `View only`. The reviewer can open images, see crops, marks and measurements, change the display or move regions to explore (nothing is saved), and use `Re-draw and compare` to draw each figure again from its sources. Names, comments and file paths are left out unless you turned on open review. See [What a reviewer can and cannot do](guide/passport-and-review-packages.md#what-a-reviewer-can-and-cannot-do).

### What is the difference between a share and a review package?

A review package (`.blotreview`) is for someone to look at and check: it opens view only and nothing can be changed. A share is an editable copy for a colleague: they add it to their own library and keep working on it. Right-click a figure, folder, image or Gallery selection and choose `Share`. BlotStudio makes a folder with a PDF of the figures, PNG copies, the original raw files, the passports and a `.blotshare` file. Names, comments and file paths are left out unless you tick `Include names, comments and file paths`. See [Sharing an editable copy](guide/sharing.md#make-a-share).

### How do I add a share someone sent me?

Double-click its `.blotshare` file, press `Open shared file` in the library window, or drag the folder onto the image library. Choose a folder with `Into` and press `Add to library`, or `Look inside` to see it first, view only. Everything arrives as ordinary, editable items marked `Shared from <library> on <date>` and tagged `shared`; `Undo` on the message afterwards takes the whole share out again. See [Add a share to your library](guide/sharing.md#add-a-share-to-your-library).

## AI assistants

### Can an AI assistant turn a picture of an old figure into a BlotStudio figure?

Yes, if you allow pictures and turn on `Suggest changes` in `Settings > AI assistants`. Import the picture, right-click it and choose `Convert to figure with AI…`, copy the request into your assistant, and accept the figure that appears in `Suggestions`. One step in `Undo` removes it again. Check every label: an assistant can misread text. See [Convert an old figure with AI](guide/ai-assistants.md#convert-an-old-figure-with-ai).

### Can an AI assistant change my data?

No. AI access is off until you turn it on, and even then it is read only: an assistant can never change images, display settings, crops, marks or measurements. Pictures are given only if you turn them on. File paths on your disk, the scanner user name and scan comments are never given out. If you also turn on `Suggest changes`, an assistant can propose a rename, a note, a tag or an entry or protein name; nothing changes until you accept it under `Suggestions (<n>)`. See [AI assistants](guide/ai-assistants.md#good-to-know) and [Suggested changes](guide/ai-assistants.md#suggested-changes).

### Which AI apps can I connect?

Claude Desktop, Codex and the ChatGPT desktop app, GitHub Copilot, Cursor and Gemini CLI, through `Settings > AI assistants`. Claude Code is connected with `Copy command` under Claude Desktop. ChatGPT on the web cannot use BlotStudio. See [Connect an AI app](guide/ai-assistants.md#connect-an-ai-app).

## Settings and help

### Is there a dark theme?

Yes. In `Settings > Appearance` choose `Dark Modern` or `Dark+`, or `System` to follow Windows. The theme changes the app only: figures, exports and image pixels never follow it. See [Appearance](guide/settings-and-shortcuts.md#appearance).

### Where is the list of keyboard shortcuts?

In `Settings > Keyboard shortcuts`, grouped by where each key works. The same list is written out in [All keyboard shortcuts](guide/settings-and-shortcuts.md#all-keyboard-shortcuts).

### Where can I learn the basics quickly?

Press the `?` button at the right end of the top bar, or `Start the tutorial` on the welcome page, and choose a tour. The tours use a sample library of made-up blots, and your own library opens again, unchanged, when you leave. Every tour is also written out, step by step, in the [Tutorial](tutorial.md).

### How do I make animations faster?

Open `Settings > Appearance` and set `Speed` to `Standard`. `Fades only` or `Off` takes most movement away. See [Settings and shortcuts](guide/settings-and-shortcuts.md#appearance).

## Troubleshooting

### BlotStudio says the library is in use. What do I do?

The message `Could not open that library: its database is in use or locked by another program` means another program has the library's database open. Close that program, or wait for a sync app to finish writing the folder, and open the library again. See [Library and import](guide/library-and-import.md#good-to-know).

### Images open slowly, or the library takes a lot of space.

BlotStudio keeps previews and decoded scans so that images open fast. `Settings > Storage` shows how much they take; set a `Size limit` or press `Clear` beside `Clear caches`. Originals, the database and backups are never touched by this. See [Storage](guide/settings-and-shortcuts.md#storage).

### How do I report a bug?

Open an issue on the repository with the bug-report form. Say what you did, what you expected and what happened, and give the BlotStudio version, which is shown at the bottom of the welcome page and in `Settings`. Do not attach unpublished data or library files; describe the image instead, or use the tutorial's sample library to show the problem. See [Reporting a bug](../CONTRIBUTING.md#reporting-a-bug).

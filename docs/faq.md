# Questions and answers

Short answers to the questions new users ask most. Each answer links to the page with the details.

## Install and library

### Why does Windows warn about the installer?

The installer is not signed with a code-signing certificate yet, so Windows SmartScreen does not recognise it and shows `Windows protected your PC`. This is expected for an unsigned program. Press `More info`, then `Run anyway`. Download the installer only from the repository's Releases page. See [Install](install.md#install).

### Where is my library stored?

A library is an ordinary folder that you choose when you press `Create new library`. It holds `project.sqlite` (the database), `assets` (copies of your originals and pictures made from them), `Exports` (figures saved to the library) and `passports`. The app's own settings live separately, in `%APPDATA%\BlotStudio`. See [First start and your library](install.md#first-start-and-your-library).

### Can I keep my library in OneDrive?

Yes, with one rule: use the library on one computer at a time. Close BlotStudio on the first computer and let OneDrive finish syncing before you open the library on the second. See [Keeping a library in OneDrive](install.md#keeping-a-library-in-onedrive).

### What does "This library has two versions" mean?

It means your sync app (OneDrive, Google Drive, Dropbox or iCloud) kept a second copy of the library's database next to the first, usually because the library was changed on two computers before syncing finished. BlotStudio uses only one copy and has deleted nothing. The dialog shows what each copy holds so you can choose `Open with project.sqlite` or `Use … instead`. BlotStudio cannot merge the two; work done only in the other copy has to be redone. See [Keeping a library in OneDrive](install.md#keeping-a-library-in-onedrive).

### Why was my library upgraded, or refused, when I opened it?

A newer BlotStudio upgrades an older library when it opens it, and shows `Library updated`. If the upgrade cannot be undone, it first saves a backup beside the database, named for example `project.sqlite.pre-v31.bak`. A library made by a newer BlotStudio is refused: install the newer version. A library can also be refused when the folder is gone, holds no `project.sqlite`, or is in use by another program; the message says which. See [Library and import](guide/library-and-import.md#good-to-know).

### How do I move a library to another computer?

Close BlotStudio, then copy or move the whole library folder, with everything in it. On the other computer, press `Open existing library` and choose the folder. Never move `project.sqlite` on its own. See [Moving a library](install.md#moving-a-library).

## Images and files

### Does BlotStudio change my original files?

No. When you import a file, BlotStudio copies it into the library and works on the copy; the file on your disk is only read. Crops, display settings, orientation, marks and regions are records in the library, and the copy in the library is never rewritten either. See [Crops and display](guide/crops-and-display.md#good-to-know).

### Which instrument files can I open?

Typhoon `.gel` and `.img` with `.inf`, Bio-Rad `.1sc`, `.scn` and `.mscn`, LI-COR / Odyssey `.zip` archives, TIFF (8-bit, 16-bit and floating point, including Thermo iBright TIFF exports), PNG, JPEG and SVG. Files are recognised by what is inside them. iBright `.g2i` files are refused. See [Which files can be imported](guide/library-and-import.md#which-files-can-be-imported).

### How do I put two channels of one blot together?

Import them together from an instrument file that holds both, or drag one image onto the other in the `Image library` to make an image set. The set opens as one combined view, and each channel keeps its own display settings and tint. See [Work with channels](guide/crops-and-display.md#work-with-channels).

### Does changing the display range change my measurements?

No. Quantification is measured on the stored pixel values. Min, Max, gamma, `Invert` and tints only change what you see and what goes into figures. Whether bands are light or dark for measuring is set separately under `Bands are:`. See [Quantification](guide/quantification.md#tell-blotstudio-which-way-the-bands-go).

### I deleted an image by mistake. Can I get it back?

Yes. Press `Recycle Bin` in the top bar and press `Restore` next to it. Ctrl+Z also undoes the last change. See [Delete and restore](guide/library-and-import.md#delete-and-restore).

## Figures and export

### How do I export a figure at 300 dpi?

Open the figure, open `Finish ▾`, choose PNG or TIFF in the format row at the top, then choose `Save to library` or `Save as`. PNG and TIFF are saved at 300 dpi; SVG is a vector drawing. See [Choose PNG, SVG or TIFF](guide/finish-and-export.md#choose-png-svg-or-tiff).

### Why can I not move a crop or change an image's display?

The crop or image is used by a locked figure. The control's tooltip names the figure. Unlock the figure (`Unlock figure`), or drag the crop with `Make a copy` to work on a copy. A crop can also be locked on its own with `Lock region`. See [Lock a figure](guide/figures.md#lock-a-figure).

### What is a Figure Passport?

It is the record BlotStudio writes every time you save or copy a figure: which original files the figure uses (with their SHA-256 fingerprints), where each crop sits, the display settings, the scaling and a legend text. It is kept in the library's `passports` folder, and a copy of its facts is placed inside each saved PNG, SVG or TIFF. See [What a Figure Passport holds](guide/passport-and-review-packages.md#what-a-figure-passport-holds).

### How does someone check a Figure Passport?

In BlotStudio, open `Settings > Save`, press `Verify passport` and pick the saved figure or its `passport.json`; each fact is checked against the files and the library. Someone without BlotStudio can use the offline verifier page: press `Save offline verifier` on the same page and send them the file. It works in any browser, without the internet. See [Check a saved figure](guide/passport-and-review-packages.md#check-a-saved-figure).

## Sharing and review

### How do I send figures to a reviewer without my whole library?

Make a review package: open `Finish ▾` and choose `Create review package`, or select several figures in the `Gallery` and press `Create review package`. The `.blotreview` file holds only those figures, the images they use and their passports, plus plain PNG and SVG copies. The reviewer opens it with `Open review package` and can look but not change anything. See [Create a review package](guide/passport-and-review-packages.md#create-a-review-package).

### What does the reviewer see in a review package?

The package opens like a library, marked `View only`. The reviewer can open images, see crops, marks and measurements, change the display or move regions to explore (nothing is saved), and use `Re-draw and compare` to draw each figure again from its sources. Names, comments and file paths are left out unless you turned on open review. See [What a reviewer can and cannot do](guide/passport-and-review-packages.md#what-a-reviewer-can-and-cannot-do).

## AI assistants

### Can an AI assistant change my data?

No. AI access is off until you turn it on, and even then it is read only: an assistant can never change images, display settings, crops, marks or measurements. Pictures are given only if you tick them. File paths on your disk, the scanner user name and scan comments are never given out. See [AI assistants](guide/ai-assistants.md#good-to-know).

### Which AI apps can I connect?

Claude Desktop, Codex and the ChatGPT desktop app, GitHub Copilot, Cursor and Gemini CLI, through `Settings > AI assistants`. Claude Code is connected with `Copy command` under Claude Desktop. ChatGPT on the web cannot use BlotStudio. See [Connect an AI app](guide/ai-assistants.md#connect-an-ai-app).

## Troubleshooting

### BlotStudio says the library is in use. What do I do?

The message `Could not open that library: its database is in use or locked by another program` means another program has the library's database open. Close that program, or wait for a sync app to finish writing the folder, and open the library again. See [Library and import](guide/library-and-import.md#good-to-know).

### Images open slowly, or the library takes a lot of space.

BlotStudio keeps previews and decoded scans so that images open fast. `Settings > Storage` shows how much they take; set a `Cache size limit (GB)` or press `Clear caches`. Originals, the database and backups are never touched by this. See [Storage](guide/settings-and-shortcuts.md#storage).

### How do I report a bug?

Open an issue on the repository with the bug-report form. Say what you did, what you expected and what happened, and give the BlotStudio version, which is shown on the start page under the workflow map. Do not attach unpublished data or library files; describe the image instead, or use the tutorial's sample library to show the problem. See [Reporting a bug](../CONTRIBUTING.md#reporting-a-bug).

### Where can I learn the basics quickly?

Press `Tutorial` in the top bar, or `Start the tutorial` on the start page. The tours use a sample library of made-up blots, and your own library opens again, unchanged, when you leave. Every tour is also written out, step by step, in the [Tutorial](tutorial.md).

# 2. Importing

[Tutorial contents](index.md) · Part 2: everything else

All importing starts on the `Prepare` tab. The Import strip at the top left shows the files on your computer; the `Image library` below it shows what is already in the library.

![The Image library below the Import strip.](../images/tutorial/image-library.png)

**Import from the Import strip**

1. Go to the folder that holds your scans with `Back`, `Forward` and `Up`, the `Places` list or the folder list itself.
2. Press `Pin folder` if you want the strip to open here next time (`Unpin folder` stops it).
3. Select one or more files. A file the library may already hold is marked `possible duplicate`.
4. Press `Import`. The new images appear in the `Image library`.

Other ways in: drag files from File Explorer onto the `Image library`, or press `Browse files with the system file dialog`. `Collapse Import` folds the strip away; `Import ▲` brings it back.

**Import a scan with several channels**

1. Import a LI-COR `.zip`, a Bio-Rad `.mscn` or another file with several channels. A preview lists each channel.
2. Untick any channel you do not want.
3. Press `Import`. The channels become one image set.

A channel already in the library says `Already in the library: nothing to import`; one in the Recycle Bin offers `Restore instead`.

**When some files are already in the library**

BlotStudio lists each copy with the image it matches. Press `Skip duplicates` to import only the new files, `Import all anyway`, or `Cancel`.

**Import new scans by themselves (watch a folder)**

1. Open `Settings > Import` and, under `Watch a folder`, turn on `Import new files automatically`.
2. Press `Choose folder` and pick a folder outside the library, for example the one your imager saves into.
3. Choose where new images go with `Into`.
4. Save a scan into that folder. When the file is complete it is imported, and a card says `Imported <n> new files`. Press `Go to new import` to open it, or `Done`.

Files already in the folder are left alone, subfolders are not watched, and instrument files such as `.gel` or `.scn` are listed on the card for you to import by hand.

**Open a file from Windows**

Double-click a Typhoon `.gel` or a Bio-Rad `.1sc`, `.scn` or `.mscn` file, or use `Open with` > BlotStudio for other images. BlotStudio asks whether to import it into the open library: press `Import` or `Cancel`.

See [Library and import](../guide/library-and-import.md#which-files-can-be-imported) for every file type.

---

[‹ Previous: 1. Libraries](libraries.md) · [Tutorial contents](index.md) · [Next: 3. Keeping the image library tidy ›](keeping-the-image-library-tidy.md)

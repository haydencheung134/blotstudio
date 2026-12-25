# Library and import

A library is the folder where BlotStudio keeps your images, crops, figures and their records. This page covers opening and creating libraries, bringing files in, and keeping the image list tidy.

The `Import and Label` tab is where you start. Its left side holds the Import strip (the files on your computer) above the `Image library` (what is already in the library).

![The image library with a folder and an image set opened](../images/image-library.png)

## Open or create a library

1. Press the library button in the top bar, next to `Settings`. Its tooltip shows the name of the library that is open. The window `BlotStudio — Open a library` opens.
2. Pick a library under `Recent libraries`, or press `Open existing library` and choose the library folder.
3. To start a new one, press `Create new library`, choose a `Parent folder` with `Browse`, type a `Library name` and press `Create library`.

Choosing a different library restarts the window on that library. The first start, and what is inside a library folder, are described in [Install and first start](../install.md#first-start-and-your-library).

## Import files from the Import strip

1. In the Import strip, go to the folder that holds your scans. Use `Back`, `Forward` and `Up`, the `Places` list, or the folder list itself.
2. Press `Pin folder` if you want the strip to open in this folder next time. Press it again (`Unpin folder`) to stop.
3. Select one or more files. A file the library may already hold is marked `possible duplicate`.
4. Press `Import`. The new images appear in the `Image library`.

You can also drag files from Windows Explorer onto the `Image library`, or press `Browse files with the system file dialog` to pick files the usual Windows way. `Collapse Import` folds the strip away when you need the room; `Import ▲` brings it back.

## Import a scan with several channels

Instrument files that hold more than one channel (for example a LI-COR `.zip` with its `_700` and `_800` channels, or a Bio-Rad `.mscn`) open a preview before anything is imported.

1. Import the file as above. The window lists each channel the scan holds and what BlotStudio will do with it.
2. Untick any channel you do not want.
3. Press `Import`. The channels become one image set.

A channel that is already in your library is shown as `Already in the library: nothing to import`. A channel that is in the Recycle Bin can be brought back with `Restore instead` rather than imported a second time.

## When a file is already in the library

If some of the files you import are copies of images the library already holds, BlotStudio lists them with the image each one matches. Press `Skip duplicates` to import only the new files, `Import all anyway` to import everything, or `Cancel`.

If you want the file twice on purpose (to try other crops or display settings on one, say), tick `Import as a copy` on its row before you press a button. That row becomes a new image instead of being skipped or replacing the old one. See [Duplicate an image](#duplicate-an-image).

## Open a file from Windows

After installing, you can double-click a Typhoon `.gel`, a Bio-Rad `.1sc`, `.scn` or `.mscn` file, or use `Open with` > BlotStudio for other image types. BlotStudio asks whether to import the file into the library that is open; press `Import` or `Cancel`.

## Which files can be imported

| File | What it is |
| --- | --- |
| `.gel` | Typhoon / Molecular Dynamics scan, read at its full bit depth |
| `.img` with `.inf` | Typhoon scan and its information file (the `.inf` must sit beside the `.img`); `.set` series are read too |
| `.1sc` | Bio-Rad Quantity One scan |
| `.scn`, `.mscn` | Bio-Rad Image Lab scan; `.mscn` can hold several channels |
| `.zip` | LI-COR / Odyssey CLx scan archive |
| `.tif`, `.tiff` | 8-bit, 16-bit and floating-point TIFF; a folder of same-size channel TIFFs becomes one image set |
| `.png`, `.jpg`, `.jpeg`, `.svg` | Ordinary pictures |

Instrument files are recognised by what is inside them, not only by the extension. Thermo iBright `.g2i` files are refused with a message. `Settings > Instrument file formats` has one switch, `Experimental instrument formats`: it reads some scanner files, such as a Typhoon `.gel`, with a newer reader that has not yet been checked against the instrument's own export, and marks the images it imports as an unconfirmed format. Off, those files import as before.

## Organise the image library

- **Folders.** Press `+ New folder` to add a folder inside the one that is selected. Drag images and folders onto a folder to move them. A folder dragged over an image shows a red outline: it cannot go there.
- **Keyboard.** Click a row, then use Up and Down to move (the image opens, as with a click; Shift extends the selection), Right and Left to open and close a folder or go to its parent, Enter to open, F2 to rename and Delete to move the selected items to the Recycle Bin (Ctrl+Z brings them back).
- **Image sets.** Drag one image onto another to put them into one image set (for example two channels of the same blot). To undo it, right-click an image of the set and choose `Remove from image set` or `Ungroup`.
- **Sort and Spill.** Click the column headings `Name`, `Edited`, `Created` and `Tags` to sort. Switch `Spill` on to see every image in one list, outside its folders.
- **Rename and tags.** Double-click a name to rename it, or right-click and choose `Rename` or `Edit tags`.
- **Resolution.** Right-click an image and choose `Set image resolution` to give it a pixel size, as `Isotropic (same value both axes)` or `Separate X / Y`.

## Find something

Press the magnifier in the top bar (`Search library`), or Ctrl+Shift+F from any tab. Type a few words: every name, tag, note, crop and figure text is searched, and each word must match. The buttons `Images & sets`, `Folders`, `Figures`, `Crops` and `Figure text` narrow the results.

## Duplicate an image

A copy gives you a second image to work on with its own crops and settings, while the first stays as it is.

1. Right-click the image in the image library and choose `Duplicate image`. You can select several images first. A crop card in the crop browser has the same entry, and so does the right-click menu of an empty image canvas.
2. The copy appears right after the original (after the set, for a channel of an image set), named like `blot (copy).png`. A second copy is `blot (copy 2).png`, then `(copy 3)`.

What is copied: the image's display settings, orientation, tint and resolution, its tags, every crop with its tags, antibody record and notes, the regions you drew for quantification and the MW marks. Each copied crop is renamed with `(copy)` at the end of its entry name, so no two crops in the library share a name. Loading-control links point at the copy's own crops.

What is not copied: the figures. They keep using the original's crops, so the copy is in no figure. Locks (on figures and on crops) and the undo history are not copied either: the copy's crops start unlocked.

What is shared: the stored original. BlotStudio keeps the bytes on disk once for both images where your disk allows it (otherwise it stores a second copy of the file), and deleting one image never takes the other's file. Because both images are the same file, the figure passports of both name the same SHA-256 and the image's details say **Copy of "<name>"**, with the original's current name. If the original goes to the Recycle Bin the line says `Copy of a deleted image`. `Undo` takes a duplicate out again in one step.

A copy of a copy points back to the copy it was made from. A copy that is part of a share or review package keeps its link only when the original travels with it.

## Delete and restore

1. Right-click an image or folder and choose `Delete`. It moves to the Recycle Bin. If crops of a deleted image are used elsewhere, BlotStudio asks whether to `Keep crops` for later or `Discard crops`.
2. To bring it back, press `Recycle Bin` in the top bar and press `Restore` next to the item.

## Replace an image

Open the image and, in `Transfer edits` on the right, press `Replace image`. Pick the new file. The new file takes the old image's place with its crops and settings, and the old image moves to the Recycle Bin. `Keep pixel positions` and `Scale positions to fit` decide where the crops land when the sizes differ.

## Open a folder from the Library index

`Library index.html` in the library folder is a page for any browser that lists the library's figures. Next to each figure's passport, and next to the Figures and originals folders in its note line, an `Open in File Explorer` link opens that folder. The browser asks once whether to open BlotStudio; BlotStudio checks that the folder is inside a library it knows and opens it. It never opens or runs a file, and a link that points anywhere else is refused with `This link points outside a library BlotStudio knows.`

## Good to know

- **Your originals are never changed.** BlotStudio copies each imported file into the library's `assets` folder and works on that copy. The file on your disk is only read.
- **A delete can be taken back.** Deleted images wait in the Recycle Bin, where `Restore` brings them back.
- **Upgrades at open.** When a newer BlotStudio opens an older library, it upgrades the library and shows `Library updated`. If the upgrade changes the database in a way that cannot be undone, a backup such as `project.sqlite.pre-v31.bak` is written beside `project.sqlite` first. A library made by a newer BlotStudio is refused with a message that says so; update BlotStudio to open it.
- **Other reasons a library is refused.** The folder no longer exists, it holds no `project.sqlite`, the database is in use by another program, or BlotStudio may not read it. The message names the reason.
- **OneDrive and two versions.** Use a synced library on one computer at a time. If the sync app keeps a second copy of the database, the dialog `This library has two versions` appears at open. See [Keeping a library in OneDrive](../install.md#keeping-a-library-in-onedrive).
- **Storage.** `Settings > Storage` shows how much room the originals, the database, backups and caches take. Caches can be cleared; originals and the database are never touched by that.

## See also

- [Install and first start](../install.md)
- [Tutorial: Files and folders](../tutorial/files-and-folders.md)
- [Crops and display](crops-and-display.md)
- [Settings and shortcuts](settings-and-shortcuts.md)
- [Questions and answers](../faq.md)

# 1. Libraries

[Tutorial contents](index.md) · Part 2: everything else

A library is an ordinary folder that holds your images, crops, figures and their records.

**Create a library**

1. Press the library button in the top bar, next to `Settings` (on the very first start the window opens by itself). The window `BlotStudio — Open a library` opens.
2. Press `Create new library`.
3. Choose the `Parent folder` with `Browse`, and type a `Library name`, for example `MyBlotLibrary`.
4. Press `Create library`. The window restarts on the new, empty library.

**Open another library**

1. Press the library button in the top bar. Its tooltip names the library that is open.
2. Pick one under `Recent libraries`, or press `Open existing library` and choose the library folder.

**Move a library to another disk or computer**

1. Close BlotStudio.
2. Copy or move the whole library folder, with everything in it. Never move `project.sqlite` on its own.
3. Start BlotStudio, press `Open existing library` and choose the folder.

**Use a library from two computers (OneDrive)**

1. Work on one computer at a time. Close BlotStudio on the first computer and let OneDrive finish syncing.
2. Open the library on the second computer. If the first computer still has it open, the dialog `This library is open on another computer` names it: press `Cancel` and close BlotStudio there, or press `Open anyway`.
3. If the newest save has not arrived yet, `Waiting for OneDrive to bring the newest version…` shows and goes on by itself when the file arrives.
4. When you leave BlotStudio alone for a while (5 minutes by default), it releases the library and shows `Library idle: released`. Click the pill, or click or press a key anywhere, to carry on. Change the time in `Settings > Storage` under `Release the library when idle`.

If the sync app ever keeps two copies of the database, the dialog `This library has two versions` lets you choose `Open with project.sqlite` or `Use … instead`. See [Keeping a library in OneDrive](../install.md#keeping-a-library-in-onedrive).

---

[‹ Previous: Review a figure](review-a-figure.md) · [Tutorial contents](index.md) · [Next: 2. Importing ›](importing.md)

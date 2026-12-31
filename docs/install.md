# Install and first start

BlotStudio is built and tested on Windows 10 and 11. macOS and Linux: not tested yet.

## Install

1. Open the [Releases page](https://github.com/haydencheung134/blotstudio/releases) on GitHub and download the newest `BlotStudio Setup <version>.exe` (for this version, `BlotStudio Setup 0.3.12.exe`). The installers come from that page.
2. Run the file. The installer is not signed yet, so Windows SmartScreen may show a blue window that says `Windows protected your PC`. This is expected for an unsigned program. Press `More info`, then `Run anyway`.
3. Follow the installer. It lets you choose the folder BlotStudio is installed into, and it adds a shortcut to the desktop.
4. Start BlotStudio from the Start menu or the shortcut.

Who builds and signs the installer: [Code signing policy](code-signing.md).

The installer also makes BlotStudio the program that opens Typhoon `.gel`, Bio-Rad `.1sc`, `.scn` and `.mscn` files when you double-click them, and BlotStudio's own files: a share (`.blotshare`, see [Sharing an editable copy](guide/sharing.md)) and a review package (`.blotreview`). For other image types (`.tif`, `.png`, `.jpg`, `.svg`, `.img`, `.set`, `.zip`) BlotStudio appears under `Open with` and does not take over the file type.

## First start and your library

The first time, BlotStudio shows `BlotStudio — Open a library`. Press `Create new library` and fill in two things:

- `Parent folder`: where the library folder goes. Press `Browse` to choose.
- `Library name`: the name of the new folder, for example `MyBlotLibrary`.

Then press `Create library`. The library is an ordinary folder. Inside it BlotStudio keeps:

- `project.sqlite`, the database with your crops, labels, figures and settings for the library;
- `assets`, with copies of your original files and the pictures made from them;
- `Exports` and `passports`, with the figures you save to the library and their Figure Passports.

Your original scanner files are never changed. BlotStudio keeps its own copy of each file you import.

BlotStudio remembers the libraries you used. On later starts it opens the last one; `Open existing library` in the library window, and the list under `Recent libraries`, bring back the others.

BlotStudio's own settings (your theme, the folders you last used) are stored for your Windows account in `%APPDATA%\BlotStudio`, not in the library.

## Moving a library

A library is a folder, so you can move it.

1. Close BlotStudio.
2. Move or copy the whole library folder, with everything in it, to the new place (another disk, a memory stick, a different computer).
3. Start BlotStudio, press `Open existing library` and choose the folder.

Do not move only `project.sqlite`: the database and the `assets` folder belong together.

## Keeping a library in OneDrive

You can keep a library in a folder that OneDrive or another sync app keeps up to date, with one rule: **use it on one computer at a time**. Close BlotStudio on the first computer and let the sync finish before you open the library on the second.

If the library is changed on two computers before syncing has finished, the sync app may keep a second copy of the database next to the first, named for example `project-LAPTOP.sqlite` or `project (1).sqlite`. BlotStudio notices this when it opens the library. A dialog called `This library has two versions` shows each version with the number of images, crops and figures it holds and its newest items, and says that BlotStudio uses only one of them and that nothing has been deleted. You can:

- press `Open with project.sqlite` to carry on with the usual one;
- press `Use … instead` to swap: the other copy becomes `project.sqlite`, and the old one is kept under a name that says when it was replaced; nothing is deleted;
- press `Show in folder` to look at the files yourself;
- press `Cancel`.

Tick `Don't show this again for this copy` if you have decided. The dialog comes back if that copy changes. BlotStudio cannot merge two versions: work done in the version you do not use has to be redone in the one you keep. If a copy appears while the library is open, a banner says `A sync app (for example OneDrive) kept a second version of this library` with a `Details` button.

### Open on two computers

While a computer has the library open, BlotStudio keeps a small note in the library folder, `.blotstudio-open-<COMPUTER>.json`, one per computer. When you open the library and another computer's note says it is still open there, the dialog `This library is open on another computer` names that computer; press `Cancel` (the usual choice) or `Open anyway`. While both have it open, a banner says `Also open on <COMPUTER>`.

When BlotStudio lets the library go (at quit, when you switch library, or when it releases it by itself), the note stays in the folder with a fingerprint of the database. It never blocks another computer. The next time this computer opens the library it writes a new note over it. Another computer that opens the library before the sync app has brought the newest database sees `Waiting for OneDrive to bring the newest version…`, which names the computer that saved last and goes on by itself when the file arrives (`Open this copy anyway` and `Cancel` are there too).

`Settings > Storage` has `Release the library when idle` (`Off`, 2, 5, 10, 15 or 30 minutes; 5 is the default). After that time without use, when the window has been minimised for a minute, or when the computer goes to sleep, BlotStudio releases the library and shows a small pill next to the library button, `Library idle: released`. Clicks, key presses and scrolling in the window count as use, as edits do; moving the mouse alone does not. Click the pill, or click or press a key anywhere, to continue: if the library was changed on another computer in the meantime, BlotStudio loads it again and says `Library reloaded: it was changed on another computer.`.

## Upgrading

Install the new `BlotStudio Setup <version>.exe` over the old one; your libraries and settings stay. When a new version opens a library that an older version made, it upgrades the library automatically. When the upgrade changes the database in a way that cannot be undone, BlotStudio first saves a copy beside `project.sqlite`, named for example `project.sqlite.pre-v31.bak`, and tells you what it did. Do not delete that copy until you have checked your work. A library made by a newer BlotStudio cannot be opened by an older one; install the newer version.

## Uninstall

1. Close BlotStudio.
2. Open Windows `Settings`, then `Apps` and `Installed apps` (Windows 10: `Apps & features`).
3. Find BlotStudio, press `Uninstall` and follow the uninstaller.

This removes the program, its shortcuts and its file type entries. These stay on the computer until you delete them yourself:

- your libraries, wherever you made them, with their copies of your originals and their saved figures;
- anything you exported or saved elsewhere;
- `%APPDATA%\BlotStudio`: your settings, your signing key if you made one, the tutorial's sample library, the AI access log and the figure pictures made for an assistant (paste the path into the File Explorer address bar to open it). If you made a signing key, press `Export key backup` in `Settings > Signing` before you delete this folder;
- the entry named `blotstudio` in the settings file of an AI app you connected, and the copy of that file made before the change (its name ends in `.blotstudio-backup`). Remove the entry in that app's settings;
- the Windows registry entry that lets `blotstudio://` links open BlotStudio (`HKEY_CURRENT_USER\Software\Classes\blotstudio`). It does nothing once the program is gone.

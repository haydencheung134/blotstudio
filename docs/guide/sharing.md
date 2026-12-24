# Sharing an editable copy

A share gives someone else a figure, or a set of images, that they can keep working on in their own BlotStudio library, without sending your whole library. A review package is different: it is for a reviewer to look at, view only (see [Figure Passport and review packages](passport-and-review-packages.md)).

## Make a share

1. Right-click what you want to share and choose `Share`. It is on a figure (in My Figures, in the Gallery and in `Finish ▾`), a My Figures folder, a Gallery album or selection, an image, an image set and an image library folder.
2. The window `Share <name>` says what goes in (for example `2 figures, 9 images, 3 image sets`) and how big it is.
3. Choose the boxes:
   - `Include names, comments and file paths` is off by default. Leave it off when the names say more than you want to send.
   - `Include every channel of a used image set` is on by default.
   - `Also make one .zip file for email` puts the whole share in one file beside the folder.
4. Choose where it goes with `Save to`, then press `Share`.

BlotStudio makes a folder named `<name> - shared <date>`. It holds:

- `<name>.pdf`: every shared figure, one per page;
- `Figures`: each figure as PNG;
- `Raw files`: the original instrument files;
- `Passport`: the full Figure Passport of each figure;
- `<name>.blotshare`: what BlotStudio reads to add the share to a library;
- `README.txt`: a short note for the person who receives it.

The PDF, the PNG files and the raw files open without BlotStudio. Send the whole folder (for example through OneDrive or Teams), or the `.zip` file. Over 25 MB is too big for most email.

## Add a share to your library

Open the share in one of three ways:

- double-click the `.blotshare` file in File Explorer (BlotStudio opens, or the running window takes it);
- in the library window, press `Open shared file`;
- drag the share folder or the `.blotshare` file onto the image library.

The window `Add <name> to this library?` says where it comes from (`From <library>, shared <date>: ...`). Choose the folder in `Into`, then press `Add to library`. `Look inside` opens it view only first, like a review package.

Everything arrives as ordinary items of your library, fully editable. Each figure, image and image set shows `Shared from <library> on <date>` in its details, and the figures and images get the tag `shared`. Removing the tag removes only the tag. The toast after adding has `Undo`, which takes the whole share out again in one step.

## What the messages mean

- `This share is incomplete or changed: <n> files do not match (...). Ask the sender to share it again.` A raw file of the share is missing or is not the file that was shared. Nothing was added.
- `<file> is still in OneDrive's cloud: right-click it in File Explorer > Always keep on this device, then try again.` OneDrive has not downloaded that file to this computer yet.
- `Not enough free space: <name> needs <size>; <size> is free.` Free some space on the drive that holds your library, then try again.
- `This file is not a valid BlotStudio share.` The file is damaged or was not made by BlotStudio. Nothing of it was read into your library.
- `You added this on <date>.` You added the same share before. `Add again as a copy` adds it a second time.
- `<n> images were already in your library: added as copies.` The same original files were already in your library; the shared images are added as their own copies, because their crops and display can differ.
- `Made by a newer BlotStudio (<version>): <n> things it holds were left out: ...` The share was made by a newer version. It is added anyway; the parts this version does not know are listed and left out. Install the newer version to get them too.
- `Font <name> is not on this computer; shown in <name>.` A shared figure uses a font this computer does not have. The figure is shown in a stand-in font.
- `Needs the experimental <format> import: turn it on in Settings > Instrument file formats.` The image's file type is read only with `Experimental instrument formats` on.

# 12. Passports and review packages

[Tutorial contents](index.md) · Part 2: everything else

**Check a saved figure**

![The Save page of Settings with Verify passport and Save offline verifier.](../images/tutorial/settings-save.png)

1. Open `Settings > Save` and press `Verify passport`.
2. Pick a saved PNG, SVG or TIFF, or a `passport.json`.
3. Read each row: `Matches`, `Differs`, `Missing` or `Not checkable here`. `Copy report` copies the result; `Check again` runs it again.

**Let someone without BlotStudio check it**

1. In `Settings > Save`, press `Save offline verifier` and choose where to save it.
2. Send `BlotStudio passport verifier.html` with the figures. It works offline in any browser.

**Send figures to a reviewer**

1. Decide what goes in, in `Settings > Save`: `Include names, comments and file paths (open review)` (off for a blinded review) and `Review packages: include every channel of a used image set`.
2. Open `Finish ▾` and choose `Create review package`, or select several figures in the `Gallery` and press `Create review package`.
3. Choose a name and a folder. The window `Review package created` shows the package's identifier; `Copy hash` copies it. The package's figures are locked.

**Open a review package (as the reviewer)**

1. In `BlotStudio — Open a library`, press `Open review package` and choose the `.blotreview` file.
2. Look around: it is marked `View only`. Change the display or move regions to explore (`View only · Exploring`); nothing is saved, and `Restore author's settings` puts it back.
3. Press `Re-draw and compare` to draw each figure again from its sources; differing pixels show in magenta. `Save report` saves the result.
4. Press the library button and `Close package` to return to your own library.

See [Figure Passport and review packages](../guide/passport-and-review-packages.md).

---

[‹ Previous: 11. The Gallery](the-gallery.md) · [Tutorial contents](index.md) · [Next: 13. Sharing an editable copy ›](sharing-an-editable-copy.md)

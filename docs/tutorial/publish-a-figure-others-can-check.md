# 17. Publish a figure others can check

[Tutorial contents](index.md) · Part 2: everything else

**Sign your exports**

1. Open `Settings` and choose `Signing`. Type your `Name` (and, if you like, your `ORCID iD`), then press `Create signing key`.
2. Press `Export key backup`, type a password twice and press `Export`. Keep the file and the password safe.
3. Press `Copy` beside the fingerprint and put it on your lab page or ORCID profile. Leave `Sign everything I export` on.

**Export the package**

1. Open the figure in `Assemble`, open `Finish ▾` and choose `Export Open Blot package`.
2. In the window `Export for a data repository`, check `Title`, `Creators`, `Description`, `Licence` and `Keywords`. Leave `Sign this package` ticked and press `Export`.
3. Choose the folder. BlotStudio writes `<figure name>.openblot.zip` and a `.sha256.txt` file beside it.

**Open the interactive figure**

1. Choose `Finish ▾` > `Export interactive figure (HTML)` and open the page it writes in a web browser.
2. Click a panel. Look through the tabs `Source`, `Contrast`, `Measurements`, `Record` and **Rebuild**. On **Rebuild** the verdict should say `Rebuilt from the raw data: matches the published panel`.

**Check what you made**

1. Open `Settings > Export`, press `Verify passport` and pick the `.openblot.zip`. The signature should say `Signed, unchanged since signing`.
2. To see what a reader without BlotStudio gets, open `viewer.html` from the unzipped package.

See [Publishing a figure others can check](../guide/publishing.md).

---

[‹ Previous: 16. Undo, the Recycle Bin and the Clipboard](undo-the-recycle-bin-and-the-clipboard.md) · [Tutorial contents](index.md) · [Questions and answers ›](../faq.md)

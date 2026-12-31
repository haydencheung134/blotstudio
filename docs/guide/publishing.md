# Publishing a figure others can check

A published blot is usually a picture nobody can check. BlotStudio can pack a figure with everything behind it into one file, sign that file with a key of yours, and make a page that lets a reader rebuild each panel from the raw data. This page covers the four parts: signing, the Open Blot package, the interactive figure and checking what you made.

The format of the package is open and written down in [docs/openblot/SPEC.md](../openblot/SPEC.md), so journals and other programs can read it without BlotStudio.

## Signing

A signature lets anyone see that a file has not changed since you signed it. It does not say who you are. You put your key's fingerprint where people know it is yours, such as your lab page or ORCID profile, and they compare.

### Make a signing key

1. Open `Settings` (the gear in the top bar) and choose `Signing`.
2. Type your `Name`. Type your `ORCID iD` if you have one (it is optional). BlotStudio checks the iD as you type and says `Not a valid ORCID iD` when it is wrong. It does not look the iD up: it is printed as you stated it.
3. Press `Create signing key`.

The page now shows your name, your ORCID iD (`stated, not checked`) and the **fingerprint** of the key: a line starting `SHA256:` in eight groups of four characters. The key is locked by Windows for your account and kept in BlotStudio's settings folder, not in the library. A library you move to another computer does not take the key with it.

If Windows cannot protect a key on your computer, the page says `Signing is not available on this computer: Windows cannot protect the key.` and offers no button.

One key at a time: `Create signing key` and `Import key backup` are only there while you have no key.

### Back up the key

Do this once, now. A key that exists only on one computer is lost with that computer, and files you signed can then never be signed again with the same key.

1. Press `Export key backup`.
2. Type a password twice (`Password`, `Password again`). It needs at least 10 characters.
3. Press `Export` and choose where the file goes. BlotStudio says `Saved:` and the place.

The backup holds your private key, locked with your password. Keep it somewhere safe and keep the password separately. If you forget the password, the backup cannot be opened and nobody can recover it.

To use the key on another computer, press `Import key backup` there, choose the file, check the name and fingerprint it shows, type the password and press `Import`. A wrong password gives `That password does not open this backup.`

### Share the fingerprint

Press `Copy` beside the fingerprint and put it on a page people trust as yours: your lab page, your ORCID profile, a methods section. `Export public key` saves your public key as a file, for anyone who wants to check signatures with their own program.

A reader who has your published fingerprint pastes it into `Compare with a fingerprint you trust` (in `Verify passport`, in the interactive figure or on the offline verifier page). The answer is `Same key` or `Different key`. Spaces, capital letters and the `SHA256:` start do not matter.

### What gets signed

`Sign everything I export` is on while you have a key. Then:

- a saved PNG or SVG figure carries the signature inside the file;
- a TIFF or a PDF gets a `.signature.json` file beside it;
- a passport folder (the library's copy and `Get Figure Passport`) gets a `signature.json`.

Review packages and shares are not signed: they carry their own list of hashes. An Open Blot package is signed when you tick `Sign this package` in its dialog (see below).

A signing problem never stops an export: the file is then saved unsigned.

### Delete the key

Press `Delete signing key` and answer the question. Files you signed stay signed, but you cannot sign with that key again unless you have a backup.

## Export an Open Blot package

An Open Blot package (`<figure name>.openblot.zip`) holds the figure and everything needed to check it. Anyone can open it with an ordinary unzip program.

1. Open the figure in `Assemble`.
2. Open `Finish ▾` and choose `Export Open Blot package`.
3. Fill in the window `Export for a data repository` (below) and press `Export`.
4. Choose the folder and name. The window opens in the folder you last saved a figure to, and the name ends in `.openblot.zip`.

BlotStudio shows `Writing the package…` with a percentage while it works. Next to the zip it writes `<figure name>.openblot.zip.sha256.txt`, the SHA-256 of the zip. A journal that shows the same number for your upload knows the file arrived whole.

### The dialog, field by field

| Field | What to put |
| --- | --- |
| `Title` | The title of the deposit. It starts as the figure's name. |
| `Creators` | One person per line, as `Name; ORCID iD`. The iD is optional and is checked: `Creators, line 2: "1234-5678" is not a valid ORCID iD`. Your signing name comes first. The list is remembered for next time. |
| `Description` | What the figure shows. It starts as the figure's legend text. |
| `Licence` | `CC BY 4.0` (the first choice), `CC0 1.0` or `All rights reserved`. It is remembered. |
| `Keywords` | Comma separated. They start as the proteins, then the antibodies. |
| `Sign this package` | Signs the package with your key. Without a key the box is off and says `Create a signing key in Settings > Signing to sign`. |

The licence is for the data in the package, not for BlotStudio. With `All rights reserved` the deposit files say so and do not grant a licence.

BlotStudio refuses to build a package, and says why, when an original file is no longer in the library, or when panels cut from one image are locked at different orientations.

### What is inside

- `figure/`: the figure as PNG and SVG, and its Figure Passport.
- `panels/`: for each panel, `panel.png` (exactly the pixels of the figure), `recipe.json` (the steps that make it from the raw data) and, when the crop has measured regions, `quantification.json`.
- `sources/`: for each original, the file as you imported it, `region.bin` (the raw pixel values of the part the figure uses) and `preview.png` (the whole scan).
- `openblot.json`: the list of everything, with the size and SHA-256 of every file.
- `viewer.html`: the interactive figure.
- `README.txt`, `LICENSE.txt`, `ro-crate-metadata.json` and `.zenodo.json`: plain words and deposit descriptions for a data repository such as Zenodo.
- `signature/signature.json`, when signed.

Originals are included whole, so a package of large scans is large. A small figure from small scans is a few hundred kilobytes. The layout and every field are in [the format specification](../openblot/SPEC.md).

## Export an interactive figure

`Finish ▾` > `Export interactive figure (HTML)` writes one file, `<figure name> - interactive.html`, that anyone opens in a web browser. It needs no BlotStudio, no internet and no install. It asks nothing: it takes the creators and licence you used last, and the figure's own title, legend and keywords. It is signed when `Sign everything I export` is on and you have a key.

The file is the page that is also inside an Open Blot package. Send the single file to a co-author, or put it with a preprint.

### What a reader sees

At the top is the figure's name and one box with the signature result: who signed, with which key, and whether anything changed since. Under it is the figure. Every panel is a button: click it, or tab to it and press Enter. A side sheet opens with five tabs. Arrow keys, Home and End move between them.

- `Source`: the whole scan with every crop of the figure on it, this panel in blue, and the name, orientation and SHA-256 of the original file.
- `Contrast`: the panel's raw data drawn again. Choose **As published**, **Linear, full range** or **Auto (ignore 0.1%)**. **Show clipping** paints pixels clipped at the detector magenta, above Max red and below Min blue, with a legend.
- `Measurements`: each measured region recomputed from the raw data in the page, next to **Results as published**. Each says `Matches`, or `Differs` with the percentage.
- `Record`: the antibody, the acquisition details, the display range and transfer, the molecular weight markers, the detector clipping of the crop and whether the image is a copy of another.
- **Rebuild**: the panel made again from `region.bin` and `recipe.json`, the published `panel.png` beside it, and a picture of the difference (eight times stronger, black where they are the same). The verdict is `Rebuilt from the raw data: matches the published panel` or `Rebuilt panel differs from the published panel`.

The rebuilt panel is not bit for bit the same: a web browser resamples with its own arithmetic. The verdict allows a mean difference of 2 levels out of 255.

A stand-alone interactive file holds the raw samples when they total at most 60 MB. Otherwise the page says `Raw pixels are in the package. Drop the .openblot.zip here to load them.`; dropping the package on the page loads them and checks every file.

## Check a package

**In BlotStudio**

1. Open `Settings > Export` and press `Verify passport`.
2. Pick the `.openblot.zip`. The picker also takes saved figures and passports, as before.
3. Read the result. Each file of the package is `Unchanged`, `Changed`, `Missing` or **Not listed**. A line says whether the figure is in this library. The signature block shows its headline and who signed:
   - `Signed, unchanged since signing`: every file is as it was signed.
   - **Changed after signing: <n> file(s)**, with the files named.
   - `Signature does not match`: the signature is not valid for the key it names.
   - `Not signed`.
   - `Signature format not recognised`.
4. Press `Compare with a fingerprint you trust` if you have the author's fingerprint.

A signed PNG, SVG or TIFF, or a passport folder, shows its signature the same way. A signed PDF's signature is read from its `.signature.json` file.

**Without BlotStudio**

1. Unzip the package. Open `viewer.html` for the interactive figure, which rebuilds the panels and recomputes the measurements.
2. For the hashes and the signature alone, drop the zip on the offline verifier page. BlotStudio saves that page with `Settings > Export` > `Save offline verifier`.
3. A journal that wants to use its own program follows [section 7 of the specification](../openblot/SPEC.md#7-checking-a-package).

Neither page sends anything over the network.

## What a signature does not prove

It proves that the files are as they were when signed and that the owner of the key signed them. It does not prove who owns the key, that the experiment was done as described or that the clock of the signer was right. The fingerprint you published, and the person who compares it, close the first gap. Nothing here replaces the journal's own checks.

## See also

- [Finish and export](finish-and-export.md)
- [Figure Passport and review packages](passport-and-review-packages.md)
- [Settings and shortcuts](settings-and-shortcuts.md)
- [The Open Blot format](../openblot/README.md)
- [Tutorial: Publish a figure others can check](../tutorial/publish-a-figure-others-can-check.md)
- [Questions and answers](../faq.md)

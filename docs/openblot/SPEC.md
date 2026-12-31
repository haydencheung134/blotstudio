# Open Blot package format, version 1.0-draft

Draft. This specification is under the GNU General Public License, version 3 only (GPL-3.0-only). Anyone may write software that reads or writes the format.

Status: first full draft (2026-12-24), written from what BlotStudio 0.3.7 really writes. It is for people who make image tools, run journals or check figures. Nothing here needs BlotStudio: every file can be read with ordinary tools.

Contents: [1 What a package is](#1-what-a-package-is) · [2 Layout](#2-layout) · [3 openblot.json](#3-openblotjson) · [4 Coordinate spaces and region.bin](#4-coordinate-spaces-and-regionbin) · [5 Rebuilding a panel](#5-rebuilding-a-panel-recipejson) · [6 Recomputing a measurement](#6-recomputing-a-measurement-quantificationjson) · [7 Checking a package](#7-checking-a-package) · [8 Signatures](#8-signatures) · [9 Deposit metadata](#9-deposit-metadata) · [10 Versioning](#10-versioning) · [11 Example](#11-example-package)

## 1. What a package is

A published blot or gel panel is usually a picture nobody can check. An Open Blot package keeps the whole chain behind one figure in one ordinary zip file:

- the figure as published,
- each panel exactly as it appears in the figure,
- the original image files the panels were cut from, unchanged,
- the raw pixel samples of the part of each original the figure uses,
- the exact steps that turn those samples into each panel, so anyone can redo them,
- the stored measurements with the exact rule that recomputes them,
- the size and SHA-256 of every file, and optionally a digital signature over all of them.

The file is named `<figure name>.openblot.zip`. The program that writes it also writes `<figure name>.openblot.zip.sha256.txt` beside it (the SHA-256 of the zip, two spaces, the file name). The zip uses deflate and opens with any unzip tool.

## 2. Layout

Paths are fixed. Forward slashes, no leading slash.

| Path | What it is |
| --- | --- |
| `openblot.json` | The root record (section 3). The first entry of the zip. |
| `README.txt` | Plain words: what the package is, how to open it, how to check it. |
| `LICENSE.txt` | The licence of the data (CC BY 4.0, CC0 1.0 or all rights reserved). |
| `figure/figure.png` | The figure as published: 300 dpi, white background. Carries the Figure Passport in an `iTXt` chunk (keyword `BlotStudio-Passport`). |
| `figure/figure.svg` | The same figure as SVG (passport in `<metadata id="blotstudio-passport">`). |
| `figure/passport.json` | The Figure Passport of the figure (its own schema: `schemas/passport.schema.json` of the BlotStudio project). |
| `panels/<panelId>/panel.png` | One panel: exactly the pixels of `figure.png` inside `rectInFigure`. |
| `panels/<panelId>/recipe.json` | How to remake `panel.png` from the source region (section 5). |
| `panels/<panelId>/quantification.json` | Only when the source image has measured regions inside this crop (section 6). |
| `sources/<sourceId>/original.<ext>` | The original file, byte-identical to the file stored at import. For one channel of a multi-channel file, the whole container file (the channel is `channelIndex`). A file needed to read it (for example a Typhoon `.inf`) sits beside it under the same stem. |
| `sources/<sourceId>/region.bin` | Raw native samples of the region the figure uses (section 4). |
| `sources/<sourceId>/preview.png` | The whole oriented scan, 8-bit, longest side at most 2,000 px, through the published display numbers, with no boxes drawn. |
| `viewer.html` | Optional: the interactive figure, one self-contained HTML file that works offline. |
| `ro-crate-metadata.json` | RO-Crate 1.1 description (section 8). |
| `.zenodo.json` | Zenodo deposit metadata (section 8). |
| `signature/signature.json` | Only when signed (section 7). |

`panelId` is an identifier of the panel inside the package (the writing program's cell id). `sourceId` is the first 12 hex digits of the source's `contentHash`.

## 3. openblot.json

Schema: `schemas/openblot.schema.json` (`$id urn:openblot:schema:openblot:1.0-draft`).

| Field | Meaning |
| --- | --- |
| `format` | Always `"openblot"`. |
| `formatVersion` | `"1.0-draft"`. |
| `packageId` | A random UUID (version 4). |
| `createdAt` | When the package was made: ISO 8601 in UTC, ending in `Z`, from the computer clock (not a trusted time). |
| `createdWith` | `{app, version}` of the writing program. |
| `figure` | `{id, name, legend, methods, widthPx, heightPx, files}`. `legend` and `methods` are the texts the program wrote from the facts. `files` = `figure/figure.png`, `figure/figure.svg`, `figure/passport.json`. |
| `panels[]` | Every panel in reading order (row, then column). See below. |
| `sources[]` | Every source image in order of first use. See below. |
| `files[]` | `{path, sizeBytes, sha256}` for every file in the zip except `openblot.json` itself and the files under `signature/`. |
| `passport` | `"figure/passport.json"`. |

A panel:

| Field | Meaning |
| --- | --- |
| `panelId` | Names `panels/<panelId>/`. |
| `cell` | `{row, col}`, 1-based grid position. |
| `rectInFigure` | `{x, y, width, height}`: the whole pixels of `figure.png` that `panel.png` was cut from. |
| `cropName`, `protein`, `entryName` | The author's names for the crop, its target and its sample set (empty text when none). |
| `label` | `P1`, `P2`, ... as in the Figure Passport. |
| `sourceId` | Which source the panel was cut from. |
| `recipe`, `panelImage` | Paths of `recipe.json` and `panel.png`. |
| `quantification` | Path of `quantification.json`, or `null`. |
| `antibody` | `{antibody, productCode, dilution, supplier, rrid}` as the author entered it, or `null`. `rrid` is `null` in this version. |
| `mwMarkers[]` | `{kda, unit?, yInPanel}`: size marks attached to the crop whose row the panel shows; `kda` is the number in kDa, or in `unit` when it is there (`bp` or `kb` for DNA, `nt` for RNA; for `kb` the number is still in bp, so 1500 is 1.5 kb); `yInPanel` in `panel.png` pixels from the top. |
| `detectorClipping` | `{maxValue, kind, pixelsInCrop, fractionInCrop, pixelsInImage}`: pixels of the crop at the detector's maximum, counted at full resolution (a measured value there is a lower bound); `kind` is `stated`, `file-max`, `plateau` or `none` (nothing clipped: `maxValue` is then `null`). Copied from the passport panel; `null` when not counted. |
| `duplicateOf` | `{imageId, name, sameOriginal: true}` when the source image is a copy of another image in the author's library; `null` otherwise. |

A source:

| Field | Meaning |
| --- | --- |
| `sourceId` | First 12 hex digits of `contentHash`. |
| `original` | `{path, fileName, mediaType, sizeBytes, sha256}`. `fileName` is the name as imported, without folders. |
| `channelIndex` | The channel of a multi-channel file (0-based), else `null`. |
| `contentHash` | The writing program's key for the image: the file's SHA-256, or SHA-256 of the text `<file sha256>:<channelIndex>` for one channel of a container. |
| `fullSize` | `{width, height}` of the whole image after orientation. |
| `orientation` | How the stored pixels were mirrored and turned before anything else, in words. |
| `acquisition` | What the instrument recorded (maker, model, scan time, ...) or `null`. |
| `detector` | `{maxValue, maxValueKind}`: the value taken as the detector maximum; `stated` (by the instrument), `file-max` (the format's maximum, 255 or 65,535), `plateau` (a flat top found in the data) or `unknown`. |
| `region` | `{path, x, y, width, height, sampleType, channels, byteOrder, sha256}` (section 4). |
| `preview` | Path of `preview.png`. |

## 4. Coordinate spaces and region.bin

There are three spaces.

1. **Oriented source pixels.** The original's pixels after its orientation (mirror left-right first, then turn clockwise in quarter turns) and, for a container, after picking the channel. Origin at the top-left corner of the top-left pixel; x to the right, y down; pixel `(x, y)` covers `[x, x+1) x [y, y+1)`, its centre is `(x + 0.5, y + 0.5)`. Crop frames and measured regions are stored in this space.
2. **Region pixels.** Oriented source pixels minus `(region.x, region.y)`. `recipe.json` and `quantification.json` use this space.
3. **Figure pixels.** Pixels of `figure/figure.png`; `rectInFigure` is in this space.

`region.bin` holds the native samples of one rectangle of the oriented source: `width x height` pixels starting at `(x, y)`. No header. Row-major, top row first; with `channels` 3 the red, green and blue samples of a pixel follow each other. `sampleType` is `uint8`, `uint16` (unsigned, little-endian) or `float32` (IEEE 754, little-endian; NaN and infinity kept as stored). The samples are the original's own values: no display mapping, no resampling, never reduced to 8 bits, never downsampled. An alpha channel is not stored.

The rectangle is the bounding box of every crop of the figure on that source (for a rotated crop, the box of its rotated corners), widened by 10 % of its width and height on each side, widened further to hold every measured region listed in the source's `quantification.json` files, rounded out to whole pixels and clipped to the image.

## 5. Rebuilding a panel (recipe.json)

Schema: `schemas/openblot-recipe.schema.json`. `space` is `"region"`. `steps` run in the order listed. `renderedAs` is `greyscale` or `colour`. `note` says where another program cannot match exactly.

**display** `{min, max, gamma, inverted}`. For every sample `v` (each channel alike):

```
t   = clamp((v - min) / (max - min), 0, 1) ^ (1 / gamma)
t   = inverted ? 1 - t : t
out = round(255 * t)            (round half up)
```

A NaN or infinite sample gives 0 (black), inverted or not.

**crop** `{corners, angleDeg, outputWidth, outputHeight, sampling}`. `corners` are the four corners of `panel.png` (top-left, top-right, bottom-right, bottom-left) in region pixels. Output pixel `(i, j)` samples the point

```
p = c0 + (c1 - c0) * (i + 0.5) / outputWidth + (c3 - c0) * (j + 0.5) / outputHeight
```

of the 8-bit picture the display step made. `sampling`:

- `bilinear`: the bilinear mix of the four samples whose centres surround `p` (sample `(x, y)` has its centre at `(x + 0.5, y + 0.5)`); outside the region the nearest edge sample is repeated. The result is rounded to a whole level.
- `trilinear-mipmap` (used when one output pixel spans more than one source pixel, `s = |c1 - c0| / outputWidth > 1`): build a pyramid where each level is the mean of 2 x 2 blocks of the level above (an odd last row or column is dropped); with `L = log2(s)`, take a bilinear sample at `p / 2^floor(L)` in level `floor(L)` and one at `p / 2^(floor(L)+1)` in level `floor(L) + 1`, and mix them by `L - floor(L)`. Round to a whole level.

**tint** (only when the export tints a grey picture; BlotStudio 1.0-draft packages never do).

Compare the result with `panel.png` (for a grey rebuild, against each colour channel). The interactive figure reports `Rebuilt from the raw data: matches the published panel` when the mean absolute difference is at most 2 levels and at least 99 % of values are within 4 levels. Why not bit for bit: the writing program resamples with the web browser's canvas, which works in its own fixed-point arithmetic and resamples twice (source to crop picture, crop picture into the figure, the second nearly 1:1). On BlotStudio's test figures the rebuild is within 1 level everywhere when the panel is drawn larger than its source, and within 4 levels at about 5 source pixels per output pixel.

`panel.png` leaves out a margin as wide as the thickest cell border line of the figure, because those lines are drawn over the crop's edges. Anything else drawn on top of a panel (a tick, a bracket, text) is in `panel.png` and not in the recipe.

The reference implementation is `src/shared/openblot/rebuildPanel.ts` of the BlotStudio project (plain TypeScript on typed arrays).

## 6. Recomputing a measurement (quantification.json)

Schema: `schemas/openblot-quantification.schema.json`.

- `regions[]`: `{entryNumber, role, tool, geometry: {corners}, pixelCount, rawIntegratedDensity, meanPerPixel}`. Signals inside the crop (their corner centroid inside the crop), then the image's Background region. `corners` are in region pixels.
- `results[]`: the rows of the author's table as the program showed them (`backgroundSubtractedValue`, and where present `normalisation` and `scaled`).
- `rules`: the rule in words plus `quantInverted`, `white`, `collapseColour`, `minimumPixels`.

To recompute a region:

1. Add `(region.x, region.y)` to every corner (oriented source pixels).
2. Visit the pixels `x = floor(min x) .. ceil(max x) - 1`, `y = floor(min y) .. ceil(max y) - 1` of the corners, clamped to the image, row by row.
3. A pixel is inside when its centre `(x + 0.5, y + 0.5)` is inside the polygon by the even-odd crossing test: going round the corners, for each edge from the previous corner `b` to the corner `a`, the centre crosses it when `(a.y > py) != (b.y > py)` and `px < (b.x - a.x) * (py - a.y) / (b.y - a.y) + a.x`; inside = an odd number of crossings.
4. Its value is the raw sample (no display, no resampling). With `collapseColour` and 3 channels, the unweighted mean of the three. With `quantInverted`, `white - value`.
5. Leave out non-finite values. Sum the rest: `rawIntegratedDensity`; their number: `pixelCount`; `meanPerPixel = rawIntegratedDensity / pixelCount`. Fewer than `minimumPixels` pixels: no value.
6. Background-subtracted value of a signal = `rawIntegratedDensity - (Background meanPerPixel x pixelCount)`.

For integer samples this reproduces the stored numbers exactly. The reference implementation is `src/shared/openblot/recomputeQuant.ts`.

## 7. Checking a package

Three checks, from the cheapest. Each needs only a zip reader, SHA-256 and (for the last) a PNG decoder.

1. **Hashes.** Every file but `openblot.json` and `signature/*` is in `files[]` with its size and SHA-256. A file whose hash differs changed after the package was made. On its own this catches damage and simple edits, but someone who changes a file and rewrites `openblot.json` is not caught. A signature (section 8) closes that gap.
2. **Rebuild each panel by hand.** For every panel:
   1. Read `panels/<panelId>/recipe.json` and the source named by the panel (`sources[]`, `region`).
   2. Read `sources/<sourceId>/region.bin` as `region.width x region.height` samples of `region.sampleType` (section 4).
   3. Run the `steps` in the order listed: `display` on every sample, then `crop` (section 5).
   4. Compare the result with `panel.png`. The reference program reports the mean absolute difference in levels and the share of values within 4 levels. It calls the panel matched when the mean is at most 2 and at least 99 % are within 4.
3. **Recompute each measurement.** For every region of `quantification.json`, run the six steps of section 6 on `region.bin` and compare with the stored `rawIntegratedDensity`, `pixelCount` and `meanPerPixel`. Integer samples give the stored numbers exactly. The interactive figure reports `Matches`, or `Differs` with the percentage.

**With a browser.** The package's `viewer.html` does all three checks offline, and so does the offline passport verifier page that BlotStudio saves (`Settings > Export`, `Save offline verifier`). Drop the `.openblot.zip` on the page: it lists every file as `Unchanged`, `Changed`, `Missing` or `Not listed` and shows the signature result (section 8). The page cannot draw a figure from scratch; `viewer.html` rebuilds panels and recomputes measurements. Neither page sends anything over the network.

**`viewer.html` is listed in its empty form.** The package's `viewer.html` embeds `openblot.json` and `signature/signature.json`, and both of those list `viewer.html`, so a hash of the whole file could never be written. Its entry in `files[]` and in the signed statement's `files` (size and SHA-256) is therefore of the file with the content of its first `<script type="application/json" id="openblot-data">` element replaced by the four characters `null` (exactly the empty viewer of the same BlotStudio version). A checker hashes `viewer.html` the same way; every other file is hashed as it is. The files embedded in the viewer are each checked against the same lists by the viewer itself.

## 8. Signatures

A signature is optional. It turns "these hashes are listed" into "these hashes were listed by the owner of a key".

**The key.** Ed25519 (RFC 8032). The public key is the 32 raw bytes, written in base64url (no padding). The **fingerprint** is `SHA256:` followed by the first 16 bytes of the SHA-256 of the raw public key, in hex, in groups of 4: `SHA256:3f2a 9c01 ...` (eight groups). When two people compare fingerprints, spaces, case and the `SHA256:` prefix do not matter.

**The envelope** (`signature/signature.json`, schema `schemas/openblot-signature.schema.json`):

```
{ "format": "openblot-signature", "version": "1", "algorithm": "Ed25519",
  "canonicalization": "JCS (RFC 8785)",
  "statement": { ... },
  "signature": "<base64url of the 64 signature bytes>" }
```

**What is signed.** The UTF-8 bytes of the JSON Canonicalization Scheme (RFC 8785) form of `statement`: keys sorted by code unit, no white space, numbers and strings written as ECMAScript writes them. For a package:

```
{ "packageId", "signedAt",
  "signer": {"name", "orcid", "publicKey", "fingerprint"},
  "subject": {"kind": "openblot-package", "openblotJsonSha256"},
  "files": [ {"path", "sizeBytes", "sha256"} for every file except signature/*, openblot.json included ] }
```

`signedAt` is the signer's own clock. `orcid` is the iD the signer typed, or `null`; it is not checked against ORCID.

**To verify:**

1. Parse the envelope. Anything else than the format, version, algorithm and canonicalization above: `Signature format not recognised`.
2. Rebuild the canonical statement and check the signature with `signer.publicKey`. Check that `signer.fingerprint` is the fingerprint of that key. Otherwise: `Signature does not match`.
3. Check that the SHA-256 of `openblot.json` is `subject.openblotJsonSha256`, that every entry of `files` matches the zip (the empty form for `viewer.html`, section 7), and that the zip holds no file outside `signature/` that the statement does not name. A difference in any of these counts as one changed file: `Changed after signing: <n> file(s)`, with the list.
4. Otherwise: `Signed, unchanged since signing`. A package with no `signature/signature.json` is `Not signed`.

**Other signed files.** BlotStudio signs more than packages, with the same envelope and key. The `subject` says what the signature covers:

| File | Where the signature is | `subject` |
| --- | --- | --- |
| PNG figure | An uncompressed `iTXt` chunk with the keyword `OpenBlot-Signature`, just before `IEND`. | `{kind: "png", sha256, passportId}`: the SHA-256 of the file with that whole chunk removed. |
| SVG figure | `<metadata id="openblot-signature">` holding the envelope in a CDATA section, right after the passport metadata. | `{kind: "svg", sha256, passportId}`: the SHA-256 of the file with exactly that element removed. |
| TIFF or PDF | `<file name>.signature.json` beside the file. | `{kind: "file", sha256}`: the SHA-256 of the whole file. |
| Passport folder | `signature.json` in the folder. | `{kind: "passport-folder", passportJsonSha256}`, with `files` listing every file of the folder except `signature.json`. |

Signing a PNG or SVG again replaces the chunk or element. Taking it out gives the unsigned bytes back exactly.

**What a signature proves.** The signed files are unchanged since signing, and they were signed with the private key that belongs to `publicKey`.

**What it does not prove.** Who owns the key. `name` and `orcid` are what the signer typed. `signedAt` is the signer's own clock, not a trusted time. A signature does not say the figure is true, only that it is the figure that was signed. To tie a key to a person, compare its fingerprint with one the person published where people know it is theirs (a lab page, an ORCID profile). The viewer and the verifier page have a field for this: `Compare with a fingerprint you trust` answers `Same key` or `Different key`.

## 9. Deposit metadata

`ro-crate-metadata.json` follows RO-Crate 1.1: `@context` is the string `https://w3id.org/ro/crate/1.1/context` (nothing is fetched); the graph holds the metadata descriptor (`ro-crate-metadata.json`, `conformsTo` RO-Crate 1.1, `about ./`), the root `./` Dataset (`name`, `description`, `datePublished`, `license`, `author`, `keywords`, `hasPart` naming every other file of the zip), one Person per creator (`@id` the ORCID URL when given), the licence, the format (`#openblot-format`) and one File entity per file with `encodingFormat` and, where known when it was written, `contentSize` (`openblot.json` and the signature have none: they are written last).

`.zenodo.json` holds `title`, `upload_type: "dataset"`, `description`, `creators` (`name`, `orcid`), `license` (`cc-by-4.0` or `cc0-1.0`; none for all rights reserved), `access_right` (`open`, or `closed` for all rights reserved) and `keywords`.

`LICENSE.txt` is a short notice for the chosen licence with the link to the full text. `README.txt` says in plain words what the package is and how to check it.

## 10. Versioning

`formatVersion` and the `$id` of each schema carry the version (`urn:openblot:schema:<name>:1.0-draft`).

- **Major number** (the `1` of `1.0`): raised when a field is removed, renamed or changes meaning, or when a rule of sections 4 to 8 changes so that an older reader would give a wrong answer. A reader that does not know a major number should say so and stop.
- **Minor number** (the `0`): raised when something is added that an older reader can safely ignore, such as a new optional field, a new file or a new value of an open list. Readers must ignore properties they do not know. `required` lists only what every writer always writes.
- **`-draft`**: while the version ends in `-draft`, fields may still change without a major number. Writers other than BlotStudio should wait for the final version before relying on the draft.
- A program that writes packages names itself in `createdWith`.

## 11. Example package

A package for a figure with two panels from one 16-bit scan (the second rotated), the figure's passport, a signature and the interactive viewer. Panel and source ids are shortened here.

```
Fig O.openblot.zip
  openblot.json
  README.txt
  LICENSE.txt
  ro-crate-metadata.json
  .zenodo.json
  viewer.html
  figure/figure.png
  figure/figure.svg
  figure/passport.json
  panels/eb2d8334-.../panel.png
  panels/eb2d8334-.../recipe.json
  panels/eb2d8334-.../quantification.json
  panels/a24cd77e-.../panel.png
  panels/a24cd77e-.../recipe.json
  sources/2af02d023a00/original.tif
  sources/2af02d023a00/region.bin
  sources/2af02d023a00/preview.png
  signature/signature.json
Fig O.openblot.zip.sha256.txt        (beside the zip, not inside it)
```

The `openblot.json` of this figure, shortened:

From BlotStudio's test figure: a 16-bit scan with two crops (one rotated 15°) and an 8-bit colour scan with one crop. `files` and the third panel are cut short.

```json
{
  "format": "openblot",
  "formatVersion": "1.0-draft",
  "packageId": "00c8d657-db8d-4acf-afbf-5a69ac4a1cbc",
  "createdAt": "2026-12-24T15:35:02.454Z",
  "createdWith": { "app": "BlotStudio", "version": "0.3.7" },
  "figure": {
    "id": "d459d7c5-6455-4391-8c86-6cc27fb3553b",
    "name": "Fig O",
    "legend": "P1, P2: cropped from 16-bit images; display gamma 1.30 (output = input^(1/1.30)), applied to the whole image. ...",
    "methods": "Figures were assembled in BlotStudio 0.3.7. ...",
    "widthPx": 720,
    "heightPx": 342,
    "files": ["figure/figure.png", "figure/figure.svg", "figure/passport.json"]
  },
  "panels": [
    {
      "panelId": "eb2d8334-2f57-4046-a967-6f3395d05b3a",
      "cell": { "row": 1, "col": 1 },
      "rectInFigure": { "x": 4, "y": 11, "width": 232, "height": 28 },
      "cropName": "", "protein": "", "entryName": "",
      "label": "P1",
      "sourceId": "2af02d023a00",
      "recipe": "panels/eb2d8334-2f57-4046-a967-6f3395d05b3a/recipe.json",
      "panelImage": "panels/eb2d8334-2f57-4046-a967-6f3395d05b3a/panel.png",
      "quantification": "panels/eb2d8334-2f57-4046-a967-6f3395d05b3a/quantification.json",
      "antibody": { "antibody": "anti-GAPDH", "productCode": "sc-47724", "dilution": "1:5000", "supplier": "Santa Cruz", "rrid": null },
      "mwMarkers": [ { "kda": 55, "yInPanel": 3.88 }, { "kda": 35, "yInPanel": 24.52 } ],
      "detectorClipping": null,
      "duplicateOf": null
    },
    {
      "panelId": "a24cd77e-3256-4071-8817-5ecc517ea99c",
      "cell": { "row": 1, "col": 3 },
      "rectInFigure": { "x": 364, "y": 13, "width": 112, "height": 24 },
      "cropName": "", "protein": "", "entryName": "",
      "label": "P2",
      "sourceId": "2af02d023a00",
      "recipe": "panels/a24cd77e-3256-4071-8817-5ecc517ea99c/recipe.json",
      "panelImage": "panels/a24cd77e-3256-4071-8817-5ecc517ea99c/panel.png",
      "quantification": null,
      "antibody": null,
      "mwMarkers": [ { "kda": 35, "yInPanel": 3.95 } ],
      "detectorClipping": null,
      "duplicateOf": null
    }
  ],
  "sources": [
    {
      "sourceId": "2af02d023a00",
      "original": { "path": "sources/2af02d023a00/original.tif", "fileName": "blot A.tif", "mediaType": "image/tiff", "sizeBytes": 120210, "sha256": "2af02d023a00fb19008050b29b353b7cf08a95d941201b99b8bec37c5461fc1c" },
      "channelIndex": null,
      "contentHash": "2af02d023a00fb19008050b29b353b7cf08a95d941201b99b8bec37c5461fc1c",
      "fullSize": { "width": 300, "height": 200 },
      "orientation": "as stored (not rotated or mirrored)",
      "acquisition": null,
      "detector": { "maxValue": 65535, "maxValueKind": "file-max" },
      "region": { "path": "sources/2af02d023a00/region.bin", "x": 17, "y": 20, "width": 276, "height": 155, "sampleType": "uint16", "channels": 1, "byteOrder": "little", "sha256": "3f350ef9ff97f79008062efc1f064085eaa48f8f6e552360b7d3e688006f2f81" },
      "preview": "sources/2af02d023a00/preview.png"
    }
  ],
  "files": [
    { "path": ".zenodo.json", "sizeBytes": 340, "sha256": "..." },
    { "path": "LICENSE.txt", "sizeBytes": 507, "sha256": "..." }
  ],
  "passport": "figure/passport.json"
}
```

The recipe of P2 (rotated 15°, drawn slightly smaller than its source):

```json
{
  "space": "region",
  "steps": [
    { "op": "display", "min": 2500, "max": 36000, "gamma": 1.3, "inverted": false, "formula": "...", "nonFinite": "..." },
    { "op": "crop", "corners": [[87.79747, 81.620647], [204.99647, 113.024024], [198.313906, 137.963692], [81.114906, 106.560315]],
      "angleDeg": 15, "outputWidth": 112, "outputHeight": 24, "sampling": "trilinear-mipmap", "pixelCentres": "...", "edges": "..." }
  ],
  "renderedAs": "greyscale",
  "note": "..."
}
```

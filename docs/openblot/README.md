# Open Blot

Draft. This specification is under the GNU General Public License, version 3 only (GPL-3.0-only). Anyone may write software that reads or writes the format.

Open Blot is an open file format for a published blot or gel figure together with everything needed to check it: the original image files, the raw pixel samples each panel was cut from, the exact steps that made each panel, and the measurements with the rule that recomputes them. A package is one ordinary zip file, `<figure name>.openblot.zip`, that any unzip tool opens and any browser can show through its `viewer.html`.

- [SPEC.md](SPEC.md) - the format, field by field: layout, coordinate spaces, how to rebuild a panel, how to recompute a measurement, how to check a package, what a signature proves and does not prove, versioning and an example package listing.
- [Publishing a figure others can check](../guide/publishing.md) - how to make a package, sign it and export the interactive figure in BlotStudio.
- The JSON schemas (JSON Schema draft-07) are in the BlotStudio project's `schemas/` folder: `openblot.schema.json`, `openblot-recipe.schema.json`, `openblot-quantification.schema.json`, `openblot-signature.schema.json`.

## For journals and reviewers

Unzip the package (or open `viewer.html`). `openblot.json` lists every file with its SHA-256; `figure/figure.png` is the figure as submitted; each panel in `panels/` has the recipe that remakes it from the raw samples in `sources/`. A signed package carries `signature/signature.json`: it shows whether anything changed after signing and which key signed it. A signature does not say who owns the key: compare its fingerprint with one the author published.

You do not need BlotStudio to check a package. `viewer.html` rebuilds each panel from the raw samples and recomputes each measurement in your browser, offline. The offline verifier page (BlotStudio saves it with `Save offline verifier` in `Settings > Export`) checks the hashes and the signature of a dropped `.openblot.zip`. SPEC.md section 7 says how to do the same with your own code.

## For tool makers

Reading a package needs a zip reader, a JSON parser and a PNG decoder. Rebuilding a panel needs about 100 lines of code (bilinear sampling and an 8-bit transfer); recomputing a measurement about 50. The reference implementations are plain TypeScript on typed arrays (`src/shared/openblot/rebuildPanel.ts`, `src/shared/openblot/recomputeQuant.ts`). Writing a package from another program is welcome: keep the paths and fields of SPEC.md and name your program in `createdWith`.

## Version

This is format version `1.0-draft`. Fields may still change until the `-draft` is dropped. After that a field that is removed or changes meaning raises the major number; a new optional field raises the minor number only, and readers ignore fields they do not know. SPEC.md section 10 has the rules.

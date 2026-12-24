# BlotStudio JSON Schemas

These files describe the JSON formats BlotStudio writes, so a script, a journal system or an AI assistant can read them without guessing.

| File | Describes | `$id` |
| --- | --- | --- |
| `passport.schema.json` | `passport.json`, the Figure Passport | `urn:blotstudio:schema:passport:1` |
| `review-manifest.schema.json` | `manifest.json` inside a `.blotreview` package | `urn:blotstudio:schema:review-manifest:1` |
| `openblot.schema.json` | `openblot.json`, the root record of an Open Blot package (`.openblot.zip`) | `urn:openblot:schema:openblot:1.0-draft` |
| `openblot-recipe.schema.json` | `panels/<panel>/recipe.json` of an Open Blot package | `urn:openblot:schema:openblot-recipe:1.0-draft` |
| `openblot-quantification.schema.json` | `panels/<panel>/quantification.json` of an Open Blot package | `urn:openblot:schema:openblot-quantification:1.0-draft` |
| `openblot-signature.schema.json` | `signature/signature.json` of a signed Open Blot package | `urn:openblot:schema:openblot-signature:1.0-draft` |

All are JSON Schema draft-07. Every property has a title and a plain-words description: what the value means, its unit, how it was measured.

## Where the files are found

`passport.json` is written with every export: in the library's `passports/` folder, in the folder made by `Get Figure Passport...` (the full copy, with the source files), inside a review package, and embedded in exported PNG, SVG and TIFF files (the embedded copy has no hash or size of the picture itself, since it cannot contain its own checksum). `manifest.json` is the first file in a `.blotreview` package (a zip file); it lists every other file with its size and SHA-256.

The Open Blot format is described in full in `docs/openblot/SPEC.md`; its `$id`s carry the format version `1.0-draft`.

The packaged app carries these files in its `resources/schemas/` folder.

## Version rule

The number at the end of the `$id` is the format version (`passportVersion`, `packageFormatVersion`). A field that is removed or changes meaning raises the version and the `$id`. A new optional field does not: unknown properties are allowed, and `required` lists only what every writer always writes, so a reader built for today's schema keeps working with a newer app's files.

## What the passport is for

The passport supports submission and peer review. It records which source files and which pixels each panel was cut from, the display settings, and checksums, so an editor or reviewer can check the figure against the originals. It records what the figure was made from; it is not proof of who made it.

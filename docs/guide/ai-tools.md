# AI assistant tools

BlotStudio can run a small local server (MCP, over stdio: no network port) so an AI assistant such as Claude Desktop or Claude Code can look at your library. It is off until you turn on `Allow AI assistants to read my libraries` in Settings > AI assistants. Every call is listed in `Show log` (tool name, time and size; never the contents).

What an assistant can and cannot do:

- It can read text and numbers, and it can be shown pictures that you have allowed.
- It can never change a picture, a crop's position, display settings, quantification regions, imports or deletions.
- Its only way to change anything is to **suggest** a text change. Nothing happens until you accept it with the `Suggestions` button in the title bar, and every accepted suggestion can be undone.
- Notes, names, tags and cell text are written by people. They are handed to the assistant as data, never as instructions.
- Absolute file paths and the private scanner fields (such as the scanner's user name) are never returned.

## Read tools (no picture)

| Tool | What it returns |
|---|---|
| `library_info` | The library name, the BlotStudio version and the counts of images, image sets, crops, figures and folders. |
| `get_folder_tree` | Folders and what is in them (images, image sets with channels, figures), in the app's order. |
| `get_item` | The text facts of one image, crop or figure: names, tags, notes, acquisition facts, crops, figures that use it. |
| `search_library` | The app's own search: every word must match; case and Greek letters are ignored (`alpha` finds `α`). |
| `find_by_antibody` | Every crop whose antibody record matches the antibody text and / or product code, with dilution, supplier, image and figures. |
| `get_quantification_table` | The saved Quantify table of one image. It never measures; a value not computed since a region changed reads `not computed`. |
| `compare_quantification` | The saved Quantify results of two or more images in one aligned table. |
| `get_figure_text` | The legend paragraph and methods sentence of one figure, as the Figure Passport writes them. |
| `get_figure_methods` | The facts a legend or methods section needs, per panel and summed up (antibodies, source images, bit depths, channels). |
| `get_figure_layout` | One figure as data: grid, merged ranges, lanes, labels and marks, so nothing has to be read from pixels. |
| `get_chart_data` | The charts of a figure as numbers: bars, axis titles, which kind of value is plotted and the loading control. |
| `estimate_kda` | The estimated size (kDa, bp or nt) at given heights of a crop, from its stored MW marks (arithmetic only). |
| `get_profile` | The two intensity profiles of one region, measured from the pixels as the app's profile plots are. |

## Picture tools (only when you allow pictures)

| Tool | What it returns |
|---|---|
| `view_image` | A picture of one image: `display` as you see it, or `original` stretched from stored data. |
| `view_crop` | One crop as `Copy as image` draws it, with its MW marks. |
| `view_folder` | A numbered contact sheet of a folder. |
| `view_quantification` | An image with its Signal and Background regions outlined, with the saved results table. |
| `view_figure` | A picture of one figure as the PNG export draws it. |

## Suggestion tools (nothing changes until you accept)

| Tool | What it does |
|---|---|
| `suggest_changes` | Suggests text changes: `rename`, `set_notes`, `add_tag`, `remove_tag`, `set_entry_name`, `set_protein_name`, `set_antibody`, `new_folder`, `move_item`. At most 50 suggestions per call and 500 waiting per library, each with a short reason you read. |
| `suggest_figure` | Suggests a BlotStudio figure that rebuilds an old figure from its imported picture (crops, text cells, merges, borders). Accepting it is one undoable step. |

## Connect an assistant

Settings > AI assistants has `Add to` buttons for the supported AI apps and `Copy configuration` for other MCP clients. The assistant sees only the library you last opened.

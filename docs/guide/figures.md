# Figures

A figure in BlotStudio is a grid of cells, much like a spreadsheet: crops go into cells, and the cells around them hold lane labels, protein names, MW labels and other text. You build figures in the `Assemble` tab.

The tab has three parts: the `Figure library` on the left (your figures, folders and templates), the crop pane (`Crops` and `Shapes`) next to it, and the figure grid in the middle, with the figure's `Notes`, `Tags` and `Dates` on the right.

![A figure with Control and EGF lanes, size marks and three proteins, in a grid with the Finish button at the top](../images/figure-builder.png)

## Make a new figure

1. In the `Figure library`, press `New figure ▾`.
2. Choose `Blank`, `Based on previous figure` (the same layout as the figure you made last) or `From template`.
3. Type a `Title` and the `Number of lanes`. `Notes` and `Tags` are optional.
4. Press `Create figure`. The empty grid opens.

To keep a layout for later, right-click a figure and choose `New template from figure`, or press `New template ▾`. Templates are listed under `Templates`.

## Put a crop in a cell

1. Find the crop in the `Crops` pane. Click `Name`, `Edited`, `Created` or `Tags` to sort the list.
2. Drag the crop onto a cell of the grid.
3. The crop fills the cell. If it has MW marks, its MW labels appear beside it (see [Molecular weight markers](mw-markers.md)).

To replace the crop in a cell, select a crop in the pane, right-click the cell and choose `Set image`. Right-click a crop cell and choose `Go to source` to open the image it came from.

## Size unit

The unit of a figure's size labels (kDa, kb, bp or nt) is written by the figure, not by each number. Right-click a crop, or its size labels, and choose `Size unit`:

- `Beside the labels, centred`: once, on the outer side of the numbers, halfway down them. New figures start with this. With one label only, the unit follows the number (75 kDa).
- `Above the labels` or `Below the labels`: once above or below them.
- `After every number`.
- `No unit`: numbers only.
- `Use for every crop`: gives all crops of the figure the choice of this one, in one undo step.

The choice is for that crop only, is ticked in the menu, can be undone and is kept in copies of the figure and in templates. A choice that does not fit the crop is greyed, with the reason under it: `Above the labels` needs room above the top label, for example. If a stored choice stops fitting later, the unit is drawn beside the labels and the menu says so. A locked figure cannot be changed. A figure made with an earlier version of BlotStudio has no choice ticked and looks as it did (no unit for kDa, a unit after every number for the others) until you choose one. Labels on both sides of a crop get the unit on each side. The same is drawn on screen, in copies and in every export.

## Type text in a cell

1. Click a cell and type in the long field above the grid (`Type cell text…`).
2. Or press Enter (or F2) to type in the cell itself.
3. Use the toolbar for bold (Ctrl+B), italic (Ctrl+I), underline (Ctrl+U), superscript, subscript, font, size, colour and fill. Ctrl+Shift+> and Ctrl+Shift+< change the size one step.
4. The alignment buttons place the text in the cell; the angle options turn it, for example for lane labels written at 45 degrees.

As you type, BlotStudio suggests protein names, entry names and other words it has seen in the library. Turn this off under `Settings > Text prediction`.

## Add, remove and merge cells

- `+ Row` and `+ Column` in the toolbar add a row or a column at the end. Right-click a cell for `+ row above`, `+ row below`, `+ column left`, `+ column right`, `Delete column`, `Delete row` and `Clear content`.
- To merge, select a block of cells by dragging across them, and press `Merge cells` (Ctrl+M). `Split cells` (Ctrl+Shift+M) undoes it.
- The `Cell size` button sets the `Width`, `Height`, `Row spacing` and `Column spacing`.

## Resize by dragging and space a range

Open `Cell size` and press `Drag to resize`. While it is on (the button stays pressed), the pointer turns into a resize cursor over a border between columns or rows. Drag it: the value (for example Width 42 or Height 18) follows the pointer and the figure changes when you let go, as one step in `Undo`. Press the button again, or Esc, to leave the mode. It is off whenever you open a figure.

The spacing rows follow your selection. With one cell selected they read `Row spacing` and `Column spacing` and change the whole figure. With several rows or columns selected they read `Row spacing (selected rows)` and `Column spacing (selected columns)` and change only the gaps between them, so one panel can sit closer to its neighbour. `Reset spacing` clears every gap you set that way and leaves the figure-wide spacing as it was.

![The Cell size menu on two selected columns, with Drag to resize and Reset spacing at the bottom](../images/tutorial/figure-cell-size.png)

## Insert a symbol

Select one text cell (or double-click to edit it, with the caret where the symbol should go) and open the `Shapes` tab of the panel on the right. Click a tile in its `Symbols` group (or drag it onto a cell): filled and open triangles and arrow heads, `*`, `**`, `#`, a dagger, a filled and an open circle, or a star. The symbol takes the colour and size of the text around it. The keyboard works too: Tab to a tile and press Enter or Space. If nothing is selected, a message tells you to select one text cell or to double-click a cell first.

![The Symbols group in the Shapes tab: a grid of 15 symbols](../images/tutorial/figure-insert-symbol.png)

## Add a sample key

When lanes are labelled with short codes (1, 2, 3), `Sample key` explains them. Right-click a cell and choose `Sample key`: a block of rows appears under the figure with a heading row, `Code` and `Description`, and one row for each code found in the lane labels. Type what each code means. A figure has one key. If you delete its rows, the key is gone with them.

The key is part of the figure: `Copy legend text` ends with `Samples:` and the codes, and the passport and the AI assistants' text of the figure carry it too.

![A figure with a sample key under it: the codes 1 to 5 and what each stands for](../images/tutorial/figure-sample-key.png)

## Change the size of an arrow head

Select an arrow on the figure and, in the `Shapes` tab, choose `Arrow head`: a few presets and a slider make the head smaller or larger. The shaft still ends where the head begins.

## Select cells that are not next to each other

Hold Ctrl and click each cell. The selection can be any shape: an L, two separate blocks, single scattered cells. Text formatting and borders apply to every selected cell. Copy, cut and `Merge cells` need one rectangular block.

## Add borders

1. Select one or more cells (a block, or Ctrl-click for any shape).
2. Open the `Borders` button.
3. Pick a preset: `Outside` draws the outline of each group of selected cells, `Inside` the lines between selected cells, `All` both, `Top`, `Bottom`, `Left` or `Right` one side of each group, and `None` clears the borders of the selected cells. A preset whose sides are already painted shows pressed (dashed outline when only some are); click it again to remove those sides.
4. Choose `Solid` or `Dashed`, the `Thickness` and the `Colour`.

The same menu sets `Width %` and `Height %` (how much of the edge the line covers; each entry has a small horizontal or vertical double arrow in front of its word) and a `Bracket` at the line ends, on every painted side: a positive value turns the ends into the cell, a negative value out of it. Tick marks have their own `Tick marks` button beside it: one `Tick mark` toggle per side and the `Tick length`. One Ctrl+Z undoes the whole change. To shorten the border of one cell only, right-click it and choose `Border length`.

![The Borders menu open on a selected cell](../images/figures-borders.png)

## Draw shapes, arrows and charts

1. Open the `Shapes` tab of the crop pane.
2. Choose `Rectangle`, `Oval`, `Line`, `Arrow` or `Text box` and drag on the figure.
3. Select a shape to change its `Border colour`, `Fill colour`, `Thickness`, `Dash` and `Corner radius`. Delete removes the selected shape.

The same tab holds `Trends` and `Brackets` (ready-made marks you drop on the figure) and `Chart`, which inserts a live bar chart of a quantified image. See [Quantification](quantification.md#change-a-chart-in-a-figure).

## Check how it will look

Press the gridlines button (Ctrl+G) to hide the grid lines and see the figure exactly as it will be saved. Press it again to show them.

## Lock a figure

Press `Lock` in the figure toolbar (its tooltip says `Lock figure`), or right-click the figure in the `Figure library` and choose `Lock figure`. A locked figure cannot be edited, and it also protects what it uses:

- its crops cannot be moved, resized, turned or deleted on their images (dragging one offers `Make a copy`);
- the display, tints and orientation of its images are frozen;
- if it holds a chart, the regions of the charted image are frozen too.

The tooltip of each frozen control says `Used in locked figure` and names the figure. Press `Unlock` (`Unlock figure`) to edit again. Creating a review package locks its figures, so what you sent stays as you sent it.

## Organise figures

Right-click a figure in the `Figure library` for `Rename`, `Duplicate`, `Duplicate (without images)`, `Edit tags`, `Lock figure` and `Delete`. Press `+ New folder` beside the search box (or right-click empty space for `New folder`) to add a folder inside the selected one, then drag figures into folders. The column headings sort the list. The same keys work as in the image library: Up and Down move the selection (nothing opens until you press Enter), Right and Left open and close folders, F2 renames and Delete moves the selected items to the Recycle Bin.

## Good to know

- **Figures use the crops, not copies.** Change a crop's position or the image's display and every unlocked figure that uses it follows. Lock a figure to freeze it.
- **Undo.** Ctrl+Z undoes the last change to the figure. A figure is saved as you work; there is no separate save step for the figure itself.
- **Finished figures.** To save a picture of the figure, copy it or send it to a reviewer, use `Finish ▾`. See [Finish and export](finish-and-export.md).

## See also

- [Crops and display](crops-and-display.md)
- [Molecular weight markers](mw-markers.md)
- [Quantification](quantification.md)
- [Finish and export](finish-and-export.md)

# Molecular weight markers

Molecular weight (MW) marks record where the bands of a protein ladder sit on a blot, in kDa. BlotStudio keeps each mark with the crops beside it, so when you place a crop in a figure its MW labels come with it and stay in the right place.

You place marks on the `Import and Label` tab, on the open image, with the `MW marker` tool in the toolbar above it.

## Mark a ladder

1. Open the image that holds the ladder lane.
2. Hold the pointer on `MW marker` until its list opens, and choose `Ladder`.
3. The first time, a list of ladders opens (`Choose a ladder`). Click the ladder you ran, for example `Bio-Rad Precision Plus Protein All Blue`. Its sizes come with it, largest first.
4. The ladder window shows the sizes. Click the top band of the ladder on the blot: the first size is placed there.
5. Click the next band down, and the next. Each click places the next size in the list.
6. Press `Done` (or Enter) when the marks you need are placed. The tool turns off; the marks stay.

To place a size out of order, click it in the ladder window first, then click its band. To change the ladder, use the ladder window's title (`Choose another ladder`). When every size is placed, BlotStudio says `All marks placed.`; another click then drops an empty mark whose value you type yourself.

The list holds ladders from Bio-Rad, LI-COR and NEB. A ladder that is not in the list can be marked by hand.

## Place single marks by hand

1. Hold the pointer on `MW marker` and choose `Manual`.
2. Click on the blot where the band is. A small box opens next to the mark.
3. Type the size in kDa and press Enter.

Use this for a ladder that is not in the list, or to add a single reference size.

## See which crop a mark belongs to

A mark is attached to a crop on the same blot: by default the nearest crop on each channel. Select a mark to see its section on the right:

- `Channel(s) applied to` (on an image set) lists the channels where the mark counts. An MW mark must remain on at least one channel.
- `Blot(s) applied to` lists `Automatic` and the crops the mark can belong to. `Automatic` attaches it to the nearest crop on each channel. Click a crop to attach the mark to that crop yourself; click it again to detach it.

A mark does not have to lie inside the crop. The ladder is usually in lane 1, outside the crop of your protein; the mark is still recorded on the crop, as a height relative to the crop. That is what lets the label follow the crop into a figure.

To move a mark and a crop as one, select both, right-click and choose `Group MW marker & crop`. `Ungroup MW marker & crop` separates them again.

## Show MW labels in a figure

1. In `My Figures`, drag a crop that has MW marks into a cell of the figure.
2. The MW labels appear in the cell beside the crop, at the heights of the marks.
3. Drag the cell's alignment handles to line the crop up in the cell; dragging the left one up tilts the crop. The labels follow.

To add labels to a cell by hand, right-click the cell and choose `Insert MW label`. Other entries of the same menu:

- `Swap side` and `Switch MW-label/protein-name side` move the labels to the other side of the crop.
- `Reset MW-label formatting` puts back the default font and size.
- `Insert protein-name label` adds the protein name beside the crop.

![A figure with a cropped band in a grid of labelled cells](../images/figure-builder.png)

## Good to know

- **Marks never change the image.** They are records in the library, drawn on top of the image.
- **Marks are per image.** Each scan needs its own ladder marks. On an image set, a mark can count for several channels at once.
- **Locked figures.** The MW marks of a crop that a locked figure uses stay editable; the crop itself cannot be moved. See [Figures](figures.md#lock-a-figure).
- **Citation.** If MW values are labelled in a published figure, note the ladder you used. The `Cite` button in the top bar lists what is worth recording.
- **Tutorial.** The `Molecular weight ladder` tour in the tutorial shows these steps on a sample blot. See [Molecular weight ladder](../tutorial.md#molecular-weight-ladder).

## See also

- [Crops and display](crops-and-display.md)
- [Figures](figures.md)
- [Settings and shortcuts](settings-and-shortcuts.md)

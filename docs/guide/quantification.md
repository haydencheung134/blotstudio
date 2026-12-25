# Quantification

Quantification measures the signal of bands: you draw a region on each band (Signal) and one on an empty part of the blot (Background), and BlotStudio gives the integrated values, profiles and a bar graph that you can put in a figure.

It works on the open image in the `Import and Label` tab. Press `Quantify` in the toolbar above the image (or Alt+1) to turn it on; press it again to turn it off. The panel on the right becomes the `Quantify` panel, and the results table appears under the image.

## Draw a region on each band

1. Turn on `Quantify`. The switch next to it is on `Signal`, and the `Region` tool is ready.
2. Drag across the band in lane 1. The region appears with its number, and a row appears in the table.
3. For the next lane, hold Alt and drag the region to lane 2: a copy is placed there. Or select the region and press Alt+2 to copy it to the next lane on the right.
4. Repeat until every lane has a region.

The `Region` tool has the same shapes as the crop tool: hold the pointer on `Region` and choose `2-Line Area`, `Band Select` or `Rectangle`. Drag a region's handles to resize it, or select several and move them with the arrow keys (Shift for a bigger step).

## Set the background

1. Choose `Background` in the `Signal` / `Background` switch.
2. Draw one region on an empty part of the blot, near the bands.

Each image has one Background region; drawing a new one replaces the old one. With a Background, the table gains the `Background Subtracted Value` column.

## Tell BlotStudio which way the bands go

Under `Bands are:` in the `Quantify` panel, choose `Bright` for fluorescence or chemiluminescence (light bands on a dark background) or `Dark` for stains, film or absorbance (dark bands on a light background). With dark bands set to `Bright` the values come out negative; choose `Dark` and the bands become peaks.

This choice applies to the measured values only. The display `Invert` button is separate and never changes a measurement.

## Read the numbers

The `Quantification results` table has one row per region:

- `Entry` and `Type` (Signal or Background), and `Channel` on an image set;
- `Area`, `Raw Integrated Density` and `Background Subtracted Value`;
- with a loading control, `Control value` and `Normalised`;
- `Scaled BS (0-1)` and `Scaled Normalised (0-1)`, the values scaled so the smallest is 0 and the largest 1.

Press `Copy table` to copy the whole table with its headings; it pastes into Excel or another spreadsheet as cells. To copy only some rows, select them and press Ctrl+C. Drag a row to change the order.

The `PROFILES` part of the panel shows the profile of the selected region `Along length (X)` and `Across width (Y)`. `Stack plots` draws them one above the other.

## Normalise to a loading control

On an image set, one channel can be the loading control, for example the channel with actin or GAPDH.

1. Open the set and click the control channel, so that only that channel is shown and edited.
2. Turn on `Quantify` and press `Use as control` in the toolbar (or tick the loading control box in the `Quantify` panel).
3. Every other channel of the set is now divided by the control's `Background Subtracted Value`, lane by lane. The `Normalised` column fills in.

The control channel needs its own Background region.

## Compare groups of replicates

When you have several lanes of the same kind (three control lanes and three treated lanes, say), BlotStudio can give each group's mean and test whether the groups differ.

1. Select the rows of one group in the `Quantification results` table, right-click and choose `Set group…`. Type a name such as `Control` (BlotStudio suggests names from this image first, then from the library) and press `Set group`. Do the same for the other groups. The `Group` column fills in, and one `Undo` takes back one `Set group`. `Remove group` clears the name.
2. Under the table, the `Statistics` section shows a table with each group's `n`, `Mean`, `SD` and `SEM`, and a table of comparisons: the groups, the test, the `p` value and the `Significance` (`ns`, `*`, `**` or `***`).
3. Two groups are compared with Welch's t-test. Three or more groups get a one-way ANOVA line and Tukey's HSD for each pair. A group with a single entry is listed but not tested (`Needs at least 2 replicates`).
4. To show every group relative to one of them, choose it under `Control group`: each value is divided by the mean of that group on the same image, so the control mean is 1.
5. To pool replicates from other blots, press `Add another blot…` and pick a quantified image that uses the same group names. It appears as a chip, `Blot: <name>`, and `n` grows. Press × on the chip to remove it.

The values tested are the ones in the table: normalised to the loading control when the image set has one, otherwise background subtracted (the raw integrated density when the image has no Background region). Nothing here changes a measurement.

The bar graph can show `Groups` instead of `Lanes`: one bar for each group's mean, the replicates as dots on the bar, error bars of `SD` or `SEM`, and a bracket with stars above each pair with p < 0.05. Tick `Show ns` to bracket the other pairs too. When you add the chart to a figure, the same settings appear when you click the chart, and the figure's `Copy legend text` gains a sentence such as `Bars show mean ± SD of n = ... replicates`. The figure's passport records the statistics.

![The Quantify table with the Group column, and the Statistics section under it with the group table and the comparison](../images/tutorial/quantify-statistics.png)

## Make a bar graph

The `Bar graph` at the bottom of the `Quantify` panel plots one bar per Signal region. Use the `Bar graph value` list to choose `Raw integrated`, `Background Subtracted`, `Normalised` or `Scaled 0-1`. A choice that cannot be drawn yet says why (for example `Needs a Background region`).

Under the graph:

- `Add to figure` adds the chart as a new bottom row of a figure you choose, or of a `New figure`.
- `Copy as image` copies the chart as a PNG picture.
- `Save as new figure` makes a new figure with the chart and its text as cells you can edit.

## Change a chart in a figure

A chart in a figure stays linked to its image: when you change the regions, the chart follows. Click the chart in the figure to see its settings on the right:

1. `Value` picks what the bars show, as in the bar graph.
2. `Min`, `Max` and `Starts at 0` set the axis.
3. `Align to lanes` centres each bar on its lane in a crop cell of the same figure.
4. `Bar width`, `Font size`, `Bar colour` (`Each bar` or `Entry colours`) and `Value labels` change the look.

`Refresh` reads the image again. `Detach` freezes the current numbers and removes the link. If the image is gone or changed, the chart says so and offers `Relink`. You can also insert a chart from the `Shapes` tab of the crop pane with `Chart`.

## Good to know

- **Values are measured on the stored pixels.** Display settings (Min, Max, gamma, Invert, tint) never change a value. The original file is never changed either.
- **Regions are saved with the image.** They stay when you close the image, and `Quantify` shows a small dot when an image already has regions.
- **Locked figures.** If a locked figure charts this image, its regions, `Bands are:` and the loading control cannot be changed until the figure is unlocked.
- **In a review package** a reviewer can move and redraw regions to explore. Nothing is saved, and `Restore author's settings` puts the author's regions back. See [Figure Passport and review packages](passport-and-review-packages.md).

## See also

- [Tutorial: Quantification](../tutorial/quantification.md)
- [Crops and display](crops-and-display.md)
- [Figures](figures.md)
- [Finish and export](finish-and-export.md)

# 7. More about quantification

[Tutorial contents](index.md) · Part 2: everything else

The [Quantification tour](quantification.md) covers the basics. These steps add the rest.

1. **Copy a region to the next lane.** Select one region and press Alt+2: a copy lands one lane to the right.
2. **Move many regions.** Select several (Ctrl+A selects all) and move them with the arrow keys; Ctrl+C and Ctrl+V copy and paste them.
3. **Read the profiles.** Select a region; the `PROFILES` part of the panel shows it `Along length (X)` and `Across width (Y)`. `Stack plots` draws them one above the other.
4. **Normalise to a loading control.** On an image set, click the control channel (for example actin), then press `Use as control`. The other channels are divided by the control lane by lane; read `Control value` and `Normalised` in the table. The control channel needs its own Background region.
5. **Choose what the bar graph shows.** In `Bar graph value`, pick `Raw integrated`, `Background Subtracted`, `Normalised` or `Scaled 0-1`.
6. **Use the chart.** Under the graph, `Add to figure` adds it as a new bottom row of a figure, `Copy as image` copies it, and `Save as new figure` makes a figure of it.
7. **Change a chart in a figure.** Click the chart in the figure. Set `Value`, `Min`, `Max`, `Starts at 0`, `Align to lanes`, `Bar width`, `Font size`, `Bar colour` and `Value labels`. `Refresh` reads the image again, `Detach` freezes the numbers, and `Relink` reconnects a chart whose image changed.

See [Quantification](../guide/quantification.md).

**Compare groups of replicates**

1. Select the rows of the lanes that belong together in the `Quantification results` table, right-click and choose `Set group…`.
2. Type a name, for example `Control`, and press `Set group`. Give the other lanes their own name, for example Treated.
3. Look under the table: the `Statistics` section lists each group with `n`, `Mean`, `SD` and `SEM`, and the test between the groups with its `p` value.
4. Choose `Control group` to show every value relative to one group, or press `Add another blot…` to pool replicates from another quantified image.
5. In the bar graph choose `Groups`: bars for the means, a dot for each replicate and brackets with stars between groups that differ.

![The Statistics section under the table: the group table and the comparison of Control and Treated](../images/tutorial/quantify-statistics.png)

See [Compare groups of replicates](../guide/quantification.md#compare-groups-of-replicates).

---

[‹ Previous: 6. More about crops](more-about-crops.md) · [Tutorial contents](index.md) · [Next: 8. More about MW marks ›](more-about-mw-marks.md)

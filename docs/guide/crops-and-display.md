# Crops and display

A crop is a region of an image that you name and label, usually one row of bands; it is what you place in a figure. The display settings (black point, white point, gamma, tint) decide how an image looks on screen and in figures. Both are kept in the library, and neither ever changes the original file.

Open an image by clicking it in the `Image library` on the `Import and Label` tab. The image fills the middle; the panels on the right show the crop, the display and the channels.

![A blot with a crop drawn around its band row, and the Adjustments panel on the right](../images/crop-editing.png)

## Draw a crop

1. Press `Crop` in the toolbar above the image.
2. Press at the left end of the band row, drag along the bands, and let go at the right end.
3. Click once more beside the line to set the crop's width across the bands.

That is the `2-Line Area` shape. To use another shape, hold the pointer on `Crop` until its list opens and choose:

- `2-Line Area`: two points along the bands, then the width. Good for a row that runs at a slight angle.
- `Band Select`: press at one end and drag through the middle of the row.
- `Rectangle`: drag from one corner to the opposite corner.

The same list has a `Full image` switch, which makes one crop of the whole image.

## Name and label a crop

Each crop has two names in the `Crop` section on the right:

1. Click `Entry name` and type what the crop is (for example a sample or condition). Press `Enter`.
2. Click `Protein name`, type the first letters and pick the protein from the list (click it, or press `Tab`). Press `Enter`.

`Notes` and `Tags` below take free text. Both names, notes and tags can be searched later.

## Adjust, move and turn a crop

- Drag a crop to move it. Arrow keys move the selected crop a step; hold Shift for a bigger step.
- Drag a handle on an edge or a corner to change its size.
- Drag the handle at the middle of the right edge up or down to turn the crop.
- For exact numbers, open `Dimensions` and `Positions` in the `Crop` section and type the position, width, height or `Rotation (°)`.
- Hold Alt while you drag to drag a copy of the crop instead of the crop itself.

## Use the crop menu

Right-click a crop on the image for:

- `Copy` (then Ctrl+V pastes it, on this image or another) and `Copy as image` (a picture of the crop for another program);
- `Lock region` and `Unlock region`;
- `Group MW marker & crop` (see [Molecular weight markers](mw-markers.md));
- `Go to figure`, to open a figure that uses this crop;
- `Delete crop`.

Ctrl+Shift+S saves the selected crop as a new image in the library.

## Lock a crop

Press the padlock on the `Crop` section header (`Lock region`). A locked crop has no handles and cannot be moved, resized, turned or deleted until you press it again (`Unlock region`). Its names, notes and tags stay editable.

A crop that a locked figure uses is locked too: its tooltip says `Used in locked figure` with the figure's name, and dragging it offers `Make a copy` instead. See [Figures](figures.md#lock-a-figure).

## Record the antibody

Each crop has an `Antibody` section with four fields: `Antibody` (for example anti-GAPDH), `Product code`, `Supplier` and `Dilution`. As you type, BlotStudio suggests antibodies used before in this library first, then entries from your own antibody catalogue (`Settings > Antibody catalogue`, a CSV list you import with `Import list (CSV)`). Picking a suggestion fills the antibody, product code and supplier together.

The antibody record is written into the Figure Passport of every figure that uses the crop. In an image set, each channel's crop has its own record.

## Change the display range

The `Adjustments` panel on the right shows a histogram of the image with three handles.

1. Drag the `Min` handle: pixels at or below it show black.
2. Drag the `Max` handle: pixels at or above it show white.
3. Drag the `Gamma` handle (or type a value) to brighten or darken the middle tones.

You can type exact values in the `Min`, `Max` and `Gamma` fields. `Auto` sets Min and Max from the image so the signal fills the display; its small arrow (`Auto options`) offers other choices. The reset button (`Reset Min / Max / Gamma`) goes back to the start. `Invert` shows dark bands on a light background or the other way round.

`Show clipped pixels` colours the pixels the range cuts off: blue at or below `Min`, red at or above `Max`. With `Show display details` on (`Settings > Display`) the panel also shows the share of clipped pixels and a line that states the range and gamma.

## Pixels clipped at the detector

A scanner or camera can only record up to a top value. A band brighter than that is recorded flat at the top, and its measured value is too low. BlotStudio counts these pixels in the full-resolution data, never in the screen picture, so a single clipped pixel is not lost when the image is shown small.

The `Adjustments` panel says it in one of three ways, depending on what BlotStudio knows:

- `At the detector's maximum (<value>, stated by the instrument): <n> pixels (<share>%)`: the scan file states the top value.
- `At the file's maximum value (<value>): <n> pixels (<share>%), likely saturated in the scan`: the file does not say, so the largest value the format can hold (255 or 65,535) is used.
- `Flat-topped at <value>: <n> pixels (<share>%), likely clipped by the detector (no maximum stated)`: BlotStudio found a flat top in the data itself: at least 3 touching pixels at one value that sits far above the next values below it.

Nothing is said when no pixel is clipped, and `Counting…` shows while BlotStudio counts. An 8-bit export or a lossy file such as a JPEG is never counted, because its top value means nothing about the detector.

Where you see it:

- A small magenta dot on the `Clipping` button (its tooltip is `Show clipped pixels` and the line above). It is there only when some pixels are clipped. In an image set the dot, line and badge belong to the channel you are editing.
- With the overlay on, the clipped pixels are magenta, over the red and blue of the display range. A small legend chip in the image lists `Magenta: clipped at the detector`, `Red: above Max` and `Blue: below Min` with the number of pixels of each. In an image set the overlay checks every visible channel.
- In Quantify, a region that holds clipped pixels shows a warning mark in the `Entry` column. Its tooltip says how many pixels are clipped and that the value is a lower bound.
- `Copy table` (and Ctrl+C on selected rows) adds a last column, `Detector-clipped px`: how many pixels of that region are clipped. It is blank until they are counted.
- A saved figure's passport records the count for each panel, and `Copy legend text` adds a line such as `Panel P1: 24 pixels clipped at the detector.`

A measured value on clipped pixels is a lower bound. Use a shorter exposure or a lower gain for a band that clips. Display settings never change the count or any measured value.

If you prefer sliders, tick `Brightness and Contrast` under `Settings > Display`.

## Turn or flip an image

In the `Adjustments` panel, use `Rotate anticlockwise`, `Rotate clockwise`, `Flip horizontal` and `Flip vertical`. `Reset orientation` puts the image back as it was imported. Crops turn with the image.

## Work with channels

An image set holds several channels of one blot (for example the 700 and 800 channels of an infrared scan). Opening the set shows them as one combined view, with the channels listed under it.

![An image set opened: the combined view in the middle and its channels in the Channels panel](../images/crops-and-display-image-set.png)

1. Click a channel in the Channels panel to choose it: your display edits now go to that channel only. Ctrl-click adds or removes another channel.
2. Press `All` in the `Editing:` row to edit every channel at once.
3. Click a channel's eye to hide or show it in the combined view.
4. Choose a tint for each channel with its colour swatch. `Original` shows the channel without a tint; `Heatmap` shows it in false colour.

A crop drawn on a set can apply to one channel or several. Change that under `Channel(s) applied to` in the `Crop` section, or with `Apply to channel(s)`.

## Image sets of different sizes

A set can hold scans of different pixel sizes. BlotStudio never copies a crop, a mark or a setting between two images of different sizes, because the positions would not mean the same pixels. The Channels panel says `Mixed sizes: things are not copied between different sizes`. When you draw a crop with all channels chosen, the channels of another size get none and a message names them (Not applied to the channel: different size). On a selected crop the chip of such a channel is greyed, and hovering shows the reason. A ladder mark is applied the same way. Same-sized sets work as before.

## Copy edits to another image

In `Transfer edits` on the right, press `Copy all edits` on one image, open another, and press `Paste all edits`. A window lets you choose what to paste, such as the display, orientation, channel appearance, image tags, image resolution and the background region. When the images differ in size, choose `Keep pixel positions` or `Scale positions to fit`.

## Good to know

- **The original is never changed.** Display settings, orientation, tints and crops are records in the library. The original file in `assets` is never rewritten.
- **The display does not change measurements.** Quantification reads the stored pixel values. `Invert` and the display range only change what you see. See [Quantification](quantification.md).
- **16-bit images.** Min and Max are raw pixel values. For a 16-bit or floating-point image without the instrument's own display values, `Reset` goes back to the Auto range set at import.
- **Locked figures freeze the display.** When a locked figure uses an image, its display controls, tints and orientation buttons are disabled, with the same `Used in locked figure` tooltip.
- **Undo.** Ctrl+Z undoes the last change, and Ctrl+Shift+Z redoes it. The undo and redo arrows in the top bar do the same.

## See also

- [Tutorial: Drawing regions](../tutorial/drawing-regions.md)
- [Library and import](library-and-import.md)
- [Molecular weight markers](mw-markers.md)
- [Quantification](quantification.md)
- [Figures](figures.md)

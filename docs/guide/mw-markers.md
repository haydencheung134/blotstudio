# Molecular weight markers

Molecular weight (MW) marks record where the bands of a ladder sit on a blot or gel: protein sizes in kDa, DNA sizes in bp and RNA sizes in nt. BlotStudio keeps each mark with the crops beside it, so when you place a crop in a figure its MW labels come with it and stay in the right place.

You place marks on the `Prepare` tab, on the open image, with the `MW marker` tool in the toolbar above it.

## Mark a ladder

1. Open the image that holds the ladder lane.
2. Hold the pointer on `MW marker` until its list opens, and choose `Ladder`.
3. The first time, a list of ladders opens (`Choose a ladder`). Click the ladder you ran, for example `Bio-Rad Precision Plus Protein All Blue`. Its sizes come with it, largest first.
4. The ladder window shows the sizes. Click the top band of the ladder on the blot: the first size is placed there.
5. Click the next band down, and the next. Each click places the next size in the list.
6. Press `Done` (or Enter) when the marks you need are placed. The tool turns off; the marks stay.

To place a size out of order, click it in the ladder window first, then click its band. To change the ladder, use the ladder window's title (`Choose another ladder`). When every size is placed, BlotStudio says `All marks placed.`; another click then drops an empty mark whose value you type yourself.

A ladder that is not in the list can be marked by hand.

## The ladders in the list

The list has three groups. Each group has one unit.

### Protein ladders (kDa)

- `Bio-Rad Precision Plus Protein All Blue`
- `Bio-Rad Precision Plus Protein Dual Color`
- `Bio-Rad Precision Plus Protein Kaleidoscope`
- `LI-COR Chameleon Duo Pre-stained`
- `NEB Blue Prestained, Broad Range (11–250 kDa)`
- `NEB Color Prestained, Broad Range (10–250 kDa)`
- `NEB Unstained, Broad Range (10–200 kDa)`
- `Thermo Fisher HiMark Pre-stained`
- `Thermo Fisher HiMark Unstained`
- `Thermo Fisher iBright Prestained (LC5615)`
- `Thermo Fisher MagicMark XP Western`
- `Thermo Fisher PageRuler Plus Prestained (10–250 kDa)`
- `Thermo Fisher PageRuler Unstained (26614)`
- `Thermo Fisher PageRuler Unstained Broad Range (26630)`
- `Thermo Fisher SeeBlue Pre-stained (LC5625)`
- `Thermo Fisher Spectra Multicolor Broad Range`

### DNA ladders (bp, shown as kb from 1000 bp)

- `Bio-Rad 1 kb Molecular Ruler`
- `Bio-Rad 100 bp Molecular Ruler`
- `Bio-Rad EZ Load 1 kb Molecular Ruler`
- `Bio-Rad EZ Load 100 bp Molecular Ruler`
- `NEB 1 kb DNA Ladder`
- `NEB 1 kb Plus DNA Ladder`
- `NEB 100 bp DNA Ladder`
- `NEB Quick-Load 1 kb Extend DNA Ladder`
- `NEB Quick-Load 100 bp DNA Ladder`
- `Thermo Fisher GeneRuler 1 kb (ready-to-use)`
- `Thermo Fisher GeneRuler 1 kb Plus`
- `Thermo Fisher GeneRuler 100 bp`
- `Thermo Fisher GeneRuler 100 bp Plus`
- `Thermo Fisher GeneRuler 50 bp`
- `Thermo Fisher GeneRuler Low Range`
- `Thermo Fisher GeneRuler Ultra Low Range`

The two `EZ Load` rulers use the same drawing as the plain ruler of the same range.

### RNA ladders (nt)

- `Thermo Fisher RiboRuler High Range`
- `Thermo Fisher RiboRuler Low Range`

## Units

- **kDa** for proteins, shown as before.
- **bp and kb** for DNA. Below 1000 a size reads in bp (`500 bp`); from 1000 it reads in kb with up to two decimals (`1.5 kb`, `10 kb`).
- **nt** for RNA, always in nt (`6000 nt`).

The same form is used in the value box, in figures and exports and in passports and reports. In the ladder window and in a figure's MW labels, a kDa size is the number alone.

**One unit per image.** Once an image has marks of one unit, the ladders of the other units are greyed out on it, with a line such as "This image has bp marks". A DNA image therefore greys the protein and RNA ladders. BlotStudio does not mix units on one image and does not convert between them.

## Place single marks by hand

1. Hold the pointer on `MW marker` and choose `Manual`.
2. Click on the blot where the band is. A small box opens next to the mark.
3. Type the size and press Enter. On an image with no marks yet, choose `kDa`, `bp` or `nt` beside the number (kDa unless you change it); after that the image keeps its unit. Typing `1.5 kb` means 1500 bp.

Use this for a ladder that is not in the list, or to add a single reference size.

## See which crop a mark belongs to

A mark is attached to a crop on the same blot: by default the nearest crop on each channel. Select a mark to see its section on the right:

- `Channel(s) applied to` (on an image set) lists the channels where the mark counts. An MW mark must remain on at least one channel.
- `Blot(s) applied to` lists `Automatic` and the crops the mark can belong to. `Automatic` attaches it to the nearest crop on each channel. Click a crop to attach the mark to that crop yourself; click it again to detach it.

A mark does not have to lie inside the crop. The ladder is usually in lane 1, outside the crop of your protein; the mark is still recorded on the crop, as a height relative to the crop. That is what lets the label follow the crop into a figure.

To move a mark and a crop as one, select both, right-click and choose `Group MW marker & crop`. `Ungroup MW marker & crop` separates them again.

## Show MW labels in a figure

1. In `Assemble`, drag a crop that has MW marks into a cell of the figure.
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
- **Tutorial.** The `Molecular weight ladder` tour in the tutorial shows these steps on a sample blot. See [Molecular weight ladder](../tutorial/molecular-weight-ladder.md).

## See also

- [Crops and display](crops-and-display.md)
- [Figures](figures.md)
- [Settings and shortcuts](settings-and-shortcuts.md)

# Molecular weight markers

Molecular weight (MW) marks record where the bands of a ladder sit on a blot or gel: protein sizes in kDa, DNA sizes in bp or kb and RNA sizes in nt. BlotStudio keeps each mark with the crops beside it, so when you place a crop in a figure its MW labels come with it and stay in the right place.

You place marks on the `Prepare` tab, on the open image, with the `MW marker` tool in the toolbar above it.

## Mark a ladder

1. Open the image that holds the ladder lane.
2. Hold the pointer on `MW marker` until its list opens, and choose `Ladder`.
3. The first time, the ladder list opens. Choose `Protein`, `DNA` or `RNA` at its top. Each row shows a small picture of the lane, the ladder's name, its maker and its range of sizes. Click the ladder you ran, for example `Precision Plus All Blue`.
4. The ladder window shows the sizes, largest at the top, with the unit once above them. Click the top band of the ladder on the blot: the first size is placed there.
5. Click the next band down, and the next. Each click places the next size in the list. You can click quickly; you do not have to wait. A click that cannot place a size says why in the ladder window.
6. Press `Done` (or Enter) when the marks you need are placed. The tool turns off; the marks stay.

The window counts what you have done, such as 3 of 14 placed. A placed size has a blue outline, a green dot and a line to it; a size still to place is a plain number with a hollow circle; the next one is solid blue.

To place a size out of order, click it in the ladder window first, then click its band. To change the ladder, click the window's title, which shows the maker and the ladder's name; the title also moves the window when you drag it. When every size is placed, BlotStudio says `All marks placed.`; another click then drops an empty mark whose value you type yourself.

A ladder that is not in the list can be marked by hand.

## Choose which ladders are listed

The ladder list shows the ladders you have ticked, and the one in use. To begin with, ten are ticked: the seven Bio-Rad, LI-COR and NEB protein ladders and the NEB 100 bp, 1 kb and 1 kb Plus DNA ladders.

1. In the ladder list, press `Choose ladders in Settings` at the end (it also says how many of the ladders are shown). Or open `Settings > Ladders`.
2. Type in the search box (name, maker, product code or type), or press `All`, `Protein`, `DNA` or `RNA`.
3. Tick a ladder to put it in the list, or untick it to take it out. Click a row to see the ladder beside the table. Click a column heading to sort.
4. "Use the default 10" goes back to the first ten.

The choice is kept on this computer. A type with no ticked ladder says so in the list, for example `No RNA ladders chosen`.

## The ladders

Some Thermo Fisher ladders are also sold under the Invitrogen name; their maker reads Thermo Fisher (Invitrogen), and a search finds either name.

### Protein

| Ladder | Maker | Code | Unit | Ticked at first |
| --- | --- | --- | --- | --- |
| Precision Plus All Blue | Bio-Rad | 1610373 | kDa | yes |
| Precision Plus Dual Color | Bio-Rad | 1610374 | kDa | yes |
| Precision Plus Kaleidoscope | Bio-Rad | 1610375 | kDa | yes |
| Chameleon Duo Pre-stained | LI-COR | 928-60000 | kDa | yes |
| Blue Prestained, Broad Range | NEB | P7718 | kDa | yes |
| Color Prestained, Broad Range | NEB | P7719 | kDa | yes |
| Unstained, Broad Range | NEB | P7717 | kDa | yes |
| HiMark Pre-stained | Thermo Fisher (Invitrogen) | LC5699 | kDa |  |
| HiMark Unstained | Thermo Fisher (Invitrogen) | LC5688 | kDa |  |
| iBright Prestained | Thermo Fisher (Invitrogen) | LC5615 | kDa |  |
| MagicMark XP Western | Thermo Fisher (Invitrogen) | LC5602 | kDa |  |
| PageRuler Plus Prestained | Thermo Fisher | 26619 | kDa |  |
| PageRuler Unstained | Thermo Fisher | 26614 | kDa |  |
| PageRuler Unstained Broad Range | Thermo Fisher | 26630 | kDa |  |
| SeeBlue Pre-stained | Thermo Fisher (Invitrogen) | LC5625 | kDa |  |
| Spectra Multicolor Broad Range | Thermo Fisher | 26634 | kDa |  |

### DNA

| Ladder | Maker | Code | Unit | Ticked at first |
| --- | --- | --- | --- | --- |
| 1 kb Molecular Ruler | Bio-Rad | 1708204 | kb |  |
| 100 bp Molecular Ruler | Bio-Rad | 1708202 | bp |  |
| EZ Load 1 kb Molecular Ruler | Bio-Rad | 1708355 | kb |  |
| EZ Load 100 bp Molecular Ruler | Bio-Rad | 1708352 | bp |  |
| 1 kb DNA Ladder | NEB | N3232 | kb | yes |
| 1 kb Plus DNA Ladder | NEB | N3200 | kb | yes |
| 100 bp DNA Ladder | NEB | N3231 | bp | yes |
| Quick-Load 1 kb Extend DNA Ladder | NEB | N3239 | kb |  |
| Quick-Load 100 bp DNA Ladder | NEB | N0467 | bp |  |
| GeneRuler 1 kb | Thermo Fisher | SM0313 | bp |  |
| GeneRuler 1 kb Plus | Thermo Fisher | SM1333 | bp |  |
| GeneRuler 100 bp | Thermo Fisher | SM0243 | bp |  |
| GeneRuler 100 bp Plus | Thermo Fisher | SM0323 | bp |  |
| GeneRuler 50 bp | Thermo Fisher | SM0373 | bp |  |
| GeneRuler Low Range | Thermo Fisher | SM1193 | bp |  |
| GeneRuler Ultra Low Range | Thermo Fisher | SM1213 | bp |  |

### RNA

| Ladder | Maker | Code | Unit | Ticked at first |
| --- | --- | --- | --- | --- |
| RiboRuler High Range | Thermo Fisher | SM1821 | nt |  |
| RiboRuler Low Range | Thermo Fisher | SM1831 | nt |  |

## Units

Each ladder has one unit, the one printed on its reference sheet:

- **kDa** for proteins.
- **kb** for the Bio-Rad 1 kb rulers and the NEB 1 kb ladders. **bp** for every other DNA ladder, the Thermo Fisher 1 kb ones included.
- **nt** for RNA.

A size is shown in that unit and never switches part-way. kb is exact, with no trailing zeros: 1.517 kb, 1.5 kb, 10 kb, 0.5 kb.

**One unit per image.** bp and kb are one family: on a bp image a mark from a kb ladder is shown in bp, and the other way round, so you can use both kinds of ladder there. kDa, nt and the bp / kb family never mix: the types that do not fit are greyed out in the ladder list, with a line such as "This image has bp marks". The same rule holds when you paste marks. Marks linked across the channels of an image set keep one unit.

**Change bp to kb (or back).** Click the number on a mark, press the unit button inside the label and choose `kb` or `bp`. Every mark of the image changes, and one Ctrl+Z brings them all back. The sizes themselves do not change. You can choose another family only while no other mark on the image has a value.

## Place single marks by hand

1. Hold the pointer on `MW marker` and choose `Manual`.
2. Click on the blot where the band is. A label opens next to the mark.
3. Type the size and press Enter (Escape cancels). The unit button inside the label lists `kDa`, `kb`, `bp` and `nt`; on an image with no marks yet, choose any (kDa unless you change it). On an image that has marks, a number without a unit is in the image's unit: 1.5 on a kb image means 1.5 kb. A typed unit of the same family is converted, so 1.5 kb typed on a bp image becomes 1500 bp. A unit of another family is refused.

## Labels on the blot

A label holds only its number. The unit stands once on the blot, above the topmost column of labels. On an image without a crop the label stands left of its dot. An empty mark reads `No size`. Click the number to type a new one; click the edge of the label to select it, then press Delete to remove the mark. Drag a label to move it. A label follows its band, and labels that would overlap are spread apart.

Use this for a ladder that is not in the list, or to add a single reference size.

## See which crop a mark belongs to

A mark is attached to a crop on the same blot: by default the nearest crop on each channel. Select a mark to see its section on the right:

- `Channel(s) applied to` (on an image set) lists the channels where the mark counts. An MW mark must remain on at least one channel.
- `Blot(s) applied to` lists `Automatic` and the crops the mark can belong to. `Automatic` attaches it to the nearest crop on each channel. Click a crop to attach the mark to that crop yourself; click it again to detach it.

A mark does not have to lie inside the crop. The ladder is usually in lane 1, outside the crop of your protein; the mark is still recorded on the crop, as a height relative to the crop. That is what lets the label follow the crop into a figure.

To move a mark and a crop as one, select both, right-click and choose `Group MW marker & crop`. `Ungroup MW marker & crop` separates them again.

## Show MW labels in a figure

1. In `Assemble`, drag a crop that has MW marks into a cell of the figure.
2. The MW labels appear in the cell beside the crop, at the heights of the marks. A new figure writes the unit once beside them; see [Size unit](figures.md#size-unit).
3. Drag the cell's alignment handles to line the crop up in the cell; dragging the left one up tilts the crop. The labels follow.

To add labels to a cell by hand, right-click the cell and choose `Insert MW label`. Other entries of the same menu:

- `Swap side` and `Switch MW-label/protein-name side` move the labels to the other side of the crop.
- `Reset MW-label formatting` puts back the default font and size.
- `Insert protein-name label` adds the protein name beside the crop.

![A figure with Control and EGF lanes, size marks and three proteins, in a grid with the Finish button at the top](../images/figure-builder.png)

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

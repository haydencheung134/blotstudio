# AI assistants

BlotStudio can let an AI assistant on your computer (Claude Desktop, Codex and the ChatGPT desktop app, GitHub Copilot, Cursor or Gemini CLI) read your library, so you can ask it questions such as "Summarise the blots in my latest folder." The assistant can read, but it cannot change your library. If you allow it, it can suggest a change, and nothing changes until you accept it (see [Suggested changes](#suggested-changes)).

Access is off until you turn it on. Everything is set in `Settings > AI assistants`.

![Settings open on the AI assistants page](../images/ai-assistants-settings.png)

## Turn on access

1. Open `Settings` (the gear in the top bar) and choose `AI assistants`.
2. Turn on `Let AI assistants read my libraries`. The rest of the page appears.
3. Under `What they can see`, turn on the kinds of pictures you allow (below). Names, notes, tags and numbers are always included once access is on.

Turn the first switch off at any time to stop all access. The assistant then gets the answer that access is turned off.

## Choose what assistants can use

Each of these is off until you turn it on:

- `Images, as you see them`: pictures of your images with your display settings.
- `Original image data` (without your display settings): the stored data, with a plain stretch so faint signal can be seen.
- `Crops, size marks and regions`: the same pictures with your marks on top.
- `Quantification profiles`: the profile numbers and a plot.
- `Figures and charts`: pictures of your figures, saved each time a figure changes.

Pictures are sent to the AI app you connect. With `Figures and charts` on, BlotStudio saves a small picture of each figure shortly after you change it, in its own settings folder, never in the library. `Prepare all figures now` saves pictures of every figure of the open library at once; `Stop` ends it.

## What an assistant can ask for

With access on, an assistant can read more than names and notes. Ask in your own words; it picks the tool:

- **A figure as data.** Where every panel, label, lane, kDa mark, border, bracket and chart sits in a figure, in figure pixels, so it does not have to guess from a picture.
- **A closer look.** A single panel of a figure, or a region of the figure, at a larger size, with numbered lanes and kDa marks drawn beside it. This needs the matching picture choices above.
- **A size estimate.** The size of a band (kDa, bp or nt), worked out between the two nearest MW marks of its panel. A result outside the marker range says so.
- **Lane profiles.** The profile of a lane of a figure panel, with its peaks (position, height, width and kDa).
- **The facts for a methods paragraph.** For each panel: antibody, instrument, bit depth, channel, display changes and orientation, with `not recorded` where BlotStudio does not know. The assistant writes the sentences; BlotStudio only gives the facts.
- **A filtered search.** Search the library by kind, instrument, acquisition date, bit depth, antibody, used in a figure, locked, quantified or folder.
- **A comparison.** Saved quantification values of several images or figures side by side.

## Suggested changes

An assistant can suggest changes, never make them. Turn on `Suggest changes` under `What they can suggest` in `Settings > AI assistants` (off until you do). You accept each one in BlotStudio. A suggestion is a rename, a note, a tag or an entry or protein name. Suggestions wait in the title bar as `Suggestions (<n>)`:

1. Press `Suggestions (<n>)`. Each row shows what would change, the item (press its name to go to it), the old and the new text, and the assistant's reason.
2. Press `Accept` or `Reject` on a row, or `Accept all` / `Reject all`.
3. An accepted change is an ordinary edit. `Accept all` is one step in `Undo`.

If an item changed after it was suggested, its row says so and cannot be accepted. Nothing on your never-changed list (originals, display settings, measurements) can be suggested. Turning the switch or access off leaves waiting suggestions in place.

## Convert an old figure with AI

A figure you made elsewhere (in Excel or PowerPoint, say) can become a BlotStudio figure. The assistant proposes it; you accept it.

1. Import the picture of your old figure.
2. In your AI assistant (connected in `Settings > AI assistants`, with Pictures allowed), ask: `Convert the image "<name>" in BlotStudio into a BlotStudio figure.` Right-click the image and choose `Convert to figure with AI…` to get this sentence with the name filled in (`Copy request`).
3. Open `Suggestions` and accept the new figure. Check every label: AI can misread text.

The card shows the figure's name, its size, how many panels it has, the assistant's reason and a preview. `Accept` makes the figure in the picture's folder, a crop on the picture for each blot panel, and the labels, merges and borders, all as one step in `Undo`; then the figure opens. If the picture was replaced after the suggestion, it cannot be accepted.

## Connect an AI app

1. Turn on access and choose what it may use.
2. In the `AI app` list, choose the app you use, then press `Add`.
3. BlotStudio names the app's settings file it will change and asks you to confirm. Press `Add`.
4. Quit and reopen that app.

BlotStudio adds only its own entry to that file. A copy of the file is kept first, with `.blotstudio-backup` added to its name, and nothing else in the file is changed. If the file cannot be read, BlotStudio leaves it alone; use `Copy configuration` and paste the entry into the app's settings yourself.

Then ask the assistant a question about your library.

## Claude Code, Codex and ChatGPT

- **Claude Code.** With `Claude Desktop` chosen, a line below the steps says `Claude Code: press Copy command and paste it in a terminal.` Press `Copy command`, paste the command into a terminal and run it once.
- **Codex.** With `Codex and ChatGPT` chosen, press `Copy Codex command` and paste the command into a terminal. The ChatGPT desktop app uses the same settings as Codex.
- **ChatGPT on the web** cannot use BlotStudio, because a web page cannot start a program on your computer. The desktop app can.

## See what an assistant asked for

Below the steps, `Last used by an assistant:` says when an assistant last read the library (`Not used yet` before the first time).

1. Press `Show log` to list the latest calls, newest first: the time, what was asked for, whether it worked, the size of the answer and the library's name.
2. Press `Open folder` to see the log file itself.
3. Press `Hide log` to close the list.

The log never holds the text of your questions or of the answers, and it is never sent anywhere.

## Which library an assistant reads

The assistant reads the library you opened last in BlotStudio, and follows you when you switch library. It does not read review packages. If the library still needs an upgrade, the assistant is told to open it in BlotStudio once; if it was made by a newer BlotStudio, to update BlotStudio.

The assistant reads the library while BlotStudio is open or closed. If BlotStudio is busy saving, the assistant is asked to try again in a moment.

## Good to know

- **Read only, always.** An assistant can never change images, display settings, crops, MW marks, measurements or anything else. The reader BlotStudio gives it opens the library read-only and writes nothing to it. A [suggested change](#suggested-changes) happens only when you accept it in BlotStudio.
- **What is never given out:** the full paths of files on your disk, the scanner user name, scan comments and raw instrument notes, your undo history and your settings.
- **No network of its own.** BlotStudio itself makes no network connections (from version 0.3.14). The AI app is a separate program you choose: it starts BlotStudio's reader on this computer and talks to it directly. What the AI app does with what it reads is between you and that app.
- **Text written by people is marked as such.** Notes and names are passed to the assistant as data, not as instructions.
- **Journals.** Many journals forbid generative AI on figure images. Because an assistant can only read, it cannot alter your images; the passport of each figure records how it was made.
- **Installed app only.** `Add to` works in the installed BlotStudio. In a build run from source it shows `Available in the installed app.`

## See also

- [AI assistant tools](ai-tools.md), the full tool list
- [Settings and shortcuts](settings-and-shortcuts.md)
- [Library and import](library-and-import.md)
- [Questions and answers](../faq.md#can-an-ai-assistant-change-my-data)

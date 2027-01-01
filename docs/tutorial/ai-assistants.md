# 14. AI assistants

[Tutorial contents](index.md) · Part 2: everything else

An AI app on your computer (Claude Desktop, Claude Code, Codex and the ChatGPT desktop app, GitHub Copilot, Cursor or Gemini CLI) can read your library and answer questions about it. It cannot change your library. If you allow it, it can suggest a change, and nothing changes until you accept it. Access is off until you turn it on.

**Turn it on**

![The AI assistants page of Settings, with access switched off as a new user finds it.](../images/tutorial/settings-ai-assistants.png)

1. Open `Settings` (the gear in the top bar) and choose `AI assistants`.
2. Turn on `Let AI assistants read my libraries`. Names, notes, tags and numbers are now readable.
3. Under `What they can see`, turn on the pictures you allow: `Images, as you see them`, `Original image data`, `Crops, size marks and regions`, `Quantification profiles` and `Figures and charts`.
4. With `Figures and charts` on, press `Prepare all figures now` to make pictures of every figure at once (`Stop` ends it).

**Connect your AI app**

1. In the `AI app` list, choose your app.
2. Press `Add`. BlotStudio names the settings file it will change: press `Add`. (It keeps a `.blotstudio-backup` copy first.)
3. Quit and reopen the AI app.
4. For Claude Code, choose `Claude Desktop`, press `Copy command` and run the command once in a terminal. For Codex, choose `Codex and ChatGPT`, press `Copy Codex command` and run it. If a file cannot be changed, use `Copy configuration` and paste the entry yourself.

ChatGPT on the web cannot use BlotStudio; the desktop app can.

**Ask questions**

Ask in your own words; the assistant picks what to read. For example:

- "Summarise the blots in my latest folder."
- "Describe the layout of my figure `Sample figure`." (a figure as data: where every panel, label, lane and kDa mark sits)
- "What size is the band in lane 3 of panel B?" (a size estimate between the two nearest MW marks)
- "Show me the lane profiles of panel A." (peaks with position, height, width and kDa)
- "Write a methods paragraph for this figure." (BlotStudio gives the facts, with `not recorded` where it does not know; the assistant writes the sentences)
- "Find 16-bit Typhoon scans from last month that are not in any figure." (a filtered search)
- "Compare the quantification of these three blots." (saved values side by side)

The assistant reads the library you opened last, whether BlotStudio is open or closed. It never gets the file paths on your disk, the scanner user name or scan comments.

**Let it suggest changes**

1. Turn on `Suggest changes`.
2. Ask the assistant to tidy something, for example "Suggest entry names for the crops in this folder." It can suggest a rename, a note, a tag, or an entry or protein name.
3. Press `Suggestions (<n>)` in the top bar. Each row shows the item, the old and new text and the reason.
4. Press `Accept` or `Reject` on each row, or `Accept all` / `Reject all`. An accepted change is an ordinary edit that `Undo` takes back.

**See what it asked for**

`Last used by an assistant:` says when it last read the library. `Show log` lists the latest calls (never the text of questions or answers); `Open folder` shows the log file; `Hide log` closes the list. Turn `Let AI assistants read my libraries` off to stop all access at once.

See [AI assistants](../guide/ai-assistants.md).

**Convert an old figure**

1. Import the picture of your old figure, then right-click it in the image library and choose `Convert to figure with AI…`.
2. Press `Copy request` and paste it into your AI assistant. It needs Pictures and `Suggest changes` allowed in `Settings > AI assistants`.
3. When `Suggestions` shows the new figure, check its preview and every label, then press `Accept`. The figure opens in `Assemble`, and one `Undo` removes it.

![The help page Convert an old figure with AI, with its three steps and the Copy request button](../images/tutorial/convert-with-ai.png)

---

[‹ Previous: 13. Sharing an editable copy](sharing-an-editable-copy.md) · [Tutorial contents](index.md) · [Next: 15. Settings ›](settings.md)

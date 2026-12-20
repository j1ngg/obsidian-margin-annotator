# Margin Notes

Margin Notes adds a colored marker to selected passages and keeps each annotation in the note itself. Add a short comment to create a numbered footnote, or leave the comment blank for a color-only mark.

## Use

- Select a passage, then right-click and choose **Annotate selection**.
- Choose a color, add an optional note, and save.
- Use the **Open margin notes** command to browse annotations in the current note or across the vault.
- Click a citation or bar to focus its sidebar entry. Click an entry to return to the passage.

The plugin shows a separate bar for each annotation in Live Preview, passage marks in Reading view, and raw Markdown in Source mode. Written annotations use numbered footnotes. Color-only marks do not add a citation. Existing notes are changed only when you add, edit, or remove an annotation.

Hover over a bar, citation, or sidebar entry to preview and highlight its passage. Select an entry to jump to the passage. In the annotation popover, press **Escape** to cancel or **Cmd/Ctrl+Enter** to save.

## Build

```sh
npm install
npm run build
npm test
```

`npm run build` type-checks the TypeScript and writes `main.js`. CodeMirror packages are external because Obsidian supplies them at runtime. The plugin files are `manifest.json`, `main.js`, and `styles.css`.

## Install the local build

1. Extract the folder named `margin-notes` into your vault’s `.obsidian/plugins` folder. The three plugin files should sit directly inside `margin-notes`.
2. Reload Obsidian. Open **Settings → Community plugins** and enable **Margin Notes**.
3. To set a shortcut, open **Settings → Hotkeys** and search for **Margin Notes: Annotate selection**.

## How your notes are stored

A written annotation has a numbered Markdown reference and a definition at the bottom of the note. In Reading view, Obsidian numbers footnotes by their order on the page. Source mode shows the labels stored in the file.

After you add, edit, or remove an annotation, the plugin renumbers its own footnotes so the numbers have no gaps, in the order they appear. Footnotes you wrote yourself, including named ones such as `[^note]`, keep their labels, and the plugin skips their numbers. This happens in the same edit, so one undo restores the whole note.

Each note also has one HTML comment containing passage quotes, surrounding text, positions, and colors. A color-only annotation lives entirely in that comment. In Live Preview the comment is always hidden and the cursor skips over it; Source mode shows it as plain text. Anyone who receives the Markdown file can read the comment, including text from an earlier version of the passage. Disabling the plugin leaves the file intact.

Choose a continuous passage of prose. The plugin declines overlapping selections, YAML frontmatter, and fenced code. Each source line (the text between line breaks) can hold one margin note, and an annotation covers every line from its start to its end. If any line you select already has a note, the plugin shows "This line already has a margin note. Edit it in the sidebar instead." and does not open the popover. Notes that already share a line keep working and are not changed. If a passage has changed too much to locate, the plugin may no longer show its marker or let you edit the annotation. The original annotation stays in the file. For complex Markdown that cannot be selected in Reading view, use Live Preview or Source mode.

## Review environment

The desktop review on 2026-12-20 used Obsidian 1.15.1 on macOS. Mobile interactions were outside this review.

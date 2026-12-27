# Margin Annotator

Add a colored note to a passage in Obsidian. Select text, right-click, and choose **Annotate selection**, or run the command from the command palette. Pick a color and add an optional note.

![Selecting a passage, adding an annotation, and editing it in the Obsidian sidebar](docs/media/demo.webp)

[Light mode](docs/media/light.png) · [Dark mode](docs/media/dark.png)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/dark.png">
  <img src="docs/media/light.png" alt="A highlighted sentence in an Obsidian note with its annotation in the Margin Annotator sidebar.">
</picture>

## Use

- A colored bar marks the passage. Hover over the bar or citation to preview the annotation and highlight the text.
- Run **Margin Annotator: Open annotations** to see annotations from the current note or the whole vault. Hover over an entry to highlight its passage, or select it to jump back to the text.
- Color-only annotations have no citation. To add a note later, choose **Add note** in the sidebar.
- Each source line can have one annotation. An annotation across several lines uses each of those lines.
- Turn on **Show citation numbers** in Settings → Margin Annotator to show or hide citation numbers in the page, sidebar, and hover preview. Footnotes remain in the Markdown file either way.
- Set a shortcut in Settings → Hotkeys by searching for **Annotate selection**.

Margin Annotator works in Live Preview, Reading view, and Source mode. Source mode shows the underlying Markdown.

## Markdown storage

Written annotations use numbered Markdown footnotes, with definitions at the end of the note. Margin Annotator renumbers its own footnotes when annotations change and leaves other footnotes alone. One undo reverses an annotation change.

The plugin stores passage text, nearby context, positions, colors, and annotation IDs in an HTML comment at the end of each annotated note. Live Preview hides the comment. Source mode shows it. Anyone who can read the Markdown file can read this data, including passage text. The plugin does not send note content over the network. Margin Annotator reads metadata written by earlier builds and writes it in the current format when you next edit an annotation.

The plugin declines overlapping selections, YAML frontmatter, fenced code, and lines that already have an annotation. If edits make a passage hard to identify, its saved annotation stays in the file and can appear as an orphan in the sidebar.

## What the plugin can access

The sidebar starts with **This note**. When you choose **All notes**, the plugin lists Markdown files in your vault and reads them locally to find annotations. Switch back to **This note** to limit the sidebar to one file.

In Reading view, choosing **Copy** writes the selected text to your clipboard. The plugin never reads your clipboard.

## Install

Until Margin Annotator is listed in Community plugins, download the three files from the [latest release](https://github.com/j1ngg/obsidian-margin-annotator/releases/latest) and follow the [manual install steps](#manual-install).

## Build

```sh
npm ci
npm run lint
npm run build
npm test
```

Run `npm run package:release` to lint, build, and package the plugin locally. The three release files are in `dist/margin-annotator`.

Before publishing, use **Review branch** in the Obsidian Community dashboard. After merging, run the draft release workflow from `main` in GitHub Actions and enter release notes. The workflow builds the files, attests their origin, and attaches them to a draft. Check that the tag matches `manifest.json` exactly, with no `v` prefix, before publishing.

## Manual install

Copy `main.js`, `manifest.json`, and `styles.css` into `.obsidian/plugins/margin-annotator` in your vault. Reload Obsidian, then enable Margin Annotator under **Settings → Community plugins**.

If you used the early local build installed in `.obsidian/plugins/margin-notes`, disable it and remove that old plugin folder before installing this release. Your annotations stay in your Markdown notes. Plugin settings such as citation visibility may need to be set again.

## Support

Report bugs or request features in the [plugin repository](https://github.com/j1ngg/obsidian-margin-annotator/issues).

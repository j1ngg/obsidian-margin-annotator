# Margin Notes

## Decisions from 2026-12-20

Select a word, phrase, sentence, or paragraph in Obsidian. Right-click and choose Annotate or use a configurable Obsidian hotkey. A small popover near the selection lets you choose one of four colors and optionally write a note.

A thin bar in the chosen color sits to the left of the annotated lines. The text stays plain until you hover over the bar, citation, or sidebar entry. Only that passage lights up. Hovering over the bar or citation previews the passage and annotation in a compact tooltip. Clicking takes you to its sidebar entry. Clicking a sidebar entry takes you to the passage.

Written annotations use numbered Markdown footnotes with definitions at the end of the same file. Show superscripts in Live Preview and Reading view. Keep raw Markdown in Source mode. Color alone works without a superscript. Adding a comment later creates its footnote. Keep all annotation data in the note.

Open the right sidebar to the current note by default. Let the reader switch to annotations across the vault. Support creation, bars, hover, and navigation in Live Preview, Reading view, and Source mode.

## Implementation choices for review on 2026-12-20

Use unobtrusive metadata at the end of the file to locate selections. Keep native footnotes that the reader wrote separately intact. When the intended passage is ambiguous or stale, avoid writing to the wrong place. Do not change notes on open, hover, or indexing. Use a disposable vault for testing.

## Visual feedback on 2026-12-20

Leave more space between the vertical bar and the text in all three modes. The default bar is soft white on dark backgrounds and gray on light backgrounds. Use a 14 px gap and a thin 2 px line. The four choices are neutral, green, blue, and pink.

# Margin Annotator review

## First pass on 2026-12-20

I used Obsidian 1.15.1 in a separate desktop profile with disposable notes. The initial build failed to load. I used a temporary build with Obsidian's copy of CodeMirror for the remaining checks.

### P0

- Loading the plugin failed because it bundled a second copy of CodeMirror.
- When two panes contained identical notes, annotating the first changed the second. Check both files after saving and undoing.
- Editing a footnote could overwrite a code sample containing the same footnote label. Refuse unsafe writes when a reference has moved or a label is no longer unique.

### P1

- After saving, the sidebar still said there were no annotations. The citation showed raw syntax in Live Preview.
- Reading view lacked the creation menu. The first citation on the page could refer to the second definition in the file. Match the Markdown label using the rendered link's data-footref attribute.
- The editor treated the whole line as a hover target. Verify that only the bar and citation show the preview. Sidebar hover should highlight the exact text.
- Verify multiple passages on one line, repeated sentences, color-only notes converted to comments, and undo.
- Additional blank lines accumulated with each edit. A literal HTML comment terminator in passage context could expose metadata.

### Checks for the next build

1. Start with an existing native footnote. Add a written note before it. Verify the original citation and definition still work.
2. Select a second occurrence of the same sentence. Save a color alone. Verify that it has no citation. Add text from the sidebar, change its color, and remove only that entry.
3. Test the menu and hotkey in Live Preview, Reading view, and Source mode. Check wrapped text, a selection across lines, and navigation in both directions.
4. Check a narrow sidebar, light and dark themes, keyboard focus, cancellation, editing with spaces, and stale selections. Check the current note and vault views.
5. Disable and reload the plugin. Verify cleanup, recovery from the Markdown file, and no changes to unrelated notes.

## Release review on 2026-12-20

The P0 and P1 issues above were fixed and retested in the disposable desktop vault. All 18 project tests passed. A further 17 local review checks covered collision handling, moved or changed selections, repeated text, multiline notes, native footnotes, trailing prose, and metadata escaping.

I tested creation in all three modes, the configurable command, passage hover and navigation, and the current-note and vault-wide sidebar views. I checked the same note in two panes with identical contents, one-step undo, stale selections, reload, and conversion from a color-only mark to a written note. In Reading view I also checked editing and removal. In a note with existing footnotes, the sidebar and preview followed Obsidian’s displayed numbering.

I inspected screenshots for light and dark themes, contrast, alignment, text size, hover, and focus. The visible bar was 2 px wide with a measured 14 px gap in all three modes. The neutral color was gray (#96999e) in light mode and soft white (#dedede) in dark mode. I compared the ZIP’s three files byte for byte against the test installation.

### P2 and limits

- Long previews are clipped. Open the sidebar for the full text.
- Reading view supports selectable prose in a rendered section. Complex markup and selections crossing rendered sections may require an editor mode. The bar follows the paragraph block in Reading view and logical lines in the editor.
- Overlapping selections are rejected. Changed passages can lose their anchors. The sidebar keeps their saved text, but reattaching them from the sidebar is not available.
- This review covered macOS desktop. Mobile and large-vault performance remain unverified.

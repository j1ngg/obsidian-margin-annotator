import { Editor, editorLivePreviewField, ItemView, MarkdownFileInfo, MarkdownView, Notice, Plugin, PluginSettingTab, Setting, TFile, WorkspaceLeaf } from 'obsidian';
import { ChangeSet, EditorState, Range, Transaction } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from '@codemirror/view';
import { Annotation, Color, LINE_TAKEN_MESSAGE, parse, create, update, remove, selectionBlocked } from './model';
import { ReadingSupport } from './reading';

// Keep the saved view type so existing workspaces restore their sidebar.
const VIEW_TYPE = 'margin-notes-sidebar';
const COLORS: Color[] = ['neutral', 'green', 'blue', 'pink'];
const COLOR_NAMES: Record<Color, string> = { neutral: 'Neutral', green: 'Green', blue: 'Blue', pink: 'Pink' };
type ReadingSelection = { file: TFile; from: number; to: number; source: string; x: number; y: number };
type PendingSelection = { editor: Editor; view: MarkdownView; file: TFile; from: number; to: number; selected: string; source: string };

let hiddenLabelCount = 0;
// Accessible name without aria-label/title, which Obsidian turns into tooltips.
function hiddenLabel(parent: HTMLElement, text: string): string {
  const id = `mn-label-${++hiddenLabelCount}`;
  parent.createSpan({ cls: 'mn-visually-hidden', text, attr: { id } });
  return id;
}
function elementFrom(target: EventTarget | null): Element | null {
  return target && 'nodeType' in target && target.nodeType === Node.ELEMENT_NODE ? target as Element : null;
}
function colorChoices(parent: HTMLElement, selected: Color, cls: string, pick: (color: Color, button: HTMLButtonElement) => void) {
  const row = parent.createDiv({ cls: `mn-color-row ${cls}` });
  for (const color of COLORS) {
    const button = row.createEl('button', { cls: `mn-color-choice mn-${color}${color === selected ? ' is-selected' : ''}`, attr: { type: 'button', 'aria-pressed': String(color === selected) } });
    button.setAttribute('aria-labelledby', hiddenLabel(button, COLOR_NAMES[color]));
    button.addEventListener('click', event => { event.stopPropagation(); row.querySelectorAll('.is-selected').forEach(el => { el.removeClass('is-selected'); el.setAttribute('aria-pressed', 'false'); }); button.addClass('is-selected'); button.setAttribute('aria-pressed', 'true'); pick(color, button); });
  }
  return row;
}

class AnnotationBar extends WidgetType {
  constructor(private plugin: MarginAnnotatorPlugin, private annotation: Annotation, private column = 0) { super(); }
  toDOM() {
    const bar = createSpan({ cls: `mn-bar mn-${this.annotation.color}` });
    bar.dataset.mnId = this.annotation.id;
    bar.setCssProps({ '--mn-bar-offset': `${-this.column * 7}px` });
    bar.addEventListener('mouseenter', event => { const file = this.plugin.annotationFile(this.annotation); if (file) this.plugin.highlight(file, this.annotation.id); this.plugin.previewAt(this.annotation, event.clientX, event.clientY); });
    bar.addEventListener('mouseleave', () => { const file = this.plugin.annotationFile(this.annotation); if (file) this.plugin.highlight(file, null); this.plugin.clearPreview(); });
    bar.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); const file = this.plugin.annotationFile(this.annotation); if (file) void this.plugin.revealEntry(file, this.annotation.id); });
    return bar;
  }
  ignoreEvent() { return false; }
}

class AnnotationSidebar extends ItemView {
  private generation = 0;
  private editing?: { id: string; file: string };
  private selectedFile?: TFile;
  private renderDone?: Promise<void>;
  constructor(leaf: WorkspaceLeaf, private plugin: MarginAnnotatorPlugin) { super(leaf); }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return 'Margin Annotator'; }
  getIcon() { return 'highlighter'; }
  async onOpen() { await this.render(); }
  async onClose() { ++this.generation; this.editing = undefined; this.contentEl.empty(); }
  async focusEntry(file: TFile, id: string) {
    if (this.editing) {
      this.contentEl.querySelector<HTMLTextAreaElement>('.mn-edit-input')?.focus();
      new Notice('Save or cancel your edit first.');
      return;
    }
    this.selectedFile = file;
    // Invalidate an in-flight render before waiting for the selected file.
    ++this.generation;
    await this.render();
    await this.renderDone;
    const item = Array.from(this.contentEl.querySelectorAll<HTMLElement>('.mn-entry')).find(item => item.dataset.mnId === id && item.dataset.mnFile === file.path);
    if (!item) return;
    item.scrollIntoView({ block: 'nearest' }); item.focus();
  }
  followActiveFile() { this.selectedFile = undefined; }
  render(): Promise<void> {
    this.renderDone = this.renderContent();
    return this.renderDone;
  }
  private async renderContent() {
    if (this.editing) return;
    const generation = ++this.generation;
    const active = this.selectedFile ?? this.plugin.lastMarkdownFile();
    const files = this.plugin.vaultScope ? this.plugin.app.vault.getMarkdownFiles() : (active ? [active] : []);
    const sections: { file: TFile; annotations: Annotation[] }[] = [];
    const concurrency = 8;
    for (let start = 0; start < files.length; start += concurrency) {
      const batch = await Promise.all(files.slice(start, start + concurrency).map(async file => ({ file, annotations: await this.plugin.readAnnotations(file) })));
      sections.push(...batch.filter(row => row.annotations.length));
      if (generation !== this.generation) return;
    }
    const root = this.contentEl;
    root.empty(); root.addClass('mn-sidebar');
    const header = root.createDiv({ cls: 'mn-sidebar-header' });
    header.createEl('h3', { text: 'Margin Annotator' });
    const switcher = header.createDiv({ cls: 'mn-scope' });
    for (const [label, vault] of [['This note', false], ['All notes', true]] as const) {
      const button = switcher.createEl('button', { cls: 'mn-scope-option', text: label, attr: { type: 'button', 'aria-pressed': String(this.plugin.vaultScope === vault) } });
      if (this.plugin.vaultScope === vault) button.addClass('is-active');
      button.addEventListener('click', () => { if (this.plugin.vaultScope === vault) return; this.plugin.vaultScope = vault; void this.render(); });
    }
    if (!sections.length) {
      root.createEl('p', { cls: 'mn-empty', text: this.plugin.vaultScope ? 'No annotations in this vault.' : active ? 'No annotations in this note.' : 'Open a note to see its annotations.' });
      return;
    }
    for (const { file, annotations } of sections) {
      if (this.plugin.vaultScope) root.createEl('h4', { cls: 'mn-file-heading', text: file.basename });
      const ordered = [...annotations].sort((a, b) => (a.from < 0 ? Infinity : a.from) - (b.from < 0 ? Infinity : b.from));
      for (const annotation of ordered) this.renderEntry(root, file, annotation);
    }
  }

  private renderEntry(root: HTMLElement, file: TFile, annotation: Annotation) {
    const item = root.createDiv({ cls: `mn-entry mn-${annotation.color}` });
    item.dataset.mnId = annotation.id; item.dataset.mnFile = file.path; item.tabIndex = 0;
    const quote = item.createDiv({ cls: 'mn-entry-quote' });
    quote.createSpan({ cls: 'mn-swatch' });
    if (annotation.number !== null) quote.createEl('sup', { cls: 'mn-number', text: String(this.plugin.displayNumber(file, annotation)) });
    quote.appendText(annotation.quote || 'Passage not found');
    if (annotation.from < 0) {
      item.createDiv({ cls: 'mn-entry-text', text: 'Passage changed or missing.' });
      if (annotation.text) item.createDiv({ cls: 'mn-entry-text', text: annotation.text });
      return;
    }
    const controls = item.createDiv({ cls: 'mn-entry-controls' });
    let chosen: Color = annotation.color;
    if (annotation.text) item.createDiv({ cls: 'mn-entry-text', text: annotation.text });
    const edit = controls.createEl('button', { text: annotation.text ? 'Edit' : 'Add note'});
    edit.addEventListener('click', event => {
      event.stopPropagation();
      if (this.editing || this.contentEl.querySelector('.mn-edit-input')) { this.contentEl.querySelector<HTMLTextAreaElement>('.mn-edit-input')?.focus(); return; }
      ++this.generation;
      this.editing = { id: annotation.id, file: file.path };
      item.addClass('mn-is-editing');
      colorChoices(item, annotation.color, 'mn-entry-colors', color => { chosen = color; });
      const input = item.createEl('textarea', { cls: 'mn-edit-input', attr: { placeholder: 'Add a note', rows: '3' } }); input.value = annotation.text;
      const actions = item.createDiv({ cls: 'mn-edit-actions' });
      const save = actions.createEl('button', { text: 'Save note', cls: 'mod-cta' });
      const cancel = actions.createEl('button', { text: 'Cancel' });
      save.addEventListener('click', () => { this.editing = undefined; void this.plugin.editAnnotation(file, annotation, chosen, input.value, this); });
      cancel.addEventListener('click', () => { this.editing = undefined; void this.render(); });
      input.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') save.click(); if (e.key === 'Escape') cancel.click(); });
      input.focus();
    });
    const removeButton = controls.createEl('button', { text: 'Remove' });
    removeButton.addEventListener('click', event => { event.stopPropagation(); void this.plugin.removeAnnotation(file, annotation, this); });
    const open = () => void this.plugin.openAnnotation(file, annotation);
    item.addEventListener('click', event => { if (!elementFrom(event.target)?.closest('button,select,textarea')) open(); });
    item.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target === item) { event.preventDefault(); open(); } });
    item.addEventListener('mouseenter', () => this.plugin.highlight(file, annotation.id));
    item.addEventListener('mouseleave', () => this.plugin.highlight(file, null));
  }
}

export default class MarginAnnotatorPlugin extends Plugin {
  vaultScope = false;
  settings = { showNumbers: false };
  private popover?: HTMLElement;
  private get sidebar(): AnnotationSidebar | undefined {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE).map(leaf => leaf.view).find((view): view is AnnotationSidebar => view instanceof AnnotationSidebar);
  }
  private reading!: ReadingSupport;
  private activeMarkdown?: MarkdownView;
  private readCache = new Map<string, { mtime: number; annotations: Annotation[] }>();
  private annotationFiles = new Map<string, TFile>();
  private forwardingHighlight = false;
  private sidebarOpening?: Promise<void>;
  private unloaded = false;
  private followedModeKey = '';

  async onload() {
    const saved: unknown = await this.loadData();
    if (saved && typeof saved === 'object' && 'showNumbers' in saved && typeof saved.showNumbers === 'boolean') this.settings.showNumbers = saved.showNumbers;
    this.applyNumberSetting();
    this.registerEvent(this.app.workspace.on('window-open', (_, win) => {
      win.document.body.classList.toggle('mn-hide-numbers', !this.settings.showNumbers);
    }));
    this.register(() => {
      for (const doc of this.workspaceDocuments()) doc.body.classList.remove('mn-hide-numbers');
    });
    this.addSettingTab(new MarginAnnotatorSettingTab(this.app, this));
    this.reading = new ReadingSupport(this);
    this.registerView(VIEW_TYPE, leaf => new AnnotationSidebar(leaf, this));
    const annotate = (editor: Editor, info: MarkdownView | MarkdownFileInfo) => {
      const view = info instanceof MarkdownView ? info : this.findView(editor, info.file);
      if (!view || view.getMode() !== 'source') {
        const selection = this.reading.selection();
        if (selection) this.composeReading(selection);
        return;
      }
      if (!editor.getSelection()) {
        const selection = this.reading.selection();
        if (selection) { this.composeReading(selection); return; }
      }
      this.showPopover(editor, view);
    };
    this.addCommand({ id: 'annotate-selection', name: 'Annotate selection', checkCallback: checking => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view) return false;
      if (view.getMode() === 'source') {
        if (!view.editor.getSelection()) return false;
        if (!checking) annotate(view.editor, view);
      } else {
        const selection = this.reading.selection();
        if (!selection) return false;
        if (!checking) this.composeReading(selection);
      }
      return true;
    } });
    // Keep the command ID so saved hotkeys continue to work after the rename.
    this.addCommand({ id: 'open-margin-notes', name: 'Open annotations', callback: () => void this.openSidebar() });
    this.registerEvent(this.app.workspace.on('editor-menu', (menu, editor, info) => {
      const view = info instanceof MarkdownView ? info : this.findView(editor, info.file);
      if ((view?.getMode() === 'source' && editor.getSelection()) || this.reading.selection()) menu.addItem(item => item.setTitle('Annotate selection').setIcon('highlighter').onClick(() => annotate(editor, info)));
    }));
    this.registerEditorExtension(MarginAnnotatorPlugin.annotationExtension(this));
    this.registerEditorExtension(hiddenMetadataExtension());
    this.registerEvent(this.app.workspace.on('file-open', file => {
      if (file instanceof TFile && file.extension === 'md') this.activeMarkdown = this.app.workspace.getActiveViewOfType(MarkdownView) ?? undefined;
      this.sidebar?.followActiveFile();
      this.invalidateFile(file instanceof TFile ? file : undefined); void this.sidebar?.render();
    }));
    this.registerEvent(this.app.workspace.on('active-leaf-change', leaf => {
      if (leaf?.view instanceof MarkdownView) {
        this.activeMarkdown = leaf.view;
        this.sidebar?.followActiveFile();
        void this.sidebar?.render();
      }
    }));
    // Mode switches (Reading <-> Live Preview <-> Source) fire layout-change; re-render only when the followed view's mode changes.
    this.registerEvent(this.app.workspace.on('layout-change', () => {
      const current = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (current) this.activeMarkdown = current;
      const view = this.activeMarkdown;
      const key = view?.file ? `${view.file.path}|${view.getMode()}` : '';
      if (key === this.followedModeKey) return;
      this.followedModeKey = key;
      void this.sidebar?.render();
      // Reading view renumbers footnotes asynchronously after the mode switch.
      if (view?.getMode() === 'preview') window.setTimeout(() => { if (!this.unloaded) void this.sidebar?.render(); }, 300);
    }));
    this.registerEvent(this.app.workspace.on('editor-change', (editor, info) => {
      const view = info instanceof MarkdownView ? info : this.findView(editor, info.file);
      const file = view?.file ?? info.file;
      this.invalidateFile(file ?? undefined); void this.sidebar?.render();
    }));
    this.registerEvent(this.app.vault.on('modify', file => this.refreshVaultFile(file)));
    this.registerEvent(this.app.vault.on('create', file => this.refreshVaultFile(file)));
    this.registerEvent(this.app.vault.on('delete', file => this.refreshVaultFile(file)));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      this.readCache.delete(oldPath);
      this.refreshVaultFile(file);
    }));
    this.app.workspace.onLayoutReady(() => { if (this.unloaded) return; this.activeMarkdown ??= this.app.workspace.getActiveViewOfType(MarkdownView) ?? undefined; void this.openSidebar(); });
  }
  onunload() {
    this.unloaded = true;
    this.popover?.remove(); this.popover = undefined;
    activeDocument.querySelectorAll('.mn-mark.is-highlighted').forEach(mark => mark.classList.remove('is-highlighted'));
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) leaf.detach();
    this.readCache.clear(); this.annotationFiles.clear();
  }

  displayNumber(file: TFile, annotation: Annotation) {
    return this.reading.displayNumber(file, annotation);
  }
  followedView(): MarkdownView | undefined { return this.activeMarkdown; }
  lastMarkdownFile(): TFile | null { return this.activeMarkdown?.file ?? this.app.workspace.getActiveFile(); }
  annotationFile(annotation: Annotation): TFile | undefined { return this.annotationFiles.get(annotation.id) ?? this.lastMarkdownFile() ?? undefined; }
  fileForCodeMirror(cm: EditorView): TFile | undefined {
    const views = this.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).filter((view): view is MarkdownView => view instanceof MarkdownView);
    for (const view of views) if (view.getMode() === 'source' && (view.editor as Editor & { cm?: EditorView }).cm === cm) return view.file ?? undefined;
    return undefined;
  }
  private findView(editor: Editor, file?: TFile | null) {
    if (this.activeMarkdown?.getMode() === 'source' && this.activeMarkdown.editor === editor && (!file || this.activeMarkdown.file?.path === file.path)) return this.activeMarkdown;
    return this.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).find((view): view is MarkdownView => view instanceof MarkdownView && view.getMode() === 'source' && view.editor === editor && (!file || view.file?.path === file.path));
  }
  private sourceView(file: TFile): MarkdownView | undefined {
    const views = this.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view)
      .filter((view): view is MarkdownView => view instanceof MarkdownView && view.getMode() === 'source' && view.file?.path === file.path && view.containerEl.isShown());
    return views.find(view => view === this.activeMarkdown) ?? views[0];
  }
  private invalidateFile(file?: TFile) { if (file) this.readCache.delete(file.path); }
  private refreshVaultFile(file: import('obsidian').TAbstractFile) {
    if (!(file instanceof TFile) || file.extension !== 'md') return;
    this.invalidateFile(file);
    const isCurrent = this.lastMarkdownFile()?.path === file.path;
    if (isCurrent) this.reading.refresh();
    if (!isCurrent && !this.vaultScope) return;
    void this.sidebar?.render();
  }

  private static annotationExtension(plugin: MarginAnnotatorPlugin) {
    return ViewPlugin.fromClass(class {
      decorations: DecorationSet;
      private hover = (event: MouseEvent) => {
        const target = elementFrom(event.target);
        const marked = target?.closest<HTMLElement>('.mn-bar[data-mn-id], .mn-citation[data-mn-id]');
        const id = marked?.dataset.mnId;
        if (!id) return;
        const annotation = this.items.find(item => item.id === id);
        if (annotation) {
          const file = plugin.fileForCodeMirror(this.view);
          if (file) plugin.highlight(file, annotation.id);
          plugin.previewAt(annotation, event.clientX, event.clientY);
        }
      };
      private leave = (event: MouseEvent) => {
        const next = elementFrom(event.relatedTarget);
        if (!next?.closest('.mn-bar, .mn-citation')) {
          const file = plugin.fileForCodeMirror(this.view); if (file) plugin.highlight(file, null);
          plugin.clearPreview();
        }
      };
      private click = (event: MouseEvent) => {
        const target = elementFrom(event.target)?.closest<HTMLElement>('.mn-citation[data-mn-id]') ?? null;
        if (!target) return;
        const file = plugin.fileForCodeMirror(this.view), id = target.dataset.mnId;
        const annotation = this.items.find(item => item.id === id);
        if (file && annotation) { event.preventDefault(); event.stopPropagation(); void plugin.revealEntry(file, annotation.id); }
      };
      private items: Annotation[] = [];
      constructor(readonly view: EditorView) {
        this.decorations = this.build();
        view.dom.addEventListener('mouseover', this.hover); view.dom.addEventListener('mouseout', this.leave);
        view.dom.addEventListener('click', this.click);
      }
      update(update: ViewUpdate) { if (update.docChanged || update.viewportChanged || update.startState.field(editorLivePreviewField, false) !== update.state.field(editorLivePreviewField, false)) this.decorations = this.build(); }
      destroy() { this.view.dom.removeEventListener('mouseover', this.hover); this.view.dom.removeEventListener('mouseout', this.leave); this.view.dom.removeEventListener('click', this.click); }
      build() {
        const source = this.view.state.doc.toString();
        try { this.items = parse(source); } catch { this.items = []; return Decoration.none; }
        const file = plugin.fileForCodeMirror(this.view);
        if (file) for (const annotation of this.items) plugin.annotationFiles.set(annotation.id, file);
        const ranges: Range<Decoration>[] = [];
        const live = this.view.state.field(editorLivePreviewField, false);
        const columns = new Map<number, number>();
        for (const annotation of this.items) {
          if (annotation.from < 0 || annotation.to <= annotation.from || annotation.to > source.length) continue;
          const first = this.view.state.doc.lineAt(annotation.from).number;
          const last = this.view.state.doc.lineAt(annotation.to - 1).number;
          for (let number = first; number <= last; number++) {
            const start = this.view.state.doc.line(number).from;
            const column = columns.get(start) ?? 0;
            columns.set(start, column + 1);
            ranges.push(Decoration.widget({ widget: new AnnotationBar(plugin, annotation, column), side: -1, block: false }).range(start));
          }
          ranges.push(Decoration.mark({ class: `mn-mark mn-${annotation.color}`, attributes: { 'data-mn-id': annotation.id } }).range(annotation.from, annotation.to));
          if (live && annotation.number !== null) {
            const ref = `[^${annotation.number}]`; const at = annotation.to;
            if (source.slice(at, at + ref.length) === ref) ranges.push(Decoration.replace({ widget: new CitationWidget(annotation) }).range(at, at + ref.length));
          }
        }
        return Decoration.set(ranges, true);
      }
    }, { decorations: v => v.decorations });
  }

  private capture(editor: Editor, view: MarkdownView): PendingSelection | null {
    if (view.getMode() !== 'source' || !view.containerEl.isShown()) return null;
    const selected = editor.getSelection(); if (!selected || !view.file) return null;
    const from = editor.posToOffset(editor.getCursor('from')), to = editor.posToOffset(editor.getCursor('to'));
    return { editor, view, file: view.file, from, to, selected, source: editor.getValue() };
  }
  workspaceDocuments() {
    const docs = new Set([activeDocument]);
    this.app.workspace.iterateAllLeaves(leaf => { docs.add(leaf.view.containerEl.ownerDocument); });
    return docs;
  }
  applyNumberSetting() {
    for (const doc of this.workspaceDocuments()) doc.body.classList.toggle('mn-hide-numbers', !this.settings.showNumbers);
  }
  private showPopover(editor: Editor, view: MarkdownView) {
    const pending = this.capture(editor, view);
    if (!pending) { new Notice('Select a passage first.'); return; }
    if (selectionBlocked(pending.source, pending.from, pending.to)) { new Notice(LINE_TAKEN_MESSAGE); return; }
    this.popover?.remove();
    const pop = this.buildPopover((color, text) => this.saveEditorSelection(pending, color, text));
    this.positionPopover(pop, this.coordsFor(view, pending.from));
  }
  private buildPopover(saveAnnotation: (color: Color, text: string) => void) {
    const pop = activeDocument.body.createDiv({ cls: 'mn-popover', attr: { role: 'dialog' } }); pop.setAttribute('aria-labelledby', hiddenLabel(pop, 'Annotate passage'));
    let selectedColor: Color = 'neutral';
    colorChoices(pop, selectedColor, 'mn-popover-colors', color => { selectedColor = color; });
    const note = pop.createEl('textarea', { attr: { placeholder: 'Add a note', rows: '2' } });
    const actions = pop.createDiv({ cls: 'mn-popover-actions' });
    const save = actions.createEl('button', { text: 'Save annotation', cls: 'mod-cta' }); const cancel = actions.createEl('button', { text: 'Cancel' });
    const close = () => { pop.remove(); if (this.popover === pop) this.popover = undefined; };
    cancel.addEventListener('click', close);
    save.addEventListener('click', () => { saveAnnotation(selectedColor, note.value); close(); });
    pop.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); close(); } if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); save.click(); } });
    this.popover = pop; note.focus(); return pop;
  }
  private positionPopover(pop: HTMLElement, coords?: { left: number; bottom: number }) {
    if (coords) pop.setCssProps({ '--mn-left': `${Math.max(8, Math.min(coords.left, activeWindow.innerWidth - 290))}px`, '--mn-top': `${Math.max(8, Math.min(coords.bottom + 8, activeWindow.innerHeight - 190))}px` });
    else pop.addClass('mn-popover-centered');
  }
  private coordsFor(view: MarkdownView, offset: number) {
    const cm = view.editor as Editor & { cm?: EditorView };
    return cm.cm?.coordsAtPos(offset) ?? undefined;
  }
  private saveEditorSelection(pending: PendingSelection, color: Color, text: string) {
    const { editor, view, file } = pending;
    if (view.getMode() !== 'source' || !view.containerEl.isShown() || view.file?.path !== file.path || this.findView(editor, file) !== view || editor.getValue() !== pending.source || editor.getRange(editor.offsetToPos(pending.from), editor.offsetToPos(pending.to)) !== pending.selected) {
      new Notice('The passage changed. Select it again to annotate.'); return;
    }
    try { const changed = create(pending.source, pending.from, pending.to, color, text); this.applySource(editor, pending.source, changed); this.invalidateFile(file); void this.sidebar?.render(); this.reading.refresh(); }
    catch (error) { new Notice(error instanceof Error ? error.message : 'Could not save annotation.'); }
  }
  private applySource(editor: Editor, before: string, after: string) {
    if (editor.getValue() !== before) throw new Error('The note changed. Try again.');
    if (before === after) return;
    const changes = sourceChanges(before, after);
    const mapping = ChangeSet.of(changes, before.length);
    const selections = editor.listSelections().map(selection => {
      const cursor = offsetPosition(after, mapping.mapPos(editor.posToOffset(selection.head), -1));
      return { from: cursor, to: cursor };
    });
    const scroll = editor.getScrollInfo();
    editor.transaction({ changes: changes.map(change => ({ from: editor.offsetToPos(change.from), to: editor.offsetToPos(change.to), text: change.insert })), selections }, 'margin-annotator');
    editor.scrollTo(scroll.left, scroll.top);
  }

  composeReading(selection: ReadingSelection) {
    if (selectionBlocked(selection.source, selection.from, selection.to)) { new Notice(LINE_TAKEN_MESSAGE); return; }
    this.popover?.remove();
    const pop = this.buildPopover((color, text) => {
      void this.changeFile(selection.file, current => {
        if (current !== selection.source || selection.from < 0 || selection.to <= selection.from || selection.to > current.length) throw new Error('The passage changed. Select it again to annotate.');
        return create(current, selection.from, selection.to, color, text);
      }).then(() => { this.invalidateFile(selection.file); void this.sidebar?.render(); this.reading.refresh(); }).catch(error => new Notice(error instanceof Error ? error.message : 'Could not save annotation.'));
    });
    this.positionPopover(pop, { left: selection.x, bottom: selection.y });
  }

  async readAnnotations(file: TFile): Promise<Annotation[]> {
    try {
      const live = this.sourceView(file);
      const cached = this.readCache.get(file.path);
      if (!live && cached?.mtime === file.stat.mtime) return cached.annotations;
      const source = live ? live.editor.getValue() : await this.app.vault.cachedRead(file);
      const annotations = parse(source);
      // Unsaved source buffers must never populate the disk cache.
      if (!live) this.readCache.set(file.path, { mtime: file.stat.mtime, annotations });
      for (const annotation of annotations) this.annotationFiles.set(annotation.id, file);
      return annotations;
    } catch { return []; }
  }
  async openSidebar() {
    if (this.unloaded) return;
    if (this.sidebarOpening) return this.sidebarOpening;
    this.sidebarOpening = this.ensureSidebar();
    try { await this.sidebarOpening; } finally { this.sidebarOpening = undefined; }
  }
  private async ensureSidebar() {
    let leaf: WorkspaceLeaf | null = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0] ?? null;
    if (!leaf) leaf = this.app.workspace.getRightLeaf(false);
    if (!leaf || this.unloaded) return;
    if (leaf.view.getViewType() !== VIEW_TYPE) await leaf.setViewState({ type: VIEW_TYPE, active: false });
    if (this.unloaded) return;
    await this.app.workspace.revealLeaf(leaf);
    if (!this.unloaded && leaf.view instanceof AnnotationSidebar) await leaf.view.render();
  }
  async revealEntry(file: TFile, id: string) {
    await this.openSidebar();
    if (!this.unloaded) await this.sidebar?.focusEntry(file, id);
  }
  private assertCurrent(source: string, snapshot: Annotation) {
    const current = parse(source).find(annotation => annotation.id === snapshot.id);
    if (!current || current.text !== snapshot.text || current.color !== snapshot.color || current.quote !== snapshot.quote) {
      throw new Error('The annotation changed. Refresh the sidebar and try again.');
    }
  }
  async editAnnotation(file: TFile, annotation: Annotation, color: Color, text: string, sidebar: AnnotationSidebar) {
    try { await this.changeFile(file, source => { this.assertCurrent(source, annotation); return update(source, annotation.id, color, text); }); this.invalidateFile(file); this.reading.refresh(); await sidebar.render(); }
    catch (error) { new Notice(error instanceof Error ? error.message : 'Could not update annotation.'); await sidebar.render(); }
  }
  async removeAnnotation(file: TFile, annotation: Annotation, sidebar: AnnotationSidebar) {
    try { await this.changeFile(file, source => { this.assertCurrent(source, annotation); return remove(source, annotation.id); }); this.invalidateFile(file); this.reading.refresh(); await sidebar.render(); }
    catch (error) { new Notice(error instanceof Error ? error.message : 'Could not remove annotation.'); await sidebar.render(); }
  }
  private async changeFile(file: TFile, change: (source: string) => string) {
    const view = this.sourceView(file);
    if (view) { const before = view.editor.getValue(); this.applySource(view.editor, before, change(before)); }
    else await this.app.vault.process(file, source => {
      // A source pane may have opened while vault.process acquired the file.
      if (this.sourceView(file)) throw new Error('The note changed. Try again.');
      return change(source);
    });
  }
  async openAnnotation(file: TFile, annotation: Annotation) {
    const leaf = this.app.workspace.getLeaf(false); await leaf.openFile(file);
    const view = leaf.view instanceof MarkdownView ? leaf.view : this.app.workspace.getActiveViewOfType(MarkdownView); if (!view) return;
    if (view.getMode() === 'source' && annotation.from >= 0 && annotation.to >= annotation.from) {
      view.editor.setSelection(view.editor.offsetToPos(annotation.from), view.editor.offsetToPos(annotation.to));
      view.editor.scrollIntoView({ from: view.editor.offsetToPos(annotation.from), to: view.editor.offsetToPos(annotation.to) }, true);
    }
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
    if (view.getMode() === 'preview') this.reading.jump(file, annotation.id);
  }
  previewAt(annotation: Annotation, x: number, y: number) {
    if (this.unloaded || (this.popover && !this.popover.classList.contains('mn-preview'))) return;
    if (this.popover?.classList.contains('mn-preview') && this.popover.dataset.annotationId === annotation.id) return;
    this.clearPreview(); const el = activeDocument.body.createDiv({ cls: `mn-preview mn-${annotation.color}` }); el.dataset.annotationId = annotation.id;
    const quote = el.createDiv({ cls: 'mn-preview-quote' });
    quote.createSpan({ cls: 'mn-swatch' });
    if (annotation.number !== null) quote.createEl('sup', { cls: 'mn-number', text: String(annotation.number) });
    quote.appendText(annotation.quote);
    if (annotation.text) el.createDiv({ cls: 'mn-preview-note', text: annotation.text });
    const left = Math.max(8, Math.min(x + 10, activeWindow.innerWidth - el.offsetWidth - 8));
    const top = y + 12 + el.offsetHeight < activeWindow.innerHeight - 8 ? y + 12 : y - el.offsetHeight - 12;
    el.setCssProps({ '--mn-left': `${left}px`, '--mn-top': `${Math.max(8, top)}px` });
    this.popover = el;
  }
  clearPreview() { if (this.popover?.classList.contains('mn-preview')) { this.popover.remove(); this.popover = undefined; } }
  highlight(file: TFile, id: string | null) {
    if (this.forwardingHighlight) return;
    activeDocument.querySelectorAll<HTMLElement>('.mn-mark.is-highlighted, .mn-reading-mark.is-highlighted').forEach(mark => mark.removeClass('is-highlighted'));
    if (id) activeDocument.querySelectorAll<HTMLElement>(`.mn-mark[data-mn-id="${CSS.escape(id)}"], .mn-reading-mark[data-mn-id="${CSS.escape(id)}"]`).forEach(mark => mark.addClass('is-highlighted'));
    this.forwardingHighlight = true;
    try { this.reading.highlight(file, id); } finally { this.forwardingHighlight = false; }
  }
}

class MarginAnnotatorSettingTab extends PluginSettingTab {
  constructor(app: MarginAnnotatorPlugin['app'], private plugin: MarginAnnotatorPlugin) { super(app, plugin); }
  async setControlValue(key: string, value: unknown) {
    if (key !== 'showNumbers' || typeof value !== 'boolean') return;
    this.plugin.settings.showNumbers = value;
    this.plugin.applyNumberSetting();
    await this.plugin.saveData(this.plugin.settings);
  }
  getSettingDefinitions() {
    return [{ name: 'Show citation numbers', desc: 'Show numbered citations next to annotated passages, in the sidebar, and in the hover preview. The footnotes in your notes are not affected.', control: { type: 'toggle' as const, key: 'showNumbers', defaultValue: false } }];
  }
  display() {
    this.containerEl.empty();
    new Setting(this.containerEl).setName('Show citation numbers')
      .setDesc('Show numbered citations next to annotated passages, in the sidebar, and in the hover preview. The footnotes in your notes are not affected.')
      .addToggle(toggle => toggle.setValue(this.plugin.settings.showNumbers).onChange(value => this.setControlValue('showNumbers', value)));
  }
}

// In Live Preview the metadata comment is always hidden and atomic: the cursor cannot enter it,
// and typing or deleting next to it cannot change part of it. Source mode shows it as plain text.
const METADATA_MARKERS = ['<!-- margin-annotator:v1', '<!-- obsidian-margin-notes:v1'];
const hiddenCache = new WeakMap<object, { from: number; to: number } | null>();
function hiddenMetadata(state: EditorState): { from: number; to: number } | null {
  if (!state.field(editorLivePreviewField, false)) return null;
  const doc = state.doc;
  if (hiddenCache.has(doc)) return hiddenCache.get(doc)!;
  const source = doc.toString();
  const at = Math.max(...METADATA_MARKERS.map(marker => source.lastIndexOf(marker)));
  let found: { from: number; to: number } | null = null;
  if (at >= 0 && (at === 0 || source[at - 1] === '\n')) {
    const block = /^<!-- (?:margin-annotator|obsidian-margin-notes):v1\r?\n[\s\S]*?\r?\n-->[ \t]*(?:\r?\n)?$/.exec(source.slice(at));
    if (block) {
      // Include the line break before the comment so the previous line's end is a clean boundary.
      let from = at;
      if (at > 0) from = at - (source[at - 2] === '\r' ? 2 : 1);
      found = { from, to: at + block[0].length };
    }
  }
  hiddenCache.set(doc, found);
  return found;
}
function hiddenMetadataExtension() {
  const hide = Decoration.replace({});
  const ranges = (state: EditorState) => {
    const range = hiddenMetadata(state);
    return range && range.to > range.from ? Decoration.set([hide.range(range.from, range.to)]) : Decoration.none;
  };
  return [
    EditorView.decorations.compute([editorLivePreviewField, 'doc'], ranges),
    EditorView.atomicRanges.of(view => ranges(view.state)),
    EditorState.transactionFilter.of(tr => {
      if (!tr.docChanged) return tr;
      const range = hiddenMetadata(tr.startState);
      if (!range) return tr;
      const event = tr.annotation(Transaction.userEvent);
      if (!event || !/^(input|delete)/.test(event)) return tr;
      let touches = false;
      tr.changes.iterChangedRanges((fromA, toA) => {
        const overlaps = fromA < range.to && toA > range.from;
        const clearsAll = fromA < range.from && toA >= range.to;
        if (overlaps && !clearsAll) touches = true;
      });
      return touches ? [] : tr;
    }),
  ];
}

class CitationWidget extends WidgetType {
  constructor(private annotation: Annotation) { super(); }
  toDOM() { const sup = createEl('sup', { cls: `mn-citation mn-${this.annotation.color}`, text: String(this.annotation.number) }); sup.dataset.mnId = this.annotation.id; return sup; }
}

// 2026-12-20: Keep untouched lines out of the transaction, then trim each
// changed span to its exact character boundaries. One transaction = one undo.
function sourceChanges(before: string, after: string): { from: number; to: number; insert: string }[] {
  const changes: { from: number; to: number; insert: string }[] = [];
  const visit = (from: number, to: number, nextFrom: number, nextTo: number, depth: number) => {
    while (from < to && nextFrom < nextTo && before[from] === after[nextFrom]) { from++; nextFrom++; }
    while (from < to && nextFrom < nextTo && before[to - 1] === after[nextTo - 1]) { to--; nextTo--; }
    if (from === to && nextFrom === nextTo) return;
    if (depth < 64) {
      const lines = new Map<string, number>();
      const pattern = /[^\n]*\n/g;
      pattern.lastIndex = from;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(before)) && match.index + match[0].length <= to) {
        if (match.index > from && match[0].trim()) lines.set(match[0], lines.has(match[0]) ? -1 : match.index);
      }
      pattern.lastIndex = nextFrom;
      let anchor: { old: number; next: number; length: number } | undefined;
      while ((match = pattern.exec(after)) && match.index + match[0].length <= nextTo) {
        const old = lines.get(match[0]);
        if (old !== undefined && old >= 0 && match.index > nextFrom && (!anchor || match[0].length > anchor.length)) anchor = { old, next: match.index, length: match[0].length };
      }
      if (!anchor) {
        lines.clear();
        const words = /[^\s]+[ \t]*/g;
        words.lastIndex = from;
        while ((match = words.exec(before)) && match.index + match[0].length <= to) {
          if (match[0].length >= 3) lines.set(match[0], lines.has(match[0]) ? -1 : match.index);
        }
        words.lastIndex = nextFrom;
        while ((match = words.exec(after)) && match.index + match[0].length <= nextTo) {
          const old = lines.get(match[0]);
          if (old === undefined || old < 0) continue;
          if (anchor && old >= anchor.old && old + match[0].length <= anchor.old + anchor.length && match.index - old === anchor.next - anchor.old) continue;
          let start = old, nextStart = match.index;
          let end = old + match[0].length, nextEnd = match.index + match[0].length;
          while (start > from && nextStart > nextFrom && before[start - 1] === after[nextStart - 1]) { start--; nextStart--; }
          while (end < to && nextEnd < nextTo && before[end] === after[nextEnd]) { end++; nextEnd++; }
          if (!anchor || end - start > anchor.length) anchor = { old: start, next: nextStart, length: end - start };
        }
      }
      if (anchor) {
        visit(from, anchor.old, nextFrom, anchor.next, depth + 1);
        visit(anchor.old + anchor.length, to, anchor.next + anchor.length, nextTo, depth + 1);
        return;
      }
    }
    changes.push({ from, to, insert: after.slice(nextFrom, nextTo) });
  };
  visit(0, before.length, 0, after.length, 0);
  return changes;
}
function offsetPosition(source: string, offset: number) {
  const prefix = source.slice(0, offset);
  const line = prefix.split('\n').length - 1;
  return { line, ch: offset - (prefix.lastIndexOf('\n') + 1) };
}

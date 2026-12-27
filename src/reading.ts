import { Component, MarkdownPostProcessorContext, MarkdownView, Menu, TFile } from 'obsidian';
import type MarginAnnotatorPlugin from './main';
import type { Annotation } from './model';
import { pickDisplayNumber } from './numbering';

type Projection = { text: string; starts: number[]; ends: number[] };
type ReadingSelection = { file: TFile; from: number; to: number; source: string; text: string; x: number; y: number };

function projection(markdown: string): Projection {
  const text: string[] = [], starts: number[] = [], ends: number[] = [];
  let fenced = false;
  for (let i = 0; i < markdown.length;) {
    if (i === 0 || markdown[i - 1] === '\n') {
      const fence = markdown.slice(i).match(/^\s*(```+|~~~+)/);
      if (fence) { fenced = !fenced; i += markdown.slice(i).indexOf('\n') < 0 ? markdown.length - i : markdown.slice(i).indexOf('\n'); continue; }
    }
    if (fenced) { i++; continue; }
    if (markdown[i] === '\n' || markdown[i] === '\r') {
      if (markdown[i] === '\r' && markdown[i + 1] === '\n') i++;
      text.push(' '); starts.push(i); ends.push(i + 1); i++; continue;
    }
    if (markdown[i] === '[' && markdown[i + 1] === '^') {
      const end = markdown.indexOf(']', i + 2);
      if (end >= 0) { i = end + 1; continue; }
    }
    if (markdown[i] === '!' && markdown[i + 1] === '[') { i++; continue; }
    if (markdown[i] === '[') {
      const close = markdown.indexOf('](', i + 1);
      if (close >= 0) {
        const end = markdown.indexOf(')', close + 2);
        if (end >= 0) { i++; continue; }
      }
    }
    if (markdown[i] === ']' && markdown[i + 1] === '(') {
      const end = markdown.indexOf(')', i + 2);
      if (end >= 0) { i = end + 1; continue; }
    }
    if ('*_~`#>'.includes(markdown[i])) { i++; continue; }
    if (markdown[i] === '\\' && i + 1 < markdown.length) i++;
    text.push(markdown[i]); starts.push(i); ends.push(i + 1); i++;
  }
  return { text: text.join(''), starts, ends };
}

function normalized(value: string): string { return value.replace(/\s+/g, ' ').trim(); }

function elementFrom(node: Node): Element | null { return node.nodeType === Node.ELEMENT_NODE ? node as Element : null; }
function textNodeFrom(node: Node): Text | null { return node.nodeType === Node.TEXT_NODE ? node as Text : null; }
function elementFromTarget(target: EventTarget | null): Element | null {
  return target && 'nodeType' in target && target.nodeType === Node.ELEMENT_NODE ? target as Element : null;
}

function findAtOffset(proj: Projection, quote: string, expected: number): [number, number] | null {
  const needle = normalized(quote);
  const chars: number[] = [];
  let haystack = '', spacing = false;
  for (let i = 0; i < proj.text.length; i++) {
    if (/\s/.test(proj.text[i])) {
      if (haystack && !spacing) { haystack += ' '; chars.push(i); }
      spacing = true;
    } else { haystack += proj.text[i]; chars.push(i); spacing = false; }
  }
  if (haystack.endsWith(' ')) { haystack = haystack.slice(0, -1); chars.pop(); }
  if (!needle) return null;
  let first = -1, bestDistance = Infinity;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) {
    const distance = Math.abs(at - expected);
    if (distance === bestDistance) first = -1;
    if (distance < bestDistance) { first = at; bestDistance = distance; }
  }
  if (first < 0) return null;
  const fromIndex = chars[first], toIndex = chars[first + needle.length - 1];
  if (fromIndex === undefined || toIndex === undefined) return null;
  return [proj.starts[fromIndex], proj.ends[toIndex]];
}

function selectedText(range: Range): string {
  const fragment = range.cloneContents();
  fragment.querySelectorAll('script,style,pre,.footnotes,.footnote-ref,.mn-citation,.mn-reading-bar').forEach(el => el.remove());
  return fragment.textContent ?? '';
}

function renderedText(container: Element): string {
  const walker = container.ownerDocument.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.closest('script,style,pre,.footnotes,.footnote-ref,.mn-citation,.mn-reading-bar') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  let text = '';
  while (walker.nextNode()) { const node = textNodeFrom(walker.currentNode); if (node) text += node.data; }
  return text;
}

function textOffset(container: Element, node: Node, offset: number): number | null {
  const walker = container.ownerDocument.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode: candidate => candidate.parentElement?.closest('script,style,pre,.footnotes,.footnote-ref,.mn-citation,.mn-reading-bar') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  let length = 0;
  while (walker.nextNode()) {
    const current = textNodeFrom(walker.currentNode);
    if (!current) continue;
    if (current === node) return length + Math.min(offset, current.length);
    length += current.length;
  }
  return null;
}

export class ReadingSupport {
  private host: MarginAnnotatorPlugin;
  private hovered: { file: TFile; id: string } | null = null;
  private originals = new WeakMap<HTMLElement, HTMLElement>();

  constructor(plugin: MarginAnnotatorPlugin) {
    this.host = plugin;
    plugin.registerMarkdownPostProcessor((el, ctx) => { void this.decorate(el, ctx); });
    const listeners = new WeakMap<Document, Component>();
    const listen = (doc: Document) => {
      if (listeners.has(doc)) return;
      const listener = plugin.addChild(new Component());
      listener.registerDomEvent(doc, 'contextmenu', event => this.addSelectionMenu(event));
      listeners.set(doc, listener);
    };
    for (const doc of plugin.workspaceDocuments()) listen(doc);
    plugin.registerEvent(plugin.app.workspace.on('window-open', (_, win) => listen(win.document)));
    plugin.registerEvent(plugin.app.workspace.on('window-close', (_, win) => {
      const listener = listeners.get(win.document);
      if (listener) plugin.removeChild(listener);
      listeners.delete(win.document);
    }));
    plugin.register(() => this.restoreCitations());
  }

  selection(): ReadingSelection | null {
    const active = this.host.app.workspace.getActiveViewOfType(MarkdownView);
    if (!active?.file) return null;
    const view = active;
    const sel = view.containerEl.ownerDocument.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const rootNode = range.commonAncestorContainer;
    const root = elementFrom(rootNode) ?? rootNode.parentElement;
    const content = root?.closest<HTMLElement>('.markdown-reading-view');
    if (!content || !view.previewMode.containerEl.contains(content) || content.closest('.markdown-embed')) return null;
    const selected = normalized(selectedText(range));
    if (!selected) return null;
    const sectionEl = root?.closest<HTMLElement>('[data-mn-section-start]');
    if (!sectionEl) return null;
    const lineStart = Number(sectionEl.dataset.mnSectionStart), lineEnd = Number(sectionEl.dataset.mnSectionEnd);
    if (!Number.isInteger(lineStart) || !Number.isInteger(lineEnd) || lineEnd < lineStart) return null;
    if (sectionEl.dataset.mnSourcePath !== view.file?.path) return null;
    const source = view.data;
    if (typeof source !== 'string' || !source) return null;
    const start = lineOffset(source, lineStart);
    const section = source.slice(start, lineOffset(source, lineEnd + 1));
    const sourceProjection = projection(section);
    const domOffset = textOffset(sectionEl, range.startContainer, range.startOffset);
    if (domOffset === null) return null;
    const prefix = renderedText(sectionEl).slice(0, domOffset);
    const expected = prefix.replace(/\s+/g, ' ').trimStart().length;
    const match = findAtOffset(sourceProjection, selected, expected);
    if (!match) return null;
    const from = start + match[0], to = start + match[1];
    if (normalized(projection(source.slice(from, to)).text) !== selected) return null;
    const rect = range.getBoundingClientRect();
    return view.file ? { file: view.file, from, to, source, text: selected, x: rect.left, y: rect.bottom } : null;
  }

  highlight(file: TFile, id: string | null): void {
    const view = this.host.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view?.file || view.file.path !== file.path) return;
    const container = view.previewMode.containerEl;
    container.querySelectorAll<HTMLElement>('.mn-reading-mark.is-highlighted').forEach(mark => mark.classList.remove('is-highlighted'));
    if (id) container.querySelectorAll<HTMLElement>(`.mn-reading-mark[data-mn-id="${cssEscape(id)}"]`).forEach(mark => mark.classList.add('is-highlighted'));
  }

  displayNumber(file: TFile, annotation: Annotation, view: MarkdownView | undefined = this.host.followedView()): number | null {
    if (!view || view.file?.path !== file.path) return annotation.number;
    const mode = view.getMode();
    const visible = mode === 'preview'
      ? view.previewMode.containerEl.querySelector<HTMLElement>(`.mn-managed-footnote[data-mn-id="${CSS.escape(annotation.id)}"]`)
      : null;
    const text = visible?.textContent?.trim();
    return pickDisplayNumber(mode, text ? Number(text) : null, annotation.number);
  }

  jump(file: TFile, id: string): void {
    const view = this.host.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view?.file || view.file.path !== file.path) return;
    const target = view.previewMode.containerEl.querySelector<HTMLElement>(`.mn-reading-bar[data-mn-id="${cssEscape(id)}"], .mn-reading-mark[data-mn-id="${cssEscape(id)}"]`);
    target?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }

  refresh(): void {
    const view = this.host.app.workspace.getActiveViewOfType(MarkdownView);
    if (view?.getMode() === 'preview') view.previewMode.rerender(true);
  }

  private addSelectionMenu(event: MouseEvent): void {
    const target = event.target;
    const element = elementFromTarget(target);
    if (!element?.closest('.markdown-reading-view')) return;
    const selection = this.selection();
    if (!selection) return;
    event.preventDefault();
    event.stopPropagation();
    const menu = new Menu();
    menu.addItem(item => item.setTitle('Annotate selection').setIcon('highlighter').onClick(() => this.host.composeReading(selection)));
    menu.addItem(item => item.setTitle('Copy').setIcon('copy').onClick(() => {
      void navigator.clipboard.writeText(selection.text);
    }));
    menu.showAtMouseEvent(event);
  }

  private async decorate(container: HTMLElement, ctx: MarkdownPostProcessorContext): Promise<void> {
    const file = this.host.app.vault.getAbstractFileByPath(ctx.sourcePath);
    if (!(file instanceof TFile)) return;
    const section = ctx.getSectionInfo(container);
    if (section) {
      container.dataset.mnSectionStart = String(section.lineStart);
      container.dataset.mnSectionEnd = String(section.lineEnd);
      container.dataset.mnSourcePath = ctx.sourcePath;
    }
    const source = await this.host.app.vault.cachedRead(file);
    if (!container.isConnected || !container.closest('.markdown-reading-view') || container.closest('.markdown-embed')) return;
    let annotations: Annotation[];
    try { annotations = await this.host.readAnnotations(file); } catch { return; }
    if (!annotations.length) return;
    const sectionStart = section ? lineOffset(source, section.lineStart) : -1;
    const sectionEnd = section ? lineOffset(source, section.lineEnd + 1) : -1;
    const sectionProjection = section ? projection(source.slice(sectionStart, sectionEnd)) : null;
    for (const annotation of annotations) {
      if (annotation.from < sectionStart || annotation.to > sectionEnd || !annotation.quote) continue;
      const projectedOffset = sectionProjection?.starts.findIndex(offset => offset >= annotation.from - sectionStart) ?? -1;
      const range = rangeForQuote(container, annotation.quote, projectedOffset < 0 ? undefined : projectedOffset);
      if (range) {
        markRange(range, annotation);
      }
      this.addBars(container, annotation, file);
    }
    this.decorateFootnotes(container, annotations, file, source);
  }

  private addBars(container: HTMLElement, annotation: Annotation, file: TFile): void {
    if (container.querySelector(`.mn-reading-bar[data-mn-id="${cssEscape(annotation.id)}"]`)) return;
    const quote = normalized(projection(annotation.quote).text);
    const candidates = Array.from(container.querySelectorAll<HTMLElement>('p, li, blockquote, h1, h2, h3, h4, h5, h6'))
      .filter(block => normalized(block.textContent ?? '').includes(quote));
    if (candidates.length !== 1) return;
    const block = candidates[0];
    const bar = createSpan({ cls: `mn-reading-bar mn-${annotation.color}` });
    bar.dataset.mnId = annotation.id;
    bar.setAttribute('aria-hidden', 'true');
    bar.setCssProps({ '--mn-reading-left': `${-16 - block.querySelectorAll(':scope > .mn-reading-bar').length * 7}px` });
    block.addClass('mn-has-reading-bar');
    block.prepend(bar);
    bar.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); void this.host.revealEntry(file, annotation.id); });
    bar.addEventListener('mouseenter', event => this.enter(annotation, file, bar, event));
    bar.addEventListener('mouseleave', () => this.leave(file));
  }

  private decorateFootnotes(container: HTMLElement, annotations: Annotation[], file: TFile, source: string): void {
    for (const ref of Array.from(container.querySelectorAll<HTMLElement>('.footnote-ref a[data-footref]'))) {
      const label = (ref.getAttribute('data-footref') ?? '').replace(/^\^/, '');
      const definition = new RegExp(`^\\[\\^${escapeRegExp(label)}\\]:`, 'm').test(source);
      const annotation = definition ? annotations.find(item => item.number !== null && String(item.number) === label) : undefined;
      if (!annotation) continue;
      const sup = ref.closest('sup');
      if (!sup) continue;
      // Obsidian owns the native hover listeners. Keep its node intact for unload.
      const citation = createEl('sup');
      citation.className = `mn-citation mn-managed-footnote mn-${annotation.color}`;
      citation.dataset.mnId = annotation.id;
      // Match the order Obsidian displays at the foot of this page. Source
      // labels identify the annotation even when the reader sees a different number.
      citation.textContent = ref.textContent?.match(/^\[?(\d+)\]?$/)?.[1] ?? label;
      citation.id = sup.id;
      const sidebarNumber = activeDocument.querySelector<HTMLElement>(`.mn-entry[data-mn-id="${CSS.escape(annotation.id)}"] .mn-number`);
      if (sidebarNumber && this.host.app.workspace.getActiveFile()?.path === file.path) sidebarNumber.textContent = citation.textContent;
      citation.tabIndex = 0;
      citation.setAttribute('role', 'button');
      this.originals.set(citation, sup);
      sup.replaceWith(citation);
      citation.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        this.leave(file);
        void this.host.revealEntry(file, annotation.id);
      });
      citation.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          citation.click();
        }
      });
      citation.addEventListener('mouseenter', event => this.enter(annotation, file, citation, event));
      citation.addEventListener('mouseleave', () => this.leave(file));
    }
  }

  private enter(annotation: Annotation, file: TFile, anchor: HTMLElement, event: MouseEvent): void {
    if (!anchor.closest('.markdown-reading-view')) return;
    if (this.hovered?.id !== annotation.id || this.hovered.file.path !== file.path) this.host.clearPreview();
    this.hovered = { file, id: annotation.id };
    this.highlight(file, annotation.id);
    const rect = anchor.getBoundingClientRect();
    const view = this.host.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view)
      .find((v): v is MarkdownView => v instanceof MarkdownView && v.containerEl.contains(anchor));
    const number = this.displayNumber(file, annotation, view);
    this.host.previewAt({ ...annotation, number }, event.clientX || rect.left, event.clientY || rect.bottom);
  }

  private leave(file: TFile): void {
    if (this.hovered?.file.path !== file.path) return;
    this.hovered = null;
    this.host.clearPreview();
    this.highlight(file, null);
  }

  private restoreCitations(): void {
    for (const doc of this.host.workspaceDocuments()) this.restoreDocument(doc);
  }

  private restoreDocument(doc: Document) {
    doc.querySelectorAll<HTMLElement>('.mn-managed-footnote').forEach(citation => {
      const sup = this.originals.get(citation);
      if (sup) citation.replaceWith(sup);
    });
    doc.querySelectorAll('.markdown-reading-view .mn-reading-bar').forEach(el => { el.closest('.mn-has-reading-bar')?.removeClass('mn-has-reading-bar'); el.remove(); });
    doc.querySelectorAll('.markdown-reading-view .mn-reading-mark').forEach(el => el.replaceWith(...Array.from(el.childNodes)));
  }
}

function lineOffset(source: string, line: number): number {
  if (line <= 0) return 0;
  let at = 0;
  for (let i = 0; i < line && at < source.length; i++) {
    const next = source.indexOf('\n', at);
    if (next < 0) return source.length;
    at = next + 1;
  }
  return at;
}

function rangeForQuote(container: HTMLElement, quote: string, expectedOffset?: number): Range | null {
  const needle = normalized(projection(quote).text);
  if (!needle) return null;
  const blocks = Array.from(container.querySelectorAll<HTMLElement>('p, li, blockquote, h1, h2, h3, h4, h5, h6'));
  const results: { range: Range; distance: number }[] = [];
  let blockOffset = 0;
  for (const block of blocks) {
    const walker = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
      acceptNode: node => node.parentElement?.closest('script,style,pre,.footnotes') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    const nodes: Text[] = [];
    let full = '';
    while (walker.nextNode()) { const node = textNodeFrom(walker.currentNode); if (!node) continue; nodes.push(node); full += node.data; }
    const positions: number[] = [];
    let normalizedFull = '', spacing = false;
    for (let i = 0; i < full.length; i++) {
      if (/\s/.test(full[i])) {
        if (normalizedFull && !spacing) { normalizedFull += ' '; positions.push(i); }
        spacing = true;
      } else { normalizedFull += full[i]; positions.push(i); spacing = false; }
    }
    if (normalizedFull.endsWith(' ')) { normalizedFull = normalizedFull.slice(0, -1); positions.pop(); }
    for (let first = normalizedFull.indexOf(needle); first >= 0; first = normalizedFull.indexOf(needle, first + 1)) {
      const from = positions[first], to = positions[first + needle.length - 1] + 1;
      let cursor = 0, start: { node: Text; offset: number } | undefined, end: { node: Text; offset: number } | undefined;
      for (const node of nodes) {
        const next = cursor + node.length;
        if (!start && from >= cursor && from < next) start = { node, offset: from - cursor };
        if (to > cursor && to <= next) { end = { node, offset: to - cursor }; break; }
        cursor = next;
      }
      if (start && end) {
        const range = block.ownerDocument.createRange();
        range.setStart(start.node, start.offset); range.setEnd(end.node, end.offset);
        results.push({ range, distance: expectedOffset === undefined ? results.length : Math.abs(blockOffset + first - expectedOffset) });
      }
    }
    blockOffset += normalizedFull.length + 1;
  }
  if (!results.length) return null;
  if (expectedOffset === undefined && results.length !== 1) return null;
  results.sort((a, b) => a.distance - b.distance);
  return results[0].range;
}

function markRange(range: Range, annotation: Annotation): void {
  const walker = (range.commonAncestorContainer.ownerDocument ?? activeDocument).createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
  const rootText = textNodeFrom(range.commonAncestorContainer);
  const nodes: Text[] = rootText && range.intersectsNode(rootText) ? [rootText] : [];
  while (walker.nextNode()) {
    const node = textNodeFrom(walker.currentNode);
    if (!node) continue;
    if (range.intersectsNode(node) && node.data.length) nodes.push(node);
  }
  for (const node of nodes) {
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.length;
    if (to <= from) continue;
    const mark = createSpan();
    mark.className = `mn-reading-mark mn-${annotation.color}`;
    mark.dataset.mnId = annotation.id;
    const segment = node.ownerDocument.createRange();
    segment.setStart(node, from); segment.setEnd(node, to);
    try { segment.surroundContents(mark); } catch { /* Ignore a renderer-owned node that cannot be split safely. */ }
  }
}

function escapeRegExp(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function cssEscape(value: string): string { return value.replace(/["\\]/g, '\\$&'); }

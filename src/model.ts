export type Color = 'neutral' | 'green' | 'blue' | 'pink';

export interface Annotation {
  id: string;
  color: Color;
  text: string;
  quote: string;
  from: number;
  to: number;
  number: number | null;
}

interface StoredAnnotation {
  id: string;
  color: Color;
  quote: string;
  from: number;
  to: number;
  number: number | null;
  before: string;
  after: string;
}

const MARKER = '<!-- margin-annotator:v1';
const LEGACY_MARKER = '<!-- obsidian-margin-notes:v1';
const COLORS: ReadonlySet<string> = new Set(['neutral', 'green', 'blue', 'pink']);
const CONTEXT_SIZE = 32;

function fail(message: string): never {
  throw new Error(`Margin Annotator: ${message}`);
}

function lineEnding(source: string): string {
  return source.includes('\r\n') ? '\r\n' : '\n';
}

function read(source: string): { body: string; entries: StoredAnnotation[]; eol: string; blockStart?: number; blockEnd?: number } {
  const eol = lineEnding(source);
  const markerLine = /^<!-- (?:margin-annotator|obsidian-margin-notes):v1\r?$/gm;
  const markers = [...source.matchAll(markerLine)];
  if (markers.length === 0) return { body: source, entries: [], eol };
  if (markers.length !== 1) {
    fail('metadata is malformed; no changes were made.');
  }
  const blockStart = markers[0].index;
  if (blockStart === undefined) fail('metadata is malformed; no changes were made.');
  const contentStart = blockStart + markers[0][0].length;
  const tail = source.slice(contentStart);
  const match = tail.match(/^\r?\n([\s\S]*?)\r?\n-->((?:\r?\n)?)/);
  if (!match) fail('metadata is malformed; no changes were made.');
  let entries: unknown;
  try {
    entries = JSON.parse(match[1]);
  } catch {
    fail('metadata is unreadable; no changes were made.');
  }
  if (!Array.isArray(entries)) fail('metadata is unreadable; no changes were made.');
  const rawEntries: unknown[] = entries;
  const storedEntries: StoredAnnotation[] = [];
  const ids = new Set<string>();
  for (const entry of rawEntries) {
    if (!isStored(entry) || ids.has(entry.id)) fail('metadata is invalid; no changes were made.');
    ids.add(entry.id);
    storedEntries.push(entry);
  }
  const blockEnd = contentStart + match[0].length;
  return { body: source.slice(0, blockStart) + source.slice(blockEnd), entries: storedEntries, eol, blockStart, blockEnd };
}

function isStored(value: unknown): value is StoredAnnotation {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string' && item.id.length > 0 &&
    isColor(item.color) && typeof item.quote === 'string' &&
    typeof item.from === 'number' && Number.isInteger(item.from) && typeof item.to === 'number' && Number.isInteger(item.to) &&
    (item.number === null || (typeof item.number === 'number' && Number.isInteger(item.number) && item.number > 0)) &&
    typeof item.before === 'string' && typeof item.after === 'string';
}

function isColor(value: unknown): value is Color { return typeof value === 'string' && COLORS.has(value); }

function write(body: string, entries: StoredAnnotation[], eol: string): string {
  if (entries.length === 0) return body;
  const prefix = body.length > 0 && !body.endsWith('\n') ? eol : '';
  const json = JSON.stringify(entries).replace(/<!--/g, '\\u003c!--').replace(/-->/g, '--\\u003e');
  return `${body}${prefix}${MARKER}${eol}${json}${eol}-->${eol}`;
}

function protectedLines(body: string): Set<number> {
  const protectedSet = new Set<number>();
  const lines = body.split(/\r?\n/);
  let fenced = false;
  let fenceChar = '';
  let fenceSize = 0;
  let frontmatter = lines[0]?.trim() === '---';
  for (let i = 0; i < lines.length; i++) {
    if (frontmatter) {
      protectedSet.add(i);
      if (i > 0 && lines[i].trim() === '---') frontmatter = false;
      continue;
    }
    const fence = lines[i].match(/^\s{0,3}(`{3,}|~{3,})/);
    if (!fenced && fence) {
      fenced = true;
      fenceChar = fence[1][0];
      fenceSize = fence[1].length;
      protectedSet.add(i);
      continue;
    }
    if (fenced) {
      protectedSet.add(i);
      const closing = lines[i].match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (closing && closing[1][0] === fenceChar && closing[1].length >= fenceSize) fenced = false;
    }
  }
  return protectedSet;
}

function definitions(body: string, eol: string): Map<number, string> {
  const result = new Map<number, string>();
  const lines = body.split(/\r?\n/);
  const protectedSet = protectedLines(body);
  for (let i = 0; i < lines.length; i++) {
    if (protectedSet.has(i)) continue;
    const found = lines[i].match(/^\[\^(\d+)\]:[ \t]?(.*)$/);
    if (!found) continue;
    const number = Number(found[1]);
    if (!Number.isSafeInteger(number) || result.has(number)) continue;
    const parts = [found[2]];
    for (i++; i < lines.length && /^(?:[ \t]{2,}|\t)/.test(lines[i]); i++) {
      parts.push(lines[i].replace(/^(?: {2,}|\t)/, ''));
    }
    i--;
    result.set(number, parts.join(eol));
  }
  return result;
}

function resolve(body: string, entry: StoredAnnotation): [number, number] | null {
  const directTo = entry.from + entry.quote.length;
  const ownedRef = entry.number === null || body.slice(directTo, directTo + `[^${entry.number}]`.length) === `[^${entry.number}]`;
  if (entry.from >= 0 && body.slice(entry.from, directTo) === entry.quote && ownedRef) {
    return [entry.from, directTo];
  }
  if (!entry.quote) return null;
  const candidates: number[] = [];
  let at = -1;
  while ((at = body.indexOf(entry.quote, at + 1)) >= 0) {
    const ref = entry.number === null ? '' : `[^${entry.number}]`;
    if (ref && body.slice(at + entry.quote.length, at + entry.quote.length + ref.length) !== ref) continue;
    const before = body.slice(Math.max(0, at - entry.before.length), at);
    const after = body.slice(at + entry.quote.length, at + entry.quote.length + entry.after.length);
    if (before === entry.before && after === entry.after) candidates.push(at);
  }
  if (candidates.length === 1) return [candidates[0], candidates[0] + entry.quote.length];
  if (candidates.length > 1) return null;
  if (entry.number !== null) {
    const owned: number[] = [];
    let refAt = -1;
    const ref = `[^${entry.number}]`;
    while ((refAt = body.indexOf(ref, refAt + 1)) >= 0) {
      const quoteAt = refAt - entry.quote.length;
      if (quoteAt >= 0 && body.slice(quoteAt, refAt) === entry.quote) owned.push(quoteAt);
    }
    if (owned.length === 1) return [owned[0], owned[0] + entry.quote.length];
    return null;
  }
  const only = body.indexOf(entry.quote);
  return only >= 0 && body.indexOf(entry.quote, only + 1) < 0
    ? [only, only + entry.quote.length]
    : null;
}

function publicEntry(body: string, entry: StoredAnnotation, defs: Map<number, string>): Annotation {
  const span = resolve(body, entry);
  return {
    id: entry.id,
    color: entry.color,
    text: entry.number === null ? '' : defs.get(entry.number) ?? '',
    quote: entry.quote,
    from: span?.[0] ?? -1,
    to: span?.[1] ?? -1,
    number: entry.number,
  };
}

export function parse(source: string): Annotation[] {
  if (!source.includes(MARKER) && !source.includes(LEGACY_MARKER)) return [];
  const { body, entries, eol, blockStart, blockEnd } = read(source);
  const defs = definitions(body, eol);
  return entries.map(entry => {
    const item = publicEntry(body, entry, defs);
    if (blockStart !== undefined && blockEnd !== undefined && item.from >= blockStart) {
      item.from += blockEnd - blockStart;
      item.to += blockEnd - blockStart;
    }
    return item;
  });
}

function updateDefinition(body: string, number: number, text: string, eol: string): string {
  const lines = body.split(/\r?\n/);
  const protectedSet = protectedLines(body);
  const matches = lines.flatMap((line, i) => !protectedSet.has(i) && line.match(/^\[\^(\d+)\]:/)?.[1] === String(number) ? [i] : []);
  if (matches.length > 1) fail('the note label is duplicated; no changes were made.');
  const start = matches[0] ?? -1;
  if (start < 0) {
    const prefix = body.length > 0 && !body.endsWith('\n') ? eol : '';
    return `${body}${prefix}[^${number}]: ${text.replace(/\r?\n/g, `${eol}  `)}${eol}`;
  }
  let end = start + 1;
  while (end < lines.length && /^(?:[ \t]{2,}|\t)/.test(lines[end])) end++;
  lines.splice(start, end - start, `[^${number}]: ${text.replace(/\r?\n/g, `${eol}  `)}`);
  return lines.join(eol);
}

function removeDefinition(body: string, number: number, eol: string): string {
  const lines = body.split(/\r?\n/);
  const protectedSet = protectedLines(body);
  const matches = lines.flatMap((line, i) => !protectedSet.has(i) && line.match(/^\[\^(\d+)\]:/)?.[1] === String(number) ? [i] : []);
  if (matches.length > 1) fail('the note label is duplicated; no changes were made.');
  const start = matches[0] ?? -1;
  if (start < 0) return body;
  let end = start + 1;
  while (end < lines.length && /^(?:[ \t]{2,}|\t)/.test(lines[end])) end++;
  lines.splice(start, end - start);
  return lines.join(eol);
}

function nextNumber(body: string): number {
  let max = 0;
  for (const match of body.matchAll(/^\[\^(\d+)\]:/gm)) max = Math.max(max, Number(match[1]));
  for (const match of body.matchAll(/\[\^(\d+)\](?!:)/g)) max = Math.max(max, Number(match[1]));
  if (!Number.isSafeInteger(max + 1)) fail('the footnote number is too large.');
  return max + 1;
}

function refInsertion(body: string, from: number, to: number, number: number, eol: string): string {
  const ref = `[^${number}]`;
  return body.slice(0, to) + ref + body.slice(to);
}

function context(body: string, from: number, to: number): Pick<StoredAnnotation, 'before' | 'after'> {
  return {
    before: body.slice(Math.max(0, from - CONTEXT_SIZE), from),
    after: body.slice(to, to + CONTEXT_SIZE),
  };
}

function reanchor(
  entries: StoredAnnotation[],
  spans: Map<string, [number, number] | null>,
  body: string,
  editAt: number,
  delta: number,
): StoredAnnotation[] {
  return entries.map((entry) => {
    const span = spans.get(entry.id);
    if (!span) return entry;
    const from = span[0] >= editAt ? span[0] + delta : span[0];
    const to = span[1] > editAt ? span[1] + delta : span[1];
    return { ...entry, from, to, ...context(body, from, to) };
  });
}

function referenceCount(body: string, number: number): number {
  const pattern = new RegExp(`\\[\\^${number}\\](?!:)`, 'g');
  return [...body.matchAll(pattern)].length;
}

export const LINE_TAKEN_MESSAGE = 'This line already has an annotation. Edit it in the sidebar instead.';

function lineIndex(body: string, offset: number): number {
  let count = 0;
  for (let at = body.indexOf('\n'); at >= 0 && at < offset; at = body.indexOf('\n', at + 1)) count++;
  return count;
}

// True when any source line from `from` to `to` already holds an annotation's span.
function lineTaken(body: string, entries: StoredAnnotation[], from: number, to: number): boolean {
  const first = lineIndex(body, from), last = lineIndex(body, Math.max(from, to - 1));
  return entries.some((entry) => {
    const span = resolve(body, entry);
    if (!span) return false;
    return lineIndex(body, span[0]) <= last && lineIndex(body, Math.max(span[0], span[1] - 1)) >= first;
  });
}

/** True when creating an annotation over [from, to) would hit a line that already has one. Never throws. */
export function selectionBlocked(source: string, from: number, to: number): boolean {
  try {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > source.length) return false;
    const { body, entries, blockStart, blockEnd } = read(source);
    if (blockStart !== undefined && blockEnd !== undefined && to > blockStart) {
      if (from < blockEnd) return false;
      from -= blockEnd - blockStart;
      to -= blockEnd - blockStart;
    }
    return lineTaken(body, entries, from, to);
  } catch {
    return false;
  }
}

// Blank out fenced code, frontmatter and inline code (same length) so label scans skip them.
function maskCode(body: string): string {
  const protectedSet = protectedLines(body);
  return body.split('\n').map((line, i) => protectedSet.has(i)
    ? line.replace(/[^\r]/g, ' ')
    : line.replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, (m) => ' '.repeat(m.length))).join('\n');
}

function renumberBody(body: string, entries: StoredAnnotation[]): { body: string; entries: StoredAnnotation[] } {
  const masked = maskCode(body);
  const refs = new Map<number, number[]>();
  const defs = new Map<number, number[]>();
  for (const m of masked.matchAll(/\[\^(\d+)\](?!:)/g)) refs.set(Number(m[1]), [...(refs.get(Number(m[1])) ?? []), m.index]);
  for (const m of masked.matchAll(/^\[\^(\d+)\]:/gm)) defs.set(Number(m[1]), [...(defs.get(Number(m[1])) ?? []), m.index]);
  const spans = entries.map((entry) => resolve(body, entry));
  const used = new Map<number, number>();
  for (const entry of entries) if (entry.number !== null) used.set(entry.number, (used.get(entry.number) ?? 0) + 1);
  const movable: { index: number; number: number; ref: number }[] = [];
  entries.forEach((entry, index) => {
    const span = spans[index], n = entry.number;
    if (!span || n === null || used.get(n) !== 1) return;
    const where = refs.get(n);
    if (where?.length !== 1 || where[0] !== span[1] || defs.get(n)?.length !== 1) return;
    movable.push({ index, number: n, ref: span[1] });
  });
  const taken = new Set<number>([...refs.keys(), ...defs.keys(), ...used.keys()]);
  for (const item of movable) taken.delete(item.number);
  movable.sort((a, b) => a.ref - b.ref);
  const edits: { at: number; end: number; text: string }[] = [];
  const assigned = new Map<number, number>();
  let next = 1;
  for (const item of movable) {
    while (taken.has(next)) next++;
    taken.add(next);
    assigned.set(item.index, next);
    if (next !== item.number) {
      const old = `[^${item.number}]`, label = `[^${next}]`;
      edits.push({ at: item.ref, end: item.ref + old.length, text: label });
      const def = defs.get(item.number)![0];
      edits.push({ at: def, end: def + old.length, text: label });
    }
    next++;
  }
  if (edits.length === 0) return { body, entries };
  edits.sort((a, b) => a.at - b.at);
  let out = '', cursor = 0;
  for (const edit of edits) { out += body.slice(cursor, edit.at) + edit.text; cursor = edit.end; }
  out += body.slice(cursor);
  const map = (pos: number) => edits.reduce((sum, edit) => edit.end <= pos ? sum + edit.text.length - (edit.end - edit.at) : sum, pos);
  const result = entries.map((entry, index) => {
    const span = spans[index];
    if (!span) return entry;
    const from = map(span[0]), to = map(span[1]);
    return { ...entry, number: assigned.get(index) ?? entry.number, from, to, quote: out.slice(from, to), ...context(out, from, to) };
  });
  return { body: out, entries: result };
}

function finish(body: string, entries: StoredAnnotation[], eol: string): string {
  const renumbered = renumberBody(body, entries);
  return write(renumbered.body, renumbered.entries, eol);
}

/** Renumber plugin-managed footnotes so numeric labels fill gaps in document order. Native footnotes never change. */
export function renumber(source: string): string {
  if (!source.includes(MARKER) && !source.includes(LEGACY_MARKER)) return source;
  const { body, entries, eol } = read(source);
  return finish(body, entries, eol);
}

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `mn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function create(source: string, from: number, to: number, color: Color, text: string): string {
  if (!COLORS.has(color)) fail('choose a supported color.');
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > source.length) {
    fail('the selected text range is invalid.');
  }
  const { body, entries, eol, blockStart, blockEnd } = read(source);
  if (blockStart !== undefined && blockEnd !== undefined && to > blockStart) {
    if (from < blockEnd) fail('select text outside the annotation metadata.');
    from -= blockEnd - blockStart;
    to -= blockEnd - blockStart;
  }
  const protectedSet = protectedLines(body);
  let lineStart = 0;
  for (const [index, line] of body.split('\n').entries()) {
    if (lineStart >= to) break;
    if (lineStart + line.length >= from && protectedSet.has(index)) {
      fail('annotations cannot be placed in YAML or fenced code.');
    }
    lineStart += line.length + 1;
  }
  const spans = new Map(entries.map((entry) => [entry.id, resolve(body, entry)]));
  if (entries.some((entry) => {
    const span = spans.get(entry.id);
    return span !== null && span !== undefined && span[0] < to && span[1] > from;
  })) {
    fail('the selection overlaps an existing annotation; no changes were made.');
  }
  if (lineTaken(body, entries, from, to)) fail(`${LINE_TAKEN_MESSAGE} No changes were made.`);
  const quote = body.slice(from, to);
  if (!quote.trim()) fail('select some text before annotating.');
  const number = text.trim() ? nextNumber(body) : null;
  const at = number === null ? body : refInsertion(body, from, to, number, eol);
  if (number !== null) {
    const ref = `[^${number}]`;
    const nearby = context(body, from, to);
    const entry: StoredAnnotation = {
      id: newId(), color, quote, from, to, number,
      before: nearby.before,
      after: `${ref}${nearby.after}`,
    };
    const withRef = at;
    const updated = updateDefinition(withRef, number, text, eol);
    const shifted = reanchor(entries, spans, updated, to, ref.length);
    return finish(updated, [...shifted, { ...entry, ...context(updated, from, to) }], eol);
  }
  return finish(at, [...reanchor(entries, spans, at, to, 0), {
    id: newId(), color, quote, from, to, number: null, ...context(at, from, to),
  }], eol);
}

export function update(source: string, id: string, color: Color, text: string): string {
  if (!COLORS.has(color)) fail('choose a supported color.');
  const { body: original, entries, eol } = read(source);
  const index = entries.findIndex((entry) => entry.id === id);
  if (index < 0) fail('annotation was not found.');
  const entry = entries[index];
  const span = resolve(original, entry);
  if (!span) fail('the annotated text moved or changed ambiguously; no changes were made.');
  const spans = new Map(entries.map((item) => [item.id, resolve(original, item)]));
  let body = original;
  const defs = definitions(body, eol);
  let number = entry.number;
  let delta = 0;
  if (text.trim()) {
    if (number === null) {
      number = nextNumber(body);
      body = body.slice(0, span[1]) + `[^${number}]` + body.slice(span[1]);
      delta = `[^${number}]`.length;
    }
    body = updateDefinition(body, number, text, eol);
  } else if (number !== null) {
    const ref = `[^${number}]`;
    if (body.slice(span[1], span[1] + ref.length) !== ref) {
      fail('the annotation citation moved or changed; no changes were made.');
    }
    body = body.slice(0, span[1]) + body.slice(span[1] + ref.length);
    delta = -ref.length;
    if (defs.has(number) && referenceCount(body, number) === 0) body = removeDefinition(body, number, eol);
    entry.after = entry.after.slice(ref.length);
    number = null;
  }
  entries[index] = { ...entry, color, number };
  return finish(body, reanchor(entries, spans, body, span[1], delta), eol);
}

export function remove(source: string, id: string): string {
  const { body: original, entries, eol } = read(source);
  const index = entries.findIndex((entry) => entry.id === id);
  if (index < 0) fail('annotation was not found.');
  const entry = entries[index];
  const span = resolve(original, entry);
  if (!span) fail('the annotated text moved or changed ambiguously; no changes were made.');
  const spans = new Map(entries.map((item) => [item.id, resolve(original, item)]));
  let body = original;
  let delta = 0;
  if (entry.number !== null) {
    const ref = `[^${entry.number}]`;
    if (body.slice(span[1], span[1] + ref.length) !== ref) {
      fail('the annotation citation moved or changed; no changes were made.');
    }
    body = body.slice(0, span[1]) + body.slice(span[1] + ref.length);
    delta = -ref.length;
    if (definitions(body, eol).has(entry.number) && referenceCount(body, entry.number) === 0) {
      body = removeDefinition(body, entry.number, eol);
    }
  }
  entries.splice(index, 1);
  return finish(body, reanchor(entries, spans, body, span[1], delta), eol);
}

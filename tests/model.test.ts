import assert from 'node:assert/strict';
import test from 'node:test';
import { LINE_TAKEN_MESSAGE, create, parse, remove, renumber, selectionBlocked, update } from '../src/model.js';

function select(source: string, quote: string, occurrence = 0): [number, number] {
  let at = -1;
  for (let i = 0; i <= occurrence; i++) at = source.indexOf(quote, at + 1);
  assert.notEqual(at, -1, `missing quote: ${quote}`);
  return [at, at + quote.length];
}

test('stores color-only annotations in an end comment and reports raw JS offsets', () => {
  const source = 'A 🧭 passage here.\n';
  const [from, to] = select(source, '🧭 passage');
  const saved = create(source, from, to, 'blue', '');
  const [annotation] = parse(saved);
  assert.equal(saved.slice(annotation.from, annotation.to), '🧭 passage');
  assert.equal(annotation.quote, '🧭 passage');
  assert.equal(annotation.number, null);
  assert.equal(annotation.text, '');
  assert.match(saved, /<!-- margin-annotator:v1/);
  assert.doesNotMatch(saved, /\[\^\d+\]/);
});

test('writes a native numbered footnote without changing existing citations or notes', () => {
  const source = 'Keep [^3] and mark this line.\n\n[^3]: Existing note\n';
  const [from, to] = select(source, 'this line');
  const saved = create(source, from, to, 'pink', 'My note\nsecond line');
  const [annotation] = parse(saved);
  assert.equal(annotation.number, 1);
  assert.equal(annotation.text, 'My note\nsecond line');
  assert.ok(saved.includes('this line[^1].'));
  assert.ok(saved.includes('[^3]: Existing note'));
  assert.ok(saved.includes('[^1]: My note\n  second line'));
});

test('permits adjacent native references and removes only its own citation', () => {
  const source = 'Claim.[^2]\n\n[^2]: Source note\n';
  const [from, to] = select(source, 'Claim.');
  const saved = create(source, from, to, 'neutral', 'Margin note');
  const [annotation] = parse(saved);
  assert.equal(saved.slice(to, to + 8), '[^1][^2]');
  const cleaned = remove(saved, annotation.id);
  assert.ok(cleaned.startsWith(source));
  assert.ok(cleaned.includes('[^2]: Source note'));
});

test('updates color and note, and removes an annotation definition cleanly', () => {
  const source = 'A selected sentence.\n';
  const [from, to] = select(source, 'selected sentence');
  const saved = create(source, from, to, 'neutral', 'First');
  const [annotation] = parse(saved);
  const revised = update(saved, annotation.id, 'green', 'Revised note');
  assert.equal(parse(revised)[0].color, 'green');
  assert.equal(parse(revised)[0].text, 'Revised note');
  const withoutText = update(revised, annotation.id, 'pink', '');
  assert.equal(parse(withoutText)[0].number, null);
  assert.equal(parse(withoutText)[0].text, '');
  assert.ok(!withoutText.includes('[^1]:'));
  assert.ok(withoutText.includes('A selected sentence.'));
});

test('promotes a color-only annotation to a written note', () => {
  const source = 'Add a thought here.\n';
  const [from, to] = select(source, 'thought');
  const saved = create(source, from, to, 'blue', '');
  const [annotation] = parse(saved);
  const written = update(saved, annotation.id, 'blue', 'Later thought');
  assert.equal(parse(written)[0].text, 'Later thought');
  assert.ok(written.includes('thought[^1]'));
});

test('keeps annotations on separate lines anchored after inline insertions', () => {
  const source = 'Alpha is first.\nAnd beta appears on the next line.\n';
  const [betaFrom, betaTo] = select(source, 'beta');
  const withBeta = create(source, betaFrom, betaTo, 'green', 'Beta note');
  const [alphaFrom, alphaTo] = select(withBeta, 'Alpha');
  const withBoth = create(withBeta, alphaFrom, alphaTo, 'pink', '');
  const entries = parse(withBoth);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries.map((entry) => withBoth.slice(entry.from, entry.to)).sort(), ['Alpha', 'beta']);
  assert.equal(entries.find((entry) => entry.quote === 'beta')?.text, 'Beta note');
  const withoutBeta = remove(withBoth, entries.find((entry) => entry.quote === 'beta')!.id);
  const alpha = parse(withoutBeta).find((entry) => entry.quote === 'Alpha');
  assert.ok(alpha);
  assert.equal(withoutBeta.slice(alpha.from, alpha.to), 'Alpha');
});

test('keeps CRLF and unrelated markdown intact', () => {
  const source = '# Title\r\n\r\n- item with **selection**\r\n\r\n[^8]: User note\r\n';
  const [from, to] = select(source, 'selection');
  const saved = create(source, from, to, 'green', 'Keep this');
  assert.ok(saved.includes('\r\n'));
  assert.ok(!/(?<!\r)\n/.test(saved));
  assert.ok(saved.includes('# Title\r\n\r\n- item with **selection[^1]**'));
  assert.ok(saved.includes('[^8]: User note\r\n'));
});

test('resolves a moved unique quote and refuses an ambiguous repeated quote', () => {
  const source = 'Before the one phrase after.\n';
  const [from, to] = select(source, 'one phrase');
  const saved = create(source, from, to, 'neutral', 'Note');
  const moved = saved.replace('Before the one phrase after.', 'A changed lead: one phrase after.');
  const [found] = parse(moved);
  assert.equal(moved.slice(found.from, found.to), 'one phrase');
  const repeated = moved.replace(' after.', ', then one phrase after.');
  const [anchored] = parse(repeated);
  assert.equal(repeated.slice(anchored.from, anchored.to), 'one phrase');
  assert.equal(repeated.slice(anchored.to, anchored.to + 4), '[^1]');
  assert.ok(remove(repeated, anchored.id).includes('then one phrase after.'));
});

test('rejects overlapping annotations and invalid ranges without changing source', () => {
  const source = 'Mark this passage.';
  const [from, to] = select(source, 'this passage');
  const saved = create(source, from, to, 'neutral', '');
  assert.throws(() => create(saved, from + 2, to, 'blue', ''), /overlaps/);
  assert.throws(() => create(source, -1, 4, 'blue', ''), /range is invalid/);
});

test('does not remove a note definition that still has another citation', () => {
  const source = 'First claim. Second claim.\n';
  const [from, to] = select(source, 'First claim.');
  const saved = create(source, from, to, 'pink', 'Shared note');
  const [annotation] = parse(saved);
  const withOtherReference = saved.replace('Second claim.', 'Second claim.[^1]');
  const cleaned = remove(withOtherReference, annotation.id);
  assert.ok(cleaned.includes('[^1]: Shared note'));
  assert.ok(cleaned.includes('Second claim.[^1]'));
});

test('keeps footnote ownership when surrounding text changes and refuses a repurposed citation', () => {
  const source = 'A sample of writing.\n';
  const [from, to] = select(source, 'sample');
  const saved = create(source, from, to, 'neutral', 'Original note');
  const [annotation] = parse(saved);
  const movedContext = saved.replace('A sample', 'A longer sample');
  assert.equal(parse(movedContext)[0].text, 'Original note');
  const repurposed = saved.replace('sample[^1]', 'sample').replace('writing.', 'writing.[^1]');
  assert.throws(() => update(repurposed, annotation.id, 'green', 'Changed'), /moved or changed ambiguously/);
});

test('does not read or replace definitions inside fenced code', () => {
  const source = '```md\n[^1]: example\n```\n\nA real passage.\n';
  const [from, to] = select(source, 'passage');
  const saved = create(source, from, to, 'blue', 'Real note');
  const [annotation] = parse(saved);
  assert.equal(annotation.number, 1);
  assert.ok(saved.includes('```md\n[^1]: example\n```'));
  assert.ok(saved.includes('[^1]: Real note'));
  assert.throws(() => create(source, source.indexOf('[^1]'), source.indexOf('[^1]') + 4, 'blue', ''), /YAML or fenced code/);
});

test('rejects selections in YAML frontmatter', () => {
  const source = '---\ntitle: Test\n---\n\nA passage.\n';
  const from = source.indexOf('Test');
  assert.throws(() => create(source, from, from + 4, 'pink', 'Note'), /YAML or fenced code/);
});

test('escapes HTML comment delimiters in serialized annotation data', () => {
  const source = 'Arrow --> with a tail.\n';
  const [from, to] = select(source, '-->');
  const saved = create(source, from, to, 'neutral', '');
  const metadata = saved.slice(saved.indexOf('<!-- margin-annotator:v1'));
  assert.ok(metadata.includes('--\\u003e'));
  assert.equal(metadata.split('-->').length, 2, 'only the metadata closing marker may contain a literal terminator');
});

test('keeps trailing prose and blank lines after metadata, then writes metadata last', () => {
  const source = 'A passage.\n';
  const [from, to] = select(source, 'passage');
  const saved = create(source, from, to, 'green', 'Note');
  const [annotation] = parse(saved);
  const appended = `${saved}\n\nUser prose after metadata\n`;
  const edited = update(appended, annotation.id, 'pink', 'Changed');
  assert.ok(edited.includes('User prose after metadata'));
  assert.ok(edited.indexOf('User prose after metadata') < edited.indexOf('<!-- margin-annotator:v1'));
  assert.equal(parse(`${saved}\n\n`)[0].text, 'Note');
});

test('does not add blank lines during repeated note edits', () => {
  const source = 'A sample of writing.\n';
  const [from, to] = select(source, 'sample');
  let saved = create(source, from, to, 'neutral', 'A definition');
  const initialLineCount = saved.split('\n').length;
  const [annotation] = parse(saved);
  for (let i = 0; i < 10; i++) saved = update(saved, annotation.id, 'neutral', 'A definition');
  assert.equal(saved.split('\n').length, initialLineCount);
});

test('refuses a selection entering a fenced code block from prose', () => {
  const source = 'Before\n```\nCode\n```\n';
  assert.throws(() => create(source, 0, source.indexOf('Code') + 4, 'blue', 'Note'), /fenced code/);
});

test('anchors new annotations in text appended after an existing metadata block', () => {
  const saved = create('One line.\n', 0, 3, 'blue', '') + '\nA new passage.\n';
  const from = saved.indexOf('new passage');
  const next = create(saved, from, from + 11, 'green', 'Later');
  assert.ok(next.includes('A new passage[^1].'));
  for (const item of parse(next)) assert.equal(next.slice(item.from, item.to), item.quote);
  assert.throws(() => create(saved, 2, from, 'blue', 'No'), /metadata/);
});

test('rejects a second annotation on a line that already has one, even without overlap', () => {
  const source = 'Alpha and beta appear on one line.\nSecond line here.\n';
  const [betaFrom, betaTo] = select(source, 'beta');
  const saved = create(source, betaFrom, betaTo, 'green', 'Beta note');
  const [alphaFrom, alphaTo] = select(saved, 'Alpha');
  assert.throws(() => create(saved, alphaFrom, alphaTo, 'pink', ''), /already has an annotation/);
  assert.equal(selectionBlocked(saved, alphaFrom, alphaTo), true);
  assert.equal(LINE_TAKEN_MESSAGE, 'This line already has an annotation. Edit it in the sidebar instead.');
  const [lineFrom, lineTo] = select(saved, 'Second line');
  assert.equal(selectionBlocked(saved, lineFrom, lineTo), false);
  assert.equal(parse(create(saved, lineFrom, lineTo, 'pink', '')).length, 2);
});

test('rejects a multi-line selection that covers a line with an annotation', () => {
  const source = 'One\nTwo words\nThree\n';
  const [from, to] = select(source, 'words');
  const saved = create(source, from, to, 'blue', '');
  const reach = saved.indexOf('Two') + 1; // ends inside line 2, before the annotated word
  assert.throws(() => create(saved, 0, reach, 'pink', ''), /already has an annotation/);
  assert.equal(selectionBlocked(saved, 0, reach), true);
  assert.equal(selectionBlocked(saved, 0, 3), false);
});

test('keeps files that already have two annotations on one line working', () => {
  const body = 'one two\n';
  const entry = (id: string, quote: string, from: number, number: number | null) => ({
    id, color: 'blue', quote, from, to: from + quote.length, number,
    before: body.slice(Math.max(0, from - 32), from), after: body.slice(from + quote.length, from + quote.length + 32),
  });
  const source = `${body}<!-- obsidian-margin-notes:v1\n${JSON.stringify([entry('a', 'one', 0, null), entry('b', 'two', 4, null)])}\n-->\n`;
  const [one, two] = parse(source);
  assert.equal(source.slice(one.from, one.to), 'one');
  assert.equal(source.slice(two.from, two.to), 'two');
  const migrated = update(source, 'a', 'green', 'Now written');
  assert.equal(parse(migrated).length, 2);
  assert.ok(migrated.includes('<!-- margin-annotator:v1'));
  assert.ok(!migrated.includes('<!-- obsidian-margin-notes:v1'));
  assert.equal(parse(remove(source, 'a')).length, 1);
  assert.equal(selectionBlocked(source, 0, 3), true);
});

const managed = (source: string, quote: string, text: string, color: 'green' | 'blue' = 'green') => {
  const at = source.indexOf(quote);
  return create(source, at, at + quote.length, color, text);
};
const labels = (source: string) => [...source.slice(0, source.indexOf('<!-- margin-annotator')).matchAll(/\[\^([^\]]+)\](?!:)/g)].map((m) => m[1]);
function assertAnchored(source: string) {
  for (const item of parse(source)) {
    assert.ok(item.from >= 0, `lost ${item.quote}`);
    assert.equal(source.slice(item.from, item.to), item.quote);
    if (item.number !== null) assert.equal(source.slice(item.to, item.to + `[^${item.number}]`.length), `[^${item.number}]`);
  }
}

test('renumbers after removing the middle of three, in one write', () => {
  let saved = 'First one.\nSecond one.\nThird one.\n';
  for (const [quote, text] of [['First', 'a'], ['Second', 'b'], ['Third', 'c']]) saved = managed(saved, quote, text);
  assert.deepEqual(labels(saved), ['1', '2', '3']);
  const middle = parse(saved).find((a) => a.quote === 'Second')!;
  const removed = remove(saved, middle.id);
  assert.deepEqual(labels(removed), ['1', '2']);
  assert.ok(removed.includes('Third[^2] one.'));
  assert.ok(removed.includes('[^2]: c'));
  assert.ok(!removed.includes('[^3]'));
  assertAnchored(removed);
  assert.deepEqual(parse(removed).map((a) => [a.number, a.text]), [[1, 'a'], [2, 'c']]);
});

test('renumbers when a written note turns back into color-only', () => {
  let saved = 'First one.\nSecond one.\nThird one.\n';
  for (const [quote, text] of [['First', 'a'], ['Second', 'b'], ['Third', 'c']]) saved = managed(saved, quote, text);
  const first = parse(saved).find((a) => a.quote === 'First')!;
  const edited = update(saved, first.id, 'green', '');
  assert.deepEqual(labels(edited), ['1', '2']);
  assert.deepEqual(parse(edited).map((a) => [a.quote, a.number]), [['First', null], ['Second', 1], ['Third', 2]]);
  assertAnchored(edited);
});

test('skips numbers used by native footnotes and never edits them', () => {
  const start = 'Native[^1] claim.\nOne two.\nThree four.\nFive six.\nNamed[^note] ref.\n\n[^1]: Native note\n[^note]: Named note\n';
  let saved = start;
  for (const [quote, text] of [['One', 'a'], ['Three', 'b'], ['Five', 'c']]) saved = managed(saved, quote, text);
  assert.deepEqual(labels(saved), ['1', '2', '3', '4', 'note']);
  const drop = parse(saved).find((a) => a.quote === 'Three')!;
  const removed = remove(saved, drop.id);
  assert.deepEqual(labels(removed), ['1', '2', '3', 'note']);
  assert.ok(removed.includes('Native[^1] claim.'));
  assert.ok(removed.includes('Named[^note] ref.'));
  assert.ok(removed.includes('[^1]: Native note'));
  assert.ok(removed.includes('[^note]: Named note'));
  assert.ok(removed.includes('Five[^3] six.'));
  assert.ok(removed.includes('[^3]: c'));
  assertAnchored(removed);
});

test('moves a managed label from 2 digits to 1 and 1 digit to 2 with offsets kept right', () => {
  const natives = Array.from({ length: 8 }, (_, i) => `n[^${i + 1}]`).join(' ');
  const defs = Array.from({ length: 8 }, (_, i) => `[^${i + 1}]: native ${i + 1}`).join('\n');
  const source = `${natives}\nAlpha text.\nBeta text.\nGamma text.\n\n${defs}\n`;
  let saved = source;
  for (const [quote, text] of [['Alpha', 'a'], ['Beta', 'b']]) saved = managed(saved, quote, text);
  assert.deepEqual(parse(saved).map((a) => a.number), [9, 10]);
  const gamma = managed(saved, 'Gamma', 'g');
  assert.deepEqual(parse(gamma).map((a) => a.number), [9, 10, 11]);
  const removed = remove(gamma, parse(gamma)[0].id);
  assert.deepEqual(parse(removed).map((a) => a.number), [9, 10]);
  assert.ok(removed.includes('Beta[^9] text.') && removed.includes('Gamma[^10] text.'));
  assert.ok(removed.includes('[^9]: b') && removed.includes('[^10]: g'));
  assertAnchored(removed);
  // Force a 1 -> 2 digit move: a managed [^9] that sits after a managed [^20] must become [^10].
  let tail = `${natives}\nAlpha text.\nBeta text.\n\n${defs}\n`;
  tail = managed(tail, 'Alpha', 'a');
  tail = managed(tail, 'Beta', 'b');
  const swapped = tail.replace(/Alpha\[\^9\]/, 'Alpha[^20]').replace('[^9]: a', '[^20]: a').replace(/Beta\[\^10\]/, 'Beta[^9]').replace('[^10]: b', '[^9]: b');
  const fixed = renumber(swapped.replace(/"number":9/, '"number":20').replace(/"number":10/, '"number":9').replace('"after":"[^9]', '"after":"[^20]').replace('"after":"[^10]', '"after":"[^9]'));
  assert.deepEqual(parse(fixed).map((a) => a.number), [9, 10]);
  assert.ok(fixed.includes('Alpha[^9] text.') && fixed.includes('Beta[^10] text.'));
  assert.ok(fixed.includes('[^9]: a') && fixed.includes('[^10]: b'));
  assertAnchored(fixed);
});

test('leaves footnote-like text in code blocks and inline code untouched', () => {
  const source = 'Keep `[^2]` inline.\nFirst here.\nSecond here.\n\n```md\nSee [^2] and [^3]\n[^2]: code def\n[^3]: code def\n```\n';
  let saved = managed(source, 'First', 'a');
  saved = managed(saved, 'Second', 'b');
  assert.deepEqual(parse(saved).map((a) => a.number), [1, 2]);
  const removed = remove(saved, parse(saved)[0].id);
  assert.deepEqual(parse(removed).map((a) => a.number), [1]);
  assert.ok(removed.includes('Keep `[^2]` inline.'));
  assert.ok(removed.includes('```md\nSee [^2] and [^3]\n[^2]: code def\n[^3]: code def\n```'));
  assert.ok(removed.includes('Second[^1] here.'));
  assertAnchored(removed);
});

test('renumber is idempotent on sequential labels', () => {
  let saved = 'First one.\nSecond one.\nThird one.\n';
  for (const [quote, text] of [['First', 'a'], ['Second', 'b'], ['Third', 'c']]) saved = managed(saved, quote, text);
  assert.equal(renumber(saved), saved);
  assert.equal(renumber(renumber(saved)), saved);
  assert.equal(renumber('No metadata here.\n'), 'No metadata here.\n');
});

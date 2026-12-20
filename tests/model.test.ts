import assert from 'node:assert/strict';
import test from 'node:test';
import { create, parse, remove, update } from '../src/model.js';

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
  assert.match(saved, /<!-- obsidian-margin-notes:v1/);
  assert.doesNotMatch(saved, /\[\^\d+\]/);
});

test('writes a native numbered footnote without changing existing citations or notes', () => {
  const source = 'Keep [^3] and mark this line.\n\n[^3]: Existing note\n';
  const [from, to] = select(source, 'this line');
  const saved = create(source, from, to, 'pink', 'My note\nsecond line');
  const [annotation] = parse(saved);
  assert.equal(annotation.number, 4);
  assert.equal(annotation.text, 'My note\nsecond line');
  assert.ok(saved.includes('this line[^4].'));
  assert.ok(saved.includes('[^3]: Existing note'));
  assert.ok(saved.includes('[^4]: My note\n  second line'));
});

test('permits adjacent native references and removes only its own citation', () => {
  const source = 'Claim.[^2]\n\n[^2]: Source note\n';
  const [from, to] = select(source, 'Claim.');
  const saved = create(source, from, to, 'neutral', 'Margin note');
  const [annotation] = parse(saved);
  assert.equal(saved.slice(to, to + 8), '[^3][^2]');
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

test('keeps multiple annotations on one line anchored after inline insertions', () => {
  const source = 'Alpha and beta appear on one line.\n';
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
  assert.ok(saved.includes('# Title\r\n\r\n- item with **selection[^9]**'));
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
  assert.equal(annotation.number, 2);
  assert.ok(saved.includes('```md\n[^1]: example\n```'));
  assert.ok(saved.includes('[^2]: Real note'));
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
  const metadata = saved.slice(saved.indexOf('<!-- obsidian-margin-notes:v1'));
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
  assert.ok(edited.indexOf('User prose after metadata') < edited.indexOf('<!-- obsidian-margin-notes:v1'));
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

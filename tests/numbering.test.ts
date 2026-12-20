import test from 'node:test';
import assert from 'node:assert/strict';
import { pickDisplayNumber } from '../src/numbering';

test('reading mode uses the rendered number', () => assert.equal(pickDisplayNumber('preview', 1, 2), 1));
test('reading mode falls back to the label when nothing is rendered', () => assert.equal(pickDisplayNumber('preview', null, 2), 2));
test('source and live preview use the label', () => {
  assert.equal(pickDisplayNumber('source', 1, 2), 2);
  assert.equal(pickDisplayNumber(undefined, 1, 3), 3);
});

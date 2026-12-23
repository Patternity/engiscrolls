import assert from 'node:assert/strict';
import test from 'node:test';
import { creditFrom } from '../src/credits';

test('a credit needs an author and an HTTPS link', () => {
  assert.deepEqual(creditFrom({ author: ' Designer ', url: 'https://www.figma.com/design/abc/EngiScrolls' }),
    { author: 'Designer', url: 'https://www.figma.com/design/abc/EngiScrolls' });
  assert.equal(creditFrom({ author: '', url: 'https://www.figma.com/design/abc' }), undefined);
  assert.equal(creditFrom({ author: '  ', url: 'https://www.figma.com/design/abc' }), undefined);
  assert.equal(creditFrom({ author: 'Designer', url: '' }), undefined);
  assert.equal(creditFrom({ author: 'Designer', url: 'http://www.figma.com/design/abc' }), undefined);
  assert.equal(creditFrom({ author: 'Designer', url: 'javascript:alert(1)' }), undefined);
});

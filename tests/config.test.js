import test from 'node:test';
import assert from 'node:assert/strict';

import { getConfig } from '../src/config.js';

test('TRUST_PROXY reads explicit false values as false', () => {
  for (const value of ['false', ' FALSE ', '0', false]) {
    assert.equal(getConfig({ TRUST_PROXY: value }).TRUST_PROXY, false);
  }
});

test('TRUST_PROXY reads explicit true values and preserves the default', () => {
  for (const value of ['true', '1', true]) {
    assert.equal(getConfig({ TRUST_PROXY: value }).TRUST_PROXY, true);
  }
  assert.equal(getConfig({}).TRUST_PROXY, true);
});

test('TRUST_PROXY rejects an invalid value', () => {
  assert.throws(() => getConfig({ TRUST_PROXY: 'invalid' }), /TRUST_PROXY/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { meetsHardMode } from '../src/game.js';

test('hard mode: any guess is fine first', () => {
  assert.equal(meetsHardMode('afoot', [], 'about'), true);
});

test('hard mode: green letters stay put, gray letters are not required', () => {
  assert.equal(meetsHardMode('afoot', ['alert'], 'about'), true);
  assert.equal(meetsHardMode('boast', ['alert'], 'about'), false); // A moved
});

test('hard mode: yellow letters must be reused', () => {
  assert.equal(meetsHardMode('crane', ['nasty'], 'crane'), true);
  assert.equal(meetsHardMode('crate', ['nasty'], 'crane'), false); // no N
});

test('hard mode: repeated hints require repeated letters', () => {
  assert.equal(meetsHardMode('sheep', ['theme'], 'creep'), true);
  assert.equal(meetsHardMode('bread', ['theme'], 'creep'), false); // only one E
});

test('hard mode: hints from every earlier guess apply', () => {
  assert.equal(meetsHardMode('about', ['alert', 'bumps'], 'about'), true);
  assert.equal(meetsHardMode('afoot', ['alert', 'bumps'], 'about'), false); // no B or U
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/tools/calculator.js';

test('basic arithmetic and precedence', () => {
  assert.equal(evaluate('1 + 2 * 3'), 7);
  assert.equal(evaluate('(1 + 2) * 3'), 9);
  assert.equal(evaluate('10 / 4'), 2.5);
  assert.equal(evaluate('10 % 4'), 2);
});

test('unary minus and powers', () => {
  assert.equal(evaluate('-2 ^ 2'), -4); // power binds tighter than unary minus
  assert.equal(evaluate('2 ^ -1'), 0.5);
  assert.equal(evaluate('2 ^ 3 ^ 2'), 512); // right-associative
  assert.equal(evaluate('2 ** 10'), 1024);
});

test('functions and constants', () => {
  assert.equal(evaluate('sqrt(16) + abs(-3)'), 7);
  assert.equal(evaluate('round(3.14159, 2)'), 3.14);
  assert.equal(evaluate('max(1, 5, 3)'), 5);
  assert.equal(evaluate('floor(pi)'), 3);
});

test('floating point noise is trimmed', () => {
  assert.equal(evaluate('0.1 + 0.2'), 0.3);
});

test('scientific notation and typographic operators', () => {
  assert.equal(evaluate('1.5e3 + 1'), 1501);
  assert.equal(evaluate('6 × 7 ÷ 2'), 21);
});

test('rejects invalid or dangerous input', () => {
  assert.throws(() => evaluate(''), /non-empty/);
  assert.throws(() => evaluate('1 +'), /end of expression/);
  assert.throws(() => evaluate('1 / 0'), /Division by zero/);
  assert.throws(() => evaluate('sqrt(-1)'), /not a finite number/);
  assert.throws(() => evaluate('process.exit()'), /Unexpected character "\."|Unknown/);
  assert.throws(() => evaluate('constructor(1)'), /Unknown function/);
  assert.throws(() => evaluate('sqrt(1, 2)'), /argument/);
  assert.throws(() => evaluate('(1 + 2'), /Expected "\)"/);
  assert.throws(() => evaluate('1'.repeat(500)), /too long/);
});

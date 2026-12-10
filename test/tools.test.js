import test from 'node:test';
import assert from 'node:assert/strict';
import { createToolRegistry } from '../src/tools/index.js';
import { getDateTimeInfo } from '../src/tools/datetime.js';
import { lookupFact } from '../src/tools/lookup.js';

const echoTool = {
  name: 'echo',
  description: 'Echo text back.',
  parameters: {
    type: 'object',
    properties: { text: { type: 'string' }, times: { type: 'integer' }, mode: { type: 'string', enum: ['a', 'b'] } },
    required: ['text'],
  },
  handler: async ({ text }) => text,
};

test('registry exposes OpenAI-style schemas', () => {
  const registry = createToolRegistry([echoTool]);
  assert.equal(registry.schemas.length, 1);
  assert.equal(registry.schemas[0].type, 'function');
  assert.equal(registry.schemas[0].function.name, 'echo');
});

test('registry rejects malformed or duplicate tools at startup', () => {
  assert.throws(() => createToolRegistry([{ name: 'bad name', description: 'x', parameters: { type: 'object' }, handler() {} }]), /Invalid tool name/);
  assert.throws(() => createToolRegistry([{ name: 'x', description: '', parameters: { type: 'object' }, handler() {} }]), /description/);
  assert.throws(() => createToolRegistry([echoTool, echoTool]), /Duplicate/);
});

test('execute returns ok results', async () => {
  const registry = createToolRegistry([echoTool]);
  const result = await registry.execute('echo', { text: 'hi' });
  assert.deepEqual({ ok: result.ok, content: result.content }, { ok: true, content: 'hi' });
});

test('execute never throws: unknown tool, bad args, handler crash', async () => {
  const crashing = { ...echoTool, name: 'crash', handler: async () => { throw new Error('boom'); } };
  const registry = createToolRegistry([echoTool, crashing]);

  const unknown = await registry.execute('nope', {});
  assert.equal(unknown.ok, false);
  assert.match(unknown.content, /unknown tool "nope"/);

  const missing = await registry.execute('echo', {});
  assert.match(missing.content, /Missing required argument "text"/);

  const wrongType = await registry.execute('echo', { text: 'x', times: 1.5 });
  assert.match(wrongType.content, /must be of type integer/);

  const badEnum = await registry.execute('echo', { text: 'x', mode: 'c' });
  assert.match(badEnum.content, /one of: a, b/);

  const crashed = await registry.execute('crash', { text: 'x' });
  assert.equal(crashed.ok, false);
  assert.match(crashed.content, /boom/);
});

test('execute enforces timeouts and truncates long output', async () => {
  const slow = { ...echoTool, name: 'slow', handler: () => new Promise((resolve) => setTimeout(resolve, 200)) };
  const long = { ...echoTool, name: 'long', handler: async () => 'x'.repeat(500) };
  const registry = createToolRegistry([slow, long], { timeoutMs: 20, maxOutputChars: 50 });

  const timedOut = await registry.execute('slow', { text: 'x' });
  assert.equal(timedOut.ok, false);
  assert.match(timedOut.content, /timed out/);

  const truncated = await registry.execute('long', { text: 'x' });
  assert.match(truncated.content, /\[truncated\]$/);
});

test('default calculator tool works through the registry', async () => {
  const registry = createToolRegistry();
  const result = await registry.execute('calculator', { expression: '2 + 2' });
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(result.content), { expression: '2 + 2', result: 4 });
});

test('datetime: timezone conversion and days-until', () => {
  const now = new Date('2026-12-31T20:00:00Z'); // already Jan 1 in Tokyo (UTC+9)
  const tokyo = getDateTimeInfo({ timezone: 'Asia/Tokyo', targetDate: '2027-01-10' }, now);
  assert.equal(tokyo.date, '2027-01-01');
  assert.equal(tokyo.time, '05:00:00');
  assert.equal(tokyo.weekday, 'Friday');
  assert.equal(tokyo.daysUntilTarget, 9);

  const utc = getDateTimeInfo({ timezone: 'UTC' }, now);
  assert.equal(utc.date, '2026-12-31');
});

test('datetime: validates input', () => {
  assert.throws(() => getDateTimeInfo({ timezone: 'Mars/Base' }), /Unknown timezone/);
  assert.throws(() => getDateTimeInfo({ timezone: 'UTC', targetDate: '01/02/2027' }), /YYYY-MM-DD/);
  assert.throws(() => getDateTimeInfo({ timezone: 'UTC', targetDate: '2026-02-30' }), /not a real calendar date/);
});

test('lookup: finds cities, handles aliases/accents, reports misses helpfully', () => {
  assert.equal(lookupFact('Tokyo').population, 13_960_000);
  assert.equal(lookupFact('nyc').name, 'New York City');
  assert.equal(lookupFact('Sao Paulo').name, 'São Paulo');

  const miss = lookupFact('Atlantis');
  assert.equal(miss.found, false);
  assert.ok(miss.availableTopics.includes('Tokyo'));
});

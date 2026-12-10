import test from 'node:test';
import assert from 'node:assert/strict';
import { ConversationMemory, estimateTokens } from '../src/memory.js';

/** Add one full tool-using turn: user -> assistant(tool call) -> tool -> assistant. */
function addToolTurn(memory, id, text) {
  memory.add({ role: 'user', content: text });
  memory.add({
    role: 'assistant',
    content: null,
    tool_calls: [{ id, type: 'function', function: { name: 'calculator', arguments: '{"expression":"1+1"}' } }],
  });
  memory.add({ role: 'tool', tool_call_id: id, content: '{"result":2}' });
  memory.add({ role: 'assistant', content: `Answer to: ${text}` });
}

test('context starts with the system prompt', async () => {
  const memory = new ConversationMemory({ systemPrompt: 'be brief' });
  memory.add({ role: 'user', content: 'hi' });
  const context = await memory.getContext();
  assert.deepEqual(context[0], { role: 'system', content: 'be brief' });
  assert.equal(context.length, 2);
});

test('nothing is dropped while under budget', async () => {
  const memory = new ConversationMemory({ maxContextTokens: 10_000 });
  addToolTurn(memory, 'c1', 'first');
  addToolTurn(memory, 'c2', 'second');
  await memory.getContext();
  assert.equal(memory.messages.length, 8);
});

test('trims whole turns from the oldest end and never orphans a tool message', async () => {
  const memory = new ConversationMemory({ maxContextTokens: 120 });
  addToolTurn(memory, 'c1', 'old question '.repeat(20));
  addToolTurn(memory, 'c2', 'newer question');

  const context = await memory.getContext();
  const [, firstStored] = context; // after the system prompt
  assert.equal(firstStored.role, 'user');
  assert.ok(!context.some((m) => m.tool_call_id === 'c1'), 'old tool result should be gone');
  assert.ok(context.some((m) => m.tool_call_id === 'c2'), 'newest turn must survive');
});

test('the newest turn is kept even if it exceeds the budget', async () => {
  const memory = new ConversationMemory({ maxContextTokens: 5 });
  addToolTurn(memory, 'c1', 'only turn');
  await memory.getContext();
  assert.equal(memory.messages.length, 4);
});

test('summarizer receives dropped messages and its summary is kept in context', async () => {
  const seen = [];
  const memory = new ConversationMemory({
    maxContextTokens: 120,
    summarizer: async (previous, dropped) => {
      seen.push(...dropped);
      return `SUMMARY(${dropped.length})`;
    },
  });
  addToolTurn(memory, 'c1', 'old question '.repeat(20));
  addToolTurn(memory, 'c2', 'newer question');

  const context = await memory.getContext();
  assert.equal(seen.length, 4);
  assert.equal(context[1].role, 'system');
  assert.match(context[1].content, /SUMMARY\(4\)/);
  assert.equal(memory.summary, 'SUMMARY(4)');
});

test('a failing summarizer does not break trimming', async () => {
  const memory = new ConversationMemory({
    maxContextTokens: 120,
    summarizer: async () => {
      throw new Error('summarizer down');
    },
  });
  addToolTurn(memory, 'c1', 'old question '.repeat(20));
  addToolTurn(memory, 'c2', 'newer question');
  const context = await memory.getContext();
  assert.ok(estimateTokens(context) < 200);
  assert.equal(memory.summary, '');
});

test('clear() forgets everything and add() validates messages', () => {
  const memory = new ConversationMemory();
  memory.add({ role: 'user', content: 'x' });
  memory.clear();
  assert.equal(memory.messages.length, 0);
  assert.throws(() => memory.add({ content: 'no role' }), /role/);
});

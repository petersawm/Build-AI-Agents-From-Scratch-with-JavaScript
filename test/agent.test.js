import test from 'node:test';
import assert from 'node:assert/strict';
import { Agent } from '../src/agent.js';
import { silentLogger } from '../src/logger.js';
import { createScriptedClient, textMessage, toolCallMessage } from '../src/testing/scriptedClient.js';

function makeAgent(script, options = {}) {
  const client = createScriptedClient(script);
  const agent = new Agent({ client, model: 'test-model', logger: silentLogger, ...options });
  return { agent, client };
}

test('answers directly when no tool is needed', async () => {
  const { agent, client } = makeAgent([textMessage('Hello!')]);
  const result = await agent.run('Say hello');

  assert.equal(result.answer, 'Hello!');
  assert.equal(result.stopReason, 'final_answer');
  assert.equal(result.steps, 1);
  assert.equal(result.toolCalls.length, 0);
  assert.equal(client.calls[0].tools.length, 3, 'tool schemas are sent with every request');
});

test('runs the loop: tool call -> tool result -> final answer', async () => {
  const { agent, client } = makeAgent([
    toolCallMessage([{ name: 'calculator', arguments: { expression: '6 * 7' } }]),
    textMessage('The answer is 42.'),
  ]);
  const result = await agent.run('What is 6 * 7?');

  assert.equal(result.answer, 'The answer is 42.');
  assert.equal(result.steps, 2);
  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].ok, true);

  // The second request must contain the assistant's tool call AND the matching tool result.
  const secondRequest = client.calls[1].messages;
  const assistant = secondRequest.at(-2);
  const tool = secondRequest.at(-1);
  assert.equal(assistant.role, 'assistant');
  assert.equal(tool.role, 'tool');
  assert.equal(tool.tool_call_id, assistant.tool_calls[0].id);
  assert.match(tool.content, /42/);

  assert.equal(result.usage.totalTokens, 30); // two model calls x 15
});

test('handles several tool calls in one step', async () => {
  const { agent } = makeAgent([
    toolCallMessage([
      { name: 'lookup_city_facts', arguments: { city: 'Tokyo' } },
      { name: 'lookup_city_facts', arguments: { city: 'London' } },
    ]),
    textMessage('done'),
  ]);
  const result = await agent.run('compare');
  assert.equal(result.toolCalls.length, 2);
  assert.equal(result.steps, 2);
});

test('invalid JSON arguments are reported back to the model, not thrown', async () => {
  const { agent, client } = makeAgent([
    toolCallMessage([{ name: 'calculator', arguments: '{not json' }]),
    toolCallMessage([{ name: 'calculator', arguments: { expression: '1 + 1' } }]),
    textMessage('2'),
  ]);
  const result = await agent.run('add');

  assert.equal(result.answer, '2');
  assert.equal(result.toolCalls[0].ok, false);
  assert.match(client.calls[1].messages.at(-1).content, /not valid JSON/);
  assert.equal(result.toolCalls[1].ok, true);
});

test('unknown tools and tool crashes become observations the model can read', async () => {
  const { agent, client } = makeAgent([
    toolCallMessage([{ name: 'teleport', arguments: {} }]),
    toolCallMessage([{ name: 'calculator', arguments: { expression: '1 / 0' } }]),
    textMessage('I could not do that.'),
  ]);
  const result = await agent.run('do impossible things');

  assert.match(client.calls[1].messages.at(-1).content, /unknown tool "teleport"/);
  assert.match(client.calls[2].messages.at(-1).content, /Division by zero/);
  assert.equal(result.answer, 'I could not do that.');
});

test('max-steps guard stops the loop and forces a final answer without tools', async () => {
  const loop = () => toolCallMessage([{ name: 'calculator', arguments: { expression: '1 + 1' } }]);
  const { agent, client } = makeAgent([loop(), loop(), textMessage('Best effort: 2')], { maxSteps: 2 });
  const result = await agent.run('never ends');

  assert.equal(result.stopReason, 'max_steps');
  assert.equal(result.answer, 'Best effort: 2');
  assert.equal(client.calls.length, 3);
  assert.equal(client.calls[2].tool_choice, 'none');
});

test('conversation memory carries over between run() calls, and reset() clears it', async () => {
  const { agent, client } = makeAgent([textMessage('Nice to meet you, Sam.'), textMessage('Your name is Sam.')]);
  await agent.run('My name is Sam.');
  await agent.run('What is my name?');

  const secondRequest = client.calls[1].messages.map((m) => m.content);
  assert.ok(secondRequest.includes('My name is Sam.'));

  agent.reset();
  assert.equal(agent.memory.messages.length, 0);
});

test('planning: plan is requested first and injected before the loop', async () => {
  const { agent, client } = makeAgent(
    [textMessage(JSON.stringify({ steps: ['Look up Tokyo', 'Look up London', 'Compare'] })), textMessage('Final.')],
    { usePlanning: true },
  );
  const result = await agent.run('compare Tokyo and London');

  assert.equal(result.answer, 'Final.');
  assert.equal(client.calls[0].response_format.type, 'json_object');
  const planMessage = client.calls[1].messages.find((m) => m.role === 'system' && m.content.startsWith('Plan for the current request'));
  assert.ok(planMessage, 'plan should be visible to the model');
  assert.match(planMessage.content, /1\. Look up Tokyo/);
});

test('planning failures are non-fatal', async () => {
  const { agent } = makeAgent([textMessage('this is not json'), textMessage('Answer without a plan.')], { usePlanning: true });
  const result = await agent.run('anything');
  assert.equal(result.answer, 'Answer without a plan.');
});

test('constructor and run() validate their inputs', async () => {
  assert.throws(() => new Agent({ model: 'x' }), /OpenAI-compatible client/);
  assert.throws(() => new Agent({ client: createScriptedClient([]) }), /model/);
  const { agent } = makeAgent([]);
  await assert.rejects(() => agent.run('   '), /non-empty string/);
});

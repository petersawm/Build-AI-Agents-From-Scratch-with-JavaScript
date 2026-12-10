/**
 * Offline demo: the full agent loop with NO API key and NO network.
 *
 * A scripted "fake model" plays the part of the LLM, so you can see exactly
 * how messages, tool calls and tool results flow through src/agent.js.
 * Run with:  npm run offline
 */

import { Agent } from '../src/agent.js';
import { createLogger } from '../src/logger.js';
import { createScriptedClient, textMessage, toolCallMessage } from '../src/testing/scriptedClient.js';

const script = [
  // Step 1: the model asks for two independent lookups at once.
  toolCallMessage(
    [
      { name: 'lookup_city_facts', arguments: { city: 'Tokyo' } },
      { name: 'lookup_city_facts', arguments: { city: 'London' } },
    ],
    'I need both populations first.',
  ),

  // Step 2: it now has the numbers and asks the calculator for the percentage.
  toolCallMessage(
    [{ name: 'calculator', arguments: { expression: 'round((13960000 - 8980000) / 8980000 * 100, 2)' } }],
    'Now compute how much larger Tokyo is.',
  ),

  // Step 3: the final answer. This one is a function so it can read the
  // calculator result that the agent sent back in the last tool message.
  (request) => {
    const lastTool = request.messages.findLast((m) => m.role === 'tool');
    const { result } = JSON.parse(lastTool.content);
    return textMessage(
      `Tokyo (13,960,000) has 4,980,000 more people than London (8,980,000), which makes it about ${result}% larger.`,
    );
  },
];

const agent = new Agent({
  client: createScriptedClient(script),
  model: 'scripted-model',
  logger: createLogger({ verbose: true }),
});

const question = 'How much bigger is Tokyo than London, by population?';
console.log(`Question: ${question}`);

const result = await agent.run(question);
console.log(`\nAnswer: ${result.answer}`);
console.log(`\nStop reason: ${result.stopReason} · steps: ${result.steps} · tool calls: ${result.toolCalls.length}`);

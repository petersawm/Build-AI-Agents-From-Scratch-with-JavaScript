/**
 * scriptedClient.js: a fake OpenAI client that replays a prepared script.
 *
 * It has the same shape as the real SDK (client.chat.completions.create), so
 * an Agent cannot tell the difference. We use it for two things:
 *   - unit tests: fast, free and deterministic
 *   - `npm run offline`: watch the loop work without an API key
 *
 * Each script entry is either an assistant message or a function
 * (requestParams) => assistantMessage, which lets a "fake model" react to what it was sent.
 */

let callCounter = 0;

/** A plain-text assistant reply (the agent treats it as the final answer). */
export function textMessage(content) {
  return { role: 'assistant', content };
}

/**
 * An assistant reply that requests tool calls.
 * @param {Array<{ name: string, arguments?: object|string }>} calls
 * @param {string|null} [content] Optional "thought" text shown next to the calls.
 */
export function toolCallMessage(calls, content = null) {
  return {
    role: 'assistant',
    content,
    tool_calls: calls.map((call) => ({
      id: `call_${(callCounter += 1)}`,
      type: 'function',
      function: {
        name: call.name,
        arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}),
      },
    })),
  };
}

/**
 * @param {Array<object|Function>} script
 * @returns a client whose `.calls` array records every request it received
 */
export function createScriptedClient(script) {
  const queue = [...script];
  const calls = [];

  return {
    calls,
    chat: {
      completions: {
        async create(params) {
          calls.push(structuredClone(params)); // snapshot: memory keeps mutating after this call
          if (queue.length === 0) {
            throw new Error('ScriptedClient: the script ran out of responses. The agent made more calls than expected.');
          }
          const next = queue.shift();
          const message = typeof next === 'function' ? next(params) : next;
          return {
            choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          };
        },
      },
    },
  };
}

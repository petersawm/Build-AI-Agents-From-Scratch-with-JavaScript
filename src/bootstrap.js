/**
 * bootstrap.js: wire config + OpenAI client + memory + tools into an Agent.
 *
 * The CLI and every example use this one function, so the "how do I
 * construct an agent?" answer lives in exactly one place.
 */

import { loadConfig, createOpenAIClient } from './config.js';
import { Agent, DEFAULT_SYSTEM_PROMPT } from './agent.js';
import { ConversationMemory, createLlmSummarizer } from './memory.js';
import { createToolRegistry } from './tools/index.js';
import { createLogger } from './logger.js';

/**
 * @param {object}  [overrides]
 * @param {boolean} [overrides.usePlanning=false] Plan before acting.
 * @param {boolean} [overrides.summarize=false]   Summarize trimmed history instead of just dropping it.
 * @param {boolean} [overrides.verbose]           Defaults to AGENT_VERBOSE (true).
 * @param {Array}   [overrides.tools]             Custom tool definitions (defaults to the built-ins).
 */
export function createDefaultAgent({ usePlanning = false, summarize = false, verbose, tools } = {}) {
  const config = loadConfig();
  const client = createOpenAIClient(config);

  const memory = new ConversationMemory({
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    maxContextTokens: config.maxContextTokens,
    summarizer: summarize ? createLlmSummarizer({ client, model: config.model }) : null,
  });

  return new Agent({
    client,
    model: config.model,
    tools: createToolRegistry(tools),
    memory,
    maxSteps: config.maxSteps,
    temperature: config.temperature,
    usePlanning,
    logger: createLogger({ verbose: verbose ?? config.verbose }),
  });
}

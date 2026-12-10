/**
 * config.js: read settings from environment variables (and an optional .env file).
 *
 * Everything configurable lives here so the rest of the code never touches
 * process.env directly. That keeps the core logic easy to test.
 */

import dotenv from 'dotenv';
import OpenAI from 'openai';

dotenv.config();

function toInt(value, fallback) {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Load and validate configuration.
 * @param {Record<string, string | undefined>} [env=process.env]
 */
export function loadConfig(env = process.env) {
  const apiKey = env.OPENAI_API_KEY?.trim();
  if (!apiKey || apiKey === 'sk-your-key-here') {
    throw new Error(
      'OPENAI_API_KEY is not set.\n' +
        'Copy .env.example to .env and add your key (or export OPENAI_API_KEY in your shell).\n' +
        'No key yet? Run `npm run offline` to see the agent loop with a scripted model.',
    );
  }

  const temperature = env.OPENAI_TEMPERATURE?.trim();

  return {
    apiKey,
    baseURL: env.OPENAI_BASE_URL?.trim() || undefined,
    model: env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
    maxSteps: toInt(env.AGENT_MAX_STEPS, 8),
    maxContextTokens: toInt(env.AGENT_MAX_CONTEXT_TOKENS, 8000),
    verbose: env.AGENT_VERBOSE?.trim().toLowerCase() !== 'false',
    // Some newer models reject custom temperatures, so we only send one if asked.
    temperature: temperature ? Number(temperature) : undefined,
  };
}

/** Create the official OpenAI SDK client from a config object. */
export function createOpenAIClient(config) {
  return new OpenAI({ apiKey: config.apiKey, baseURL: config.baseURL });
}

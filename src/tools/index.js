/**
 * tools/index.js: the tool registry.
 *
 * A "tool" is a plain object with four fields:
 *
 *   {
 *     name:        'calculator',                   // what the model calls
 *     description: 'Evaluate a math expression…',  // when/why to use it
 *     parameters:  { type: 'object', … },          // JSON Schema for the arguments
 *     handler:     async (args) => result,         // the code that actually runs
 *   }
 *
 * The registry validates those objects once, converts them to the format the
 * OpenAI API expects, and provides ONE safe entry point, execute(), that never
 * throws. Every failure (unknown tool, bad arguments, a crash, a timeout)
 * becomes an error string the model can read and react to.
 */

import { calculatorTool } from './calculator.js';
import { dateTimeTool } from './datetime.js';
import { lookupTool } from './lookup.js';

export { calculatorTool, dateTimeTool, lookupTool };

/** Every tool the agent gets by default. Add yours here. */
export const defaultTools = [calculatorTool, dateTimeTool, lookupTool];

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_OUTPUT_CHARS = 4_000;

/** Make sure a tool definition is well-formed so mistakes surface at startup, not mid-conversation. */
function assertValidTool(tool) {
  if (!tool || typeof tool !== 'object') throw new TypeError('A tool must be an object.');
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(tool.name ?? '')) {
    throw new TypeError(`Invalid tool name "${tool.name}". Use 1-64 letters, digits, "_" or "-".`);
  }
  if (typeof tool.description !== 'string' || !tool.description.trim()) {
    throw new TypeError(`Tool "${tool.name}" needs a description. The model relies on it to decide when to call the tool.`);
  }
  if (tool.parameters?.type !== 'object') {
    throw new TypeError(`Tool "${tool.name}" needs a JSON Schema "parameters" object with type "object".`);
  }
  if (typeof tool.handler !== 'function') {
    throw new TypeError(`Tool "${tool.name}" needs an async "handler" function.`);
  }
}

/**
 * Minimal argument check: required keys, primitive types and enums.
 * It is intentionally small. Swap in a full JSON Schema validator (e.g. ajv) if you need one.
 * @returns {string | null} an error message, or null when valid
 */
function validateArgs(schema, args) {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    return 'Arguments must be a JSON object.';
  }
  for (const key of schema.required ?? []) {
    if (!(key in args)) return `Missing required argument "${key}".`;
  }
  for (const [key, spec] of Object.entries(schema.properties ?? {})) {
    if (!(key in args)) continue;
    const value = args[key];
    const typeOk =
      spec.type === 'string' ? typeof value === 'string'
      : spec.type === 'number' ? typeof value === 'number' && Number.isFinite(value)
      : spec.type === 'integer' ? Number.isInteger(value)
      : spec.type === 'boolean' ? typeof value === 'boolean'
      : true;
    if (!typeOk) return `Argument "${key}" must be of type ${spec.type}.`;
    if (spec.enum && !spec.enum.includes(value)) {
      return `Argument "${key}" must be one of: ${spec.enum.join(', ')}.`;
    }
  }
  return null;
}

/** Reject if `promise` does not settle within `ms` milliseconds. */
async function withTimeout(promise, ms, name) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Tool "${name}" timed out after ${ms}ms.`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Tool results go back to the model as text. */
function serialize(result) {
  if (typeof result === 'string') return result;
  return JSON.stringify(result ?? null);
}

/**
 * @param {Array}  [tools=defaultTools]
 * @param {object} [options]
 * @param {number} [options.timeoutMs=10000]      Per-call time limit.
 * @param {number} [options.maxOutputChars=4000]  Longer outputs are truncated to protect the context window.
 */
export function createToolRegistry(tools = defaultTools, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputChars = options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS;

  const byName = new Map();
  for (const tool of tools) {
    assertValidTool(tool);
    if (byName.has(tool.name)) throw new Error(`Duplicate tool name "${tool.name}".`);
    byName.set(tool.name, tool);
  }

  return {
    /** Tool schemas in the shape the OpenAI `tools` parameter expects. */
    schemas: [...byName.values()].map((tool) => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    })),

    names: [...byName.keys()],

    has: (name) => byName.has(name),

    /** Short name + description pairs (used by the planner). */
    describe: () => [...byName.values()].map(({ name, description }) => ({ name, description })),

    /**
     * Run a tool by name. NEVER throws.
     * @returns {Promise<{ ok: boolean, content: string, durationMs: number }>}
     */
    async execute(name, args) {
      const started = Date.now();
      const finish = (ok, content) => ({
        ok,
        content: content.length > maxOutputChars ? `${content.slice(0, maxOutputChars)}… [truncated]` : content,
        durationMs: Date.now() - started,
      });

      const tool = byName.get(name);
      if (!tool) {
        return finish(false, `Error: unknown tool "${name}". Available tools: ${[...byName.keys()].join(', ')}.`);
      }

      const problem = validateArgs(tool.parameters, args);
      if (problem) return finish(false, `Error: invalid arguments for "${name}". ${problem}`);

      try {
        const result = await withTimeout((async () => tool.handler(args))(), timeoutMs, name);
        return finish(true, serialize(result));
      } catch (error) {
        return finish(false, `Error: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
  };
}

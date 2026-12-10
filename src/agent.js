/**
 * agent.js: the ReAct (Reason + Act) loop.
 *
 *   ┌──────────────────────────────────────────────────────────────┐
 *   │ user question ──► memory                                     │
 *   │                                                              │
 *   │  repeat (at most maxSteps times):                            │
 *   │    1. THINK  send history + tool schemas to the model        │
 *   │    2. DECIDE did the model request tool calls?               │
 *   │         no  ──► that reply is the final answer: stop         │
 *   │         yes ──► 3. ACT   run each tool (safely)              │
 *   │                 4. OBSERVE append the results to history     │
 *   │                 and go back to 1                             │
 *   │                                                              │
 *   │  step limit hit ──► ask for a best-effort answer, no tools   │
 *   └──────────────────────────────────────────────────────────────┘
 *
 * With native function calling, the "Reason" part happens inside the model;
 * we see it as optional text next to the tool calls (logged as "thought").
 * The loop itself is deliberately tiny: everything else (memory, tools,
 * planning) is a separate, replaceable module.
 */

import { ConversationMemory } from './memory.js';
import { createToolRegistry } from './tools/index.js';
import { createPlan, formatPlan } from './planner.js';
import { createLogger } from './logger.js';

export const DEFAULT_SYSTEM_PROMPT = `You are a helpful, careful assistant that can use tools.

How to work:
1. Think about what the user needs and which facts you are missing.
2. If a tool can supply a missing fact or do exact math, call it instead of guessing. Never do non-trivial arithmetic in your head: use the calculator.
3. You may call several tools in one step when the calls are independent. If a call depends on an earlier result, wait for that result first.
4. After each tool result, decide whether you have enough to answer. If a tool returns an error, read it, fix your arguments and retry, or explain the limitation.
5. When you have everything you need, reply with a concise final answer that states the key numbers. Do not call tools for the final answer.

Only use facts from tool results or well-established general knowledge, and say clearly when you are unsure or when a tool had no data.`;

/** Convert the SDK's message object into the minimal shape we store and send back. */
function toAssistantMessage(raw) {
  const toolCalls = (raw.tool_calls ?? [])
    .filter((call) => call.function)
    .map((call) => ({
      id: call.id,
      type: 'function',
      function: { name: call.function.name, arguments: call.function.arguments },
    }));

  const message = { role: 'assistant', content: raw.content ?? (toolCalls.length ? null : '') };
  if (toolCalls.length) message.tool_calls = toolCalls;
  return message;
}

function addUsage(total, usage) {
  if (!usage) return;
  total.promptTokens += usage.prompt_tokens ?? 0;
  total.completionTokens += usage.completion_tokens ?? 0;
  total.totalTokens += usage.total_tokens ?? 0;
}

export class Agent {
  /**
   * @param {object}   options
   * @param {object}   options.client                  OpenAI SDK client (or anything with chat.completions.create).
   * @param {string}   options.model                   Model name, e.g. "gpt-4o-mini".
   * @param {object|Array} [options.tools]             A tool registry, or an array of tool definitions.
   * @param {ConversationMemory} [options.memory]      Provide your own to customize trimming/summaries.
   * @param {string}   [options.systemPrompt]          Used only when `memory` is not supplied.
   * @param {number}   [options.maxSteps=8]            Guard against endless loops.
   * @param {number}   [options.temperature]           Omitted from requests when undefined.
   * @param {boolean}  [options.usePlanning=false]     Ask for a short plan before acting.
   * @param {object}   [options.logger]                See logger.js.
   */
  constructor({
    client,
    model,
    tools,
    memory,
    systemPrompt = DEFAULT_SYSTEM_PROMPT,
    maxSteps = 8,
    temperature,
    usePlanning = false,
    logger = createLogger(),
  } = {}) {
    if (typeof client?.chat?.completions?.create !== 'function') {
      throw new TypeError('Agent needs an OpenAI-compatible client (an object with chat.completions.create).');
    }
    if (!model) throw new TypeError('Agent needs a model name.');
    if (!Number.isInteger(maxSteps) || maxSteps < 1) throw new RangeError('maxSteps must be a positive integer.');

    this.client = client;
    this.model = model;
    this.tools = Array.isArray(tools) ? createToolRegistry(tools) : (tools ?? createToolRegistry());
    this.memory = memory ?? new ConversationMemory({ systemPrompt });
    this.maxSteps = maxSteps;
    this.temperature = temperature;
    this.usePlanning = usePlanning;
    this.logger = logger;
  }

  /** Start a fresh conversation. */
  reset() {
    this.memory.clear();
  }

  /**
   * Answer one user message, using tools as needed. History is kept between calls.
   *
   * @param {string} userInput
   * @returns {Promise<{
   *   answer: string,
   *   stopReason: 'final_answer' | 'max_steps',
   *   steps: number,
   *   toolCalls: Array<{ step: number, name: string, args: object|null, ok: boolean, output: string, durationMs: number }>,
   *   usage: { promptTokens: number, completionTokens: number, totalTokens: number },
   * }>}
   */
  async run(userInput) {
    const input = typeof userInput === 'string' ? userInput.trim() : '';
    if (!input) throw new TypeError('agent.run() needs a non-empty string.');

    this.memory.add({ role: 'user', content: input });
    if (this.usePlanning) await this.#makePlan(input);

    const toolCalls = [];
    const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

    for (let step = 1; step <= this.maxSteps; step += 1) {
      this.logger.step(step, this.maxSteps);

      // 1. THINK: ask the model what to do next.
      const { message, usage: stepUsage } = await this.#think();
      addUsage(usage, stepUsage);
      this.memory.add(message);

      // 2. DECIDE: no tool calls means the model is done.
      if (!message.tool_calls) {
        return { answer: message.content.trim(), stopReason: 'final_answer', steps: step, toolCalls, usage };
      }

      // 3 + 4. ACT and OBSERVE: run the tools, store results, loop again.
      this.logger.thought(message.content);
      toolCalls.push(...(await this.#act(message.tool_calls, step)));
    }

    // Guard: the model kept asking for tools. Ask for the best answer it can give now.
    this.logger.warn(`Reached the step limit (${this.maxSteps}). Asking for a best-effort answer.`);
    this.memory.add({
      role: 'system',
      content:
        `The step limit (${this.maxSteps}) has been reached. Do not call any more tools. ` +
        'Give the best final answer you can from the information gathered so far, and say what is missing, if anything.',
    });
    const { message, usage: finalUsage } = await this.#think({ allowTools: false });
    addUsage(usage, finalUsage);
    this.memory.add(message);

    return {
      answer: message.content.trim() || 'I ran out of steps before I could finish.',
      stopReason: 'max_steps',
      steps: this.maxSteps,
      toolCalls,
      usage,
    };
  }

  /** One model call over the current history. */
  async #think({ allowTools = true } = {}) {
    const request = { model: this.model, messages: await this.memory.getContext() };
    if (this.temperature !== undefined) request.temperature = this.temperature;

    // The API rejects an empty tools array, so only send it when we have tools.
    if (this.tools.schemas.length > 0) {
      request.tools = this.tools.schemas;
      request.tool_choice = allowTools ? 'auto' : 'none';
    }

    const response = await this.client.chat.completions.create(request);
    const raw = response.choices?.[0]?.message;
    if (!raw) throw new Error('The model returned no message.');
    return { message: toAssistantMessage(raw), usage: response.usage };
  }

  /** Execute every requested tool call (in parallel) and record the results. */
  async #act(requestedCalls, step) {
    const results = await Promise.all(
      requestedCalls.map(async (call) => {
        const { name } = call.function;

        let args = null;
        let outcome;
        try {
          args = call.function.arguments?.trim() ? JSON.parse(call.function.arguments) : {};
        } catch (error) {
          outcome = {
            ok: false,
            content: `Error: the arguments for "${name}" were not valid JSON (${error.message}). Call the tool again with valid JSON.`,
            durationMs: 0,
          };
        }

        this.logger.toolCall(name, args ?? call.function.arguments);
        outcome ??= await this.tools.execute(name, args); // execute() never throws
        this.logger.toolResult(outcome);
        return { call, name, args, outcome };
      }),
    );

    // Every tool call MUST get a matching `tool` message, or the next API request is rejected.
    for (const { call, outcome } of results) {
      this.memory.add({ role: 'tool', tool_call_id: call.id, content: outcome.content });
    }

    return results.map(({ name, args, outcome }) => ({
      step,
      name,
      args,
      ok: outcome.ok,
      output: outcome.content,
      durationMs: outcome.durationMs,
    }));
  }

  /** Optional planning phase: failures are non-fatal because the agent works without a plan. */
  async #makePlan(task) {
    try {
      const steps = await createPlan({
        client: this.client,
        model: this.model,
        task,
        tools: this.tools.describe(),
      });
      if (steps.length > 0) {
        this.logger.plan(steps);
        this.memory.add({ role: 'system', content: formatPlan(steps) });
      }
    } catch (error) {
      this.logger.warn(`Planning failed (${error.message}). Continuing without a plan.`);
    }
  }
}

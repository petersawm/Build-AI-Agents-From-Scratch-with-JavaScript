# Build AI Agents From Scratch with JavaScript

A small, readable starter project that builds an **AI agent from first principles**: the agent loop, tool calling, memory and planning, using only plain JavaScript (ES Modules, Node 20+) and the official [`openai`](https://www.npmjs.com/package/openai) SDK. No LangChain, no LlamaIndex, no hidden magic.

The whole core is roughly 1,000 lines (a large share of them comments) that you can read in an afternoon.

```
you> How much bigger is Tokyo than London, by population?

── step 1/8 ──
action   lookup_city_facts({"city":"Tokyo"})
action   lookup_city_facts({"city":"London"})
result   {"found":true,"name":"Tokyo","population":13960000,…}
result   {"found":true,"name":"London","population":8980000,…}

── step 2/8 ──
action   calculator({"expression":"round((13960000 - 8980000) / 8980000 * 100, 2)"})
result   {"expression":"…","result":55.46}

── step 3/8 ──
Tokyo has about 55.46% more people than London.
```

---

## Table of contents

1. [Why build from scratch?](#why-build-from-scratch)
2. [Project structure](#project-structure)
3. [Architecture: how the agent loop works](#architecture-how-the-agent-loop-works)
4. [Setup and installation](#setup-and-installation)
5. [Running it](#running-it)
6. [Configuration reference](#configuration-reference)
7. [The building blocks in detail](#the-building-blocks-in-detail)
8. [How to add a new custom tool](#how-to-add-a-new-custom-tool)
9. [Testing](#testing)
10. [Troubleshooting](#troubleshooting)
11. [Next steps and ideas](#next-steps-and-ideas)

---

## Why build from scratch?

Agent frameworks are useful, but they hide the one thing worth understanding first: **an agent is just a loop**.

> Send the conversation and a list of tools to a model. If it asks to use a tool, run it, append the result, and ask again. Otherwise, you have your answer.

Building that loop yourself teaches you things frameworks obscure:

- **What is actually sent to the model.** You see every message and every tool schema.
- **Where failures come from.** Bad tool arguments, crashing tools, runaway loops and context overflow are all handled explicitly in code you can read.
- **How little is needed.** Memory is an array. Planning is one extra model call. Tools are objects with a function.
- **How to debug and customize.** When behaviour is surprising, you can add a `console.log` to the exact line responsible.

Once you understand the loop, picking up (or deliberately skipping) a framework becomes an informed decision.

---

## Project structure

```
build-ai-agents-from-scratch/
├── package.json            ES modules, scripts, 2 dependencies (openai, dotenv)
├── .env.example            Copy to .env and add your API key
├── src/
│   ├── agent.js            The ReAct loop (the heart of the project)
│   ├── memory.js           Conversation history, trimming, optional summarization
│   ├── planner.js          Optional "plan first, then act" step
│   ├── bootstrap.js        Wires config + client + memory + tools into an Agent
│   ├── config.js           Environment variables and the OpenAI client
│   ├── logger.js           Readable step-by-step tracing
│   ├── errors.js           Friendly error messages (bad key, rate limit, …)
│   ├── index.js            Command-line interface (chat or single question)
│   ├── tools/
│   │   ├── index.js        Tool registry: validation, safe execution, timeouts
│   │   ├── calculator.js   Safe math evaluator (no eval!)
│   │   ├── datetime.js     Current date/time and "days until" math
│   │   └── lookup.js       Mock data lookup (swap for a real API)
│   └── testing/
│       └── scriptedClient.js   Fake OpenAI client for tests and the offline demo
├── examples/
│   ├── 01-basic-agent.js           One question, one tool
│   ├── 02-multi-step.js            Several tools, dependent steps
│   └── 03-planning-and-memory.js   Planning + a follow-up question
├── scripts/
│   ├── offline-demo.js     Watch the loop run with NO API key
│   └── list-tools.js       Print the tool schemas the model sees
└── test/                   Unit tests (Node's built-in test runner)
```

**Suggested reading order:** `agent.js` → `tools/index.js` → `tools/calculator.js` → `memory.js` → `planner.js`.

---

## Architecture: how the agent loop works

```
                 ┌─────────────────────────────────────────────┐
  user message → │ Memory (system prompt + history)            │
                 └──────────────────────┬──────────────────────┘
                                        │
                 (optional) ┌───────────▼───────────┐
                            │ Planner: write a plan │
                            └───────────┬───────────┘
                                        │
              ┌─────────────────────────▼─────────────────────────┐
              │  LOOP (at most maxSteps times)                    │
              │                                                   │
              │  1. THINK    send history + tool schemas to LLM   │
              │  2. DECIDE   any tool calls in the reply?         │
              │                 no  → final answer, return ───────┼──► answer
              │                 yes ↓                             │
              │  3. ACT      run each tool via the registry       │
              │              (validated, time-limited, never throws)
              │  4. OBSERVE  append tool results to memory        │
              │              └──────────── back to step 1         │
              └───────────────────────────────────────────────────┘
                     step limit reached → ask for a best-effort
                     answer with tools disabled
```

### Step by step

1. **Receive the question.** `agent.run(question)` stores it in memory as a `user` message.
2. **(Optional) Plan.** If `usePlanning` is on, `planner.js` asks the model for 2-5 steps as JSON and stores them as a `system` message so the model keeps them in view.
3. **Think.** The agent asks `memory.getContext()` for the messages to send (trimming old turns if the budget is exceeded) and calls `client.chat.completions.create` with the messages **and** the tool schemas.
4. **Decide.** The reply is either:
   - **plain text** → this is the final answer; the loop ends, or
   - **tool calls** → the model is asking us to do something.
5. **Act.** For each tool call the agent parses the JSON arguments and calls `registry.execute(name, args)`. That function **never throws**. It returns `{ ok, content, durationMs }`. Unknown tools, invalid arguments, crashes and timeouts all become `Error: …` strings.
6. **Observe.** Each result is appended as a `tool` message tied to its `tool_call_id`. The model reads these on the next iteration, which is how it recovers from errors (for example, fixing a malformed expression and retrying).
7. **Repeat** from step 3, up to `maxSteps` times.
8. **Guard.** If the limit is hit, the agent adds a system note and calls the model once more with `tool_choice: "none"`, so you always get an answer, not an exception.

### Why this is "ReAct"

ReAct = **Rea**son + **Act**. The model reasons about what it needs, acts by calling a tool, observes the result, and reasons again. With native function calling the reasoning happens inside the model; when it writes some text next to its tool calls, the logger prints it as `thought`. The system prompt in `agent.js` encourages this behaviour.

---

## Setup and installation

**Requirements:** Node.js **20 or newer** (`node --version`) and an [OpenAI API key](https://platform.openai.com/api-keys).

```bash
# 1. Install dependencies
npm install

# 2. Create your environment file
cp .env.example .env

# 3. Open .env and set OPENAI_API_KEY=sk-...
```

No key yet? You can still see the whole loop working:

```bash
npm run offline
```

This runs the real agent code against a **scripted fake model** (`src/testing/scriptedClient.js`), no network needed.

---

## Running it

| Command | What it does |
| --- | --- |
| `npm start` | Interactive chat. History is remembered between messages. |
| `npm start -- "How many days until 2027-01-01?"` | Answer one question and exit. |
| `npm start -- --plan "…"` | Plan first, then act. |
| `npm start -- --quiet "…"` | Print only the answer, hiding the trace. |
| `npm start -- --summarize` | Summarize trimmed history instead of just dropping it. |
| `npm run example:basic` | One tool: a calculator question. |
| `npm run demo` | **Multi-step question** using all three tools. |
| `npm run example:planning` | Planning plus a follow-up that relies on memory. |
| `npm run offline` | The loop with a scripted model (no API key). |
| `npm run tools` | Print the JSON schemas sent to the model. |
| `npm test` | Run the unit tests (no API key needed). |

Inside the chat: `/reset` clears the conversation and `/exit` quits.

Things to try:

- `What is 15% of 2480, plus 37?` (calculator)
- `What day of the week is it in New York right now?` (datetime)
- `How many days until 2027-12-25?` (datetime does the date math)
- `Which is bigger, Cairo or Sydney, and by how much?` (lookup + calculator)
- `What is the population of Atlantis?` (watch it handle a "not found" result)

---

## Configuration reference

All settings are environment variables (read from `.env` via `dotenv`).

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENAI_API_KEY` | *(required)* | Your API key. |
| `OPENAI_MODEL` | `gpt-4o-mini` | Any chat model that supports tool calling. |
| `OPENAI_BASE_URL` | OpenAI | Point at any OpenAI-compatible server. |
| `AGENT_MAX_STEPS` | `8` | Maximum reason/act iterations per question. |
| `AGENT_MAX_CONTEXT_TOKENS` | `8000` | Estimated budget before old turns are trimmed. |
| `AGENT_VERBOSE` | `true` | Print the step-by-step trace. |
| `OPENAI_TEMPERATURE` | *(unset)* | Only sent if set; some newer models reject custom temperatures. |

---

## The building blocks in detail

### Tools (`src/tools/`)

A tool is a plain object:

```js
{
  name: 'calculator',                         // what the model calls
  description: 'Evaluate a math expression…', // tells the model WHEN to use it
  parameters: { type: 'object', … },          // JSON Schema for the arguments
  handler: async ({ expression }) => …,       // the code that runs
}
```

The model never sees your handler, only the name, description and schema. **Descriptions matter a lot**: they are the model's only guide to when and how to use the tool.

`createToolRegistry()` gives you:

- **Startup validation:** malformed or duplicate tools fail immediately, not mid-conversation.
- **Argument checks:** required fields, basic types and enums.
- **Timeouts:** a hung tool cannot hang the agent (default 10 s).
- **Output truncation:** huge results cannot flood the context window (default 4000 chars).
- **A never-throw `execute()`:** failures become readable error strings for the model.

The three sample tools:

| Tool | Purpose | Notes |
| --- | --- | --- |
| `calculator` | Exact arithmetic | Hand-written parser, **no `eval`**. Model output is untrusted input. |
| `get_current_datetime` | Date, time, weekday, "days until" | Uses `Intl`; handles timezones. |
| `lookup_city_facts` | Population/area/country | Mock dataset so it runs offline. Returns a helpful "not found" object instead of throwing. |

### Memory (`src/memory.js`)

An LLM is stateless, so each request carries the whole conversation. `ConversationMemory` stores it and keeps it within `maxContextTokens` (estimated at ~4 characters per token):

- **Trimming:** the oldest *turn* is dropped first. A turn is a user message plus everything after it (assistant replies, tool calls, tool results). Whole turns are dropped so a `tool` message is never separated from the assistant message that requested it (the API rejects that). The newest turn is never dropped.
- **Summarizing (optional):** pass a `summarizer` (see `createLlmSummarizer`) and dropped messages are folded into a running summary kept at the top of the context.

### Planning (`src/planner.js`)

With `usePlanning: true` (or `--plan`), the agent first asks the model for a short JSON plan, then injects it as a system message. This costs one extra call but can improve multi-part questions. Failures are non-fatal: if the plan cannot be parsed, the agent proceeds without one.

### Safety notes

- The calculator never evaluates code.
- Tools are time-limited and their output is size-limited.
- The step limit stops runaway loops.
- Tool arguments are validated before the handler runs.
- **If you add tools that touch files, shells, databases or the network, validate inputs strictly and apply least privilege.** The model decides the arguments, and a user (or a web page the model reads) can influence the model.

---

## How to add a new custom tool

Say you want a temperature converter. It takes three steps.

**1. Create `src/tools/temperature.js`:**

```js
/** Convert between Celsius, Fahrenheit and Kelvin. */
export function convertTemperature(value, from, to) {
  const celsius =
    from === 'celsius' ? value : from === 'fahrenheit' ? (value - 32) * (5 / 9) : value - 273.15;
  const result =
    to === 'celsius' ? celsius : to === 'fahrenheit' ? celsius * (9 / 5) + 32 : celsius + 273.15;
  return Number(result.toFixed(2));
}

export const temperatureTool = {
  name: 'convert_temperature',
  description:
    'Convert a temperature between celsius, fahrenheit and kelvin. Use it instead of doing the conversion yourself.',
  parameters: {
    type: 'object',
    properties: {
      value: { type: 'number', description: 'The temperature to convert.' },
      from: { type: 'string', enum: ['celsius', 'fahrenheit', 'kelvin'] },
      to: { type: 'string', enum: ['celsius', 'fahrenheit', 'kelvin'] },
    },
    required: ['value', 'from', 'to'],
    additionalProperties: false,
  },
  handler: async ({ value, from, to }) => ({ value, from, to, result: convertTemperature(value, from, to) }),
};
```

**2. Register it in `src/tools/index.js`:**

```js
import { temperatureTool } from './temperature.js';

export { calculatorTool, dateTimeTool, lookupTool, temperatureTool };
export const defaultTools = [calculatorTool, dateTimeTool, lookupTool, temperatureTool];
```

**3. Try it:**

```bash
npm run tools                                   # your schema should appear
npm start -- "What is 72°F in Celsius?"
```

Checklist for good tools:

- **A precise description.** Say what it does *and when to use it*.
- **Descriptive parameter docs.** Include examples in each `description`.
- **Return structured data.** Objects are JSON-serialized for you.
- **Throw clear errors.** `throw new Error('Unknown timezone "Mars/Base". Use …')` helps the model self-correct. Messages are fed back to it.
- **Keep it focused.** Several small tools beat one tool with a `mode` parameter.
- **Add a test** in `test/` (see `test/tools.test.js`).

### Turning the mock lookup into a real one

Replace the body of `lookupFact()` in `src/tools/lookup.js` with a network call. The schema and handler signature stay the same:

```js
export async function lookupFact(topic) {
  const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topic)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return { found: false, message: `No article found for "${topic}".` };
  const { title, extract } = await response.json();
  return { found: true, title, summary: extract };
}
```

(`fetch` is built into Node 20+. Remember to update the tool's `description` to match.)

---

## Testing

```bash
npm test
```

Tests use Node's built-in runner (`node --test`), so there is nothing extra to install, and they need **no API key**. The agent tests use `createScriptedClient()` to replay a prepared conversation, which makes agent behaviour deterministic: tool loops, malformed arguments, unknown tools, the step limit, planning and memory are all covered.

The same trick is handy for your own tests: write the "model" script you expect, run the agent, and assert on the result and on `client.calls`.

---

## Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| `OPENAI_API_KEY is not set` | Create `.env` from `.env.example` and add your key, or `export OPENAI_API_KEY=…`. Run commands from the project root so `.env` is found. |
| `401` / "Incorrect API key" | The key is wrong or revoked. Generate a new one and update `.env`. |
| `404` model not found | `OPENAI_MODEL` is misspelled or your account lacks access. Try `gpt-4o-mini`. |
| `429` rate limit / quota | You hit a rate limit or ran out of credit. Wait, or check billing/usage. |
| `Connection error` | No network, a proxy/firewall, or a wrong `OPENAI_BASE_URL`. |
| `Unsupported parameter: 'temperature'` | Some models only accept the default. Leave `OPENAI_TEMPERATURE` unset. |
| Model does not call tools | Use a model that supports function calling. Check `npm run tools` shows your schemas, and make the tool's `description` more specific. |
| Agent hits the step limit | The question may need more steps (raise `AGENT_MAX_STEPS`), or a tool keeps erroring. Watch the trace. The `error` lines show why. |
| `SyntaxError: Cannot use import statement` | You need `"type": "module"` in `package.json` (already set) and Node 20+. |
| Answers look stale or wrong | Check the trace: did the model actually call the tool, or answer from memory? Tighten the system prompt in `agent.js`. |
| Messages "missing tool result" API errors | Every `tool_call` needs a matching `tool` message. If you modify `memory.js` or `agent.js`, preserve that pairing. |

Use `AGENT_VERBOSE=true` (default) and read the trace. It is the fastest debugger.

---

## Next steps and ideas

**Make it more capable**
- Replace the mock lookup with a real search or Wikipedia tool; add a `read_file` tool restricted to a safe directory.
- **Streaming:** pass `stream: true` and print tokens as they arrive.
- **Structured outputs:** use `response_format` with a JSON Schema for machine-readable final answers.
- **Parallel vs sequential control:** add `parallel_tool_calls: false` for tools with side effects.

**Make it more robust**
- Full JSON Schema validation with [`ajv`](https://ajv.js.org/) in the registry.
- Retries with backoff for flaky tools; per-tool timeouts and rate limits.
- Human-in-the-loop approval for risky tools (ask before sending an email or deleting a file).
- Token counting with a real tokenizer (e.g. `js-tiktoken`) instead of the ~4 chars/token estimate.

**Give it a better memory**
- Persist conversations to disk or SQLite so they survive restarts.
- **Long-term memory:** store facts as embeddings and retrieve relevant ones per question (RAG).
- Keep a scratchpad of intermediate results across turns.

**Better reasoning**
- Re-plan when a tool fails, or add a "critic" pass that checks the final answer.
- Split into multiple agents (researcher + writer) that call each other as tools.

**Evaluate and observe**
- Build a small eval set of questions with expected answers and run it in CI with the scripted client plus an occasional live run.
- Log traces (`result.toolCalls`, token usage) to a file to compare prompts and models.

**Ship it**
- Wrap `agent.run()` in an HTTP endpoint (Express/Fastify) with one `ConversationMemory` per session.
- Add authentication, rate limiting and spend caps before exposing it publicly.

---

## License

MIT. Use this as a foundation for your own experiments.

/**
 * memory.js: conversation history and context-window management.
 *
 * An LLM is stateless: every request must contain the whole conversation.
 * ConversationMemory stores that history and makes sure it never grows past a
 * budget. Two strategies are combined:
 *
 *   1. TRIMMING: when the history is too big, drop the oldest *turn*.
 *   2. SUMMARIZING (optional): the dropped messages are compressed into a
 *      running summary that is kept at the top of the context.
 *
 * A "turn" starts at a user message and includes everything that followed it
 * (assistant replies, tool calls, tool results). We drop whole turns because
 * the API requires every `tool` message to follow the assistant message that
 * requested it. Cutting in the middle would produce an invalid request.
 *
 * The newest turn is never dropped, even if it alone exceeds the budget.
 */

/** Rough token estimate (~4 characters per token). Good enough for budgeting. */
export function estimateTokens(messages) {
  let chars = 0;
  for (const message of messages) {
    chars += 16; // per-message overhead (role, separators)
    if (typeof message.content === 'string') chars += message.content.length;
    if (message.tool_calls) chars += JSON.stringify(message.tool_calls).length;
  }
  return Math.ceil(chars / 4);
}

export class ConversationMemory {
  #systemPrompt;
  #maxContextTokens;
  #summarizer;
  #messages = [];
  #summary = '';

  /**
   * @param {object}   [options]
   * @param {string}   [options.systemPrompt]      Always sent first.
   * @param {number}   [options.maxContextTokens]  Estimated budget for the whole context.
   * @param {Function} [options.summarizer]        async (previousSummary, droppedMessages) => string
   */
  constructor({ systemPrompt = 'You are a helpful assistant.', maxContextTokens = 8000, summarizer = null } = {}) {
    this.#systemPrompt = systemPrompt;
    this.#maxContextTokens = maxContextTokens;
    this.#summarizer = summarizer;
  }

  /** Append a message in OpenAI chat format ({ role, content, … }). */
  add(message) {
    if (!message || typeof message.role !== 'string') {
      throw new TypeError('A message must be an object with a string "role".');
    }
    this.#messages.push(message);
    return this;
  }

  /** A copy of the stored messages (without the system prompt or summary). */
  get messages() {
    return [...this.#messages];
  }

  /** The running summary of trimmed history ('' if none). */
  get summary() {
    return this.#summary;
  }

  /** Forget everything. */
  clear() {
    this.#messages = [];
    this.#summary = '';
  }

  /** Estimated tokens for what would be sent right now. */
  estimateTokens() {
    return estimateTokens(this.#buildContext());
  }

  /** Messages to send to the model: trims first if over budget. */
  async getContext() {
    await this.compact();
    return this.#buildContext();
  }

  /**
   * Drop the oldest turns until the context fits the budget.
   * @returns {Promise<number>} how many messages were removed
   */
  async compact() {
    const dropped = [];

    while (estimateTokens(this.#buildContext()) > this.#maxContextTokens) {
      const end = this.#oldestTurnEnd();
      if (end === -1) break; // only one turn left: keep it
      dropped.push(...this.#messages.splice(0, end));
    }

    if (dropped.length > 0 && this.#summarizer) {
      try {
        this.#summary = (await this.#summarizer(this.#summary, dropped)) || this.#summary;
      } catch {
        // Summaries are a nice-to-have. If it fails, the trim has already
        // happened, so we simply carry on with the previous summary.
      }
    }
    return dropped.length;
  }

  /** Index where the second turn begins (i.e. the length of the oldest turn), or -1 if there is only one turn. */
  #oldestTurnEnd() {
    return this.#messages.findIndex((message, index) => index > 0 && message.role === 'user');
  }

  #buildContext() {
    const context = [{ role: 'system', content: this.#systemPrompt }];
    if (this.#summary) {
      context.push({
        role: 'system',
        content: `Summary of the earlier conversation (older messages were removed to save space):\n${this.#summary}`,
      });
    }
    return [...context, ...this.#messages];
  }
}

/** Render messages as plain text so a model can summarize them. */
function renderTranscript(messages) {
  return messages
    .map((m) => {
      if (m.role === 'user') return `User: ${m.content}`;
      if (m.role === 'tool') return `Tool result: ${String(m.content).slice(0, 500)}`;
      if (m.role === 'system') return `Note: ${m.content}`;
      const calls = (m.tool_calls ?? []).map((c) => `${c.function.name}(${c.function.arguments})`).join('; ');
      return [m.content && `Assistant: ${m.content}`, calls && `Assistant called tools: ${calls}`].filter(Boolean).join('\n');
    })
    .join('\n');
}

/**
 * Build a summarizer that uses the LLM itself to compress old messages.
 * Pass the result to ConversationMemory as `summarizer`.
 */
export function createLlmSummarizer({ client, model }) {
  return async function summarize(previousSummary, droppedMessages) {
    const response = await client.chat.completions.create({
      model,
      messages: [
        {
          role: 'system',
          content:
            'You compress conversation history for an AI assistant. Merge the previous summary and the new messages ' +
            'into ONE updated summary of at most 150 words. Keep names, numbers, decisions and unresolved questions. ' +
            'Output only the summary.',
        },
        {
          role: 'user',
          content: `Previous summary:\n${previousSummary || '(none)'}\n\nNew messages to fold in:\n${renderTranscript(droppedMessages)}`,
        },
      ],
    });
    return response.choices?.[0]?.message?.content?.trim() ?? previousSummary;
  };
}

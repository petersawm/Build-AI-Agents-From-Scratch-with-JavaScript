/**
 * planner.js: "plan first, then act".
 *
 * Plain ReAct decides one step at a time. For multi-part questions it often
 * helps to first ask the model for a short plan and then keep that plan in
 * view while it works. This module does exactly that and nothing more:
 *
 *   createPlan()  -> asks the model for 2-5 short steps (as JSON)
 *   formatPlan()  -> turns them into a system message the agent loop injects
 *
 * Planning costs one extra model call, so it is opt-in (`usePlanning: true`).
 * The plan is guidance, not a script: the agent may deviate if a tool result
 * changes what needs to be done.
 */

/**
 * @param {object}   args
 * @param {object}   args.client   OpenAI-compatible client.
 * @param {string}   args.model
 * @param {string}   args.task     The user's request.
 * @param {Array<{name: string, description: string}>} args.tools  What the agent can do.
 * @param {number}   [args.maxPlanSteps=5]
 * @returns {Promise<string[]>} the plan steps ([] if the model's reply was unusable)
 */
export async function createPlan({ client, model, task, tools, maxPlanSteps = 5 }) {
  const toolList = tools.map((t) => `- ${t.name}: ${t.description.split('. ')[0]}`).join('\n');

  const response = await client.chat.completions.create({
    model,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content:
          `You are the planning module of an AI agent. Break the user's request into at most ${maxPlanSteps} short, ` +
          'concrete steps. Mention which tool to use when one applies, and keep independent lookups in the same step.\n' +
          `Tools available:\n${toolList}\n\n` +
          'Respond with JSON only, in exactly this shape: {"steps": ["step one", "step two"]}',
      },
      { role: 'user', content: task },
    ],
  });

  const raw = response.choices?.[0]?.message?.content ?? '';
  try {
    const parsed = JSON.parse(raw);
    return (Array.isArray(parsed.steps) ? parsed.steps : [])
      .filter((step) => typeof step === 'string' && step.trim())
      .map((step) => step.trim())
      .slice(0, maxPlanSteps);
  } catch {
    return [];
  }
}

/** Turn plan steps into an instruction message for the agent. */
export function formatPlan(steps) {
  const numbered = steps.map((step, i) => `${i + 1}. ${step}`).join('\n');
  return (
    `Plan for the current request:\n${numbered}\n\n` +
    'Follow this plan, calling tools as needed. Adjust it if tool results show something different. ' +
    'When every step is done, give the final answer.'
  );
}

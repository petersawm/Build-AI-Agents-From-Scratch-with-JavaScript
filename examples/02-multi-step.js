/**
 * Example 2: a multi-step question that needs several tools.
 *
 * The agent has to:
 *   1. look up two cities           (lookup_city_facts, probably in parallel)
 *   2. do math on the results       (calculator: depends on step 1)
 *   3. check the current weekday    (get_current_datetime)
 *   4. combine everything into one answer
 *
 * Run with:  npm run demo
 */

import { createDefaultAgent } from '../src/bootstrap.js';
import { explainError } from '../src/errors.js';

const question =
  'Compare the populations of Tokyo and London. How many more people live in the larger city, ' +
  'and by what percentage is it larger than the smaller one? Also, what day of the week is it in Tokyo right now?';

try {
  const agent = createDefaultAgent();
  console.log(`Question: ${question}`);

  const result = await agent.run(question);

  console.log(`\nAnswer:\n${result.answer}`);
  console.log(`\n${result.steps} step(s), ${result.toolCalls.length} tool call(s), ${result.usage.totalTokens} tokens.`);
} catch (error) {
  console.error(`Error: ${explainError(error)}`);
  process.exitCode = 1;
}

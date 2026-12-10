/**
 * Example 3: planning + conversation memory.
 *
 * Turn 1 uses planning: the model writes a short plan before acting.
 * Turn 2 is a follow-up ("that difference") that only makes sense because
 * the agent remembers turn 1.
 *
 * Run with:  npm run example:planning
 */

import { createDefaultAgent } from '../src/bootstrap.js';
import { explainError } from '../src/errors.js';

try {
  const agent = createDefaultAgent({ usePlanning: true });

  console.log('— Turn 1 —');
  const first = await agent.run('How many more people live in Mumbai than in Paris?');
  console.log(`\nAnswer: ${first.answer}`);

  console.log('\n— Turn 2 (follow-up, relies on memory) —');
  const second = await agent.run('Now divide that difference by 3.');
  console.log(`\nAnswer: ${second.answer}`);

  console.log(`\nMessages in memory: ${agent.memory.messages.length}`);
} catch (error) {
  console.error(`Error: ${explainError(error)}`);
  process.exitCode = 1;
}

/**
 * Example 1: the smallest useful run.
 *
 * One question, one tool (the calculator). Run with:  npm run example:basic
 */

import { createDefaultAgent } from '../src/bootstrap.js';
import { explainError } from '../src/errors.js';

try {
  const agent = createDefaultAgent();
  const result = await agent.run('What is (1234 * 5.5) / 7, rounded to 2 decimal places?');

  console.log(`\nAnswer: ${result.answer}`);
  console.log(`Tools used: ${result.toolCalls.map((c) => c.name).join(', ') || 'none'}`);
} catch (error) {
  console.error(`Error: ${explainError(error)}`);
  process.exitCode = 1;
}

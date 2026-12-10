#!/usr/bin/env node
/**
 * index.js: command-line interface for the agent.
 *
 *   npm start                          interactive chat (history is remembered)
 *   npm start -- "your question"       answer one question and exit
 *   npm start -- --plan "question"     plan first, then act
 *
 * Chat commands: /reset (forget the conversation), /exit
 */

import { parseArgs } from 'node:util';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { createDefaultAgent } from './bootstrap.js';
import { explainError } from './errors.js';

const HELP = `Build AI Agents From Scratch: CLI

Usage:
  npm start                         Interactive chat
  npm start -- "question"           Answer one question and exit

Options:
  -p, --plan        Ask the model for a short plan before acting
  -s, --summarize   Summarize trimmed history instead of dropping it
  -q, --quiet       Hide the step-by-step trace (print only the answer)
  -h, --help        Show this help

In chat: /reset clears the conversation, /exit quits.`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    plan: { type: 'boolean', short: 'p', default: false },
    summarize: { type: 'boolean', short: 's', default: false },
    quiet: { type: 'boolean', short: 'q', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

/** Run one question and print the answer plus a one-line summary. */
async function ask(agent, question) {
  const result = await agent.run(question);
  console.log(`\n${result.answer}\n`);
  console.log(
    `[${result.steps} step(s) · ${result.toolCalls.length} tool call(s) · ${result.usage.totalTokens} tokens · ${result.stopReason}]\n`,
  );
}

async function chat(agent) {
  console.log('Agent ready. Ask something that needs a tool, like math, dates or city facts. /exit to quit.\n');
  const rl = readline.createInterface({ input: stdin, output: stdout });
  rl.setPrompt('you> ');
  rl.prompt();

  for await (const line of rl) {
    const text = line.trim();

    if (text === '/exit' || text === '/quit') break;
    if (text === '/reset') {
      agent.reset();
      console.log('Conversation cleared.');
    } else if (text) {
      try {
        await ask(agent, text);
      } catch (error) {
        // A failed request should not kill the chat session.
        console.error(`\nError: ${explainError(error)}\n`);
      }
    }
    rl.prompt();
  }
  rl.close();
}

async function main() {
  if (values.help) {
    console.log(HELP);
    return;
  }

  const agent = createDefaultAgent({
    usePlanning: values.plan,
    summarize: values.summarize,
    verbose: values.quiet ? false : undefined,
  });

  const question = positionals.join(' ').trim();
  if (question) await ask(agent, question);
  else await chat(agent);
}

main().catch((error) => {
  console.error(`\nError: ${explainError(error)}`);
  process.exitCode = 1;
});

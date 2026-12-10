/**
 * Print the exact tool schemas that are sent to the model.
 * Run with:  npm run tools
 *
 * Handy for understanding what the model "sees": it never sees your handler
 * code, only each tool's name, description and JSON Schema.
 */

import { createToolRegistry } from '../src/tools/index.js';

const registry = createToolRegistry();
console.log(JSON.stringify(registry.schemas, null, 2));
console.log(`\n${registry.names.length} tools: ${registry.names.join(', ')}`);

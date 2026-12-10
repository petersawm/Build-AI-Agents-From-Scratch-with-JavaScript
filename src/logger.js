/**
 * logger.js: tiny console logger for watching the agent think.
 *
 * Seeing every step (thought -> action -> observation) is the best way to
 * understand what an agent is doing, so the logger is a first-class part of
 * the project rather than an afterthought.
 */

const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const paint = (code) => (text) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);
const color = {
  dim: paint(2),
  red: paint(31),
  green: paint(32),
  yellow: paint(33),
  magenta: paint(35),
  cyan: paint(36),
};

/** Collapse whitespace and cut long strings so logs stay one line each. */
function oneLine(value, max = 300) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const flat = String(text).replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/**
 * @param {object}   [options]
 * @param {boolean}  [options.verbose=true] Print step-by-step traces.
 * @param {Function} [options.write=console.log] Where lines are written.
 */
export function createLogger({ verbose = true, write = console.log } = {}) {
  const out = (line) => {
    if (verbose) write(line);
  };

  return {
    step: (n, max) => out(color.dim(`\n── step ${n}/${max} ──`)),
    thought: (text) => text && out(`${color.magenta('thought')}  ${oneLine(text, 500)}`),
    plan: (steps) => {
      out(color.yellow('plan'));
      steps.forEach((s, i) => out(color.yellow(`  ${i + 1}. ${s}`)));
    },
    toolCall: (name, args) => out(`${color.cyan('action ')}  ${name}(${oneLine(args, 200)})`),
    toolResult: ({ ok, content, durationMs }) =>
      out(
        `${ok ? color.green('result ') : color.red('error  ')}  ${oneLine(content)} ${color.dim(`(${durationMs}ms)`)}`,
      ),
    info: (message) => out(color.dim(message)),
    // Warnings are always shown, even when verbose tracing is off.
    warn: (message) => write(color.yellow(`warning  ${message}`)),
  };
}

/** A logger that prints nothing. Handy for tests and embedding. */
export const silentLogger = createLogger({ verbose: false, write: () => {} });

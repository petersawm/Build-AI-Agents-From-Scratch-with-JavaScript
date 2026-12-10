/**
 * calculator.js: a safe math evaluator exposed as an agent tool.
 *
 * Language models are unreliable at arithmetic, so we give them a calculator.
 * We deliberately do NOT use eval() or new Function(): model output is
 * untrusted input, and running it as code would be a security hole.
 * Instead this file contains a small tokenizer and a recursive-descent parser
 * that only understands numbers, operators, parentheses and a whitelist of
 * math functions.
 *
 * Grammar (lowest to highest precedence):
 *   expression := term   (("+" | "-") term)*
 *   term       := unary  (("*" | "/" | "%") unary)*
 *   unary      := ("-" | "+") unary | power
 *   power      := primary ("^" unary)?          // right-associative
 *   primary    := number | name | name "(" args ")" | "(" expression ")"
 */

const MAX_EXPRESSION_LENGTH = 200;

const CONSTANTS = { pi: Math.PI, e: Math.E };

/** name -> [function, minArgs, maxArgs] */
const FUNCTIONS = {
  sqrt: [Math.sqrt, 1, 1],
  abs: [Math.abs, 1, 1],
  floor: [Math.floor, 1, 1],
  ceil: [Math.ceil, 1, 1],
  exp: [Math.exp, 1, 1],
  ln: [Math.log, 1, 1],
  log: [Math.log10, 1, 1],
  log2: [Math.log2, 1, 1],
  sin: [Math.sin, 1, 1],
  cos: [Math.cos, 1, 1],
  tan: [Math.tan, 1, 1],
  pow: [Math.pow, 2, 2],
  min: [Math.min, 1, Infinity],
  max: [Math.max, 1, Infinity],
  round: [
    (value, digits = 0) => {
      const factor = 10 ** digits;
      return Math.round(value * factor) / factor;
    },
    1,
    2,
  ],
};

/** Turn the input string into a flat list of tokens. */
function tokenize(input) {
  const tokens = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    const rest = input.slice(i);

    const number = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    if (number) {
      tokens.push({ type: 'number', value: Number(number[0]) });
      i += number[0].length;
      continue;
    }

    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (name) {
      tokens.push({ type: 'name', value: name[0] });
      i += name[0].length;
      continue;
    }

    if (rest.startsWith('**')) {
      tokens.push({ type: 'op', value: '^' });
      i += 2;
      continue;
    }

    if ('+-*/%^(),'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }

    throw new Error(`Unexpected character "${ch}" at position ${i + 1}.`);
  }

  return tokens;
}

/** Recursive-descent parser that evaluates as it parses. */
class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.pos = 0;
  }

  peek() {
    return this.tokens[this.pos];
  }

  next() {
    return this.tokens[this.pos++];
  }

  /** Consume the next token if it is one of the given operators. */
  matchOp(...ops) {
    const token = this.peek();
    if (token?.type === 'op' && ops.includes(token.value)) {
      this.pos += 1;
      return token.value;
    }
    return null;
  }

  expectOp(op) {
    if (!this.matchOp(op)) {
      const found = this.peek();
      throw new Error(`Expected "${op}" but found ${found ? `"${found.value}"` : 'the end of the expression'}.`);
    }
  }

  parse() {
    const value = this.expression();
    if (this.pos < this.tokens.length) {
      throw new Error(`Unexpected "${this.peek().value}" in expression.`);
    }
    return value;
  }

  expression() {
    let value = this.term();
    let op;
    while ((op = this.matchOp('+', '-'))) {
      const right = this.term();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  }

  term() {
    let value = this.unary();
    let op;
    while ((op = this.matchOp('*', '/', '%'))) {
      const right = this.unary();
      if ((op === '/' || op === '%') && right === 0) throw new Error('Division by zero.');
      if (op === '*') value *= right;
      else if (op === '/') value /= right;
      else value %= right;
    }
    return value;
  }

  unary() {
    if (this.matchOp('-')) return -this.unary();
    if (this.matchOp('+')) return this.unary();
    return this.power();
  }

  power() {
    const base = this.primary();
    // The exponent is parsed with unary() so "2^-1" works and "2^3^2" is right-associative.
    return this.matchOp('^') ? base ** this.unary() : base;
  }

  primary() {
    const token = this.next();
    if (!token) throw new Error('Unexpected end of expression.');

    if (token.type === 'number') return token.value;

    if (token.type === 'name') {
      const name = token.value.toLowerCase();

      if (this.matchOp('(')) {
        // Object.hasOwn avoids accidentally matching things like "constructor".
        if (!Object.hasOwn(FUNCTIONS, name)) throw new Error(`Unknown function "${token.value}".`);
        const [fn, minArgs, maxArgs] = FUNCTIONS[name];
        const args = [];
        if (!this.matchOp(')')) {
          do {
            args.push(this.expression());
          } while (this.matchOp(','));
          this.expectOp(')');
        }
        if (args.length < minArgs || args.length > maxArgs) {
          throw new Error(`Function "${name}" received ${args.length} argument(s), which is not allowed.`);
        }
        return fn(...args);
      }

      if (Object.hasOwn(CONSTANTS, name)) return CONSTANTS[name];
      throw new Error(`Unknown name "${token.value}". Supported constants: pi, e.`);
    }

    if (token.value === '(') {
      const value = this.expression();
      this.expectOp(')');
      return value;
    }

    throw new Error(`Unexpected "${token.value}" in expression.`);
  }
}

/**
 * Evaluate a math expression safely.
 * @param {string} expression
 * @returns {number}
 */
export function evaluate(expression) {
  if (typeof expression !== 'string' || expression.trim() === '') {
    throw new Error('Expression must be a non-empty string.');
  }
  if (expression.length > MAX_EXPRESSION_LENGTH) {
    throw new Error(`Expression is too long (max ${MAX_EXPRESSION_LENGTH} characters).`);
  }

  // Models sometimes use typographic operators.
  const normalized = expression.replaceAll('×', '*').replaceAll('÷', '/');
  const result = new Parser(tokenize(normalized)).parse();

  if (!Number.isFinite(result)) {
    throw new Error('The result is not a finite number (overflow or an invalid operation such as sqrt(-1)).');
  }

  // Trim floating-point noise so 0.1 + 0.2 reports 0.3, not 0.30000000000000004.
  return Number(result.toPrecision(12));
}

/** Tool definition: schema + description + async handler. */
export const calculatorTool = {
  name: 'calculator',
  description:
    'Evaluate a mathematical expression exactly. Use this for ALL arithmetic instead of computing in your head. ' +
    'Supports + - * / % ^ (power), parentheses, the constants pi and e, and the functions ' +
    'sqrt, abs, round(x, digits?), floor, ceil, ln, log (base 10), log2, exp, sin, cos, tan (radians), pow, min, max. ' +
    'Do not use thousands separators: write 1000000, not 1,000,000.',
  parameters: {
    type: 'object',
    properties: {
      expression: {
        type: 'string',
        description: 'The expression to evaluate, e.g. "(13960000 - 8980000) / 8980000 * 100".',
      },
    },
    required: ['expression'],
    additionalProperties: false,
  },
  handler: async ({ expression }) => ({ expression, result: evaluate(expression) }),
};

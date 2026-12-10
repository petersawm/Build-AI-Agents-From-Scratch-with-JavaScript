/**
 * errors.js: turn low-level errors into messages a human can act on.
 */

/** @param {unknown} error */
export function explainError(error) {
  const status = error?.status;
  const base = error instanceof Error ? error.message : String(error);

  if (status === 401) return `${base}\nHint: your OPENAI_API_KEY was rejected. Check it in your .env file.`;
  if (status === 404) return `${base}\nHint: the model was not found. Check OPENAI_MODEL in your .env file.`;
  if (status === 429) return `${base}\nHint: rate limit or quota exceeded. Wait a moment or check your billing/usage.`;
  if (error?.code === 'ENOTFOUND' || error?.code === 'ECONNREFUSED' || /connection error/i.test(base)) {
    return `${base}\nHint: could not reach the API. Check your network connection and OPENAI_BASE_URL.`;
  }
  return base;
}

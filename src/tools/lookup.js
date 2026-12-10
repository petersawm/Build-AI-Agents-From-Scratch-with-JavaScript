/**
 * lookup.js: a mock "knowledge lookup" tool.
 *
 * It searches a tiny in-memory dataset so the project runs offline and
 * produces repeatable results. In a real agent you would replace the body of
 * lookupFact() with an HTTP call (a search API, Wikipedia, your database...).
 * The tool's schema and handler signature would not need to change.
 * See "How to add a new custom tool" in the README.
 *
 * NOTE: the figures are rounded approximations for demonstration only.
 */

const CITIES = {
  tokyo: { name: 'Tokyo', country: 'Japan', population: 13_960_000, areaKm2: 2_194 },
  paris: { name: 'Paris', country: 'France', population: 2_100_000, areaKm2: 105 },
  london: { name: 'London', country: 'United Kingdom', population: 8_980_000, areaKm2: 1_572 },
  newyorkcity: { name: 'New York City', country: 'United States', population: 8_260_000, areaKm2: 778 },
  sydney: { name: 'Sydney', country: 'Australia', population: 5_300_000, areaKm2: 12_368 },
  cairo: { name: 'Cairo', country: 'Egypt', population: 10_100_000, areaKm2: 3_085 },
  mumbai: { name: 'Mumbai', country: 'India', population: 12_500_000, areaKm2: 603 },
  saopaulo: { name: 'São Paulo', country: 'Brazil', population: 12_300_000, areaKm2: 1_521 },
};

const ALIASES = { nyc: 'newyorkcity', newyork: 'newyorkcity' };

/** "São Paulo" -> "saopaulo", "New York City" -> "newyorkcity" */
function normalize(text) {
  return String(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Look up facts about a city.
 * Returns a "not found" object (instead of throwing) so the model can
 * read the message and recover, for example by trying another spelling.
 */
export function lookupFact(topic) {
  const key = normalize(topic);
  const record = CITIES[ALIASES[key] ?? key];

  if (!record) {
    return {
      found: false,
      message: `No data for "${topic}".`,
      availableTopics: Object.values(CITIES).map((c) => c.name),
    };
  }
  return { found: true, ...record, note: 'Approximate figures from a mock dataset.' };
}

export const lookupTool = {
  name: 'lookup_city_facts',
  description:
    'Look up basic facts (country, population, area in km²) about a major world city from a built-in dataset. ' +
    'Use this instead of recalling statistics from memory. If the city is not found, the result lists the available cities.',
  parameters: {
    type: 'object',
    properties: {
      city: {
        type: 'string',
        description: 'City name, e.g. "Tokyo" or "New York City".',
      },
    },
    required: ['city'],
    additionalProperties: false,
  },
  handler: async ({ city }) => lookupFact(city),
};

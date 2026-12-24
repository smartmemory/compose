// MCP advertises this same contract. The service validates it before any
// migration, group allocation or write, including calls outside the server.
const single = { type: 'string', pattern: '^[^\\r\\n]*$' };
const nullable = rule => ({ anyOf: [rule, { type: 'null' }] });

export const reviewSchema = {
  type: 'object', additionalProperties: false,
  required: ['action', 'workspace', 'id'],
  properties: {
    action: { enum: ['read', 'edit', 'discuss', 'kill', 'resurrect', 'set-aside', 'reopen', 'duplicate', 'not-duplicate'] },
    workspace: { type: 'string', minLength: 1 },
    id: { type: 'string', pattern: '^IDEA-[0-9]+$' },
    revision: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    fields: {
      type: 'object', minProperties: 1, additionalProperties: false,
      properties: {
        title: { ...single, minLength: 1 }, description: { type: 'string' },
        source: nullable(single), tags: { type: 'array', items: single },
        cluster: nullable(single), mapsTo: nullable(single),
        priority: { enum: ['P0', 'P1', 'P2', '—', null] },
        effort: { enum: ['S', 'M', 'L', null] },
        impact: { enum: ['low', 'medium', 'high', null] },
      },
    },
    reason: { type: 'string' },
    of: { type: 'string', pattern: '^IDEA-[0-9]+$' },
    requestKey: { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9._-]{7,127}$' },
    author: { type: 'string', minLength: 1, pattern: '^[^:\\r\\n]+$' },
    text: { type: 'string', minLength: 1 },
  },
};

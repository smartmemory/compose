/** The one word a person reads for the recorded status of a roadmap item, on the Overview, the Roadmap and the map. */
export const statusWord = (status) => status === 'PLANNED'
  ? 'Not started'
  : String(status || 'Unknown').toLowerCase().replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

/** The one word a person reads for the recorded status of a roadmap item, on the Overview, the Roadmap and the map. */
export const statusWord = (status) => status === 'PLANNED'
  ? 'Not started'
  : String(status || 'Unknown').toLowerCase().replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

/** The same word for the status of a work item, which knows two more: Ready (not started in the record) and Review (in progress). */
export const itemStatusWord = (status) => statusWord(String(status || 'planned').toUpperCase());

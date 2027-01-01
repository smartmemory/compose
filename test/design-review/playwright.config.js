// The browser walk of the mockups. It starts a throwaway project itself, so it needs no shared setup. It walks the built page in
// the installed Chrome: run `npm run build` first.
process.env.COMPOSE_PACKAGED_UI = '1';
const { default: base } = await import('../../e2e/playwright.config.js');

export default { ...base, testDir: '.', globalSetup: undefined };

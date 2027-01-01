// The browser walk of the mockups. It starts a throwaway project itself, so it needs no shared setup.
import base from '../../e2e/playwright.config.js';

export default { ...base, testDir: '.', globalSetup: undefined };

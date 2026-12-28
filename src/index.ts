// Entry point. It stays tiny on purpose: on an unsupported Node, importing the app would fail with a confusing
// "node:sqlite" error before any of our code runs, so check the version first and only then load the app.
import { nodeVersionProblem } from './nodecheck.js';

const problem = nodeVersionProblem();
if (problem) { console.error(problem); process.exit(1); }
await import('./app.js');

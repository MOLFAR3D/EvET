// Screenshots of pages on the populated test character (and optionally an empty profile).
// Run the dev server first:  npx vite --port 4801 --base /
// Then:                      node tests/visual/shoot.cjs pilot,fleet,wallet after empty
// Files go to tests/visual/shots/ (ignored by git). The fixture data are invented for tests only.
const { shoot } = require('./fixture.cjs');
const routes = (process.argv[2] || 'pilot').split(',');
const tag = process.argv[3] || 'now';
(async () => {
  await shoot(routes, { tag, dir: 'tests/visual/shots' });
  if (process.argv[4] === 'empty') await shoot(routes, { tag, empty: true, widths: [[1440, 900]], dir: 'tests/visual/shots' });
})();

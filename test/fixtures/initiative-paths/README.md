# Initiative fixture

`world.json` is invented: no name, path or record in it comes from real work. `build-world.js` lays it out on disk.

`expected.json` and `expected-incomplete.json` are what the ops reader prints for that world
(`initiative_graph.py print --json`). Compose's CI needs neither Python nor the ops checkout: it compares with these files.

To make them again after a rule changes on both sides, from the Compose checkout:

```bash
node test/fixtures/initiative-paths/regenerate.js <ops checkout>
```

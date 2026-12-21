import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path) => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('UI version is consistent across version.json, version checker and module imports', () => {
  const {version} = JSON.parse(read('public/version.json'));
  assert.match(version, /^\d{4}\.\d{2}\.\d{2}-\d+$/);
  assert.ok(read('src/timetable/versionCheck.js').includes(`UI_VERSION = '${version}'`));
  for (const name of fs.readdirSync(new URL('../src/timetable/', import.meta.url))) {
    const source = read('src/timetable/' + name);
    for (const match of source.matchAll(/\?v=([0-9A-Za-z.-]+)/g))
      assert.equal(match[1], version, `${name} pins a stale UI version`);
  }
});

// The plan of a publish run (publish-plan.mjs): what a push to main and what a tag publish, decided from the versions in
// the repository and the registries' own answers. The registries here are made up; nothing is asked over the network.
// Run: node --test .github/scripts/publish-plan.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PACKAGES, manifestOf, plan, registryHas, registryUrl, shown } from './publish-plan.mjs';

const repo = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const V = Object.fromEntries(PACKAGES.map((p) => [p.dir, manifestOf(p.dir)]));
const now = async () => {}; // no waiting in a test
/** Registries that have the given "<registry> <name> <version>" and answer 404 for anything else. */
function registries(have, answer = {}) {
  const asked = [];
  const f = async (url) => {
    asked.push(url);
    const m = /^https:\/\/registry\.npmjs\.org\/([^/]+)\/([^/]+)$/.exec(url) ?? /^https:\/\/pypi\.org\/pypi\/([^/]+)\/([^/]+)\/json$/.exec(url);
    assert.ok(m, `an address of a registry, not ${url}`);
    const key = `${url.includes('pypi.org') ? 'pypi' : 'npm'} ${m[1]} ${m[2]}`;
    if (answer[key]) return answer[key]();
    return new Response(have.includes(key) ? '{}' : '"version not found"', { status: have.includes(key) ? 200 : 404 });
  };
  return { f, asked };
}
const all = () => [`npm ${V.verify.name} ${V.verify.version}`, `npm ${V.issuer.name} ${V.issuer.version}`, `pypi ${V.python.name} ${V.python.version}`];

test('the versions come from each package\'s own manifest, and every file that states a version states the same one', () => {
  assert.deepEqual(V.verify, { name: 'pazair-verify', version: JSON.parse(repo('verify/package.json')).version });
  assert.deepEqual(V.issuer, { name: 'word-pass-issuer', version: JSON.parse(repo('issuer/package.json')).version });
  assert.equal(V.python.name, 'pazair-verify');
  // A version bump that forgot one file: the lock files of the npm packages and the constant of the Python package.
  for (const dir of ['verify', 'issuer']) {
    const lock = JSON.parse(repo(`${dir}/package-lock.json`));
    assert.equal(lock.version, V[dir].version, `${dir}/package-lock.json`); assert.equal(lock.packages[''].version, V[dir].version, `${dir}/package-lock.json, packages[""]`);
  }
  assert.equal(/^__version__ = "([^"]+)"$/m.exec(repo('python/src/pazair_verify/__init__.py'))?.[1], V.python.version, 'python/src/pazair_verify/__init__.py');
  // Only the [project] table counts, whatever other tables say.
  const toml = '[build-system]\nversion = "0.0.1"\nname = "wrong"\n\n[project] # the package\nname = "tide-tables"\nversion = "2.3.4" # this one\n\n[tool.other]\nversion = "9.9.9"\n';
  assert.deepEqual(manifestOf('python', () => toml), { name: 'tide-tables', version: '2.3.4' });
  assert.throws(() => manifestOf('python', () => '[tool.other]\nversion = "9.9.9"\n'), /states no package name/);
  assert.throws(() => manifestOf('verify', () => '{"name":"pazair-verify","version":"latest"}'), /states no version/);
  assert.throws(() => manifestOf('docs'), /not a package of this repository/);
  assert.equal(registryUrl('npm', 'pazair-verify', '1.16.0'), 'https://registry.npmjs.org/pazair-verify/1.16.0');
  assert.equal(registryUrl('pypi', 'pazair-verify', '1.12.0'), 'https://pypi.org/pypi/pazair-verify/1.12.0/json');
});

test('a push to main publishes exactly the packages whose version the registry does not have yet', async () => {
  const none = registries(all());
  const a = await plan({ refType: 'branch', refName: 'main', fetch: none.f, wait: now });
  assert.deepEqual([a.npm, a.python], [[], false]);
  assert.equal(a.say.length, 3); assert.ok(a.say.every((l) => /is already on (npm|PyPI)\. Nothing to publish\.$/.test(l)));
  assert.deepEqual(none.asked, [registryUrl('npm', V.verify.name, V.verify.version), registryUrl('npm', V.issuer.name, V.issuer.version), registryUrl('pypi', V.python.name, V.python.version)]);
  // The version of verify was raised and merged: only verify goes out.
  const bumped = await plan({ refType: 'branch', refName: 'main', fetch: registries(all().slice(1)).f, wait: now });
  assert.deepEqual([bumped.npm, bumped.python], [['verify'], false]);
  assert.equal(bumped.say[0], `verify: ${V.verify.name} ${V.verify.version} is not on npm yet. This run publishes it.`);
  // The two packages share the name pazair-verify: each registry is asked for its own version.
  const py = await plan({ refType: 'branch', refName: 'main', fetch: registries(all().slice(0, 2)).f, wait: now });
  assert.deepEqual([py.npm, py.python], [[], true]);
  const every = await plan({ refType: 'branch', refName: 'main', fetch: registries([]).f, wait: now });
  assert.deepEqual([every.npm, every.python], [['verify', 'issuer'], true]);
});

test('a tag publishes its own package only, must name the package\'s version, and ends quietly when the registry has it', async () => {
  const fresh = registries([]);
  const t = await plan({ refType: 'tag', refName: `verify-v${V.verify.version}`, fetch: fresh.f, wait: now });
  assert.deepEqual([t.npm, t.python], [['verify'], false]); assert.deepEqual(fresh.asked, [registryUrl('npm', V.verify.name, V.verify.version)]);
  assert.deepEqual((await plan({ refType: 'tag', refName: `issuer-v${V.issuer.version}`, fetch: registries([]).f, wait: now })).npm, ['issuer']);
  assert.equal((await plan({ refType: 'tag', refName: `python-v${V.python.version}`, fetch: registries([]).f, wait: now })).python, true);
  // Already published from main: the tag has nothing left to do, and says so.
  const done = await plan({ refType: 'tag', refName: `python-v${V.python.version}`, fetch: registries(all()).f, wait: now });
  assert.deepEqual([done.npm, done.python], [[], false]); assert.match(done.say[0], /^python: pazair-verify .* is already on PyPI\. Nothing to publish\.$/);
  // A tag with another number fails before any registry is asked; so does a tag of no package, and any other branch.
  const wrong = registries([]);
  await assert.rejects(plan({ refType: 'tag', refName: 'verify-v0.0.1', fetch: wrong.f }), /The tag verify-v0\.0\.1 does not match verify .*\. Nothing is published\./);
  await assert.rejects(plan({ refType: 'tag', refName: `verify-v${V.verify.version}-rc1`, fetch: wrong.f }), /does not match/);
  await assert.rejects(plan({ refType: 'tag', refName: 'docs-v1.0.0', fetch: wrong.f }), /names no package/);
  await assert.rejects(plan({ refType: 'branch', refName: 'feature', fetch: wrong.f }), /Only main and a release tag publish/);
  await assert.rejects(plan({ fetch: wrong.f }), /Only main and a release tag publish/);
  assert.equal(wrong.asked.length, 0);
});

test('a registry that gives no clear answer stops the run: nothing is published on a guess', async () => {
  const key = `npm ${V.verify.name} ${V.verify.version}`;
  const broken = registries(all(), { [key]: () => new Response('busy', { status: 503 }) });
  await assert.rejects(plan({ refType: 'branch', refName: 'main', fetch: broken.f, wait: now }), /npm did not say whether it has pazair-verify .* \(HTTP 503\)\. Nothing is published on a guess\./);
  assert.equal(broken.asked.length, 3, 'asked three times, then stopped before the next package');
  await assert.rejects(registryHas('pypi', 'pazair-verify', '1.12.0', { fetch: async () => { throw new TypeError('fetch failed'); }, wait: now }), /PyPI did not say .* \(fetch failed\)/);
  // One bad answer followed by a clear one is a clear one.
  let n = 0;
  assert.equal(await registryHas('npm', 'pazair-verify', '1.16.0', { fetch: async () => new Response('', { status: n++ ? 200 : 502 }), wait: now }), true);
  n = 0;
  assert.equal(await registryHas('npm', 'pazair-verify', '1.16.0', { fetch: async () => new Response('', { status: n++ ? 404 : 502 }), wait: now }), false);
});

test('after a publish the run waits until the registry shows the version, and says so when it does not', async () => {
  let n = 0;
  const late = await shown('verify', { fetch: async () => new Response('', { status: n++ < 2 ? 404 : 200 }), wait: now });
  assert.deepEqual(late, { name: V.verify.name, version: V.verify.version, registry: 'npm', shown: true }); assert.equal(n, 3);
  let asked = 0;
  const never = await shown('python', { fetch: async () => { asked++; return new Response('', { status: 404 }); }, wait: now, minutes: 1 });
  assert.equal(never.shown, false); assert.equal(never.registry, 'PyPI'); assert.equal(asked, 12);
  await assert.rejects(shown('docs', { fetch: async () => new Response('') }), /not a package of this repository/);
});

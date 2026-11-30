#!/usr/bin/env node
// What one run of .github/workflows/publish-verify.yml publishes. This script publishes nothing: it reads the versions
// in the repository, asks the registries, and tells the workflow which package jobs to start.
//
//   a push to main          every package whose version in the repository its registry does not have yet
//   a tag verify-v1.16.0    that one package (issuer-v…, python-v… the same), and only when the tag names the version
//                           the package states; if the registry already has it, there is nothing left to do
//
// The registry is asked, never guessed: 200 says the version is there, 404 that it is not. Any other answer, three
// times in a row, stops the run before anything is published.
//
//   node .github/scripts/publish-plan.mjs                  the plan of this run, from GITHUB_REF_TYPE and GITHUB_REF_NAME;
//                                                          writes npm (a JSON list of folders, e.g. ["verify"]) and
//                                                          python ("true" or "false") to $GITHUB_OUTPUT
//   node .github/scripts/publish-plan.mjs --shown verify   after a publish: wait until the registry shows the version,
//                                                          so that the next run finds it there
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The packages this repository publishes, by folder. */
export const PACKAGES = [{ dir: 'verify', registry: 'npm' }, { dir: 'issuer', registry: 'npm' }, { dir: 'python', registry: 'pypi' }];
const NAMED = { npm: 'npm', pypi: 'PyPI' };
const ROOT = new URL('../../', import.meta.url);
const readRepo = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Name and version of a package, as its own manifest states them. */
export function manifestOf(dir, read = readRepo) {
  let name, version;
  if (dir === 'python') {
    // pyproject.toml: the name and the version of the [project] table and of no other. The publish job reads the same
    // file with tomllib; here two lines are enough, and no parser has to be installed.
    let project = false;
    for (const line of read('python/pyproject.toml').split(/\r?\n/)) {
      if (/^\s*\[/.test(line)) { project = /^\s*\[project\]\s*(#.*)?$/.test(line); continue; }
      const m = project ? /^\s*(name|version)\s*=\s*"([^"]*)"\s*(#.*)?$/.exec(line) : null;
      if (m && m[1] === 'name') name ??= m[2];
      if (m && m[1] === 'version') version ??= m[2];
    }
  } else if (PACKAGES.some((p) => p.dir === dir)) ({ name, version } = JSON.parse(read(`${dir}/package.json`)));
  else throw new Error(`${dir}: not a package of this repository`);
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/.test(name)) throw new Error(`${dir}: its manifest states no package name`);
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+[0-9A-Za-z.+-]*$/.test(version)) throw new Error(`${dir}: its manifest states no version`);
  return { name, version };
}

/** Where a registry answers for one version of one package. */
export const registryUrl = (registry, name, version) => (registry === 'npm' ? `https://registry.npmjs.org/${name}/${version}` : `https://pypi.org/pypi/${name}/${version}/json`);

/** Does the registry have this version? true or false from its own answer; throws when it gave neither. */
export async function registryHas(registry, name, version, { fetch: f = fetch, tries = 3, wait = sleep } = {}) {
  let last = 'no answer';
  for (let i = 0; i < tries; i++) {
    if (i) await wait(3000);
    try {
      const r = await f(registryUrl(registry, name, version), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      await r.body?.cancel().catch(() => {});
      if (r.status === 200) return true;
      if (r.status === 404) return false;
      last = `HTTP ${r.status}`;
    } catch (e) { last = String(e?.message ?? e); }
  }
  throw new Error(`${NAMED[registry]} did not say whether it has ${name} ${version} (${last}). Nothing is published on a guess.`);
}

/** The plan of one run: { npm: folders to publish to npm, python: whether python/ goes to PyPI, say: one line per package }. */
export async function plan({ refType, refName, read = readRepo, ...ask } = {}) {
  let wanted = PACKAGES;
  if (refType === 'tag') {
    const m = /^(verify|issuer|python)-v(.+)$/.exec(String(refName));
    if (!m) throw new Error(`The tag ${refName} names no package: verify-v…, issuer-v… or python-v….`);
    const { version } = manifestOf(m[1], read);
    if (version !== m[2]) throw new Error(`The tag ${refName} does not match ${m[1]} ${version}. Nothing is published.`);
    wanted = PACKAGES.filter((p) => p.dir === m[1]);
  } else if (refType !== 'branch' || refName !== 'main') throw new Error(`Only main and a release tag publish, not ${refType} ${refName}.`);
  const npm = [], say = [];
  let python = false;
  for (const p of wanted) {
    const { name, version } = manifestOf(p.dir, read);
    if (await registryHas(p.registry, name, version, ask)) { say.push(`${p.dir}: ${name} ${version} is already on ${NAMED[p.registry]}. Nothing to publish.`); continue; }
    say.push(`${p.dir}: ${name} ${version} is not on ${NAMED[p.registry]} yet. This run publishes it.`);
    if (p.registry === 'npm') npm.push(p.dir); else python = true;
  }
  return { npm, python, say };
}

/**
 * After a publish: ask until the registry shows the version, at most `minutes`. A second run that starts right after
 * this one then finds the version there and does not try to publish it a second time.
 */
export async function shown(dir, { read = readRepo, minutes = 3, wait = sleep, ...ask } = {}) {
  const p = PACKAGES.find((x) => x.dir === dir);
  if (!p) throw new Error(`${dir}: not a package of this repository`);
  const { name, version } = manifestOf(dir, read);
  for (let i = 0; i < minutes * 12; i++) {
    if (i) await wait(5000);
    try { if (await registryHas(p.registry, name, version, { ...ask, wait, tries: 1 })) return { name, version, registry: NAMED[p.registry], shown: true }; } catch { /* asked again */ }
  }
  return { name, version, registry: NAMED[p.registry], shown: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const line = (s) => String(s).replace(/[\u0000-\u001f\u007f]+/g, ' ');
  try {
    const i = process.argv.indexOf('--shown');
    if (i > 0) {
      const r = await shown(process.argv[i + 1]);
      console.log(r.shown ? `${r.registry} shows ${r.name} ${r.version}.` : `::warning title=publish::${r.registry} does not show ${r.name} ${r.version} yet. It was published; a run that starts now may not see it.`);
    } else {
      const p = await plan({ refType: process.env.GITHUB_REF_TYPE, refName: process.env.GITHUB_REF_NAME });
      for (const l of p.say) console.log(line(l));
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `npm=${JSON.stringify(p.npm)}\npython=${p.python}\n`);
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### publish\n\n${p.say.map((l) => `- ${line(l)}`).join('\n')}\n`);
    }
  } catch (e) {
    console.error(`::error title=publish::${line(e?.message ?? e)}`);
    process.exit(1);
  }
}

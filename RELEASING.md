# Releasing pazair-verify and word-pass-issuer

A merged pull request that raises a version publishes; nobody uploads by hand, and nobody has to push a tag.
`.github/workflows/publish-verify.yml` runs on every push to `main`, asks each registry whether it already has the
version the repository states, and for a version it does not have: runs the tests, builds and publishes with provenance
(anyone can see the package came from this repository). Then it leaves the matching tag on that commit, for the record.

| Package | Version stated in | Published to | Tag left for the record |
|---|---|---|---|
| `verify/` | `verify/package.json`, `verify/package-lock.json` | npm `pazair-verify` | `verify-v1.17.0` |
| `issuer/` | `issuer/package.json`, `issuer/package-lock.json` | npm `word-pass-issuer` | `issuer-v1.7.0` |
| `python/` | `python/pyproject.toml`, `python/src/pazair_verify/__init__.py` | PyPI `pazair-verify` | `python-v1.12.0` |

The packages count on their own: each has its own version.

## Every release

1. In a pull request, raise the version in every file of the table's second column. A test
   (`node --test .github/scripts/publish-plan.test.mjs`, run by CI) fails when two files of one package disagree.
2. Merge it. Watch the *publish* run under Actions: the job `plan` says for each package whether its version is
   already on the registry; `npm` or `pypi` then tests, builds and publishes what is missing, and tags the commit.
3. Check, from any machine:

```bash
npx pazair-verify@1.17.0 --version         # 1.17.0
pipx run pazair-verify --help              # usage, exit 0
npm view pazair-verify dist.attestations   # provenance present
```

A push to `main` that raises no version publishes nothing: the run says, for each package, that its version is already
on the registry, and ends green. A published version can never be replaced, only followed by a higher one.

If a release fails before it was published (a red test, a registry that did not answer), fix it on `main`: the next
push finds the version still missing and tries again. *Re-run failed jobs* on the run does the same for the same commit.

## A tag still works

```bash
git tag verify-v1.17.0 && git push origin verify-v1.17.0
```

A tag `verify-v…`, `issuer-v…` or `python-v…` publishes that one package from the tagged commit, with the same jobs and
steps. A tag whose number does not match the package fails before anything is published. A tag for a version the
registry already has (for example, one already released from `main`) publishes nothing and ends green. The tag the
workflow itself leaves after a release from `main` starts no second run: it is pushed with the workflow's own token.

## Once: connect the registries

**npm (the first version by hand, then trusted publishing)**

1. On npmjs.com, sign in with the Kula Labs account, two-factor on.
2. Publish the very first version of a new package from your machine, in its folder:
   `npm login`, then `npm publish --access public --provenance=false` (provenance only exists in CI).
3. On npmjs.com: the package → Settings → Trusted Publisher → GitHub Actions: organization `Kula-Labs`,
   repository `pazair`, workflow `publish-verify.yml`, *Allow npm publish* checked. From now on every release
   publishes from GitHub with provenance; no token exists that could leak. The connection must be used once
   within a few days of setting it up, or it lapses.

**PyPI (trusted publishing from the start, no token ever)**

1. On pypi.org, sign in with the Kula Labs account (two-factor on). Your account → Publishing → *Add a new
   pending publisher*: project `pazair-verify`, owner `Kula-Labs`, repository `pazair`, workflow
   `publish-verify.yml`, environment `pypi`.
2. On GitHub → Settings → Environments → New environment `pypi` (optionally: required reviewer = you, so no
   release goes out without a click). If the environment limits *deployment branches and tags*, `main` must be
   among them: a release from a merge runs on `main`, not on a tag. The job that uses the environment only starts when
   there is a version to publish, so a push that publishes nothing asks for no click.

**GitHub (the tag for the record)**

The publish jobs have `contents: write` for one thing: pushing the tag of a release from `main`. If a ruleset
restricts who may create tags `verify-v*`, `issuer-v*` or `python-v*`, GitHub Actions must be allowed to; otherwise the
package is published and the run then fails at the step that tags it. Once it is allowed, push that tag by hand: its
run finds the version on the registry and publishes nothing.

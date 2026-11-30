#!/usr/bin/env bash
# Leaves the tag of a release on the commit it was published from, for the record: verify-v1.16.0, issuer-v1.7.0,
# python-v1.12.0. Run by .github/workflows/publish-verify.yml after a release from main.
# The tag is pushed with the workflow's own token. A push made with that token starts no workflow run, so the tag does
# not publish the release a second time. A tag of that name that is already there is left as it is.
#   bash .github/scripts/tag-release.sh verify-v1.16.0
set -euo pipefail
tag="${1:?usage: tag-release.sh <tag>}"
if ! [[ "$tag" =~ ^(verify|issuer|python)-v[0-9]+\.[0-9]+\.[0-9]+[0-9A-Za-z.+-]*$ ]]; then
  echo "not a release tag: $tag" >&2
  exit 2
fi
commit="${GITHUB_SHA:-$(git rev-parse HEAD)}"
if git ls-remote --exit-code --tags origin "refs/tags/$tag" >/dev/null 2>&1; then
  echo "The tag $tag is already there. It is left as it is."
  exit 0
fi
git tag "$tag" "$commit"
git push origin "refs/tags/$tag"
echo "Tagged $commit as $tag."

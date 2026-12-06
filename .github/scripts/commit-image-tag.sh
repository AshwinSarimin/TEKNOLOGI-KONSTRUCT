#!/usr/bin/env bash
# Usage: commit-image-tag.sh <tag> [image]
# Without image: sets the tag of every Promise image (promises/*/promise.yaml
# and the notify-watcher Deployment). With image headlamp-plugin-kratix-console:
# sets only that image, in Headlamp's helm-values.yaml.
# Then commits the change to main, the same way TEKNOLOGI-BOOKTRADER commits
# its image tags. Argo CD rolls it out.
# Needs GH_TOKEN (a token of a GitHub App on the main ruleset's bypass list)
# and GITHUB_REPOSITORY; BOT_NAME and BOT_EMAIL set the commit author.
set -euo pipefail

tag="$1"
image="${2:-}"
case "$image" in
  "")
    files=(promises/*/promise.yaml tenants/platform/notify-watcher/base/configs/deployment.yaml)
    set_args=("$tag")
    what="Promise image"
    ;;
  headlamp-plugin-kratix-console)
    files=(tenants/platform/headlamp/base/helm-values.yaml)
    set_args=(--image "$image" "$tag")
    what="Headlamp plugin image"
    ;;
  *)
    echo "unknown image: $image" >&2
    exit 2
    ;;
esac

git config user.name "${BOT_NAME:-github-actions[bot]}"
git config user.email "${BOT_EMAIL:-41898282+github-actions[bot]@users.noreply.github.com}"
remote="https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"

# Another push to main may land first; retry on top of the new main.
for attempt in 1 2 3 4; do
  git fetch --quiet "$remote" main
  git reset --hard --quiet FETCH_HEAD

  python3 .github/scripts/set-image-tag.py "${set_args[@]}"

  if git diff --quiet -- "${files[@]}"; then
    echo "${what}s already use tag $tag; nothing to do."
    exit 0
  fi

  git add -- "${files[@]}"
  git commit --quiet -m "Set $what tag to $tag [skip ci]"
  if git push "$remote" HEAD:main; then
    exit 0
  fi
  echo "push failed (attempt $attempt), retrying" >&2
  sleep $((attempt * 2))
done

echo "could not push the image tag to main" >&2
exit 1

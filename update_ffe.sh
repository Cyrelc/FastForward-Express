#!/bin/bash
# Deploys the latest master on prod. Only reinstalls packages and rebuilds assets when the pulled commits touch them;
# pass --full to run every step anyway (e.g. to retry after a failed build).
#
# Stops at the first failing command, so a failed install or build is never followed by restarts.
set -euo pipefail

cd "$(dirname "$0")"

full=false
if [[ "${1:-}" == "--full" ]]; then
    full=true
fi

# Ask for the admin password once, up front; sudo remembers it for the restarts at the end
sudo -v

# A local edit to a tracked file would make the pull stop part-way (or need a merge), so refuse to start.
# Untracked files are left alone: they don't block a fast-forward unless the pull adds a file of the same name, and git
# refuses on its own in that case.
if ! git diff --quiet || ! git diff --cached --quiet; then
    echo "Tracked files have local changes on this server. Commit them upstream or restore them, then re-run:"
    git status --short --untracked-files=no
    exit 1
fi

old_head=$(git rev-parse HEAD)
git pull --ff-only origin master
new_head=$(git rev-parse HEAD)

if [[ "$old_head" == "$new_head" ]] && ! $full; then
    echo "Already up to date with origin/master - nothing to deploy. Use --full to run every step anyway."
    exit 0
fi

changed=$(git diff --name-only "$old_head" "$new_head")
echo "Deploying $(git rev-parse --short "$old_head")..$(git rev-parse --short "$new_head"):"
git log --oneline "$old_head..$new_head"

changed_matches() {
    $full || grep -qE "$1" <<<"$changed"
}

# PHP dependencies, exactly as locked (update would re-resolve versions on the server)
if changed_matches '^composer\.(json|lock)$'; then
    composer install --no-dev --optimize-autoloader
else
    echo "composer.lock unchanged - skipping composer install"
fi

# Node dependencies, exactly as locked. npm ci deletes node_modules first, so leftovers from a half-finished install
# (the ENOTEMPTY failure) can't break it, and unlike npm install it never rewrites package-lock.json
if changed_matches '^package(-lock)?\.json$' || [[ ! -d node_modules ]]; then
    npm ci
else
    echo "package-lock.json unchanged - skipping npm ci"
fi

# Front-end build. Skipped when no asset files changed, which also keeps a deploy of PHP-only changes from serving
# new PHP alongside old assets for the length of a build
if changed_matches '^(resources/assets/|vite\.config\.mjs$|package(-lock)?\.json$)'; then
    npm run prod
else
    echo "No asset changes - skipping npm run prod"
fi

# Laravel caches. Config is cleared rather than cached: app code still calls env() directly (Discord webhook, feedback
# mail address, ...), which returns null once config is cached. composer install's "artisan optimize" caches it, so
# this clear also undoes that. The application cache (cache:clear) is deliberately left alone.
php artisan config:clear
php artisan route:cache
php artisan view:cache
php artisan event:cache

# Queue workers pick up the new code once their current job finishes
php artisan queue:restart

# Restart Apache so mod_php drops any opcache'd code and re-reads config
sudo service apache2 restart

echo "Update complete: now at $(git log --oneline -1)"

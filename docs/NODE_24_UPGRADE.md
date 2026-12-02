# Node 18 → 24 upgrade runbook

Status: **branch `deps/node-24`, verified on dev 2026-12-02** (see "Local verification"). Prod is on Node 18.20.8.

## Why

- **Node 18 has been out of support since 2025-04-30.** No security fixes since then.
- **Prod isn't receiving Node updates at all.** Node comes from NodeSource (`nodejs: /usr/bin/node`), but the only entry in
  `/etc/apt/sources.list.d` is `nodesource.list.distUpgrade`. Ubuntu's release upgrader disables third-party repos that
  way, so NodeSource has been off since the move to Ubuntu 24.04.
- **Puppeteer 25+ needs Node ≥ 22.12** (see `docs/PUPPETEER_UPGRADE.md` on `deps/puppeteer-upgrade`, which builds on this).
- **Node 24 is the current LTS, supported until 2028-04-30.** Node 22 would only last until 2027-04-30.

Facts from prod (2026-12-02): `which -a node` → `/usr/bin/node`, `/bin/node`; v18.20.8, npm 10.8.2. `www-data` finds the
same binary, so there's one install to upgrade.

## Changes in this branch

| File | Change |
|---|---|
| `.nvmrc` | `24`: `nvm use` picks it up on dev |
| `package.json` | `"engines": { "node": ">=24 <25" }`: `npm install` warns (`EBADENGINE`) on the wrong Node. A warning, not an error. |
| `package.json` | `"name": "fastforward-express"`: without a name, npm writes the *folder* name into the lock, so a lock made in any other folder (a git worktree, say) showed as modified on prod. |
| `package-lock.json` | The same `engines` field and name, copied in by npm. Nothing else. |

No application code changes. Node runs in two places: the frontend build (`npm run prod`, Laravel Mix 6.0.49 / webpack
5.93 / Dart Sass, no native modules), and PDF rendering (Browsershot → `node` → Puppeteer 18).

## Local verification (do before prod)

Dev VM rules (`~/.claude/CLAUDE.md`): `free -h` first, one heavy thing at a time, renders under `timeout`.

1. `nvm install 24` (downloads from nodejs.org), then `nvm use` in this folder.
2. `npm install`. Check `git diff package-lock.json`: expect only the `engines` field on the root entry. Note it if npm
   rewrites more, such as the lockfile version, because prod would do the same. Run it under Node 24 (`nvm use`
   first): npm 7 (Node 15) rewrites the lock with stale `"peer": true` flags.
3. `npm run prod`, and check the app loads and works in the browser.
4. One PDF of each kind, rendered the way the server runs it (`aa-exec -p unconfined --`), with `CHROME_PATH` set:
   multi-invoice print, bill print, manifest print. This is **Puppeteer 18 on Node 24**, the combination prod runs between
   this upgrade and the Puppeteer one.
5. Switch the dev server to Node 24 too: `nvm alias default 24`, then restart `artisan serve`. It currently gets nvm's
   v15. A plain shell gets `/usr/local/bin/node` v14, a leftover symlink into a global npm `node` package; remove it so
   nothing picks it up by accident.

Results (2026-12-02, Node 24.23.0 / npm 11.21.3):

- Rebased onto master after `fix/remove-unneeded-peer-packages` (45bd6447), so a plain `npm install` works; no
  `--legacy-peer-deps`. Fresh install from the lock: 1342 packages, no new resolutions. Lock diff: the 3 `engines`
  lines only.
- npm 11 prints `install-scripts ... not yet covered by allowScripts` for `core-js` and `puppeteer`. It's a warning:
  both scripts still ran (Puppeteer 18 downloaded its Chromium as before, which the app doesn't use since `CHROME_PATH`
  is set).
- `npm run prod`: compiled with no warnings in 1:52, peak memory 2.5 GB. (Earlier run, before the rebase: the PDF
  stylesheets come out rule-for-rule the same as the Node 18 build; only the minifier's property order differs.)
- PDFs with Puppeteer 18 + Node 24 + `CHROME_PATH=/opt/google/chrome/chrome`, run under `aa-exec -p unconfined`: 3
  invoices merged (4.1s). Before the rebase also: one bill (1.1s), 2 manifests merged (2.4s, per-manifest
  "Page X of Y" intact).

## Prod upgrade

Do this **before** pulling the branch (the branch only adds the version pins). Takes ~10 minutes; the app stays up, and
only the JS/CSS rebuild touches what users see.

```
# 1. Record the current state
node -v; npm -v; apt-cache policy nodejs | head -3

# 2. Back up the built frontend (not in git) so a rollback doesn't need a rebuild
cd /var/www/FastForward-Express
mkdir -p ~/node18-backup
cp -a public/compiled_js public/css public/mix-manifest.json ~/node18-backup/

# 3. Remove the leftover disabled repo and add NodeSource's Node 24 repo (their documented manual setup)
sudo rm /etc/apt/sources.list.d/nodesource.list.distUpgrade
sudo install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | sudo gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" \
  | sudo tee /etc/apt/sources.list.d/nodesource.list

# 4. Upgrade (same package name, so this replaces 18 in place; npm comes with it)
sudo apt update
apt-cache policy nodejs | head -3        # Candidate should be 24.x ...nodesource
sudo apt install nodejs

# 5. Both users must see 24
node -v; npm -v
sudo -u www-data env PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin bash -c 'node -v'
```

Then rebuild with the **current** code. Run these by hand the first time, not through `update_ffe.sh`, which carries on
past npm errors:

```
cd /var/www/FastForward-Express
rm -rf node_modules
npm install          # read the output; any ERR! means stop and roll back
                     # (an "install-scripts ... allowScripts" warning from npm 11 is expected and harmless)
git diff --stat package-lock.json   # expect nothing. If it shows changes, send the diff before going on
npm run prod
```

**Test:**
- Hard-refresh the app (Ctrl+Shift+R). Open bills, invoices and manifests; the tables and forms work.
- Print 3+ invoices, one bill, and 2+ manifests.
- Check the queue workers and the scheduler aren't affected. They're PHP, but `sudo supervisorctl status` costs nothing.

Then deploy branch `deps/node-24` the normal way (`update_ffe.sh`).

## Rollback

Frontend only: `cp -a ~/node18-backup/* public/`. The previous JS/CSS is back immediately.

Node itself:
```
sudo sed -i 's/node_24.x/node_18.x/' /etc/apt/sources.list.d/nodesource.list
sudo apt update
sudo apt install --allow-downgrades nodejs=18.20.8-1nodesource1
node -v
cd /var/www/FastForward-Express && rm -rf node_modules && npm install && npm run prod
```
The exact version string comes from `apt-cache policy nodejs` after `apt update`. NodeSource still serves the Node 18
repo, but it gets no updates.

## After

Delete `~/node18-backup` once a week or so has gone by without problems. NodeSource is now an active repo, so
`sudo apt upgrade` keeps Node 24 patched. To include it in `unattended-upgrades`, add `"nodesource:nodistro";` to
`Allowed-Origins`. Check with `apt-cache policy nodejs` first, because the origin label NodeSource publishes can change.

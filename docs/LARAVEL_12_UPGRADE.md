# Laravel 11 → 12 upgrade runbook

Status: **merged to master, not deployed.** Prod is on 11.57.2 (PHP 8.4). Target: Laravel 12.74.0.

Laravel 11's security support ended 2026-03-12. Laravel 12's ends **2027-02-24**, so plan 12 → 13 soon after this.

## Changes

| File | Change |
|---|---|
| composer.json | laravel/framework `^12.0`, spatie/laravel-query-builder `^6.0` (5 won't install on 12), phpunit/phpunit `^11.0` (dev; needed by the Collision that supports 12) |
| composer.lock | Only the packages under "What moved" |
| phpunit.xml | Removed the "Laravel Test Suite" suite, which overlapped Unit and Feature: PHPUnit 10 ran every test twice, PHPUnit 11 warns. Test counts before this are doubled. |

No application code changed. No migrations. No JavaScript packages moved.

### What moved

- Majors: laravel/framework 11.57.2 → 12.74.0, spatie/laravel-query-builder 5.8.0 → 6.4.4, and (dev only)
  phpunit/phpunit 10.5 → 11.5 with its phpunit/* and sebastian/* packages.
- Minors: laravel/tinker 2.9 → 2.11, laravel/ui 4.5 → 4.6, nunomaduro/collision 8.5 → 8.9, spatie/laravel-activitylog
  4.8 → 4.12, spatie/laravel-pdf 1.4 → 1.9, spatie/laravel-package-tools, league/uri, league/uri-interfaces,
  nikic/php-parser.
- Added: symfony/polyfill-php84, staabm/side-effects-detector (dev). Removed: none.
- Unchanged: Stripe, Cashier, Browsershot, the PDF merger, Pusher, permissions, Sanctum.

## Breaking changes checked against this app

| Change | Affects us? |
|---|---|
| Any login replaces the CSRF token (`SessionGuard`; not in the guide) | **Slightly.** Login already did. Impersonating reloads its own tab, but another open tab can't save until refreshed. |
| `$request->merge()` expands dotted keys (guide only mentions `mergeIfMissing`) | No. All three callers use plain names. |
| Queue payloads gain `createdAt` and `delay` (not in the guide) | No. Job data is identical and unserializes both ways. |
| Query builder 6: typed signatures | No. All 11 custom filters are compatible. |
| Local disk root moves to `storage/app/private` | No. `config/filesystems.php` sets the root. |
| Routes sharing a name | No duplicates. |
| `image` rule rejects SVG; UUIDv7; Concurrency; schema inspection; database and token repository constructors | Not used. |
| Container respects null class defaults | No constructor affected. |
| Carbon 3, PHP 8.2+ | Already in place. |

## Verified

- Full suite on this branch: 141 tests pass (master's code; no deprecations).
- `composer audit`: the 5 laravel/framework advisories are gone. 6 for Browsershot 4 remain (fixed in 5, separate work).
- 828 page requests on 11 and 12 over the same data, as a superadmin, driver, account user and guest (with the ratesheet
  work applied): same status and same SQL on every one. This is the check that would have caught the Laravel 11 bug.
- Activity log rows, the invoice email, and invoice and manifest PDFs and zips match between versions.
- Checked by hand on dev. Google Maps pages (ratesheet map, dispatch map, address autocomplete) could not be: the dev key
  had expired. Ratesheet data was identical on 11 and 12 for all six ratesheets.
- Not covered: real Stripe calls.

## Check by hand

- log in and out; reset a password; impersonate and unimpersonate
- accounts list and the dashboard chart
- filters on the bills, invoices and manifests lists
- create and edit a bill, an account and an employee
- print and download an invoice and a manifest
- dispatch: a bill change shows up live (Pusher)
- on prod after deploying: a ratesheet map, the dispatch map and address autocomplete

## Deploy to prod

```bash
# Pre-flight
php -v                                    # 8.4
cd /var/www/FastForward-Express
git rev-parse HEAD > ~/pre-l12-commit.txt
tar czf ~/pre-l12-vendor.tgz vendor       # fast rollback
mysqldump FastForwardExpress | gzip > ~/pre-l12-db.sql.gz

php artisan down
# Drain the queue. Workers pause in maintenance mode, so stop them and drain by hand with --force.
sudo supervisorctl stop 'laravel-queue:*'
php artisan queue:work --force --stop-when-empty
php artisan tinker --execute="echo DB::table('jobs')->count();"   # 0, or only jobs delayed for later (invoice emails)

git pull origin master
composer check-platform-reqs --lock --no-dev       # every line must say success
composer install --no-dev --optimize-autoloader    # post-install runs `artisan optimize`
php artisan migrate:status                         # expect nothing pending
php artisan optimize:clear && php artisan optimize

sudo systemctl reload apache2
sudo supervisorctl start 'laravel-queue:*'
php artisan up
php artisan --version                              # Laravel Framework 12.74.0
```

Afterwards: load a bill, print an invoice, and watch the logs for a day.

**Rollback:** `php artisan down`, stop the workers, `git checkout $(cat ~/pre-l12-commit.txt)`,
`rm -rf vendor && tar xzf ~/pre-l12-vendor.tgz`, `php artisan optimize:clear && php artisan optimize`, reload Apache,
start the workers, `php artisan up`. No schema changes, so the database doesn't need restoring.

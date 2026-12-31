This is a Blood package (`package.blood` + `.blood` files).
Run `blood guide` for syntax/laws, `blood guide std` for typed stdlib signatures, and `blood guide list` for all topics.
Run `blood check` and `blood test` after edits (both auto-sync disk).
After changing rules in `game.blood`, change `site/api/private/replay.php` to match and run `node tests/replay.test.mjs`.
After changing anything under `site/`, run `node tools/version.mjs`.

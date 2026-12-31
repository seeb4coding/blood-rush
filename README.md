# Blood Rush: Survive the Infection

[![Built with Blood](https://img.shields.io/badge/Built_with-Blood-DC143C?style=for-the-badge)](https://github.com/anomalyco/blood)
[![Play now](https://img.shields.io/badge/Play-Now-F5A623?style=for-the-badge)](https://seeb4coding.in/game/blood/)
[![Build status](https://img.shields.io/github/actions/workflow/status/seeb4coding/blood-rush/build.yml?branch=main&style=for-the-badge)](https://github.com/seeb4coding/blood-rush/actions/workflows/build.yml)
[![MIT license](https://img.shields.io/badge/License-MIT-2EA44F?style=for-the-badge)](LICENSE)

![WebAssembly](https://img.shields.io/badge/WebAssembly-654FF0?style=for-the-badge&logo=webassembly&logoColor=white)
![WebGL2](https://img.shields.io/badge/WebGL2-990000?style=for-the-badge&logo=webgl&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![PHP](https://img.shields.io/badge/PHP-777BB4?style=for-the-badge&logo=php&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?style=for-the-badge&logo=sqlite&logoColor=white)

![Blood Rush](site/cover.jpg)

A free browser game where you play an antivirus cell inside an infected vein. Dash through viruses before they split, and dash on the heartbeat to hit harder.

**[▶ Play it now](https://seeb4coding.in/game/blood/)** – no download, no account, on computers and phones.

**Built with the [Blood](https://github.com/anomalyco/blood) programming language.** The game's rules, scenery and story are written in Blood and run in the browser as WebAssembly. See more projects at [Built with Blood](https://buildwithblood.com/).

## How to play

| Action | Keyboard and mouse | Touch |
| --- | --- | --- |
| Move | Mouse, `WASD` or arrow keys | Drag a thumb anywhere |
| Dash | `Space` or click | Tap **Dash** |
| Pause | `Esc` | |

- Touching a virus when you aren't dashing costs one of your 3 lives.
- Dash when the ring around your cell turns gold to go further and build a combo.
- Every fifth combo releases an antibody pulse that kills nearby viruses.
- Viruses split in two. If 40 are alive at once, the infection wins.

### Modes

- **Classic:** survive 90 seconds, with a boss in the final 20.
- **Daily:** everyone plays the same run. A new one starts at midnight UTC.
- **Endless:** play until you lose, with a boss every minute.

### Viruses

| Virus | What it does | How to beat it |
| --- | --- | --- |
| Common (green) | Drifts towards you and splits | Any dash |
| Armoured (orange) | Bounces off dashes made off the beat | A gold dash or an antibody pulse |
| Hunter (violet) | Chases you quickly, never splits | Any dash |
| Boss (purple) | Keeps releasing new viruses | 8 dashes, or 4 gold ones |

## How it's built

- **Game logic:** the rules, scenery and story are written in [Blood](https://github.com/anomalyco/blood) 0.0.26 and compiled to WebAssembly. A run is fixed by its seed and inputs.
- **Graphics:** WebGL2, with the game scene computed in shaders.
- **Sound:** synthesized in the browser, with no audio files.
- **Page:** plain JavaScript, HTML and CSS, with no framework.
- **Scores:** a small PHP and SQLite API that replays each run on the server to check its score.

## Build it yourself

`site/rush.wasm` isn't in the repo, so a fresh clone needs building before it will run.

You need Blood 0.0.26, Clang and `wasm-ld` (the automated build uses version 18 of both), and Node.js. PHP 8.1 or later with `pdo_sqlite` is needed for the score API and its tests.

```sh
blood build rush.web_root --emit cdylib --target wasm32-unknown-unknown -o site/rush.wasm
node tools/version.mjs
```

Then serve the `site` folder with any web server, for example:

```sh
php -S localhost:8000 -t site
```

Open http://localhost:8000. The game plays this way, but online scores need Apache, as described below.

## Tests

```sh
blood check
blood lint
blood test
node tests/web.test.mjs
node tests/replay.test.mjs
node tests/api.test.mjs
```

If you change the rules in `game.blood`, make the same change in `site/api/private/replay.php`. After changing anything under `site/`, run `node tools/version.mjs`.

## Hosting

Upload the built `site` folder to an Apache host with PHP, `pdo_sqlite`, `mod_rewrite` and `.htaccess` files enabled.

By default the score database is created in `site/api/private/`, which `.htaccess` blocks from the web. Where your host allows it, set the `RUSH_DB` environment variable to a path outside the web root instead.

The live game runs at [seeb4coding.in/game/blood](https://seeb4coding.in/game/blood/). GitHub Pages can't run PHP, so it isn't used. The workflow in `.github/workflows/build.yml` only builds and tests the game on each push to `main` and on pull requests.

## Project layout

| Path | What it holds |
| --- | --- |
| `game.blood` | The rules of the game |
| `scene.blood`, `story.blood` | Living scenery, and the opening and ending |
| `web.blood` | The functions the web page calls |
| `*_tests.blood`, `tests/` | Tests |
| `site/` | The web page |
| `site/api/` | The score API |
| `tools/version.mjs` | Updates file versions so browsers don't use old code |

## Credits

Created by **[Nandhakumar](https://github.com/Nandha21028)** and **Sweetan**. Powered by [SeeB4Coding](https://seeb4coding.in/).

## License

[MIT](LICENSE). The fonts in `site/fonts/` (Exo 2 and Instrument Sans) keep their own license, the SIL Open Font License.

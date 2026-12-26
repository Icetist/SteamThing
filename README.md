# SteamThing

SteamThing loads themes and plugins into the Steam client on Windows. It works in the normal desktop window and in Big Picture, so one program covers what would otherwise take Millennium on one side and Decky on the other. Themes made for Millennium and for Decky's CSS Loader both load as they are.

It is a single Rust executable that talks to Steam through Steam's own remote debugging port. It doesn't inject a DLL, and there is no Python, Lua or local web server behind it.

* [Features](#features)
* [Installation](#installation)
* [Usage](#usage)
* [What's in the repo](#whats-in-the-repo)
* [Why shouldn't I use SteamThing?](#why-shouldnt-i-use-steamthing)
* [Security](#security)
* [Writing plugins](docs/plugins.md)
* [Building and testing](#building-and-testing)

## Features

* Reads Millennium themes (`skin.json`) and CSS Loader themes (`theme.json`), including their options, and you can have several on at once.
* Translates Steam's class names when a theme loads, so older themes survive Steam renaming everything.
* Installs themes from GitHub or from the CSS Loader store by name.
* Applies a theme or plugin again as soon as you save one of its files.
* Has a settings panel inside Steam, for desktop and Big Picture.
* Undoes its changes to the Steam folder with one command.
* Idles at about 8.5 MB of memory with no measurable CPU time in the end-to-end test. The executable is 1 MB.

## Installation

There are no prebuilt binaries yet, so you need [Rust](https://rustup.rs) with the MSVC toolchain.

If you use Millennium, close Steam and turn it off first by renaming `wsock32.dll` in the Steam folder and `version.dll` in both `bin\cef\cef.win64` and `bin\cef\cef.win7x64`. Steam's debugging port stays closed while the first one is loaded. If you leave the other two, Steam waits about half a second for every local file it opens.

```powershell
git clone https://github.com/Icetist/SteamThing
cd SteamThing
cargo build --release
Set-Alias steamthing .\target\x86_64-pc-windows-msvc\release\steamthing.exe
steamthing setup
```

Restart Steam once, then start `steamthing`. It has no window and no tray icon. It waits for Steam, and connects when Steam opens.

To use the theme and plugins from this repo, copy them over and turn on the ones you want:

```powershell
Copy-Item -Recurse themes\* $env:APPDATA\SteamThing\themes
Copy-Item -Recurse plugins\* $env:APPDATA\SteamThing\plugins
steamthing theme on Mica
steamthing plugin on big-picture
```

## Usage

Settings are under SteamThing in the menu you get from the Steam logo. `Ctrl+Shift+K` opens the same panel, and it's the only way in from Big Picture. If SteamThing is already running, starting it again shows a small menu where you can switch themes and plugins, make it start with Windows, or quit.

You can also do most of it from a terminal:

```powershell
steamthing list                      # what's installed, and what's on
steamthing theme on "Art Hero"
steamthing plugin off store-prices
steamthing install owner/repo        # a theme or plugin from GitHub
steamthing install "Art Hero"        # a theme from the CSS Loader store, exact name
steamthing import-millennium         # copy your Millennium themes, options and quick CSS
steamthing quit
steamthing uninstall                 # undo setup, keep your themes
```

Themes and plugins live in `%APPDATA%\SteamThing`. For a quick tweak, put CSS in `quick.css` in that folder and it applies everywhere.

When you write your own CSS, use readable class names like `.steamdesktop_TopBar`. The full list for your version of Steam is in `%LOCALAPPDATA%\SteamThing\classes.txt`.

## What's in the repo

### Mica

A black desktop theme with a slim side rail. Open a game's page, or rest the pointer on its cover, and its art fades in behind the window. A collection goes round the art of its most played games. The arrow keys walk over the covers in the library and in your collections, and `Enter` opens the selected one. The settings panel has options for the shade, accent color, corner radius and rail labels, and for bringing back What's New and the Add shelf button, which are hidden by default.

The rail also lists the installed games you played last. Click one for its page, double-click to play; a green dot means it's running. Below them are the number of friends online, which turns green when someone is in a game, and a ring around the download button that fills up as the download goes. Right-click that button to pause or resume. Resting on Store, Library, Community or Activity opens Steam's own menu for it, and right-clicking opens it straight away.

The store and the community pages get the same black look, with the game's art behind the top of its store page.

### big-picture

Replaces Big Picture with one row of covers over the selected game's art. It has its own pages for details, trailers, screenshots, achievements, friends' activity, news and the store, and it plays its own startup movie.

| Key | Action |
|---|---|
| `Enter` | Play or install |
| `Q` / `E` | Previous or next tab |
| `T` | Pick one of your Steam collections |
| `X` / `Y` | Details / game options |
| `Tab` | Spotlight, or search when held |
| `M` | Menu, or settings when held |
| `Esc` | Back, or the menu on the first page |
| `F11` | Open Big Picture from the desktop, or go back to it |

The first tab shows your favorites. You can point it at any collection with "First tab" in the settings.

### Smaller plugins

* `steamgriddb` lets you change a game's cover, hero or logo from the gear menu on its page. It needs a free [SteamGridDB](https://www.steamgriddb.com) API key.
* `trailers-times` adds two cards to the game page, one with the store trailers and one with how long the game takes to finish. The times come from IGDB and need a free key, see [below](#getting-an-igdb-key).
* `game-info` shows the review score, Metacritic score and install size, with links to HowLongToBeat, PCGamingWiki and SteamDB.
* `store-prices` shows the lowest price ever and the best price now on store pages, from CheapShark, in US dollars.
* `library-first` opens Steam on your library when you close the window and come back.

### Getting an IGDB key

1. Sign in at [dev.twitch.tv/console](https://dev.twitch.tv/console). Twitch asks for two-factor sign-in.
2. Register an application with the redirect URL `http://localhost`, the category Application Integration and the client type Confidential.
3. Press New Secret, then paste the client ID and secret into the plugin's settings in SteamThing.

I would have used HowLongToBeat, but it doesn't allow apps to read its site.

## Why shouldn't I use SteamThing?

* You're on Linux, macOS or a Steam Deck. It only runs on Windows.
* You depend on a Decky or Millennium plugin. Only themes load unchanged. Plugins have to be ported to [SteamThing's format](docs/plugins.md).
* Your CSS Loader theme uses `flags`, which SteamThing ignores.
* Your Millennium theme runs JavaScript on the store or community pages. Theme scripts only run in Steam's own windows.
* You want something that has been used on a lot of machines. This hasn't, and controller input in the new Big Picture has had little testing.

Steam updates can also break any theme or plugin that depends on how Steam is built, and that includes the ones here.

## Security

SteamThing turns on Steam's remote debugging switch, the same one Decky uses. While Steam is open, any program running under your Windows account can control the Steam client through port 8080. The port isn't reachable from the network, and Steam refuses connections from browsers.

Plugins, and themes that contain JavaScript, run inside your logged-in Steam client. Only install ones you trust. A plugin has to list the sites it connects to, but plugins share one environment, so treat that as protection against mistakes and not against a malicious plugin.

Plugin settings, including API keys, are stored unencrypted in `%APPDATA%\SteamThing\config.json`.

## Building and testing

```powershell
cargo build --release
cargo test --target-dir target/test
node tests/e2e.mjs
node tests/library-first.mjs
node tests/big-picture-store.mjs
node tests/shortcut.mjs
node tests/square-art.mjs
node tests/page-plugins.mjs
node tests/mica-background.mjs
node tests/mica-keys.mjs
node tests/mica-rail.mjs
```

The end-to-end test starts headless Chrome as a stand-in for Steam, so it needs Chrome and Node 22 or later. Steam itself can stay closed.

`node tests/preview-big-picture.mjs serve` opens the Big Picture interface with made-up games, which is handy when you're working on it. `steamthing bench` times loading and applying the themes you have on.

## Credits

* [Selene](https://github.com/mattxslv/Selene) by mattxslv, the inspiration for the Big Picture interface. Two of the interface sounds are Selene's (MIT, see [NOTICE.md](plugins/big-picture/NOTICE.md)).
* [Harmony](https://github.com/darklinkpower/Harmony) by darklinkpower, a Playnite theme that inspired the look of Mica
* [Millennium](https://github.com/SteamClientHomebrew/Millennium) and [CSS Loader](https://github.com/suchmememanyskill/SDH-CssLoader), whose theme formats SteamThing reads
* [SteamGridDB](https://www.steamgriddb.com), [IGDB](https://www.igdb.com) and [CheapShark](https://www.cheapshark.com) for the data

SteamThing is not affiliated with Valve.

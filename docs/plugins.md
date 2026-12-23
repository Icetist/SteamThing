# Writing plugins

A plugin is a folder in `%APPDATA%\SteamThing\plugins` with a `plugin.json` and some JavaScript or CSS. `examples/plugins/clock` is about as small as they get and makes a good starting point.

Save any file in the folder and the plugin restarts on its own.

## plugin.json

| Field | Meaning |
|---|---|
| `name`, `version`, `author`, `description` | Shown in the settings panel. |
| `scripts` | List of `{ "match": [...], "src": "file.js", "world": "isolated" or "main" }`. `src` can also be a list of files. They are joined in that order and share one scope. |
| `css` | List of `{ "match": [...], "src": "file.css" }`. `src` can be a list here too. |
| `settings` | List of `{ "name", "label", "description", "default", "values", "secret" }`. With `values` the setting is a list of choices, without it free text. |
| `startup_movie` | A `.webm` in the plugin's folder that Big Picture plays when it starts, as long as the plugin is on. A movie you put there yourself is never replaced. |
| `permissions.http` | Hosts that `steamthing.fetch` may reach, such as `"api.example.com"` or `"*.example.com"`. |

Read settings from `steamthing.settings`. The plugin restarts when one changes. If another plugin already has the same setting, add `"same_as": "other-plugin"` and an empty value is filled in from there.

## Choosing windows

Each `match` entry is one of these:

* a regex tested against the window's title and URL, such as `^Steam$`, `^QuickAccess_` or `https://store\\.steampowered\\.com/app/`
* a CSS selector, such as `.friendsui-container`

Scripts run in an isolated world by default. Set `"world": "main"` to reach Steam's own globals, such as `SteamClient`. That only works in Steam's windows, not on web pages. For background logic, use it with `^SharedJSContext$`.

## Scripts

A script is the body of an async function. Return a function and SteamThing calls it when the plugin is turned off or edited, so you can clean up.

Readable class names such as `.appdetailsheader_Container` are translated in scripts as well as in CSS.

```js
await steamthing.storage.get()            // this plugin's saved value, or null
await steamthing.storage.set({ any: 1 })
const r = await steamthing.fetch(url, { method, headers, body })  // no CORS; r.ok, r.status, await r.json()
const p = await steamthing.fetch(url, { base64: true })  // for images: await p.text() is base64
const steam = await steamthing.steam()    // main world: window with SteamClient and appStore, once Steam has made them
steamthing.url('picture.png')             // address of a file in this plugin's folder, for <img>, fetch and CSS
steamthing.log('text')                    // %LOCALAPPDATA%\SteamThing\log.txt
```

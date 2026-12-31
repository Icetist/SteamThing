// The install script, against stand-in folders and a stand-in release: node tests/install.mjs [path to steamthing.exe]
import { execFileSync, spawnSync } from 'node:child_process'; import { createHash } from 'node:crypto';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict'; import test, { after } from 'node:test';

const root = fileURLToPath(new URL('..', import.meta.url)), EXE = path.resolve(process.argv[2] ?? path.join(root, 'target/x86_64-pc-windows-msvc/release/steamthing.exe'));
const SCRIPT = fs.readFileSync(path.join(root, 'install.ps1'), 'utf8'), SYSTEM = path.join(process.env.SystemRoot, 'System32'), UNUSED_PORT = 9395;
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'steamthing-install-'))), KEY = `HKCU:\\Software\\SteamThingTest-${process.pid}`;
// Into a file, because the SteamThing it starts would hold a pipe open.
const powershell = (script) => {
  const file = path.join(tmp, 'said.txt'), out = fs.openSync(file, 'w');
  spawnSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(`$ProgressPreference='SilentlyContinue'\n${script}`, 'utf16le').toString('base64')], { stdio: ['ignore', out, 'ignore'], windowsHide: true, timeout: 60000 });
  fs.closeSync(out); return fs.readFileSync(file, 'utf8');
};
const stopAll = () => powershell(`Get-Process steamthing -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '${tmp}\\*' } | Stop-Process -Force -PassThru | Wait-Process -Timeout 10`);

after(() => { stopAll(); powershell(`Remove-Item '${KEY}' -Recurse -ErrorAction SilentlyContinue`); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 }); });

/// A release as scripts/package.mjs makes it, with small themes.
function release(name, change = () => {}) {
  const dir = path.join(tmp, name), files = path.join(dir, 'files');
  for (const [file, text] of [['themes/Mica/skin.json', '{"name":"Mica"}'], ['themes/Other/skin.json', '{"name":"Other"}'], ['plugins/big-picture/plugin.json', '{"name":"Big","scripts":[]}']]) { fs.mkdirSync(path.join(files, path.dirname(file)), { recursive: true }); fs.writeFileSync(path.join(files, file), text); }
  fs.copyFileSync(EXE, path.join(files, 'steamthing.exe'));
  const zip = path.join(dir, 'SteamThing.zip'); execFileSync(path.join(SYSTEM, 'tar.exe'), ['-a', '-cf', zip, '-C', files, 'steamthing.exe', 'themes', 'plugins']);
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify({ version: '9.9.9', sha256: createHash('sha256').update(fs.readFileSync(zip)).digest('hex') }));
  change(zip);
  return pathToFileURL(dir).href;
}
/// Runs the script as `irm ... | iex` does, with stand-ins for everything that belongs to the user.
function install(home, from, { steam = true } = {}) {
  const at = path.join(tmp, home); fs.mkdirSync(path.join(at, steam ? 'steam/steamui' : '.'), { recursive: true });
  const values = { release: `'${from}'`, dir: `'${at}\\app'`, mine: `'${at}\\home\\roaming'`, run: `'${KEY}\\${home}'`, options: `@('--home','${at}\\home','--steam','${at}\\steam','--port','${UNUSED_PORT}','--assume-closed')` };
  let script = SCRIPT;
  for (const [name, value] of Object.entries(values)) { const line = new RegExp(`^  \\$${name} = .*$`, 'm'); assert.match(script, line); script = script.replace(line, () => `  $${name} = ${value}`); }
  assert.doesNotMatch(script, /APPDATA|CurrentVersion|https:\/\/github/, 'nothing of the user is left in the script');
  const said = powershell(`@'\n${script}\n'@ | Invoke-Expression; "alias: $((Get-Alias steamthing -ErrorAction SilentlyContinue).Definition)"; "starts: $((Get-ItemProperty '${KEY}\\${home}' -ErrorAction SilentlyContinue).SteamThing)"; "runs: $(@(Get-Process steamthing -ErrorAction SilentlyContinue | Where-Object Path -eq '${at}\\app\\steamthing.exe').Count)"`);
  const config = path.join(at, 'home/roaming/config.json');
  return { at, said, config: fs.existsSync(config) ? JSON.parse(fs.readFileSync(config, 'utf8')) : null };
}

const good = release('release');

test('installs, turns on the theme and Big Picture, starts and starts with Windows', () => {
  const { at, said, config } = install('fresh', good);
  assert.match(said, /SteamThing is installed/, said);
  assert.deepEqual([config.themes, config.plugins], [['Mica'], ['big-picture']]);
  assert.deepEqual(fs.readdirSync(path.join(at, 'home/roaming/themes')).sort(), ['Mica', 'Other']);
  assert.ok(fs.existsSync(path.join(at, 'steam/.cef-enable-remote-debugging')));
  assert.equal(fs.readdirSync(path.join(at, 'steam/steamui')).length, 3);
  assert.ok(said.includes(`starts: "${at}\\app\\steamthing.exe"`) && said.includes(`alias: ${at}\\app\\steamthing.exe`) && said.includes('runs: 1'), said);
});

test('a second time changes nothing for the worse', () => {
  stopAll();
  const { at, said, config } = install('fresh', good);
  assert.match(said, /SteamThing is installed/, said);
  assert.deepEqual(config.themes, ['Mica']);
  assert.deepEqual(fs.readdirSync(path.join(at, 'home/roaming/themes')).sort(), ['Mica', 'Other'], 'no themes folder within the themes folder');
});

test('stops at a damaged or missing download, before anything is set up', () => {
  for (const [name, from, why] of [['damaged', release('cut', (zip) => fs.truncateSync(zip, fs.statSync(zip).size - 5000)), /damaged/], ['missing', pathToFileURL(path.join(tmp, 'nowhere')).href, /could not be downloaded/]]) {
    const { at, said, config } = install(name, from);
    assert.match(said, /SteamThing is not installed/, said); assert.match(said, why);
    assert.doesNotMatch(said, /is installed and/);
    assert.equal(config, null); assert.ok(!fs.existsSync(path.join(at, 'steam/.cef-enable-remote-debugging'))); assert.match(said, /starts: \r?\nruns: 0/);
  }
});

test('stops as soon as the program cannot set itself up', () => {
  const { said, config } = install('refused', good, { steam: false });
  assert.match(said, /SteamThing is not installed: steamthing setup did not work/, said); assert.match(said, /starts: \r?\nruns: 0/);
  assert.equal(config, null);
});

test('the command in the README survives being sent through a chat', () => {
  const command = /```powershell\r?\n(irm [^\r\n]+)\r?\n```/.exec(fs.readFileSync(path.join(root, 'README.md'), 'utf8'))?.[1];
  assert.equal(command, 'irm https://raw.githubusercontent.com/Icetist/SteamThing/main/install.ps1 | iex');
  assert.doesNotMatch(command, /[\\*_~`"'$<>]/);
  assert.match(SCRIPT, /^[\x09\x0a\x0d\x20-\x7e]+$/, 'only plain characters, which no download can garble');
});

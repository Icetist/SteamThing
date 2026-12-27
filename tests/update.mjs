// Automatic updates, with a folder standing in for GitHub: node tests/update.mjs [path to steamthing.exe]
import { execFile, execFileSync, spawn } from 'node:child_process'; import { createHash } from 'node:crypto';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { promisify } from 'node:util';
import assert from 'node:assert/strict'; import { after, describe, test } from 'node:test';

const EXE = path.resolve(process.argv[2] ?? 'target/x86_64-pc-windows-msvc/release/steamthing.exe');
const TAR = path.join(process.env.SystemRoot, 'System32/tar.exe'), UNUSED_PORT = '9394';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'steamthing-update-'));
const run = async (exe, args) => (await promisify(execFile)(exe, args, { windowsHide: true })).stdout.trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
async function until(what, f, ms = 60000) {
  let err;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { try { const v = await f(); if (v) return v; } catch (e) { err = e; } }
  throw new Error(`timed out: ${what} (last: ${err})`);
}

const OLD = execFileSync(EXE, ['version'], { encoding: 'utf8' }).trim(), NEW = OLD.replace(/\d/g, '9');
// The same program with another version number stands in for the next release.
const oldProgram = fs.readFileSync(EXE), newProgram = Buffer.from(oldProgram.toString('latin1').replaceAll(OLD, NEW), 'latin1');

const shippedOld = { 'themes/Look/theme.json': '{"name":"Look 1"}', 'themes/Look/gone.css': 'a{}', 'plugins/kept/plugin.json': '{"name":"Kept 1"}', 'plugins/edited/plugin.json': '{"name":"Edited 1"}', 'plugins/removed/plugin.json': '{"name":"Removed 1"}' };
const shippedNew = { 'themes/Look/theme.json': '{"name":"Look 2"}', 'plugins/kept/plugin.json': '{"name":"Kept 2"}', 'plugins/edited/plugin.json': '{"name":"Edited 2"}', 'plugins/removed/plugin.json': '{"name":"Removed 2"}', 'plugins/added/plugin.json': '{"name":"Added 2"}' };

/** An installed copy with its own home, and a folder that answers like GitHub. */
function setUp(name, { program = newProgram, tag = `v${NEW}`, digest, config = {} } = {}) {
  const home = path.join(tmp, name), app = path.join(home, 'app'), site = path.join(home, 'site'), pack = path.join(home, 'pack'), roaming = path.join(home, 'roaming');
  fs.mkdirSync(path.join(home, 'steam/steamui'), { recursive: true });
  for (const [f, text] of Object.entries(shippedOld)) { put(path.join(app, f), text); put(path.join(roaming, f), text); }
  put(path.join(roaming, 'plugins/edited/mine.css'), 'b{}'); fs.rmSync(path.join(roaming, 'plugins/removed'), { recursive: true });
  put(path.join(roaming, 'config.json'), JSON.stringify({ themes: ['Look'], plugins: ['kept'], ...config }));
  const exe = path.join(app, 'steamthing.exe'); fs.writeFileSync(exe, oldProgram);
  for (const [f, text] of Object.entries(shippedNew)) put(path.join(pack, f), text);
  put(path.join(pack, 'steamthing.exe'), program); fs.mkdirSync(site);
  execFileSync(TAR, ['-a', '-cf', path.join(site, 'SteamThing.zip'), '-C', pack, 'steamthing.exe', 'themes', 'plugins']);
  const sum = createHash('sha256').update(fs.readFileSync(path.join(site, 'SteamThing.zip'))).digest('hex');
  put(path.join(site, 'latest'), JSON.stringify({ tag_name: tag, assets: [{ name: 'SteamThing.zip', digest: digest ?? `sha256:${sum}`, browser_download_url: `https://github.com/Icetist/SteamThing/releases/download/${tag}/SteamThing.zip` }] }));
  const flags = ['--home', home, '--steam', path.join(home, 'steam'), '--port', UNUSED_PORT, '--updates-from', site], log = path.join(home, 'local/log.txt');
  return {
    home, app, roaming, exe, flags, log,
    version: () => run(exe, ['version']),
    start: (steam, stdio = 'ignore') => spawn(exe, [...flags, `--assume-${steam}`], { stdio }),
    hasLog: (text) => fs.existsSync(log) && read(log).includes(text),
    isWaiting: () => fs.existsSync(path.join(home, 'local/update/ready')),
  };
}

/** What every finished update must have done with the files. */
function checkFiles({ app, roaming, exe }) {
  assert.equal(read(roaming, 'themes/Look/theme.json'), shippedNew['themes/Look/theme.json'], 'an untouched theme is replaced');
  assert.ok(!fs.existsSync(path.join(roaming, 'themes/Look/gone.css')), 'files the new version no longer has are gone');
  assert.equal(read(roaming, 'plugins/kept/plugin.json'), shippedNew['plugins/kept/plugin.json'], 'an untouched plugin is replaced');
  assert.equal(read(roaming, 'plugins/edited/plugin.json'), shippedOld['plugins/edited/plugin.json'], 'a plugin edited by hand stays');
  assert.equal(read(roaming, 'plugins/edited/mine.css'), 'b{}');
  assert.ok(!fs.existsSync(path.join(roaming, 'plugins/removed')), 'a removed plugin stays away');
  assert.ok(fs.existsSync(path.join(roaming, 'plugins/added/plugin.json')), 'a new plugin arrives');
  assert.deepEqual(JSON.parse(read(roaming, 'config.json')).plugins, ['kept'], 'but it is not turned on');
  assert.equal(read(app, 'plugins/edited/plugin.json'), shippedNew['plugins/edited/plugin.json'], 'the copy next to the program is the new one');
  assert.deepEqual([...fs.readdirSync(path.join(roaming, 'plugins')), ...fs.readdirSync(path.join(roaming, 'themes'))].filter((n) => n.startsWith('.')), [], 'no leftovers');
  assert.ok(!fs.existsSync(exe.replace(/exe$/, 'new')), 'no half-copied program');
}

after(async () => {
  // Restarted copies are not children of this process, so they are found by their folder.
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='steamthing.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(tmp)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`], { stdio: 'ignore', windowsHide: true });
  await sleep(500);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('updates', { concurrency: 3 }, () => {
  test('while Steam is open it only gets ready, and goes in at the next start', async () => {
    const s = setUp('open'), first = s.start('running');
    await until('download', s.isWaiting); await sleep(1500);
    assert.equal(first.exitCode, null, 'still running'); assert.equal(await s.version(), OLD);
    assert.equal(read(s.roaming, 'plugins/kept/plugin.json'), shippedOld['plugins/kept/plugin.json'], 'nothing changes while Steam is open');
    first.kill(); await until('stopped', () => first.signalCode);
    const second = s.start('running');
    await until('handed over', () => second.exitCode === 0);
    assert.equal(await s.version(), NEW); checkFiles(s);
    await until('the old program is removed by the new one', () => !fs.existsSync(s.exe.replace(/exe$/, 'old')));
    assert.ok(!s.isWaiting(), 'the download is cleared away');
  });

  test('while Steam is closed it goes in at once, and the new version keeps running', async () => {
    const s = setUp('closed'), first = s.start('closed', 'pipe');
    let isClosed = false; first.on('close', () => { isClosed = true; });
    await until('handed over', () => first.exitCode === 0); await until('nobody holds its output open', () => isClosed);
    assert.equal(await s.version(), NEW); checkFiles(s);
    await until('the old program is removed by the new one', () => !fs.existsSync(s.exe.replace(/exe$/, 'old')));
    // Windows refuses to overwrite a program that is running.
    assert.throws(() => fs.writeFileSync(s.exe, ''), 'the new version is running');
  });

  test('an update that was cut off is finished at the next start', async () => {
    const s = setUp('cut-off'), first = s.start('running');
    await until('download', s.isWaiting); first.kill(); await until('stopped', () => first.signalCode);
    // One plugin was done, its shipped copy was not; one theme was caught between the two renames.
    put(path.join(s.roaming, 'plugins/kept/plugin.json'), shippedNew['plugins/kept/plugin.json']);
    fs.renameSync(path.join(s.roaming, 'themes/Look'), path.join(s.roaming, 'themes/.old-Look'));
    const second = s.start('running');
    await until('handed over', () => second.exitCode === 0);
    assert.equal(await s.version(), NEW); checkFiles(s);
    assert.equal(read(s.app, 'plugins/kept/plugin.json'), shippedNew['plugins/kept/plugin.json']);
  });

  test('a download that was taken away again is fetched afresh', async () => {
    const s = setUp('taken-away'), first = s.start('running');
    await until('download', s.isWaiting); first.kill(); await until('stopped', () => first.signalCode);
    fs.rmSync(path.join(s.home, 'local/update/x/steamthing.exe'));
    const second = s.start('closed');
    await until('handed over', () => second.exitCode === 0);
    assert.equal(await s.version(), NEW); checkFiles(s);
  });

  test('the command updates at once and says so', async () => {
    const s = setUp('command', { config: { manual_updates: true } });
    assert.equal(await run(s.exe, [...s.flags, 'update']), `Updated SteamThing ${OLD} to ${NEW}.`);
    assert.equal(await s.version(), NEW); checkFiles(s);
    assert.match(await run(s.exe, [...s.flags, 'update']), /is up to date/);
  });

  test('turned off, it leaves everything alone', async () => {
    const s = setUp('off', { config: { manual_updates: true } }), copy = s.start('closed');
    await sleep(3000);
    assert.equal(copy.exitCode, null); assert.equal(await s.version(), OLD); assert.ok(!s.isWaiting());
  });

  for (const [what, options, message] of [
    ['a damaged download', { digest: `sha256:${'0'.repeat(64)}` }, 'does not match its checksum'],
    ['a download without a checksum', { digest: '' }, 'has no checksum'],
    ['a program that does not start', { program: Buffer.from('not a program') }, 'update: '],
    ['a program with the wrong version', { program: oldProgram }, 'does not start'],
  ]) test(`${what} changes nothing`, async () => {
    const s = setUp(what.replaceAll(' ', '-'), options), copy = s.start('closed');
    await until('refused', () => s.hasLog(message));
    assert.equal(copy.exitCode, null, 'the old version keeps running'); assert.equal(await s.version(), OLD); assert.ok(!s.isWaiting());
    assert.equal(read(s.roaming, 'plugins/kept/plugin.json'), shippedOld['plugins/kept/plugin.json']);
  });

  test('the same or an older version is not an update', async () => {
    for (const tag of [`v${OLD}`, 'v0.0.1']) { const s = setUp(`tag-${tag}`, { tag }); assert.match(await run(s.exe, [...s.flags, 'update']), /is up to date/); assert.equal(await s.version(), OLD); }
  });
});

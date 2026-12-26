// The terminal commands, against a stand-in Steam folder: node tests/commands.mjs [path to steamthing.exe]
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import assert from 'node:assert/strict'; import test, { after } from 'node:test';

const EXE = path.resolve(process.argv[2] ?? 'target/x86_64-pc-windows-msvc/release/steamthing.exe');
const AT_ONCE = 12, ROUNDS = 5, UNUSED_PORT = 9393;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'steamthing-commands-'));
const at = (...p) => path.join(tmp, ...p);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exit = (child) => new Promise((resolve, reject) => child.on('error', reject).on('exit', resolve));
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(what, f, ms = 60000) {
  let err;
  // Reading a file while PowerShell is still writing it fails, so an error only means not yet.
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { try { const v = f(); if (v) return v; } catch (e) { err = e; } }
  throw new Error(`timed out: ${what} (last: ${err})`);
}
const home = (name) => { fs.mkdirSync(at(name, 'steam/steamui'), { recursive: true }); return ['--home', at(name), '--steam', at(name, 'steam')]; };

after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

test('commands that run at the same time all count', async () => {
  const names = Array.from({ length: AT_ONCE }, (_, i) => `p${String(i).padStart(2, '0')}`);
  for (let round = 0; round < ROUNDS; round++) {
    const where = `together${round}`, flags = home(where);
    for (const n of names) {
      fs.mkdirSync(at(where, 'roaming/plugins', n), { recursive: true });
      fs.writeFileSync(at(where, 'roaming/plugins', n, 'plugin.json'), JSON.stringify({ name: n, scripts: [] }));
    }
    const codes = await Promise.all(names.map((n) => exit(spawn(EXE, [...flags, 'plugin', 'on', n], { stdio: 'ignore' }))));
    assert.deepEqual(codes, names.map(() => 0), `round ${round}: every command succeeds`);
    assert.deepEqual(JSON.parse(fs.readFileSync(at(where, 'roaming/config.json'), 'utf8')).plugins.sort(), names, `round ${round}: every plugin is on`);
  }
});

test('it keeps running after the PowerShell window that started it closes', async () => {
  const flags = [...home('window'), '--port', UNUSED_PORT].map((a) => `'${a}'`).join(' ');
  const script = `
    Add-Type -Namespace Test -Name Window -MemberDefinition '[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'
    & '${EXE}' ${flags}
    do { Start-Sleep -Milliseconds 200; $id = (Get-CimInstance Win32_Process -Filter "ParentProcessId=$PID AND Name='steamthing.exe'").ProcessId } until ($id -and (Test-Path '${at('window/local/log.txt')}'))
    Start-Sleep 1
    $id | Set-Content '${at('window/pid.txt')}'
    [void][Test.Window]::PostMessage([Test.Window]::GetConsoleWindow(), 0x10, [IntPtr]::Zero, [IntPtr]::Zero)
    Start-Sleep 60`;
  // A console window of its own, which stays hidden. Waiting for that process alone, because -Wait would include steamthing.
  const open = `(Start-Process powershell.exe -WindowStyle Hidden -PassThru -ArgumentList '-NoProfile -EncodedCommand ${Buffer.from(script, 'utf16le').toString('base64')}').WaitForExit()`;
  const shell = spawn('powershell.exe', ['-NoProfile', '-Command', open], { stdio: 'ignore', windowsHide: true });
  let pid = 0;
  try {
    pid = await until('steamthing starts', () => fs.existsSync(at('window/pid.txt')) && Number(fs.readFileSync(at('window/pid.txt'), 'utf8')));
    await until('the window closes', () => shell.exitCode !== null);
    await sleep(2000);
    assert.ok(isAlive(pid), 'steamthing is still running');
  } finally {
    if (pid && isAlive(pid)) process.kill(pid);
    if (shell.exitCode === null) execFileSync('taskkill', ['/pid', String(shell.pid), '/t', '/f'], { stdio: 'ignore' });
  }
});

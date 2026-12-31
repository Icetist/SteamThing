// Stands in for ArchiSteamFarm: the few calls SteamThing uses, with the real one's habits. After signing in it turns to
// the game in its own settings, on top of whatever was chosen meanwhile. Signs in to nothing.
import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path'; import { execFileSync, spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const NAME = 'my bot', OWN_GAME = 7, SIGN_IN_MS = 800, OWN_GAME_MS = 2500;
const CSC = path.join(process.env.WINDIR ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');

/// Puts a folder with a program of the right name at `dir`. The program only runs this file.
export function buildAsf(dir, port) {
  fs.mkdirSync(path.join(dir, 'config'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'config/IPC.config'), JSON.stringify({ Kestrel: { Endpoints: { HTTP: { Url: `http://127.0.0.1:${port}` } } } }));
  const text = (s) => JSON.stringify(s), source = path.join(dir, 'stub.cs'), exe = path.join(dir, 'ArchiSteamFarm.exe');
  fs.writeFileSync(source, `using System.Diagnostics; class P { static void Main(string[] a) { Process.Start(new ProcessStartInfo(${text(process.execPath)}, ${text(`"${fileURLToPath(import.meta.url)}" "${dir}" ${port} `)} + string.Join(" ", a)) { UseShellExecute = false }).WaitForExit(); } }`);
  execFileSync(CSC, ['/nologo', '/target:exe', `/out:${exe}`, source], { stdio: 'ignore' });
  const state = () => JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
  const call = (p, method = 'GET') => fetch(`http://127.0.0.1:${port}/Api/${p}`, { method });
  const alive = () => { try { process.kill(state().pid, 0); return true; } catch { return false; } };
  const settle = async (f) => { for (let i = 0; i < 200; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('the stand-in for ArchiSteamFarm does not answer'); };
  return {
    OWN_GAME, state, alive,
    crash: () => { try { return fs.readFileSync(path.join(dir, 'crash.txt'), 'utf8').split('\n').slice(0, 2).join(' '); } catch { return 'none'; } },
    start: async () => { spawn(exe, [], { stdio: 'ignore', windowsHide: true }); await settle(() => alive() && call('ASF').then((r) => r.ok, () => false)); },
    need: () => call('Test/NeedInput', 'POST'),
    exit: async () => { await call('ASF/Exit', 'POST'); await settle(() => !alive()); },
  };
}

function serve([dir, port, ...args]) {
  const s = { pid: process.pid, args, playing: 0 }, bot = { s_SteamID: '0', KeepRunning: true, IsConnectedAndLoggedOn: false, IsPlayingPossible: true, RequiredInput: 0, CardsFarmer: { Paused: false }, BotConfig: { SteamLogin: 'nobody' } };
  // Windows refuses to replace a file in the instant the test reads it.
  const replace = (from, to) => { for (let left = 1000; ; left--) { try { return fs.renameSync(from, to); } catch (e) { if (e.code !== 'EPERM' || !left) throw e; } } };
  const play = (app) => { s.playing = app; fs.writeFileSync(path.join(dir, 'state.tmp'), JSON.stringify(s)); replace(path.join(dir, 'state.tmp'), path.join(dir, 'state.json')); };
  process.on('uncaughtException', (e) => { fs.writeFileSync(path.join(dir, 'crash.txt'), String(e.stack)); process.exit(1); });
  play(0);
  setTimeout(() => { Object.assign(bot, { s_SteamID: '76561197960265729', IsConnectedAndLoggedOn: true }); setTimeout(() => play(OWN_GAME), OWN_GAME_MS); }, SIGN_IN_MS);
  // As the real one does: a command is split at spaces, a list of accounts at commas, and r! starts a pattern.
  const means = (list) => list.split(',').some((n) => n.startsWith('r!') ? new RegExp(n.slice(2)).test(NAME) : n === NAME);
  http.createServer((q, r) => {
    let body = ''; q.on('data', (d) => { body += d; }).on('end', () => {
      const ok = (Result) => r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ Message: 'OK', Success: true, Result }));
      const no = (Message) => r.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ Message, Success: false }));
      const [, name, what] = /^\/Api\/Bot\/([^/]+)\/(\w+)$/.exec(q.url) ?? [];
      if (name && !means(decodeURIComponent(name))) return no('no such account');
      switch (`${q.method} ${what ?? q.url}`) {
        case 'GET /Api/ASF': return ok({ Version: '7.0.0.12' });
        case 'GET /Api/Bot/ASF': return ok({ [NAME]: bot });
        case 'POST Resume': if (!bot.CardsFarmer.Paused) return no('Already resumed'); bot.CardsFarmer.Paused = false; play(OWN_GAME); return ok();
        case 'POST /Api/Command': { const [verb, who, app, ...more] = JSON.parse(body).Command.split(/\s+/); if (verb !== 'play' || more.length || !/^\d+$/.test(app) || !means(who)) return ok("Couldn't find any bot"); bot.CardsFarmer.Paused = true; play(Number(app)); return ok(`<${NAME}> Done!`); }
        case 'POST /Api/Test/NeedInput': Object.assign(bot, { RequiredInput: 2, KeepRunning: false, IsConnectedAndLoggedOn: false }); return ok();
        case 'POST /Api/ASF/Exit': ok(); return setTimeout(() => process.exit(0), 200);
        default: return no(`no such call: ${q.method} ${q.url}`);
      }
    });
  }).listen(Number(port), '127.0.0.1');
}
if (process.argv[1] === fileURLToPath(import.meta.url)) serve(process.argv.slice(2));

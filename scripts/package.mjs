// Builds the download for a GitHub release, from the last commit: node scripts/package.mjs
// Once published, copies with automatic updates install it, so test the zip first.
import { execFileSync } from 'node:child_process'; import { createHash } from 'node:crypto';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, ''), out = path.join(root, 'target/dist');
const exe = path.join(out, 'x86_64-pc-windows-msvc/release/steamthing.exe'), licences = path.join(out, 'THIRD-PARTY-LICENSES.txt'), zip = path.join(out, 'SteamThing.zip');
const read = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });

if (read('git', ['status', '--porcelain'])) throw new Error('commit everything first, so the download matches the source');

// Error messages carry source paths, which would show the builder's user name. This replaces the flags in .cargo/config.toml.
const flags = ['-C', 'target-feature=+crt-static', `--remap-path-prefix=${os.homedir()}=~`, `--remap-path-prefix=${root}=steamthing`];
execFileSync('cargo', ['build', '--release', '--locked', '-j', '2', '--target-dir', out], { cwd: root, stdio: 'inherit', env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f'), STEAMTHING_PACKAGED: '1' } });
const version = read(exe, ['version']).trim(), program = fs.readFileSync(exe), user = path.basename(os.homedir()).split('.')[0].toLowerCase();
for (const encoding of ['latin1', 'utf16le']) if (program.toString(encoding).toLowerCase().includes(user)) throw new Error('the program still contains the user name');

// Every library that ends up in the program, with the licence it asks to be shipped with.
const used = new Set(read('cargo', ['tree', '--locked', '-e', 'normal,no-proc-macro', '--prefix', 'none', '--format', '{p}']).split('\n').map((l) => l.split(' ').slice(0, 2).join(' ')));
const texts = JSON.parse(read('cargo', ['metadata', '--locked', '--format-version', '1'])).packages.filter((p) => p.source && used.has(`${p.name} v${p.version}`)).map((p) => {
  const dir = path.dirname(p.manifest_path), file = fs.readdirSync(dir).find((f) => /^licen[sc]e.*mit/i.test(f)) ?? fs.readdirSync(dir).find((f) => /^(licen[sc]e|copying)/i.test(f));
  if (!file) throw new Error(`no licence file for ${p.name}`);
  return `${p.name} ${p.version} (${p.license})\n${p.repository ?? ''}\n\n${fs.readFileSync(path.join(dir, file), 'utf8').trim()}\n`;
});
fs.writeFileSync(licences, `steamthing.exe contains these libraries.\n\n${texts.join(`\n${'-'.repeat(72)}\n\n`)}`);

read('git', ['archive', '--format=zip', '-o', zip, `--add-file=${exe}`, `--add-file=${licences}`, 'HEAD', 'themes', 'plugins']);
const bytes = fs.readFileSync(zip), sha256 = createHash('sha256').update(bytes).digest('hex');
// What installed copies look at to find an update.
fs.writeFileSync(path.join(out, 'latest.json'), JSON.stringify({ version, sha256 }));
process.stdout.write(`${zip}\n${texts.length} libraries, ${(bytes.length / 1048576).toFixed(1)} MB\nSHA-256 ${sha256}\n\nPublish with: gh release create v${version} target/dist/SteamThing.zip target/dist/latest.json --title "SteamThing ${version}"\n`);

// Vendors the shared AgenticOS chat (@kamoze/servicev8-agenticos-chat, built in
// servicev8-agentic-runtime/packages/agenticos-chat) into public/vendor/agenticos-chat. SupportV8 serves it
// from its own origin (Next.js public/),
// so the app never loads the chat from Runtime or a CDN at run time (AgenticOS chat embed standard, section 3.1).
//
// Usage: node scripts/sync-agenticos-chat.mjs [path-to-agenticos-chat-dist] [runtime-commit]
// Default source: ../servicev8-agentic-runtime/packages/agenticos-chat/dist (run its build first:
// node packages/agenticos-chat/scripts/build.mjs). The commit defaults to that checkout's HEAD.
//
// VERSION pins what is vendored: package name and version, the Runtime commit it was built from, and
// the SHA-256 of each file. test/agenticos-chat-vendor.test.ts fails if the files and VERSION disagree.
// Copied from servicev8-tasks scripts/sync-agenticos-chat.mjs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(process.argv[2] ?? join(root, '..', 'servicev8-agentic-runtime', 'packages', 'agenticos-chat', 'dist'));
const target = join(root, 'public', 'vendor', 'agenticos-chat');
const files = ['agenticos-chat.js', 'agenticos-chat.css'];
for (const file of [...files, 'MANIFEST.json']) {
  if (!existsSync(join(source, file))) throw new Error(`Missing ${file} in ${source}. Build the agenticos-chat package first.`);
}
const manifest = JSON.parse(readFileSync(join(source, 'MANIFEST.json'), 'utf8'));
const commit = process.argv[3] ?? execFileSync('git', ['-C', source, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`Not a full commit id: ${commit}`);
mkdirSync(target, { recursive: true });
const lines = [`${manifest.name} ${manifest.version}`, `source kamoze/servicev8-agentic-runtime@${commit} packages/agenticos-chat`];
for (const file of files) {
  copyFileSync(join(source, file), join(target, file));
  const sha = createHash('sha256').update(readFileSync(join(target, file))).digest('hex');
  if (sha !== manifest.files[file]) throw new Error(`${file} does not match its build manifest`);
  lines.push(`sha256 ${sha} ${file}`);
}
writeFileSync(join(target, 'VERSION'), `${lines.join('\n')}\n`);
console.log(`Vendored ${manifest.name} ${manifest.version} (${commit.slice(0, 12)}) into ${target}`);

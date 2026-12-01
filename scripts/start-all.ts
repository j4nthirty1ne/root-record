/**
 * pnpm start          gateway :4000 + institutions :4100 (built output)
 * pnpm start:all      … plus the built web frontend on :5173 (vite preview) — everything for the pitch
 */
import { spawn } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const withWeb = process.argv.includes('--web');
const apps: { name: string; args: string[]; cwd: string }[] = [
  { name: 'gateway', args: [path.join(root, 'apps/gateway/dist/main.js')], cwd: root },
  { name: 'institutions', args: [path.join(root, 'apps/institutions/dist/main.js')], cwd: root },
  ...(withWeb
    ? [
        {
          name: 'web',
          args: [path.join(root, 'apps/web/node_modules/vite/bin/vite.js'), 'preview', '--port', '5173', '--host', '127.0.0.1', '--strictPort'],
          cwd: path.join(root, 'apps/web'),
        },
      ]
    : []),
];

const children = apps.map(({ name, args, cwd }) => {
  const child = spawn(process.execPath, args, { cwd, env: process.env });
  const prefix = (chunk: Buffer) =>
    chunk
      .toString()
      .split(/\r?\n/)
      .filter(Boolean)
      .forEach((line) => console.log(`[${name}] ${line}`));
  child.stdout.on('data', prefix);
  child.stderr.on('data', prefix);
  child.on('exit', (code) => {
    console.log(`[${name}] exited with ${code}`);
    stop();
    process.exit(code ?? 1);
  });
  return child;
});

function stop() {
  children.forEach((c) => c.kill());
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

export default async function globalTeardown(): Promise<void> {
  for (const p of globalThis.__RR_PROCS__ ?? []) p.kill();
}

// Runs a prisma command for every institution schema: node prisma/each.js <prisma args...>
const { execSync } = require('node:child_process');
const SCHEMAS = ['moh', 'moi', 'camdigikey', 'portal', 'moeys', 'gdi', 'passport', 'police'];
const args = process.argv.slice(2).join(' ');
const only = process.env.ONLY_SCHEMA;
for (const s of SCHEMAS) {
  if (only && only !== s) continue;
  console.log(`\n── prisma ${args} [${s}]`);
  execSync(`pnpm exec prisma ${args} --config prisma/${s}/prisma.config.ts`, { stdio: 'inherit' });
}

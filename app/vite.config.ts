import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';

// Which build produced a result: the commit (GITHUB_SHA on GitHub Actions, else the local git
// checkout, else "local") and the build time. Recorded in every check and in the ZIP.
function commit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'local';
  } catch {
    return 'local';
  }
}
const BUILD = { commit: commit(), builtAt: new Date().toISOString() };

// base './' lets the same build run at https://<user>.github.io/<repo>/.
export default defineConfig({
  base: './',
  define: { __BOMCHECK_BUILD__: JSON.stringify(BUILD) },
  plugins: [react()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 2500 },
});

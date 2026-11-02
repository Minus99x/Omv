import { readFileSync, statSync } from 'node:fs';
import { inspectSafeMultiSend } from '../src/chains/evm/safe-multisend.js';

try {
  const args = process.argv.slice(2);
  if (args.length !== 1) throw new Error('Usage: node scripts/inspect-safe-multisend.js PUBLIC_CALLDATA_HEX_FILE');
  const stat = statSync(args[0]);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024 + 4) throw new Error('Expected a public calldata text file of at most 2 MiB plus prefix/newline.');
  const report = inspectSafeMultiSend(readFileSync(args[0], 'utf8').trim());
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}

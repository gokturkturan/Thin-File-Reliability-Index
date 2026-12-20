// Runs the test suite under two extreme timezones (UTC+14 and UTC-11). Results must not change.
import { spawnSync } from 'node:child_process';

for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
  console.log(`\n=== TZ=${tz}`);
  const result = spawnSync('npx', ['vitest', 'run'], { stdio: 'inherit', shell: true, env: { ...process.env, TZ: tz } });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

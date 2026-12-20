// End-to-end check against a running service and the real Banking API.
// Usage: npm start (in another terminal), then npm run smoke
const base = process.env.SERVICE_URL ?? 'http://localhost:3000';
const users = Array.from({ length: 10 }, (_, i) => `user_${1001 + i}`);
const asOfs = ['2026-02-20', '2027-03-15'];

for (const user of users) {
  const res = await fetch(`${base}/api/users/${user}/sync?to=2027-06-30`, { method: 'POST' });
  const body = await res.json();
  console.log(`sync ${user}: ${res.status} new=${body.new_transactions} dup=${body.duplicate_transactions} rejected=${body.rejected_transactions}`);
}

for (const asOf of asOfs) {
  console.log(`\nas_of=${asOf}`);
  for (const user of users) {
    const body = await (await fetch(`${base}/api/users/${user}/reliability?as_of=${asOf}`)).json();
    const c = body.components;
    console.log(
      `${user}  ${String(body.reliability_index).padStart(3)} ${body.score_band.padEnd(6)}  A=${c.income_regularity} B=${c.income_coverage} C=${c.essential_payments_consistency} D=${c.resilience.total}`,
    );
  }
}

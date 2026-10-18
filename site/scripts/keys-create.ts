/**
 * Retired (К0-0, Obsidian «24 Кабинет, оплата и ключи» §8): this script minted up to 1 000 keys ×
 * 3 660 days with no owner in the loop. It no longer creates anything, anywhere.
 *
 *   npm run grants:create -- --count 5 --days 30 --series "Тестеры, волна 1" --purpose tester
 *
 * makes a batch in `pending_approval`; its codes work only after the owner approves it in /admin
 * (from the admin network).
 */
console.error(
  [
    "keys:create is retired: keys are issued only by the owner (К0-0).",
    "Use: npm run grants:create -- --count 5 --days 30 --series \"<series>\" --purpose tester",
    "The batch stays in pending_approval until the owner approves it in /admin → Batches.",
  ].join("\n"),
);
process.exit(2);

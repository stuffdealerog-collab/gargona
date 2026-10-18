/**
 * Validate the registry and print the provider table (Markdown) for the Obsidian notes.
 *   npm run registry:check   → exit 1 with every problem when the registry does not load
 *   npm run registry:table   → the table of excluded end-user regions with check dates
 */
import { loadRegistry, RegistryError } from "../src/registry/load.ts";
import { registryMarkdown, registryTable } from "../src/registry/table.ts";

try {
  const reg = loadRegistry(process.env.GATEWAY_REGISTRY_DIR);
  if (process.argv.includes("--check")) {
    console.log(`registry ok: ${reg.providers.size} providers, ${reg.snapshots.size} snapshots, ${reg.licences.size} licences, ${reg.models.size} models`);
  } else {
    console.log(registryMarkdown(registryTable(reg)));
  }
} catch (e) {
  if (e instanceof RegistryError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}

// The Spira executor as an Electron utilityProcess (E14.2, note 15 §16.4). The main process forks this
// file with the open project's journal and cache folders and answers the executor's host calls itself:
//
//   const dirs = spiraDirs(engine);                                   // engine-host.ts
//   const child = utilityProcess.fork(require.resolve("../engine/spira/utility.js"), ["--journal", dirs.journal, "--cache", dirs.cache, "--lang", lang]);
//   const port = portOf(child);                                       // main side: plain messages
//   serveHost(engineHost(engine, { approve, choose, claude, approveOnce, importPaths }), port);
//   const runner = portRunner(port);                                  // estimate / start / resume / stop / status
//   runner.start(graph, { by: { source: "claude", client } })        // who started it decides the money questions
//
// Here only process.parentPort is Electron's (messages come as {data}); everything else is plain Node, so
// a worker thread runs the same entry (test/spira-core.mjs).
import { SpiraRunner } from "./executor";
import { portHost, portOf, serveRunner, type SpiraPort } from "./port";
import { fileCache, fileJournal } from "./stores";
import { langOf } from "./texts";

type ParentPort = Parameters<typeof portOf>[0];

export function startUtility(argv: readonly string[] = process.argv, parent: ParentPort | undefined = (process as any).parentPort): { runner: SpiraRunner; port: SpiraPort } {
  if (!parent) throw new Error("not a utilityProcess: process.parentPort is missing");
  const arg = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 && typeof argv[i + 1] === "string" ? argv[i + 1] : undefined;
  };
  const journal = arg("--journal");
  if (!journal) throw new Error("--journal <dir> is needed");
  const cache = arg("--cache");
  const port = portOf(parent, { event: true });
  const runner = new SpiraRunner(portHost(port), { journal: fileJournal(journal), ...(cache ? { cache: fileCache(cache) } : {}) }, { lang: langOf(arg("--lang")) });
  serveRunner(runner, port);
  return { runner, port };
}

if ((process as any).parentPort && require.main === module) startUtility();

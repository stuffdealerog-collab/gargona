// gaze-core (E2.5): GAZE's pure functions as one module for the engine, the trends server and the
// browser. Parsers (YouTube links, Telegram pages, web pages, ffmpeg and vid.stab output), normalisers
// (API metadata, link markers, idea cards) and scoring (rhythm, palettes, Style DNA, the idea check),
// plus the Uzbekistan calendar of the content plan and the creator's own channel from a YouTube Studio CSV.
//
// Rules (checked by test/gaze-core.mjs): no fs, net, electron, process or Buffer, and every import is
// relative inside this folder, so the module loads in plain Node and in a browser bundle. Anything
// that reads files, the network or the clock of a job stays in research.ts, which imports from here.
export { GazeError, DAY, quantile, median, hms, compactNum, parseCount, decodeEntities, plural, slug, randomId } from "./util";
export * from "./measure";
export * from "./links";
export * from "./telegram";
export * from "./web";
export * from "./summaries";
export * from "./dna";
export * from "./ideas";
export * from "./idea-check";
export * from "./calendar";
export * from "./channel";

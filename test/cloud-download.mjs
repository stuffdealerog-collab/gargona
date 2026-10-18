// The Cloud head's downloader (src/main/cloud-download.ts), offline: loopback stub servers only, and the
// DNS answers for made-up public names are faked in this process (node:dns), so nothing leaves the machine.
//   - the local gateway's exact origin is the one non-public address; a redirect from it to 127.0.0.1,
//     10.0.0.1, 169.254.169.254, [::1], [::ffff:127.0.0.1], another loopback port, or a public-looking name
//     that resolves to a private address is refused, and the refused address is never contacted;
//   - the body stops at maxBytes whatever Content-Length says: missing (chunked), lying (smaller than
//     the body), or announcing too much; nothing is left on disk after a refusal;
//   - a stalled answer times out; a compressed answer and a type outside CLOUD_MEDIA_TYPES are refused;
//     a generic octet-stream takes the job's type; the owner token goes to the trusted origin only.
import { createRequire } from "node:module";
import dns from "node:dns";
import dnsp from "node:dns/promises";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { downloadCloudFile } = require(path.join(root, "dist/main/main/cloud-download.js"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-cloud-dl-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const rejects = async (p) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e;
  }
};

// Made-up public names: one resolves to a private address, one to a public one (never contacted).
const FAKE = { "files.evil-cdn.net": "10.1.2.3", "rebind.gargona-cdn.net": "127.0.0.1" };
// A rebinding name: the check (dns/promises) hears a public address, the connect (dns.lookup) a private one.
const FAKE_CHECK = { ...FAKE, "flip.gargona-cdn.net": "93.184.216.34" };
const FAKE_CONNECT = { ...FAKE, "flip.gargona-cdn.net": "127.0.0.1" };
const origLookup = dns.lookup;
const origLookupP = dnsp.lookup;
dns.lookup = function (host, opts, cb) {
  const callback = typeof opts === "function" ? opts : cb;
  const o = typeof opts === "object" && opts ? opts : {};
  if (FAKE_CONNECT[host]) return process.nextTick(() => (o.all ? callback(null, [{ address: FAKE_CONNECT[host], family: 4 }]) : callback(null, FAKE_CONNECT[host], 4)));
  return origLookup.call(this, host, opts, cb);
};
dnsp.lookup = async (host, opts) => (FAKE_CHECK[host] ? (opts?.all ? [{ address: FAKE_CHECK[host], family: 4 }] : { address: FAKE_CHECK[host], family: 4 }) : origLookupP(host, opts));

const BODY = Buffer.alloc(3000, 7);
const hits = { other: 0, auth: [] };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  hits.auth.push(`${u.pathname} ${req.headers.authorization || "-"}`);
  if (u.pathname === "/ok.png") {
    res.writeHead(200, { "content-type": "image/png", "content-length": BODY.length });
    return res.end(BODY);
  }
  if (u.pathname === "/generic") {
    res.writeHead(200, { "content-type": "application/octet-stream" });
    return res.end(BODY);
  }
  if (u.pathname === "/html") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<html></html>");
  }
  if (u.pathname === "/gzip") {
    res.writeHead(200, { "content-type": "image/png", "content-encoding": "gzip" });
    return res.end(BODY);
  }
  if (u.pathname === "/video-as-image") {
    res.writeHead(200, { "content-type": "image/png" });
    return res.end(BODY);
  }
  if (u.pathname === "/redirect") {
    res.writeHead(302, { location: u.searchParams.get("to") });
    return res.end();
  }
  if (u.pathname === "/chunked-big") {
    res.writeHead(200, { "content-type": "image/png" }); // no Content-Length: chunked
    let n = 0;
    const tick = () => {
      if (n++ > 40 || res.destroyed) return res.end();
      res.write(Buffer.alloc(1024, 1), () => setImmediate(tick));
    };
    return tick();
  }
  if (u.pathname === "/announces-big") {
    res.writeHead(200, { "content-type": "image/png", "content-length": String(10 * 1024 * 1024) });
    return res.write(Buffer.alloc(1024));
  }
  if (u.pathname === "/stall") {
    res.writeHead(200, { "content-type": "image/png" });
    return res.write(Buffer.alloc(10));
  }
  res.writeHead(404);
  res.end();
});
const other = http.createServer((req, res) => {
  hits.other++;
  res.writeHead(200, { "content-type": "image/png" });
  res.end(BODY);
});
// A raw server whose Content-Length lies: it says 100 bytes and sends 64 KB.
const liar = net.createServer((sock) => {
  sock.on("data", () => {});
  sock.on("error", () => {}); // the client hangs up at maxBytes
  sock.write("HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: 100\r\nConnection: close\r\n\r\n");
  sock.end(Buffer.alloc(64 * 1024, 3));
});
// The same lie without any Content-Length (HTTP/1.0 style: the body runs until the socket closes).
const endless = net.createServer((sock) => {
  sock.on("data", () => {});
  sock.on("error", () => {}); // the client hangs up at maxBytes
  sock.write("HTTP/1.0 200 OK\r\nContent-Type: image/png\r\n\r\n");
  sock.end(Buffer.alloc(64 * 1024, 4));
});
const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", r));
await Promise.all([listen(server), listen(other), listen(liar), listen(endless)]);
const O = `http://127.0.0.1:${server.address().port}`;
const OTHER = `http://127.0.0.1:${other.address().port}`;
const LIAR = `http://127.0.0.1:${liar.address().port}`;
const ENDLESS = `http://127.0.0.1:${endless.address().port}`;
const leftovers = () => fs.readdirSync(tmp).filter((f) => f.endsWith(".part"));
let n = 0;
const dest = () => path.join(tmp, `f${++n}.png`);
const opts = { maxBytes: 4096, trustedOrigin: O, expectedMime: "image/png", idleMs: 400, timeoutMs: 5000 };

try {
  const good = await downloadCloudFile(`${O}/ok.png?sig=1`, dest(), { ...opts, trustedHeaders: { authorization: "Bearer owner" } });
  ok(good.bytes === BODY.length && fs.statSync(good.file).size === BODY.length && good.mime === "image/png" && !leftovers().length, "the local gateway's own origin: downloaded, renamed from .part");
  ok(hits.auth.includes("/ok.png Bearer owner"), "the owner token goes to the trusted origin");
  const gen = await downloadCloudFile(`${O}/generic`, dest(), opts);
  ok(gen.mime === "image/png", "a generic octet-stream takes the job's type");

  // ------------------------------------------------------------- redirects that lead off the public internet
  const bad = ["https://127.0.0.1/x.png", "http://10.0.0.1/x.png", "https://10.0.0.1/x.png", "https://169.254.169.254/latest/meta-data/", "https://[::1]/x.png", "https://[::ffff:127.0.0.1]/x.png", "https://files.evil-cdn.net/x.png", "https://rebind.gargona-cdn.net/x.png", `${OTHER}/x.png`, "http://localhost:1/x.png", "file:///C:/Windows/win.ini"];
  for (const to of bad) {
    const e = await rejects(downloadCloudFile(`${O}/redirect?to=${encodeURIComponent(to)}`, dest(), { ...opts, trustedHeaders: { authorization: "Bearer owner" } }));
    ok(e && e.code === "unsafe_url", `a redirect to ${to} is refused (${e?.message?.slice(0, 90)})`);
  }
  const flip = await rejects(downloadCloudFile(`${O}/redirect?to=${encodeURIComponent("https://flip.gargona-cdn.net/x.png")}`, dest(), opts));
  ok(flip?.code === "unsafe_url" && flip.message.includes("private address (127.0.0.1)"), `a name that passes the check and resolves privately at connect time is refused: the socket uses only a checked address (${flip?.message?.slice(0, 80)})`);
  ok(hits.other === 0, "the other loopback port was never contacted");
  const direct = await rejects(downloadCloudFile(`${OTHER}/x.png`, dest(), opts));
  const notTrusted = await rejects(downloadCloudFile(`${O}/ok.png`, dest(), { ...opts, trustedOrigin: null }));
  ok(direct?.code === "unsafe_url" && notTrusted?.code === "unsafe_url" && hits.other === 0, "another loopback port, or the gateway's address without the local exception, is refused before connecting");
  const sameOrigin = await downloadCloudFile(`${O}/redirect?to=${encodeURIComponent(`${O}/ok.png`)}`, dest(), opts);
  ok(sameOrigin.bytes === BODY.length, "a redirect within the trusted origin is followed");
  const loop = await rejects(downloadCloudFile(`${O}/redirect?to=${encodeURIComponent(`${O}/redirect?to=${encodeURIComponent(`${O}/redirect?to=x`)}`)}`, dest(), { ...opts, maxRedirects: 1 }));
  ok(loop && (loop.code === "too_many_redirects" || loop.code === "http_status"), `redirects are limited (${loop?.code})`);

  // ------------------------------------------------------------- size, whatever Content-Length says
  const chunked = await rejects(downloadCloudFile(`${O}/chunked-big`, dest(), opts));
  ok(chunked?.code === "too_large" && !leftovers().length && !fs.existsSync(path.join(tmp, `f${n}.png`)), "no Content-Length: aborted at maxBytes, nothing left on disk");
  const endlessErr = await rejects(downloadCloudFile(`${ENDLESS}/x.png`, dest(), { ...opts, trustedOrigin: ENDLESS }));
  ok(endlessErr?.code === "too_large" && !leftovers().length, "no Content-Length, body until the socket closes: aborted at maxBytes");
  const announced = await rejects(downloadCloudFile(`${O}/announces-big`, dest(), opts));
  ok(announced?.code === "too_large" && !leftovers().length, "Content-Length over maxBytes: refused before the body");
  const lied = await rejects(downloadCloudFile(`${LIAR}/x.png`, dest(), { ...opts, trustedOrigin: LIAR, maxBytes: 4096 }));
  const lyingFile = path.join(tmp, `f${n}.png`);
  ok(!leftovers().length && (lied !== null || fs.statSync(lyingFile).size <= 4096), `a lying Content-Length (100 said, 64 KB sent): never more than maxBytes on disk (${lied ? lied.code : `${fs.statSync(lyingFile).size} bytes`})`);
  const liedSmall = await rejects(downloadCloudFile(`${LIAR}/x.png`, dest(), { ...opts, trustedOrigin: LIAR, maxBytes: 50 }));
  ok(liedSmall?.code === "too_large" && !leftovers().length, "...and a lying Content-Length over maxBytes is refused as well (nothing kept)");

  // ------------------------------------------------------------- time and type
  const t0 = Date.now();
  const stalled = await rejects(downloadCloudFile(`${O}/stall`, dest(), opts));
  ok(stalled?.code === "timeout" && Date.now() - t0 < 3000 && !leftovers().length, `a stalled answer times out (${Date.now() - t0} ms)`);
  const html = await rejects(downloadCloudFile(`${O}/html`, dest(), opts));
  const gz = await rejects(downloadCloudFile(`${O}/gzip`, dest(), opts));
  const mismatch = await rejects(downloadCloudFile(`${O}/video-as-image`, dest(), { ...opts, expectedMime: "video/mp4" }));
  ok(html?.code === "unsupported_type" && gz?.code === "encoding" && mismatch?.code === "unsupported_type", "text/html, a gzip body and a picture for a video job are refused");
  const ctrl = new AbortController();
  const p = downloadCloudFile(`${O}/stall`, dest(), { ...opts, idleMs: 5000, signal: ctrl.signal });
  setTimeout(() => ctrl.abort(), 100);
  const aborted = await rejects(p);
  ok(aborted?.code === "aborted" && !leftovers().length, "a cancelled download leaves nothing");
  const notUrl = await rejects(downloadCloudFile("not a url", dest(), opts));
  const plainHttp = await rejects(downloadCloudFile("http://cdn.gargona-cdn.net/x.png", dest(), opts));
  ok(notUrl?.code === "unsafe_url" && plainHttp?.code === "unsafe_url", "not an address, or plain http to a public name: refused");
} catch (err) {
  console.error(err);
  fails++;
} finally {
  dns.lookup = origLookup;
  dnsp.lookup = origLookupP;
  for (const s of [server, other, liar, endless]) {
    s.close();
    s.closeAllConnections?.();
  }
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* busy */
  }
}
console.log(fails ? `\n${fails} FAILED` : "\ncloud download: all ok");
process.exit(fails ? 1 : 0);

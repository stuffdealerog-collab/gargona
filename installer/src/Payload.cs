using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace Gargona.Setup
{
    /// <summary>What the Setup installs: product identity and the embedded Core (from the payload footer).</summary>
    sealed class BuildInfo
    {
        public string Product = "Gargona";
        public string AppId = "com.artificium.gargona";
        public string Exe = "Gargona.exe";
        public string Version = "0.0.0";
        public string Guid;
        public string Channel = "stable";
        public bool Qa;
        public string CoreName = "Gargona-Core.exe";
        public long CoreSize;
        public long UnpackedSize = 330L * 1024 * 1024;
        public int FileCount;
        public string SiteUrl, LegalUrl, SupportUrl, DownloadUrl;
        public string ShortcutName;
        public bool DesktopShortcutDefault = true;

        // payload
        public bool HasPayload;
        public long CoreOffset;
        public byte[] CoreSha256;
        public string SelfPath;
        public string ExternalCore;

        public string FilePrefix => Product.Replace(' ', '-');
        public string Shortcut => string.IsNullOrEmpty(ShortcutName) ? Product : ShortcutName;
        public string DefaultDir => Path.Combine(Native.UserProgramFiles(), Product);
        public bool CanInstall => HasPayload || ExternalCore != null;

        public void Apply(Dictionary<string, object> j)
        {
            if (j == null) return;
            Product = Json.S(j, "product", Product);
            AppId = Json.S(j, "appId", AppId);
            Exe = Json.S(j, "exe", Exe);
            Version = Json.S(j, "version", Version);
            Guid = Json.S(j, "guid", Guid);
            Channel = Json.S(j, "channel", Channel);
            Qa = Json.B(j, "qa", Qa);
            CoreName = Json.S(j, "coreName", CoreName);
            CoreSize = (long)Json.N(j, "coreSize", CoreSize);
            UnpackedSize = (long)Json.N(j, "unpackedSize", UnpackedSize);
            FileCount = (int)Json.N(j, "fileCount", FileCount);
            SiteUrl = SafeUrl(Json.S(j, "siteUrl", SiteUrl));
            LegalUrl = SafeUrl(Json.S(j, "legalUrl", LegalUrl));
            SupportUrl = SafeUrl(Json.S(j, "supportUrl", SupportUrl));
            DownloadUrl = SafeUrl(Json.S(j, "downloadUrl", DownloadUrl));
            ShortcutName = Json.S(j, "shortcutName", ShortcutName);
            DesktopShortcutDefault = Json.B(j, "desktopShortcut", DesktopShortcutDefault);
        }

        /// <summary>Only https links are ever opened (http only for localhost in development).</summary>
        static string SafeUrl(string u)
        {
            if (string.IsNullOrWhiteSpace(u)) return null;
            if (!Uri.TryCreate(u, UriKind.Absolute, out var uri)) return null;
            if (uri.Scheme == Uri.UriSchemeHttps) return uri.AbsoluteUri;
            if (uri.Scheme == Uri.UriSchemeHttp && uri.IsLoopback) return uri.AbsoluteUri;
            return null;
        }
    }

    static class Payload
    {
        // footer (72 bytes, at the logical end of the file — before an Authenticode certificate table):
        //   "GRGSETUP" | u32 format | i64 coreLength | u32 infoLength | u32 padLength | u32 reserved | sha256(core)[32] | "GRGEND01"
        // layout before it: [PE image][core][info json (UTF-8)][pad zeros]
        const int FooterSize = 72;
        static readonly byte[] Magic = Encoding.ASCII.GetBytes("GRGSETUP");
        static readonly byte[] EndMagic = Encoding.ASCII.GetBytes("GRGEND01");

        public static BuildInfo Load(Args a)
        {
            var info = new BuildInfo();
            try
            {
                info.SelfPath = Assembly.GetEntryAssembly().Location;
                var ver = Assembly.GetEntryAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
                if (!string.IsNullOrEmpty(ver)) info.Version = ver.Split('+')[0];
                ReadFooter(info);
            }
            catch (Exception e)
            {
                info.HasPayload = false;
                Console.Error.WriteLine("payload: " + e.Message);
            }
            // Dev/test overrides: a released Setup (with its embedded, verified Core) only honours them when it
            // installs nothing (snapshots, frame renders, the demo), so it can never be made to run another exe.
            bool renderOnly = a.Snapshot != null || a.Frames != null || a.Demo;
            if (info.HasPayload && !renderOnly && (a.InfoFile != null || a.CoreFile != null))
            {
                Console.Error.WriteLine("gargona-setup: --info-file / --core-file are ignored by a Setup with an embedded installer");
                return info;
            }
            if (a.InfoFile != null) info.Apply(Json.Parse(File.ReadAllText(a.InfoFile)) as Dictionary<string, object>);
            if (a.CoreFile != null && !info.HasPayload)
            {
                info.ExternalCore = Path.GetFullPath(a.CoreFile);
                info.CoreSize = new FileInfo(info.ExternalCore).Length;
                info.CoreName = Path.GetFileName(info.ExternalCore);
            }
            return info;
        }

        static void ReadFooter(BuildInfo info)
        {
            using (var fs = new FileStream(info.SelfPath, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                long end = LogicalEnd(fs);
                // tolerate up to 64 bytes of zero padding added by signing tools
                var tail = new byte[Math.Min(end, FooterSize + 64)];
                fs.Position = end - tail.Length;
                ReadExactly(fs, tail, tail.Length);
                int endAt = -1;
                int min = Math.Max(FooterSize - EndMagic.Length, tail.Length - EndMagic.Length - 64);
                for (int i = tail.Length - EndMagic.Length; i >= min; i--)
                {
                    if (Same(tail, i, EndMagic)) { endAt = i; break; }
                    if (tail[i + EndMagic.Length - 1] != 0) break; // only zero padding may follow the footer
                }
                if (endAt < 0) return; // a plain build without a payload (development, snapshots)
                int f = endAt + EndMagic.Length - FooterSize;
                if (!Same(tail, f, Magic)) throw new InvalidDataException("payload footer is damaged");
                int format = BitConverter.ToInt32(tail, f + 8);
                if (format != 1) throw new InvalidDataException("unknown payload format " + format);
                long coreLen = BitConverter.ToInt64(tail, f + 12);
                int infoLen = BitConverter.ToInt32(tail, f + 20);
                int pad = BitConverter.ToInt32(tail, f + 24);
                var sha = new byte[32];
                Array.Copy(tail, f + 32, sha, 0, 32);
                long footerPos = end - tail.Length + f;
                long infoPos = footerPos - pad - infoLen;
                long corePos = infoPos - coreLen;
                if (coreLen <= 0 || infoLen <= 0 || corePos <= 0) throw new InvalidDataException("payload offsets are damaged");
                var infoBytes = new byte[infoLen];
                fs.Position = infoPos;
                ReadExactly(fs, infoBytes, infoLen);
                info.Apply(Json.Parse(Encoding.UTF8.GetString(infoBytes)) as Dictionary<string, object>);
                info.HasPayload = true;
                info.CoreOffset = corePos;
                info.CoreSize = coreLen;
                info.CoreSha256 = sha;
            }
        }

        /// <summary>End of the file before an Authenticode certificate table (PE security directory), if any.</summary>
        static long LogicalEnd(FileStream fs)
        {
            long len = fs.Length;
            try
            {
                var b = new byte[4096];
                fs.Position = 0;
                int n = fs.Read(b, 0, b.Length);
                if (n < 0x40 || b[0] != 'M' || b[1] != 'Z') return len;
                int pe = BitConverter.ToInt32(b, 0x3C);
                if (pe <= 0 || pe + 24 + 0xA0 > n || b[pe] != 'P' || b[pe + 1] != 'E') return len;
                int opt = pe + 24;
                ushort magic = BitConverter.ToUInt16(b, opt);
                int dd = opt + (magic == 0x20b ? 112 : 96);
                int secOff = BitConverter.ToInt32(b, dd + 4 * 8);
                int secSize = BitConverter.ToInt32(b, dd + 4 * 8 + 4);
                if (secSize > 0 && secOff > 0 && secOff + (long)secSize <= len) return secOff;
            }
            catch { }
            return len;
        }

        static bool Same(byte[] a, int at, byte[] m)
        {
            if (at < 0 || at + m.Length > a.Length) return false;
            for (int i = 0; i < m.Length; i++) if (a[at + i] != m[i]) return false;
            return true;
        }

        static void ReadExactly(Stream s, byte[] buf, int count)
        {
            int got = 0;
            while (got < count)
            {
                int n = s.Read(buf, got, count - got);
                if (n <= 0) throw new EndOfStreamException();
                got += n;
            }
        }

        /// <summary>
        /// Copies the Core into <paramref name="dir"/> (a fresh private temp folder), hashing while copying,
        /// then reopens it read-only with write/delete sharing denied and re-verifies the SHA-256. The returned
        /// handle must stay open until the Core has finished, so nothing can swap the file in between.
        /// </summary>
        public static FileStream Extract(BuildInfo info, string dir, Action<double> progress, CancellationToken ct)
        {
            string dst = Path.Combine(dir, SafeName(info.CoreName));
            if (info.ExternalCore != null && !info.HasPayload)
            {
                File.Copy(info.ExternalCore, dst, false);
                progress?.Invoke(1);
                return new FileStream(dst, FileMode.Open, FileAccess.Read, FileShare.Read);
            }
            if (!info.HasPayload) throw new InvalidDataException("no payload");
            var buf = new byte[1 << 20];
            byte[] hash;
            using (var sha = new SHA256Cng())
            using (var src = new FileStream(info.SelfPath, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 16, FileOptions.SequentialScan))
            using (var outp = new FileStream(dst, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1 << 16))
            {
                src.Position = info.CoreOffset;
                long left = info.CoreSize;
                while (left > 0)
                {
                    ct.ThrowIfCancellationRequested();
                    int n = src.Read(buf, 0, (int)Math.Min(buf.Length, left));
                    if (n <= 0) throw new EndOfStreamException("the Setup file is truncated");
                    sha.TransformBlock(buf, 0, n, null, 0);
                    outp.Write(buf, 0, n);
                    left -= n;
                    progress?.Invoke(0.85 * (info.CoreSize - left) / info.CoreSize);
                }
                sha.TransformFinalBlock(buf, 0, 0);
                hash = sha.Hash;
            }
            if (!Equal(hash, info.CoreSha256)) throw new CorruptPayloadException("SHA-256 of the embedded installer does not match");
            var locked = new FileStream(dst, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 16, FileOptions.SequentialScan);
            try
            {
                using (var sha = new SHA256Cng())
                {
                    long total = locked.Length, done = 0;
                    int n;
                    while ((n = locked.Read(buf, 0, buf.Length)) > 0)
                    {
                        ct.ThrowIfCancellationRequested();
                        sha.TransformBlock(buf, 0, n, null, 0);
                        done += n;
                        progress?.Invoke(0.85 + 0.15 * done / Math.Max(1, total));
                    }
                    sha.TransformFinalBlock(buf, 0, 0);
                    if (!Equal(sha.Hash, info.CoreSha256)) throw new CorruptPayloadException("the extracted installer changed on disk");
                }
                locked.Position = 0;
                return locked;
            }
            catch
            {
                locked.Dispose();
                throw;
            }
        }

        static string SafeName(string name)
        {
            string n = Path.GetFileName(name ?? "Gargona-Core.exe");
            foreach (var c in Path.GetInvalidFileNameChars()) n = n.Replace(c, '_');
            if (!n.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) n += ".exe";
            return n;
        }

        static bool Equal(byte[] a, byte[] b)
        {
            if (a == null || b == null || a.Length != b.Length) return false;
            int d = 0;
            for (int i = 0; i < a.Length; i++) d |= a[i] ^ b[i];
            return d == 0;
        }

        public static string Hex(byte[] b)
        {
            if (b == null) return "";
            var sb = new StringBuilder(b.Length * 2);
            foreach (var x in b) sb.Append(x.ToString("x2"));
            return sb.ToString();
        }
    }

    sealed class CorruptPayloadException : Exception
    {
        public CorruptPayloadException(string m) : base(m) { }
    }
}

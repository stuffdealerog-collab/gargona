using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace Gargona.Setup
{
    sealed class Installed
    {
        public string Dir;
        public string Version;
        public string Exe => Dir != null ? Path.Combine(Dir, ExeName) : null;
        public string ExeName;
        public string Source;
    }

    /// <summary>Finds an existing per-user install (electron-builder registry keys) and running copies of the app.</summary>
    static class Existing
    {
        const string Uninstall = @"Software\Microsoft\Windows\CurrentVersion\Uninstall";

        public static Installed Detect(BuildInfo info)
        {
            try
            {
                string dir = null, version = null, source = null;
                if (!string.IsNullOrEmpty(info.Guid))
                {
                    using (var k = Registry.CurrentUser.OpenSubKey(@"Software\" + info.Guid))
                        dir = k?.GetValue("InstallLocation") as string;
                    using (var k = Registry.CurrentUser.OpenSubKey(Uninstall + "\\" + info.Guid))
                    {
                        version = k?.GetValue("DisplayVersion") as string;
                        if (k != null) source = "registry";
                    }
                }
                if (dir == null && version == null)
                {
                    // fall back to the display name ("<Product> <version>") among per-user uninstall entries
                    using (var root = Registry.CurrentUser.OpenSubKey(Uninstall))
                    {
                        foreach (var name in root?.GetSubKeyNames() ?? new string[0])
                        {
                            using (var k = root.OpenSubKey(name))
                            {
                                var dn = k?.GetValue("DisplayName") as string;
                                var dv = k?.GetValue("DisplayVersion") as string;
                                if (dn == null || dv == null) continue;
                                if (!string.Equals(dn, info.Product + " " + dv, StringComparison.OrdinalIgnoreCase) && !string.Equals(dn, info.Product, StringComparison.OrdinalIgnoreCase)) continue;
                                version = dv;
                                dir = k.GetValue("InstallLocation") as string;
                                if (dir == null && k.GetValue("UninstallString") is string us) dir = DirOfQuoted(us);
                                source = "registry-name";
                                break;
                            }
                        }
                    }
                }
                if (dir == null && File.Exists(Path.Combine(info.DefaultDir, info.Exe)))
                {
                    dir = info.DefaultDir;
                    source = "default-dir";
                }
                if (dir == null) return null;
                dir = dir.TrimEnd('\\', '/');
                string exe = Path.Combine(dir, info.Exe);
                if (!File.Exists(exe)) return null; // a stale key without files: install as new
                if (version == null)
                {
                    try { version = FileVersionInfo.GetVersionInfo(exe).ProductVersion; } catch { }
                }
                return new Installed { Dir = dir, Version = version, ExeName = info.Exe, Source = source };
            }
            catch (Exception e)
            {
                Log.Error("detect existing install", e);
                return null;
            }
        }

        static string DirOfQuoted(string cmd)
        {
            try
            {
                string p = cmd.Trim();
                if (p.StartsWith("\"")) p = p.Substring(1, p.IndexOf('"', 1) - 1);
                return Path.GetDirectoryName(p);
            }
            catch
            {
                return null;
            }
        }

        /// <summary>Compares dotted versions (prerelease suffixes are ignored). −1, 0, 1.</summary>
        public static int CompareVersions(string a, string b)
        {
            int[] P(string v) => (v ?? "0").Split('-', '+')[0].Split('.').Select(x => int.TryParse(x, out int n) ? n : 0).ToArray();
            var x1 = P(a);
            var x2 = P(b);
            for (int i = 0; i < Math.Max(x1.Length, x2.Length); i++)
            {
                int u = i < x1.Length ? x1[i] : 0, v = i < x2.Length ? x2[i] : 0;
                if (u != v) return u < v ? -1 : 1;
            }
            return 0;
        }

        /// <summary>
        /// What of this install is running. Only the editor itself blocks an install: Claude's MCP bridges
        /// (Gargona.exe in node mode running …\mcp\server.js, no window) and Chromium helpers
        /// (--type=…) are stopped by the Core's close-gargona.ps1 on its own.
        /// </summary>
        public sealed class RunningSet
        {
            public readonly List<int> Editors = new List<int>();
            public readonly List<int> Bridges = new List<int>();
            public readonly List<int> Helpers = new List<int>();
            public bool Blocking => Editors.Count > 0;
            public override string ToString() => $"{Editors.Count} editor, {Bridges.Count} bridge, {Helpers.Count} helper";
        }

        static readonly Regex BridgeArg = new Regex(@"[\\/]mcp[\\/]server\.js", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        /// <summary>
        /// Processes named like the exe whose image lives in <paramref name="dir"/>, classified by their
        /// command line. WMI sees every process of the session regardless of bitness; without WMI the
        /// Process API is used and everything counts as the editor (better ask than break it).
        /// </summary>
        public static RunningSet Running(BuildInfo info, string dir)
        {
            var set = new RunningSet();
            string root = dir != null ? Path.GetFullPath(dir).TrimEnd('\\') + "\\" : null;
            int self = Process.GetCurrentProcess().Id;
            try
            {
                string q = "SELECT ProcessId, ExecutablePath, CommandLine FROM Win32_Process WHERE Name = '" + info.Exe.Replace("\\", "\\\\").Replace("'", "\\'") + "'";
                using (var s = new ManagementObjectSearcher(q))
                using (var all = s.Get())
                {
                    foreach (ManagementBaseObject o in all)
                    {
                        using (o)
                        {
                            int pid = Convert.ToInt32(o["ProcessId"]);
                            if (pid == self) continue;
                            string path = o["ExecutablePath"] as string;
                            string cl = o["CommandLine"] as string;
                            // a process we cannot inspect (another user, elevated) still counts: better ask than break it
                            if (root != null && path != null && !path.StartsWith(root, StringComparison.OrdinalIgnoreCase)) continue;
                            if (cl != null && BridgeArg.IsMatch(cl)) set.Bridges.Add(pid);
                            else if (cl != null && cl.IndexOf("--type=", StringComparison.OrdinalIgnoreCase) >= 0) set.Helpers.Add(pid);
                            else set.Editors.Add(pid);
                        }
                    }
                }
                return set;
            }
            catch (Exception e)
            {
                Log.Error("process scan (WMI)", e);
            }
            string name = Path.GetFileNameWithoutExtension(info.Exe);
            foreach (var p in Process.GetProcessesByName(name))
            {
                using (p)
                {
                    try
                    {
                        if (p.Id == self) continue;
                        string path = null;
                        try { path = p.MainModule?.FileName; } catch { }
                        if (root == null || path == null || path.StartsWith(root, StringComparison.OrdinalIgnoreCase)) set.Editors.Add(p.Id);
                    }
                    catch { }
                }
            }
            return set;
        }
    }
}

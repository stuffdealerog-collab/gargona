using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Threading;

namespace Gargona.Setup
{
    enum Fail
    {
        None = 0,
        Args = 2,
        Payload = 3,
        Disk = 4,
        NotWritable = 5,
        AppRunning = 6,
        CoreFailed = 7,
        ExeMissing = 8,
        Launch = 9,
        Unexpected = 10,
        /// <summary>Another Setup of this product is running (silent mode waited a minute for it).</summary>
        Busy = 11,
    }

    sealed class InstallOptions
    {
        public string Dir;
        public bool DesktopShortcut = true;
        public bool Launch = true;
    }

    sealed class InstallResult
    {
        public Fail Code;
        public int CoreExit;
        public string Detail;
        public string Dir;
        public string Exe;
        public long Need, Free;
        public string Drive;
        /// <summary>NotWritable because the folder holds the user's own files (Documents, Desktop, …).</summary>
        public bool UserFolder;
        public bool Ok => Code == Fail.None;
    }

    /// <summary>Anything that reports install progress to the window (the real engine or the demo simulation).</summary>
    interface IInstallJob
    {
        /// <summary>Raw progress 0…1 (the UI smooths it and never lets it go backwards).</summary>
        double Progress { get; }
        InstallResult Result { get; }
        bool Finished { get; }
        void Start();
    }

    /// <summary>
    /// The real install: preflight → extract the embedded Core into a private temp folder (SHA-256 verified,
    /// locked against changes) → run it silently per user with /S /D=&lt;dir&gt; → watch the folder grow for
    /// progress → verify &lt;dir&gt;\&lt;exe&gt; → apply options → clean up.
    /// </summary>
    sealed class InstallJob : IInstallJob
    {
        readonly BuildInfo info;
        readonly InstallOptions opt;
        volatile float progress;
        volatile bool finished;
        InstallResult result;

        public InstallJob(BuildInfo info, InstallOptions opt)
        {
            this.info = info;
            this.opt = opt;
        }

        public double Progress => progress;
        public InstallResult Result => result;
        public bool Finished => finished;

        public void Start()
        {
            var t = new Thread(() =>
            {
                try
                {
                    result = Run();
                }
                catch (Exception e)
                {
                    Log.Error("install", e);
                    result = new InstallResult { Code = Fail.Unexpected, Detail = e.Message };
                }
                finished = true;
            }) { IsBackground = true, Name = "install" };
            t.Start();
        }

        void Report(double p)
        {
            if (p > progress) progress = (float)Math.Min(1, p);
        }

        public InstallResult RunSync()
        {
            try
            {
                return result = Run();
            }
            catch (Exception e)
            {
                Log.Error("install", e);
                return result = new InstallResult { Code = Fail.Unexpected, Detail = e.Message };
            }
        }

        InstallResult Run()
        {
            var sw = Stopwatch.StartNew();
            string dir = Installer.SafeTarget(info, opt.Dir ?? info.DefaultDir);
            Log.Info($"install {info.Product} {info.Version} → {dir} (desktop shortcut: {opt.DesktopShortcut}, launch: {opt.Launch})");

            // nothing is created before the Core is verified (a damaged Setup leaves no empty folder behind)
            var pre = Installer.Preflight(info, dir, false);
            if (!pre.Ok) return pre;

            string desktopLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), info.Shortcut + ".lnk");
            bool hadDesktopLnk = File.Exists(desktopLnk);
            long startSize = Installer.DirSize(dir, out _);

            string tmp = Installer.PrivateTempDir();
            Log.Info("temp: " + tmp);
            FileStream locked = null;
            try
            {
                // 1. extract + verify (0 → 0.12)
                try
                {
                    locked = Payload.Extract(info, tmp, p => Report(0.12 * p), CancellationToken.None);
                }
                catch (CorruptPayloadException e)
                {
                    Log.Error("payload", e);
                    return new InstallResult { Code = Fail.Payload, Detail = e.Message, Dir = dir };
                }
                catch (InvalidDataException e)
                {
                    Log.Error("payload", e);
                    return new InstallResult { Code = Fail.Payload, Detail = e.Message, Dir = dir };
                }
                catch (EndOfStreamException e)
                {
                    Log.Error("payload", e);
                    return new InstallResult { Code = Fail.Payload, Detail = e.Message, Dir = dir };
                }
                catch (IOException e) when (Installer.IsDiskFull(e))
                {
                    Log.Error("temp is full", e);
                    return new InstallResult { Code = Fail.Disk, Detail = e.Message, Dir = dir, Drive = Path.GetPathRoot(tmp) };
                }
                string core = locked.Name;
                Log.Info($"core extracted and verified in {sw.ElapsedMilliseconds} ms: {core}");
                Report(0.12);
                if (!Installer.CanWrite(dir, true))
                {
                    Log.Info("preflight: NotWritable: cannot create " + dir);
                    return new InstallResult { Code = Fail.NotWritable, Detail = "cannot create " + dir, Dir = dir };
                }

                // 2. run the Core silently (0.12 → 0.92)
                var psi = new ProcessStartInfo(core, "/S /D=" + dir)
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WorkingDirectory = tmp,
                };
                var coreStart = Stopwatch.StartNew();
                int exit;
                using (var p = Process.Start(psi))
                {
                    Log.Info("core started, pid " + p.Id);
                    double expectedSec = 2.5 + info.CoreSize / (110.0 * 1024 * 1024) + info.UnpackedSize / (70.0 * 1024 * 1024);
                    long minSize = startSize;
                    bool dropped = startSize < 1024 * 1024;
                    while (!p.WaitForExit(200))
                    {
                        long size = Installer.DirSize(dir, out _);
                        if (size < minSize) minSize = size;
                        if (!dropped && size < startSize / 2) dropped = true; // the old version was removed (update)
                        double bySize = dropped && info.UnpackedSize > 0 ? Math.Max(0, size - minSize) / (double)info.UnpackedSize : 0;
                        double t = coreStart.Elapsed.TotalSeconds;
                        double byTime = 0.86 * (1 - Math.Exp(-t / Math.Max(2, expectedSec * 0.75)));
                        double pc = Math.Min(1, Math.Max(bySize * 0.98, byTime));
                        Report(0.12 + 0.80 * pc);
                        if (coreStart.Elapsed.TotalMinutes > 20)
                        {
                            Log.Error("core is still running after 20 minutes; giving up waiting");
                            return new InstallResult { Code = Fail.CoreFailed, CoreExit = -1, Detail = "timeout", Dir = dir };
                        }
                    }
                    exit = p.ExitCode;
                }
                Log.Info($"core exited with {exit} after {coreStart.ElapsedMilliseconds} ms");
                Report(0.93);
                if (exit != 0) return new InstallResult { Code = Fail.CoreFailed, CoreExit = exit, Dir = dir };

                // 3. verify (0.93 → 0.96)
                string exe = Path.Combine(dir, info.Exe);
                if (!File.Exists(exe))
                {
                    var found = Existing.Detect(info);
                    if (found != null && File.Exists(found.Exe))
                    {
                        Log.Info("the Core chose another folder: " + found.Dir);
                        dir = found.Dir;
                        exe = found.Exe;
                    }
                    else
                    {
                        Log.Error("app missing after install: " + exe);
                        return new InstallResult { Code = Fail.ExeMissing, Dir = dir };
                    }
                }
                Report(0.96);

                // 4. options (0.96 → 1)
                if (!opt.DesktopShortcut && !hadDesktopLnk && File.Exists(desktopLnk))
                {
                    try
                    {
                        File.Delete(desktopLnk);
                        Log.Info("removed the desktop shortcut (option off): " + desktopLnk);
                    }
                    catch (Exception e)
                    {
                        Log.Error("remove desktop shortcut", e);
                    }
                }
                Report(1);
                Log.Info($"installed in {sw.ElapsedMilliseconds} ms: {exe}");
                return new InstallResult { Code = Fail.None, Dir = dir, Exe = exe };
            }
            finally
            {
                try { locked?.Dispose(); } catch { }
                Installer.DeleteTree(tmp);
            }
        }
    }

    /// <summary>The demo/showcase install: the same choreography with simulated progress.</summary>
    sealed class FakeInstallJob : IInstallJob
    {
        readonly double durationMs;
        readonly Fail fail;
        readonly BuildInfo info;
        double start = -1;

        public FakeInstallJob(BuildInfo info, double durationMs, Fail fail)
        {
            this.info = info;
            this.durationMs = durationMs;
            this.fail = fail;
        }

        public void Start() => start = Anim.Clock.Now;

        double T => start < 0 ? 0 : Math.Max(0, Anim.Clock.Now - start) / durationMs;

        /// <summary>Plausible real-world curve: a quick unpack, a slower copy with one hesitation, a fast finish.</summary>
        public static double Curve(double t)
        {
            t = Math.Max(0, Math.Min(1, t));
            double a = 0.12 * Math.Min(1, t / 0.12);                                   // unpack + verify
            double b = t > 0.12 ? 0.80 * Anim.Ease.InOut(Math.Min(1, (t - 0.12) / 0.78)) : 0; // copy
            double hes = t > 0.45 && t < 0.58 ? -0.04 * Math.Sin((t - 0.45) / 0.13 * Math.PI) : 0;
            double c = t > 0.9 ? 0.08 * Math.Min(1, (t - 0.9) / 0.1) : 0;            // shortcuts, finish
            return Math.Max(0, Math.Min(1, a + b + hes + c));
        }

        public double Progress
        {
            get
            {
                double p = Curve(T);
                if (fail != Fail.None) p = Math.Min(p, 0.63);
                return p;
            }
        }

        public bool Finished => fail != Fail.None ? T >= 0.62 : T >= 1;

        public InstallResult Result => fail == Fail.None
            ? new InstallResult { Code = Fail.None, Dir = info.DefaultDir, Exe = Path.Combine(info.DefaultDir, info.Exe) }
            : Installer.Sample(fail, info);
    }

    static class Installer
    {
        public static string NormalizeDir(string dir)
        {
            string d = Path.GetFullPath(Environment.ExpandEnvironmentVariables(dir.Trim().Trim('"')));
            return d.Length > 3 ? d.TrimEnd('\\', '/') : d;
        }

        /// <summary>
        /// The folder Gargona really goes into. Updates and the uninstaller replace and remove the install
        /// folder's files, so it must be new, empty, or already hold this app (its exe). A folder with other
        /// files in it (a picked «Documents\Gargona», a shared tools folder) gets a «&lt;Product&gt;» subfolder
        /// instead. The Core applies the same rule (build/installer.nsh customInit).
        /// </summary>
        public static string SafeTarget(BuildInfo info, string dir)
        {
            string d;
            try
            {
                d = NormalizeDir(dir);
            }
            catch
            {
                return dir;
            }
            for (int i = 0; i < 3; i++)
            {
                try
                {
                    if (!Directory.Exists(d) || File.Exists(Path.Combine(d, info.Exe)) || !Directory.EnumerateFileSystemEntries(d).Any()) return d;
                }
                catch
                {
                    return d; // unreadable: Preflight reports it
                }
                string sub = Path.Combine(d, info.Product);
                Log.Info($"install folder {d} holds other files: using {sub}");
                d = sub;
            }
            return d;
        }

        /// <summary>
        /// Folders that hold the user's own files: never an install folder (an update or an uninstall
        /// would touch them). The profile root itself and anything inside Documents, Desktop, Downloads,
        /// Pictures, Music, Videos, OneDrive and Gargona's / Claude's data folders.
        /// </summary>
        public static bool IsUserFolder(string full)
        {
            var inside = new List<string>();
            var exact = new List<string>();
            void Add(List<string> l, string p)
            {
                if (string.IsNullOrWhiteSpace(p)) return;
                try { l.Add(Path.GetFullPath(p).TrimEnd('\\')); } catch { }
            }
            string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            Add(exact, home);
            Add(exact, Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
            Add(exact, Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData));
            Add(exact, Native.UserProgramFiles());
            foreach (var f in new[] { Environment.SpecialFolder.MyDocuments, Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.MyPictures, Environment.SpecialFolder.MyMusic, Environment.SpecialFolder.MyVideos })
                Add(inside, Environment.GetFolderPath(f));
            Add(inside, Native.KnownFolder(Native.FOLDERID_Downloads));
            foreach (var v in new[] { "OneDrive", "OneDriveConsumer", "OneDriveCommercial", "GARGONA_HOME" })
                Add(inside, Environment.GetEnvironmentVariable(v));
            if (!string.IsNullOrEmpty(home))
                foreach (var n in new[] { "Documents", "Desktop", "Downloads", ".gargona", ".gargona-qa", ".claude", "OneDrive" })
                    Add(inside, Path.Combine(home, n));
            string f0 = full.TrimEnd('\\');
            if (exact.Any(p => string.Equals(p, f0, StringComparison.OrdinalIgnoreCase))) return true;
            return inside.Any(p => string.Equals(p, f0, StringComparison.OrdinalIgnoreCase) || f0.StartsWith(p + "\\", StringComparison.OrdinalIgnoreCase));
        }

        /// <summary>Checks the folder (writable, not a drive root, enough space) and that the app is not running.</summary>
        public static InstallResult Preflight(BuildInfo info, string dir, bool create)
        {
            var r = new InstallResult { Dir = dir };
            try
            {
                string full = NormalizeDir(dir);
                string root = Path.GetPathRoot(full);
                if (string.Equals(full.TrimEnd('\\'), root.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
                    return Fail_(r, Fail.NotWritable, "a drive root is not allowed");
                // (an existing install there — the Core put it there with /D= — may still be updated: the
                // uninstaller and updates touch only the app's own files)
                if (IsUserFolder(full) && !File.Exists(Path.Combine(full, info.Exe)))
                {
                    r.UserFolder = true;
                    return Fail_(r, Fail.NotWritable, "a folder with the user's own files is not an install folder: " + full);
                }
                string win = Environment.GetFolderPath(Environment.SpecialFolder.Windows).TrimEnd('\\');
                bool inWindows = !string.IsNullOrEmpty(win) && (full.Equals(win, StringComparison.OrdinalIgnoreCase) || full.StartsWith(win + "\\", StringComparison.OrdinalIgnoreCase));
                bool inWinTemp = inWindows && full.StartsWith(win + "\\Temp\\", StringComparison.OrdinalIgnoreCase);
                if (inWindows && !inWinTemp)
                    return Fail_(r, Fail.NotWritable, "the Windows folder is not allowed");
                // 1) writable at all (probe the nearest existing folder, create nothing yet)
                if (!CanWrite(full, false)) return Fail_(r, Fail.NotWritable, "cannot write to " + full);

                // 2) space: an update replaces the old files, so they count as free
                long free = Native.FreeBytes(full);
                if (free >= 0 && Directory.Exists(full)) free += DirSize(full, out _);
                long need = (long)(info.UnpackedSize * 1.1) + 64L * 1024 * 1024;
                string tempDir = Path.GetTempPath();
                bool sameVolume = string.Equals(Path.GetPathRoot(tempDir), root, StringComparison.OrdinalIgnoreCase);
                if (sameVolume) need += info.CoreSize * 2;
                if (free >= 0 && free < need)
                {
                    r.Need = need;
                    r.Free = free;
                    r.Drive = root.TrimEnd('\\');
                    return Fail_(r, Fail.Disk, $"need {need} bytes on {root}, free {free}");
                }
                if (!sameVolume)
                {
                    long tfree = Native.FreeBytes(tempDir);
                    long tneed = info.CoreSize * 2 + 32L * 1024 * 1024;
                    if (tfree >= 0 && tfree < tneed)
                    {
                        r.Need = tneed;
                        r.Free = tfree;
                        r.Drive = Path.GetPathRoot(tempDir).TrimEnd('\\');
                        return Fail_(r, Fail.Disk, $"need {tneed} bytes in TEMP, free {tfree}");
                    }
                }
                // 3) now create the folder for real
                if (create && !CanWrite(full, true)) return Fail_(r, Fail.NotWritable, "cannot create " + full);

                // 4) the editor must not be running from there (Claude's MCP bridges are closed by the Core)
                var running = Existing.Running(info, full);
                if (running.Blocking) return Fail_(r, Fail.AppRunning, info.Exe + " is running (" + running + ")");
                if (running.Bridges.Count > 0) Log.Info("Claude's MCP bridges run from there; the Core closes them: " + running);
                if (!info.CanInstall) return Fail_(r, Fail.Payload, "this Setup has no embedded installer");
                return r;
            }
            catch (Exception e)
            {
                Log.Error("preflight", e);
                return Fail_(r, Fail.NotWritable, e.Message);
            }
        }

        static InstallResult Fail_(InstallResult r, Fail f, string detail)
        {
            r.Code = f;
            r.Detail = detail;
            Log.Info($"preflight: {f}: {detail}");
            return r;
        }

        /// <summary>Probe-writes into the folder (or, when it does not exist yet, its nearest existing parent).</summary>
        public static bool CanWrite(string dir, bool create)
        {
            try
            {
                string target = dir;
                if (!Directory.Exists(dir))
                {
                    if (create) Directory.CreateDirectory(dir);
                    else target = Native.NearestExisting(dir);
                }
                if (target == null) return false;
                string probe = Path.Combine(target, ".gargona-setup-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".tmp");
                using (new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose)) { }
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static bool IsDiskFull(IOException e) => (e.HResult & 0xFFFF) == 112 || (e.HResult & 0xFFFF) == 39;

        /// <summary>A fresh, randomly named folder under %TEMP% that did not exist before.</summary>
        public static string PrivateTempDir()
        {
            var rnd = new byte[12];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(rnd);
            string dir = Path.Combine(Path.GetTempPath(), "gargona-setup-" + Payload.Hex(rnd));
            if (Directory.Exists(dir) || File.Exists(dir)) throw new IOException("temp folder collision");
            Directory.CreateDirectory(dir);
            return dir;
        }

        /// <summary>Removes leftovers of earlier Setup runs that crashed (only our own prefix, older than a day).</summary>
        public static void CleanStaleTemp()
        {
            try
            {
                foreach (var d in Directory.GetDirectories(Path.GetTempPath(), "gargona-setup-*"))
                {
                    if (Directory.GetCreationTimeUtc(d) < DateTime.UtcNow.AddDays(-1)) DeleteTree(d);
                }
            }
            catch { }
        }

        public static void DeleteTree(string dir)
        {
            for (int i = 0; i < 6; i++)
            {
                try
                {
                    if (!Directory.Exists(dir)) return;
                    Directory.Delete(dir, true);
                    return;
                }
                catch
                {
                    Thread.Sleep(150 * (i + 1));
                }
            }
            Log.Error("could not delete the temp folder " + dir);
        }

        public static long DirSize(string dir, out int files)
        {
            long total = 0;
            files = 0;
            try
            {
                if (!Directory.Exists(dir)) return 0;
                var stack = new Stack<DirectoryInfo>();
                stack.Push(new DirectoryInfo(dir));
                while (stack.Count > 0)
                {
                    var d = stack.Pop();
                    try
                    {
                        foreach (var fsi in d.EnumerateFileSystemInfos())
                        {
                            if (fsi is FileInfo f) { total += f.Length; files++; }
                            else if (fsi is DirectoryInfo sub && (sub.Attributes & FileAttributes.ReparsePoint) == 0) stack.Push(sub);
                        }
                    }
                    catch { }
                }
            }
            catch { }
            return total;
        }

        /// <summary>
        /// Starts the installed app (the app plays its full intro after --from-installer). A Setup started
        /// «as administrator» never hands its elevated token to Gargona: the app is opened through the
        /// desktop's Explorer instead (unelevated, without the intro hand-off).
        /// </summary>
        public static Process Launch(string exe)
        {
            if (Native.IsElevated())
            {
                Log.Info("the Setup runs elevated: opening the app through Explorer, unelevated: " + exe);
                return Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"), "\"" + exe + "\"")
                {
                    UseShellExecute = false,
                    WorkingDirectory = Path.GetDirectoryName(exe),
                });
            }
            Log.Info("launch " + exe);
            return Process.Start(new ProcessStartInfo(exe, "--from-installer")
            {
                UseShellExecute = false,
                WorkingDirectory = Path.GetDirectoryName(exe),
            });
        }

        public static InstallResult Sample(Fail f, BuildInfo info) => new InstallResult
        {
            Code = f,
            CoreExit = f == Fail.CoreFailed ? 2 : 0,
            Dir = info.DefaultDir,
            Drive = "C:",
            Need = info.UnpackedSize + 64L * 1024 * 1024,
            Free = 96L * 1024 * 1024,
        };

        public static Fail ParseFail(string s)
        {
            switch ((s ?? "").ToLowerInvariant())
            {
                case "disk": return Fail.Disk;
                case "folder": case "notwritable": case "not-writable": return Fail.NotWritable;
                case "running": case "app-running": return Fail.AppRunning;
                case "payload": case "corrupt": return Fail.Payload;
                case "missing": return Fail.ExeMissing;
                case "core": default: return Fail.CoreFailed;
            }
        }

        // ---------------- silent mode ----------------
        public static int RunSilent(Args a, BuildInfo info)
        {
            CleanStaleTemp();
            var opt = new InstallOptions
            {
                DesktopShortcut = !a.NoDesktopShortcut && info.DesktopShortcutDefault,
                Launch = !a.NoLaunch,
            };
            InstallResult r;
            // one Setup at a time per product, silent or not (two would race for one folder and registry key)
            using (var mutex = new Mutex(false, "Local\\Gargona.Setup." + info.AppId))
            {
                bool owned = false;
                try
                {
                    owned = mutex.WaitOne(TimeSpan.FromSeconds(60));
                }
                catch (AbandonedMutexException)
                {
                    owned = true;
                }
                if (!owned)
                {
                    r = new InstallResult { Code = Fail.Busy, Dir = a.Dir, Detail = "another Setup is running" };
                    Log.Error("another Setup of " + info.Product + " is still running after 60 s");
                }
                else
                {
                    try
                    {
                        // the machine state as it is now that no other Setup is running
                        var existing = Existing.Detect(info);
                        opt.Dir = SafeTarget(info, a.Dir ?? existing?.Dir ?? info.DefaultDir);
                        r = new InstallJob(info, opt).RunSync();
                    }
                    finally
                    {
                        mutex.ReleaseMutex();
                    }
                }
            }
            string line = "{\"ok\":" + (r.Ok ? "true" : "false") + ",\"code\":" + (int)r.Code + ",\"coreExit\":" + r.CoreExit +
                          ",\"dir\":" + Json.Quote(r.Dir) + ",\"exe\":" + Json.Quote(r.Exe) + ",\"log\":" + Json.Quote(Log.FilePath) +
                          ",\"detail\":" + Json.Quote(r.Detail) + "}";
            try { Console.Out.WriteLine(line); Console.Out.Flush(); } catch { }
            Log.Info("silent result: " + line);
            if (r.Ok && opt.Launch)
            {
                try { Launch(r.Exe)?.Dispose(); } catch (Exception e) { Log.Error("launch", e); }
            }
            return (int)r.Code;
        }
    }
}

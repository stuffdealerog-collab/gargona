using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace Gargona.Setup
{
    static class Native
    {
        // ---------------- DLL search hardening ----------------
        const uint LOAD_LIBRARY_SEARCH_USER_DIRS = 0x00000400;
        const uint LOAD_LIBRARY_SEARCH_SYSTEM32 = 0x00000800;

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool SetDefaultDllDirectories(uint flags);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern IntPtr AddDllDirectory(string dir);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "SetDllDirectoryW")]
        static extern bool SetDllDirectory(string dir);

        /// <summary>
        /// Removes the application folder and the current directory from the DLL search path: only System32
        /// and the .NET Framework's own folders are searched (the framework loads wpfgfx/PresentationNative
        /// from there). A planted DLL next to the Setup in Downloads is never loaded.
        /// </summary>
        public static void HardenDllSearch()
        {
            if (Environment.GetEnvironmentVariable("GARGONA_SETUP_NO_HARDEN") == "1") return;
            try
            {
                SetDllDirectory("");
                string rt = RuntimeEnvironment();
                if (rt != null)
                {
                    AddDllDirectory(rt);
                    string wpf = Path.Combine(rt, "WPF");
                    if (Directory.Exists(wpf)) AddDllDirectory(wpf);
                }
                SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_USER_DIRS);
            }
            catch
            {
                // Windows 7 without KB2533623 — not a supported OS for Gargona anyway
            }
        }

        static string RuntimeEnvironment()
        {
            try
            {
                return System.Runtime.InteropServices.RuntimeEnvironment.GetRuntimeDirectory().TrimEnd('\\');
            }
            catch
            {
                return null;
            }
        }

        // ---------------- disk ----------------
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        static extern bool GetDiskFreeSpaceEx(string dir, out ulong freeToCaller, out ulong total, out ulong totalFree);

        /// <summary>Free bytes available to this user on the volume of <paramref name="path"/> (nearest existing folder), or -1.</summary>
        public static long FreeBytes(string path)
        {
            string p = NearestExisting(path);
            if (p == null) return -1;
            if (!p.EndsWith("\\")) p += "\\";
            return GetDiskFreeSpaceEx(p, out ulong free, out _, out _) ? (long)Math.Min(free, long.MaxValue) : -1;
        }

        public static string NearestExisting(string path)
        {
            try
            {
                string p = Path.GetFullPath(path);
                while (!string.IsNullOrEmpty(p) && !Directory.Exists(p)) p = Path.GetDirectoryName(p);
                return string.IsNullOrEmpty(p) ? null : p;
            }
            catch
            {
                return null;
            }
        }

        // ---------------- known folders ----------------
        [DllImport("shell32.dll")]
        static extern int SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid id, uint flags, IntPtr token, out IntPtr path);

        static readonly Guid FOLDERID_UserProgramFiles = new Guid("5CD7AEE2-2219-4A67-B85D-6C9CE15660CB");
        public static readonly Guid FOLDERID_Downloads = new Guid("374DE290-123F-4565-9164-39C4925E467B");

        /// <summary>A known folder's path, or null.</summary>
        public static string KnownFolder(Guid id)
        {
            try
            {
                if (SHGetKnownFolderPath(id, 0, IntPtr.Zero, out IntPtr p) == 0)
                {
                    try
                    {
                        string s = Marshal.PtrToStringUni(p);
                        if (!string.IsNullOrEmpty(s)) return s;
                    }
                    finally
                    {
                        Marshal.FreeCoTaskMem(p);
                    }
                }
            }
            catch { }
            return null;
        }

        /// <summary>%LOCALAPPDATA%\Programs (the per-user Program Files; electron-builder's default root).</summary>
        public static string UserProgramFiles() =>
            KnownFolder(FOLDERID_UserProgramFiles) ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");

        // ---------------- elevation ----------------
        [DllImport("advapi32.dll", SetLastError = true)]
        static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);

        [DllImport("advapi32.dll", SetLastError = true)]
        static extern bool GetTokenInformation(IntPtr token, int cls, out int info, int len, out int retLen);

        [DllImport("kernel32.dll")]
        static extern IntPtr GetCurrentProcess();

        [DllImport("kernel32.dll")]
        static extern bool CloseHandle(IntPtr h);

        /// <summary>True when this process runs with an elevated (administrator) token.</summary>
        public static bool IsElevated()
        {
            try
            {
                if (!OpenProcessToken(GetCurrentProcess(), 0x0008 /*TOKEN_QUERY*/, out IntPtr t)) return false;
                try
                {
                    return GetTokenInformation(t, 20 /*TokenElevation*/, out int elevated, 4, out _) && elevated != 0;
                }
                finally
                {
                    CloseHandle(t);
                }
            }
            catch
            {
                return false;
            }
        }

        // ---------------- windows of other processes ----------------
        public delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

        [DllImport("user32.dll")]
        static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);

        [DllImport("user32.dll")]
        static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);

        [DllImport("user32.dll")]
        static extern bool IsWindowVisible(IntPtr hwnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern int GetWindowText(IntPtr hwnd, StringBuilder sb, int max);

        [DllImport("user32.dll")]
        static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        static extern bool ShowWindow(IntPtr hwnd, int cmd);

        [DllImport("user32.dll")]
        static extern bool IsIconic(IntPtr hwnd);

        const uint WM_CLOSE = 0x0010;
        const uint GW_OWNER = 4;

        /// <summary>Visible, unowned top-level windows of the given processes (what the user would close with ✕).</summary>
        public static List<IntPtr> TopWindows(ICollection<int> pids)
        {
            var list = new List<IntPtr>();
            EnumWindows((h, _) =>
            {
                GetWindowThreadProcessId(h, out uint pid);
                if (pids.Contains((int)pid) && IsWindowVisible(h) && GetWindow(h, GW_OWNER) == IntPtr.Zero) list.Add(h);
                return true;
            }, IntPtr.Zero);
            return list;
        }

        /// <summary>Politely asks windows to close (WM_CLOSE, exactly like the ✕ button). Never terminates anything.</summary>
        public static int RequestClose(ICollection<int> pids)
        {
            int n = 0;
            foreach (var h in TopWindows(pids))
            {
                if (PostMessage(h, WM_CLOSE, IntPtr.Zero, IntPtr.Zero)) n++;
            }
            return n;
        }

        public static void ActivateWindowByTitle(string title)
        {
            IntPtr found = IntPtr.Zero;
            var sb = new StringBuilder(256);
            EnumWindows((h, _) =>
            {
                sb.Clear();
                GetWindowText(h, sb, sb.Capacity);
                if (sb.ToString() == title && IsWindowVisible(h)) { found = h; return false; }
                return true;
            }, IntPtr.Zero);
            if (found != IntPtr.Zero)
            {
                if (IsIconic(found)) ShowWindow(found, 9 /*SW_RESTORE*/);
                SetForegroundWindow(found);
            }
        }

        // ---------------- taskbar attention ----------------
        [StructLayout(LayoutKind.Sequential)]
        struct FLASHWINFO
        {
            public uint cbSize;
            public IntPtr hwnd;
            public uint dwFlags;
            public uint uCount;
            public uint dwTimeout;
        }

        [DllImport("user32.dll")]
        static extern bool FlashWindowEx(ref FLASHWINFO fi);

        public static void Flash(IntPtr hwnd)
        {
            var fi = new FLASHWINFO { cbSize = (uint)Marshal.SizeOf(typeof(FLASHWINFO)), hwnd = hwnd, dwFlags = 0x2 /*TRAY*/ | 0xC /*TIMERNOFG*/, uCount = 3 };
            FlashWindowEx(ref fi);
        }

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        // ---------------- modern folder picker (IFileOpenDialog) ----------------
        [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
        class FileOpenDialogCoClass { }

        [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IFileDialog
        {
            [PreserveSig] int Show(IntPtr parent);
            void SetFileTypes(uint c, IntPtr specs);
            void SetFileTypeIndex(uint i);
            void GetFileTypeIndex(out uint i);
            void Advise(IntPtr sink, out uint cookie);
            void Unadvise(uint cookie);
            void SetOptions(uint fos);
            void GetOptions(out uint fos);
            void SetDefaultFolder(IShellItem si);
            void SetFolder(IShellItem si);
            void GetFolder(out IShellItem si);
            void GetCurrentSelection(out IShellItem si);
            void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
            void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
            void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
            void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
            void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
            void GetResult(out IShellItem si);
            void AddPlace(IShellItem si, int fdap);
            void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string ext);
            void Close(int hr);
            void SetClientGuid(ref Guid guid);
            void ClearClientData();
            void SetFilter(IntPtr filter);
        }

        [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellItem
        {
            void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
            void GetParent(out IShellItem si);
            void GetDisplayName(uint sigdn, [MarshalAs(UnmanagedType.LPWStr)] out string name);
            void GetAttributes(uint mask, out uint attrs);
            void Compare(IShellItem si, uint hint, out int order);
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
        static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IShellItem item);

        /// <summary>The Windows folder picker (Explorer-style). Returns null when cancelled.</summary>
        public static string PickFolder(IntPtr owner, string initial, string title, string okLabel)
        {
            IFileDialog dlg = null;
            try
            {
                dlg = (IFileDialog)new FileOpenDialogCoClass();
                dlg.GetOptions(out uint o);
                dlg.SetOptions(o | 0x20 /*PICKFOLDERS*/ | 0x40 /*FORCEFILESYSTEM*/ | 0x800 /*PATHMUSTEXIST*/ | 0x8 /*NOCHANGEDIR*/);
                if (!string.IsNullOrEmpty(title)) dlg.SetTitle(title);
                if (!string.IsNullOrEmpty(okLabel)) dlg.SetOkButtonLabel(okLabel);
                string start = initial != null ? NearestExisting(initial) : null;
                if (start != null)
                {
                    try
                    {
                        SHCreateItemFromParsingName(start, IntPtr.Zero, typeof(IShellItem).GUID, out IShellItem item);
                        dlg.SetFolder(item);
                    }
                    catch { }
                }
                if (dlg.Show(owner) != 0) return null;
                dlg.GetResult(out IShellItem res);
                res.GetDisplayName(0x80058000 /*SIGDN_FILESYSPATH*/, out string path);
                return path;
            }
            catch (Exception e)
            {
                Log.Error("folder picker", e);
                return null;
            }
            finally
            {
                if (dlg != null) Marshal.ReleaseComObject(dlg);
            }
        }
    }
}

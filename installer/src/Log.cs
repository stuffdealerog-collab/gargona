using System;
using System.IO;
using System.Text;

namespace Gargona.Setup
{
    /// <summary>Plain-text install log at %TEMP%\Gargona-Setup-yyyy-MM-dd-HHmmss.log («Открыть журнал»).</summary>
    static class Log
    {
        static readonly object Gate = new object();
        static StreamWriter w;
        public static string FilePath { get; private set; }

        public static void Open(BuildInfo info)
        {
            try
            {
                string name = $"{info.FilePrefix}-Setup-{DateTime.Now:yyyy-MM-dd-HHmmss}.log";
                FilePath = Path.Combine(Path.GetTempPath(), name);
                w = new StreamWriter(new FileStream(FilePath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite), new UTF8Encoding(true)) { AutoFlush = true };
            }
            catch
            {
                w = null;
            }
        }

        public static void Info(string message)
        {
            lock (Gate)
            {
                try
                {
                    w?.WriteLine($"{DateTime.Now:HH:mm:ss.fff}  {message}");
                }
                catch
                {
                    // logging must never break the install
                }
            }
        }

        public static void Error(string message, Exception e = null) => Info("ERROR " + message + (e != null ? ": " + e : ""));

        public static void Close()
        {
            lock (Gate)
            {
                try { w?.Dispose(); } catch { }
                w = null;
            }
        }
    }
}

<#
  Closes a running Gargona before the Core installer replaces (or the uninstaller removes) its files.
  Called by build/installer.nsh (customCheckAppRunning) from $PLUGINSDIR:
    powershell -NoProfile -ExecutionPolicy Bypass -File close-gargona.ps1 -InstallDir <folder>
  1. The editor (Gargona.exe without --type=… and not running …\mcp\server.js) gets WM_CLOSE
     (CloseMainWindow): it saves the open project on the way out, exactly as when the user closes it.
     Up to 12 s are given for that.
  2. Then whatever is left is stopped at once: Claude's MCP bridges run Gargona.exe in node mode
     (ELECTRON_RUN_AS_NODE) and have no window to close, Chromium helpers end with their editor.
     (Only bridges running — Claude connected, the editor closed — means no waiting at all.)
  Processes outside <folder> (another copy of Gargona, a dev checkout, a QA install) are never touched.
  Exit code 0: nothing of <folder> runs any more; 1: something could not be stopped.
  Processes are found through WMI (Win32_Process.ExecutablePath): the NSIS installer is 32-bit, and a
  32-bit PowerShell cannot read the path of a 64-bit process through Get-Process.
#>
param([Parameter(Mandatory = $true)][string]$InstallDir)

$dir = $InstallDir.TrimEnd('\') + '\'
# @{ Id; Editor } for every process started from $dir
function Get-Ours {
  $found = $null
  try {
    $found = @(Get-CimInstance -ClassName Win32_Process -ErrorAction Stop | Where-Object {
        $_.ProcessId -ne $PID -and $_.ExecutablePath -and $_.ExecutablePath.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase)
      } | ForEach-Object {
        $cl = "$($_.CommandLine)"
        [pscustomobject]@{ Id = [int]$_.ProcessId; Editor = -not ($cl -match '--type=' -or $cl -match '[\\/]mcp[\\/]server\.js') }
      })
  } catch {
    # No WMI: Get-Process sees what this PowerShell's bitness allows; everything counts as the editor.
    $found = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
        $_.Id -ne $PID -and $_.Path -and $_.Path.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase)
      } | ForEach-Object { [pscustomobject]@{ Id = $_.Id; Editor = $true } })
  }
  return , $found
}
function Wait-Until([scriptblock]$done, [double]$seconds) {
  $until = (Get-Date).AddSeconds($seconds)
  do {
    if (& $done) { return $true }
    Start-Sleep -Milliseconds 300
  } while ((Get-Date) -lt $until)
  return (& $done)
}

$ours = Get-Ours
if ($ours.Count -eq 0) { exit 0 }
$editors = @($ours | Where-Object { $_.Editor })
foreach ($e in $editors) {
  try {
    $p = Get-Process -Id $e.Id -ErrorAction Stop
    if ($p.MainWindowHandle -ne [IntPtr]::Zero) { [void]$p.CloseMainWindow() }
  } catch {}
}
if ($editors.Count -gt 0) { [void](Wait-Until { @((Get-Ours) | Where-Object { $_.Editor }).Count -eq 0 } 12) }
foreach ($o in (Get-Ours)) { Stop-Process -Id $o.Id -Force -ErrorAction SilentlyContinue }
if (Wait-Until { (Get-Ours).Count -eq 0 } 6) { exit 0 }
exit 1

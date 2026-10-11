<#
  Restarts Claude Desktop so it loads the Gargona MCP server.
  1. Works out how to start Claude Desktop again (Microsoft Store build first, classic build second).
  2. Closes only the Claude Desktop app. Claude Code CLI processes are also named claude.exe and are left alone.
  3. Re-writes the Gargona registration after Claude Desktop has exited: a running Claude Desktop
     rewrites its config from memory and can drop entries added while it was open.
  4. Starts Claude Desktop again.
  Usage: powershell -ExecutionPolicy Bypass -File restart-claude-desktop.ps1 -AppRoot <gargona folder> [-Exe <Gargona.exe>] [-NoStart]
  -Exe: an installed Gargona (no Node.js on a customer's PC) re-registers itself with `Gargona.exe --register-claude`.
#>
param(
  [Parameter(Mandatory = $true)][string]$AppRoot,
  [string]$Exe = "",
  [switch]$NoStart
)
$ErrorActionPreference = "Continue"
$log = Join-Path $env:USERPROFILE ".gargona\restart-claude.log"
New-Item -ItemType Directory -Force -Path (Split-Path $log) | Out-Null
function Log($m) { "$(Get-Date -Format s)  $m" | Add-Content -Path $log -Encoding UTF8; Write-Host $m }

# ---- 1. how to start it again ----
$launch = $null
$pkg = Get-AppxPackage -Name "Claude" -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $pkg) { $pkg = Get-AppxPackage -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "*Claude*" -and $_.Publisher -like "*Anthropic*" } | Select-Object -First 1 }
if ($pkg) {
  try {
    $appId = (Get-AppxPackageManifest $pkg).Package.Applications.Application | Select-Object -First 1 -ExpandProperty Id
    if ($appId) { $launch = "shell:AppsFolder\$($pkg.PackageFamilyName)!$appId" }
  } catch {}
}
if (-not $launch) {
  try { $sa = Get-StartApps -ErrorAction Stop | Where-Object { $_.Name -eq "Claude" } | Select-Object -First 1; if ($sa) { $launch = "shell:AppsFolder\$($sa.AppID)" } } catch {}
}
$classicExe = Join-Path $env:LOCALAPPDATA "AnthropicClaude\claude.exe"
if (-not $launch -and (Test-Path $classicExe)) { $launch = $classicExe }
Log "launch target: $launch"

# ---- 2. close Claude Desktop only ----
function Get-ClaudeDesktop {
  Get-Process -Name "claude" -ErrorAction SilentlyContinue | Where-Object {
    $p = $_.Path
    $p -and ($p -like "*\WindowsApps\*Claude*" -or $p -like "*\AnthropicClaude\*")
  }
}
$procs = @(Get-ClaudeDesktop)
if ($procs.Count) {
  Log "closing Claude Desktop ($($procs.Count) processes)"
  foreach ($p in $procs) { try { [void]$p.CloseMainWindow() } catch {} }
  for ($i = 0; $i -lt 20 -and @(Get-ClaudeDesktop).Count; $i++) { Start-Sleep -Milliseconds 500 }
  $left = @(Get-ClaudeDesktop)
  if ($left.Count) { Log "forcing $($left.Count) remaining processes"; $left | Stop-Process -Force -ErrorAction SilentlyContinue }
  for ($i = 0; $i -lt 20 -and @(Get-ClaudeDesktop).Count; $i++) { Start-Sleep -Milliseconds 500 }
} else {
  Log "Claude Desktop is not running"
}

# ---- 3. re-write the registration ----
if ($Exe -and (Test-Path -LiteralPath $Exe)) {
  # Installed Gargona: its own exe registers this copy (prints one JSON line; piping waits for it).
  $out = & $Exe --register-claude 2>&1 | Out-String
  Log "registration: $($out.Trim())"
} else {
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node -and (Test-Path "C:\Program Files\nodejs\node.exe")) { $node = "C:\Program Files\nodejs\node.exe" }
  $script = Join-Path $AppRoot "scripts\install-claude-desktop.mjs"
  if ($node -and (Test-Path $script)) {
    $out = & $node $script 2>&1 | Out-String
    Log "registration: $($out.Trim())"
  } else {
    Log "node or install script not found; registration not refreshed"
  }
}

# ---- 4. start it again ----
if (-not $NoStart -and $launch) {
  Start-Sleep -Milliseconds 600
  if ($launch -like "shell:*") { Start-Process "explorer.exe" -ArgumentList $launch } else { Start-Process $launch }
  Log "started Claude Desktop"
} elseif (-not $launch) {
  Log "could not find Claude Desktop to start; start it manually"
}

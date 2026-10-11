<#
  Gargona installer (Windows)
  Installs everything Gargona needs and connects it to Claude:
    1. Node.js LTS, FFmpeg, Python 3 (via winget when missing; Python is optional)
    2. Claude Code CLI (the in-app Brain runs on your Claude subscription through it)
    3. npm dependencies + build
    4. Local speech-to-text (faster-whisper in tools\stt\.venv, CUDA libraries when an NVIDIA GPU is present)
    5. MCP registration in Claude Desktop (classic and Microsoft Store builds) and Claude Code,
       then a restart of Claude Desktop so it loads Gargona
    6. Desktop / Start Menu shortcuts
  Usage:  powershell -ExecutionPolicy Bypass -File install.ps1 [-SkipSTT] [-WithUzbek] [-SkipShortcuts] [-NoRestartClaude]
    -WithUzbek  also download the Uzbek speech model now (yuldashev222/uzbek_stt_v1-ct2, 2.9 GB);
                otherwise it is downloaded the first time Uzbek speech is transcribed.
#>
param(
  [switch]$SkipSTT,
  [switch]$WithUzbek,
  [switch]$SkipShortcuts,
  [switch]$NoRestartClaude,
  [switch]$RestartClaude # kept for compatibility; restarting is the default
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root
$script:warnings = @()

function Step($t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "   OK  $t" -ForegroundColor Green }
function Warn($t) { Write-Host "   !!  $t" -ForegroundColor Yellow; $script:warnings += $t }
function Refresh-Path {
  $m = [Environment]::GetEnvironmentVariable("Path", "Machine")
  $u = [Environment]::GetEnvironmentVariable("Path", "User")
  $env:Path = "$m;$u;$env:LOCALAPPDATA\Microsoft\WinGet\Links;$env:USERPROFILE\.local\bin;$env:APPDATA\npm"
}
function Has($cmd) { return [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
function Winget-Install($id, $label) {
  if (-not (Has "winget")) { throw "winget is not available. Install '$label' manually and re-run." }
  Write-Host "   installing $label via winget..." -ForegroundColor DarkGray
  & winget install --id $id -e --accept-package-agreements --accept-source-agreements --silent --disable-interactivity
  $code = $LASTEXITCODE
  Refresh-Path
  # -1978335189 = already installed / no applicable upgrade
  if ($code -ne 0 -and $code -ne -1978335189) { Warn "winget install $id exited with code $code" }
}
function Native-Ok($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)" } }

Write-Host "Gargona installer" -ForegroundColor Magenta
Write-Host "folder: $Root"
Refresh-Path

# ---------- 1. runtimes ----------
Step "Node.js"
if (-not (Has "node")) { Winget-Install "OpenJS.NodeJS.LTS" "Node.js LTS" }
if (-not (Has "node")) { throw "Node.js still not found. Install it from https://nodejs.org, open a new terminal and re-run." }
$nodeV = (& node -v).Trim(); Ok "node $nodeV"
if ([int]($nodeV.TrimStart('v').Split('.')[0]) -lt 20) { Warn "Node 20+ recommended (found $nodeV)" }

Step "FFmpeg"
if (-not (Has "ffmpeg")) { Winget-Install "Gyan.FFmpeg" "FFmpeg" }
if (-not (Has "ffmpeg")) { throw "FFmpeg not found. Install it (winget install Gyan.FFmpeg), open a new terminal and re-run." }
Ok ((& ffmpeg -hide_banner -version 2>&1 | Select-Object -First 1) -replace "Copyright.*", "")

Step "Python 3 (for local speech-to-text)"
function Find-Python {
  foreach ($c in @("py -3.12", "py -3.11", "py -3", "python3", "python")) {
    try {
      $v = & cmd /c "$c --version 2>&1"
      if ($v -match "Python 3\.(\d+)" -and [int]$Matches[1] -ge 10) { return $c }
    } catch {}
  }
  return $null
}
$py = $null
if (-not $SkipSTT) {
  $py = Find-Python
  if (-not $py) {
    try { Winget-Install "Python.Python.3.12" "Python 3.12"; $py = Find-Python } catch { Warn "could not install Python: $($_.Exception.Message)" }
  }
  if ($py) { Ok "$py -> $(& cmd /c "$py --version 2>&1")" } else { Warn "Python 3.10+ not found: speech-to-text will be unavailable (install Python and re-run)" }
}

# ---------- 2. Claude Code CLI ----------
Step "Claude Code CLI"
if (-not (Has "claude")) {
  Write-Host "   installing Claude Code (native installer)..." -ForegroundColor DarkGray
  try { Invoke-RestMethod https://claude.ai/install.ps1 | Invoke-Expression } catch { Warn "native installer failed: $($_.Exception.Message)" }
  Refresh-Path
  if (-not (Has "claude")) {
    Write-Host "   trying npm..." -ForegroundColor DarkGray
    & npm install -g @anthropic-ai/claude-code
    Refresh-Path
  }
}
if (Has "claude") { Ok "claude $(& claude --version 2>&1 | Select-Object -First 1)" } else { Warn "Claude Code CLI not installed: the in-app Brain is unavailable (Claude Desktop still works)" }

# ---------- 3. build ----------
Step "npm dependencies + build"
$electronExe = Join-Path $Root "node_modules\electron\dist\electron.exe"
if (-not (Test-Path "node_modules")) { & npm install --no-audit --no-fund; Native-Ok "npm install" }
if (-not (Test-Path $electronExe)) {
  Write-Host "   fetching the Electron runtime..." -ForegroundColor DarkGray
  if (Test-Path "node_modules\electron\install.js") { & node "node_modules\electron\install.js" } else { & npm install --no-audit --no-fund electron }
  if (-not (Test-Path $electronExe)) { & npm rebuild electron }
  if (-not (Test-Path $electronExe)) { throw "Electron runtime is missing ($electronExe). Check your network and re-run." }
}
& npm run build; Native-Ok "build"
Ok "built dist\"

# ---------- 4. speech to text ----------
if (-not $SkipSTT -and $py) {
  Step "Local speech-to-text (faster-whisper)"
  try {
    $venv = Join-Path $Root "tools\stt\.venv"
    $vpy = Join-Path $venv "Scripts\python.exe"
    $healthy = $false
    if (Test-Path $vpy) { & $vpy -c "import sys" 2>$null; $healthy = ($LASTEXITCODE -eq 0) }
    if (-not $healthy) {
      if (Test-Path $venv) { Remove-Item -Recurse -Force $venv }
      & cmd /c "$py -m venv `"$venv`""; Native-Ok "python -m venv"
    }
    & $vpy -m pip install --quiet --disable-pip-version-check --upgrade pip; Native-Ok "pip upgrade"
    & $vpy -m pip install --quiet --disable-pip-version-check faster-whisper; Native-Ok "pip install faster-whisper"
    if (Has "nvidia-smi") {
      Write-Host "   NVIDIA GPU detected: installing CUDA runtime libraries" -ForegroundColor DarkGray
      & $vpy -m pip install --quiet --disable-pip-version-check nvidia-cublas-cu12 nvidia-cudnn-cu12
      if ($LASTEXITCODE -ne 0) { Warn "CUDA libraries failed to install: transcription will run on the CPU" }
    }
    Write-Host "   downloading the 'small' model (~460 MB, one time)..." -ForegroundColor DarkGray
    & $vpy -c "from faster_whisper import WhisperModel; WhisperModel('small', device='cpu', compute_type='int8'); print('model ready')"; Native-Ok "model download"
    if ($WithUzbek) {
      Write-Host "   downloading the Uzbek speech model (2.9 GB, one time)..." -ForegroundColor DarkGray
      & $vpy -c "from huggingface_hub import snapshot_download; print(snapshot_download('yuldashev222/uzbek_stt_v1-ct2'))"; Native-Ok "Uzbek model download"
      Ok "Uzbek speech model ready"
    }
    # GAZE (Claude's eyes on YouTube / Telegram references) reads pages with yt-dlp from this venv.
    & $vpy -m pip install --quiet --disable-pip-version-check -U "yt-dlp[default]"
    if ($LASTEXITCODE -ne 0) { Warn "yt-dlp failed to install: YouTube references will be unavailable" } else { Ok "yt-dlp ready (reference research)" }
    Ok "speech-to-text ready"
  } catch {
    Warn "speech-to-text setup failed: $($_.Exception.Message). Gargona works without it; re-run the installer to retry."
  }
} elseif ($SkipSTT) { Warn "speech-to-text skipped (-SkipSTT)" }

# ---------- 5. connect to Claude ----------
Step "Connect to Claude Desktop and Claude Code"
$claudeDesktop = @(Get-Process -Name "claude" -ErrorAction SilentlyContinue | Where-Object { $_.Path -and ($_.Path -like "*\WindowsApps\*Claude*" -or $_.Path -like "*\AnthropicClaude\*") })
if ($claudeDesktop.Count -and -not $NoRestartClaude) {
  # A running Claude Desktop rewrites its config from memory, so register while it is closed and start it again.
  Write-Host "   restarting Claude Desktop so it loads Gargona..." -ForegroundColor DarkGray
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root "scripts\restart-claude-desktop.ps1") -AppRoot $Root
  Ok "Claude Desktop restarted with Gargona connected"
} else {
  & node "scripts\install-claude-desktop.mjs"
  if ($LASTEXITCODE -ne 0) { Warn "registration reported a problem (see above)" }
  if ($claudeDesktop.Count) { Warn "Claude Desktop is running: quit and reopen it so it loads Gargona" }
}

# ---------- 6. shortcuts ----------
Step "Shortcuts"
$icon = Join-Path $Root "assets\icon.ico"
if (-not $SkipShortcuts) {
  $ws = New-Object -ComObject WScript.Shell
  foreach ($dir in @([Environment]::GetFolderPath("Desktop"), (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"))) {
    # Previous product name
    $old = Join-Path $dir "FableCut.lnk"
    if (Test-Path $old) { Remove-Item $old -Force; Ok "removed old shortcut $old" }
    $lnk = $ws.CreateShortcut((Join-Path $dir "Gargona.lnk"))
    $lnk.TargetPath = $electronExe
    $lnk.Arguments = "`"$Root`""
    $lnk.WorkingDirectory = $Root
    $lnk.Description = "Gargona - AI creative studio: editing, motion design and generation with Claude"
    if (Test-Path $icon) { $lnk.IconLocation = $icon }
    $lnk.Save()
    Ok "shortcut: $(Join-Path $dir 'Gargona.lnk')"
  }
}

Write-Host "`nDone." -ForegroundColor Magenta
if ($script:warnings.Count) { Write-Host "Warnings:" -ForegroundColor Yellow; $script:warnings | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow } }
Write-Host "  Start Gargona from the Desktop shortcut (Claude Desktop can also open it by itself)."
Write-Host "  In Claude Desktop, ask: `"Open Gargona and import C:\path\to\video.mp4`"."
Write-Host "  For the in-app Brain, sign in once: Brain panel > Sign in (runs 'claude login')."

<#
  DLL planting check for the customer Setup (it is started from Downloads, next to whatever else was
  downloaded): copies the Setup into a fresh folder together with genuine System32 DLLs that are not
  KnownDLLs, renders a few intro frames (no window, no install) and lists every module the process loads
  from its own folder. Expected: none. Used by test/setup.mjs.
    powershell -NoProfile -ExecutionPolicy Bypass -File dll-plant.ps1 -Setup <Gargona-QA-Setup.exe> -Work <scratch>
  Prints one line: MODULES <n> PLANTED [<dll,…>] EXIT <code>
#>
param([Parameter(Mandatory = $true)][string]$Setup, [Parameter(Mandatory = $true)][string]$Work)

$dir = Join-Path $Work ("plant-" + [guid]::NewGuid().ToString('N').Substring(0, 6))
New-Item -ItemType Directory -Force $dir, "$dir-frames" | Out-Null
Copy-Item -LiteralPath $Setup $dir
$known = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\KnownDLLs').PSObject.Properties |
  Where-Object { $_.Name -notmatch '^PS' } | ForEach-Object { "$($_.Value)".ToLower() }
$candidates = 'version.dll', 'uxtheme.dll', 'dwmapi.dll', 'cryptbase.dll', 'cryptsp.dll', 'profapi.dll', 'wtsapi32.dll',
  'textshaping.dll', 'dwrite.dll', 'd3d9.dll', 'd3d11.dll', 'dxgi.dll', 'propsys.dll', 'windowscodecs.dll', 'ntmarta.dll',
  'wldp.dll', 'mscoree.dll', 'rsaenh.dll', 'bcrypt.dll', 'sspicli.dll', 'winmm.dll', 'userenv.dll', 'amsi.dll', 'urlmon.dll',
  'secur32.dll', 'powrprof.dll', 'umpdc.dll', 'wintypes.dll', 'd2d1.dll', 'dcomp.dll', 'comctl32.dll', 'wbemcomn.dll',
  'fastprox.dll', 'wbemprox.dll'
foreach ($c in $candidates) {
  $src = Join-Path $env:SystemRoot "System32\$c"
  if ($known -notcontains $c -and (Test-Path $src)) { Copy-Item $src $dir }
}
$exe = Join-Path $dir (Split-Path $Setup -Leaf)
$p = Start-Process -FilePath $exe -ArgumentList @('--frames', "`"$dir-frames`"", '--scene', 'intro', '--fps', '12', '--scale', '1') -WorkingDirectory $dir -PassThru -WindowStyle Hidden
$seen = @{}
$sw = [Diagnostics.Stopwatch]::StartNew()
while (-not $p.HasExited -and $sw.Elapsed.TotalSeconds -lt 90) {
  try { $p.Refresh(); foreach ($m in $p.Modules) { $seen[$m.FileName.ToLower()] = 1 } } catch {}
}
if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }
$p.WaitForExit()
$hits = @($seen.Keys | Where-Object { $_.StartsWith($dir.ToLower()) -and -not $_.EndsWith('.exe') } | ForEach-Object { Split-Path $_ -Leaf })
"MODULES $($seen.Count) PLANTED [$($hits -join ',')] EXIT $($p.ExitCode)"
Remove-Item -Recurse -Force $dir, "$dir-frames" -ErrorAction SilentlyContinue

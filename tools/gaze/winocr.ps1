# GAZE helper: read on-screen text from frame images with Windows' built-in OCR (Windows.Media.Ocr).
# Every installed engine among -Langs reads every image; Gargona keeps, per image, the engine that
# reads more letters of its own script (the ru engine reads "HOOK" as Cyrillic look-alikes otherwise).
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File winocr.ps1 -ListFile frames.txt [-Langs en-US,ru]
#   powershell -NoProfile -ExecutionPolicy Bypass -File winocr.ps1 -ListOnly
#
# Output (stdout, UTF-8 JSON):
#   {"languages":[...],"used":[...],"images":[{"path","width","height","results":[{"lang","lines":[{"text","h"}]}]}]}
param(
  [string]$ListFile = "",
  [string]$Langs = "en-US,ru",
  [switch]$ListOnly
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]

$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]
function Await($op, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $null = $task.Wait(30000)
  return $task.Result
}

$available = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag })
if ($ListOnly) {
  [ordered]@{ languages = $available } | ConvertTo-Json -Compress
  exit 0
}
if (-not $ListFile -or -not (Test-Path -LiteralPath $ListFile)) { throw "ListFile not found: $ListFile" }

$engines = @()
foreach ($want in ($Langs -split ',')) {
  $w = $want.Trim()
  if (-not $w) { continue }
  $tag = $available | Where-Object { $_ -eq $w -or $_.Split('-')[0] -eq $w.Split('-')[0] } | Select-Object -First 1
  if ($tag -and -not ($engines | Where-Object { $_.tag -eq $tag })) {
    $e = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($tag))
    if ($e) { $engines += [pscustomobject]@{ tag = $tag; engine = $e } }
  }
}
if (-not $engines.Count) {
  $e = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($e) { $engines += [pscustomobject]@{ tag = $e.RecognizerLanguage.LanguageTag; engine = $e } }
}

$images = @()
foreach ($p in [System.IO.File]::ReadAllLines($ListFile, [System.Text.Encoding]::UTF8)) {
  if (-not $p.Trim()) { continue }
  $img = [ordered]@{ path = $p; width = 0; height = 0; results = @() }
  try {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($p)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $img.width = $bmp.PixelWidth
    $img.height = $bmp.PixelHeight
    $results = @()
    foreach ($en in $engines) {
      $res = Await ($en.engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
      $lines = @()
      foreach ($l in $res.Lines) {
        $hs = @($l.Words | ForEach-Object { $_.BoundingRect.Height })
        $h = 0
        if ($hs.Count) { $h = ($hs | Measure-Object -Maximum).Maximum }
        $lines += [ordered]@{ text = $l.Text; h = [math]::Round($h, 1) }
      }
      $results += [ordered]@{ lang = $en.tag; lines = $lines }
    }
    $img.results = $results
    try { $bmp.Dispose(); $stream.Dispose() } catch { }
  } catch {
    $img.error = $_.Exception.Message
  }
  $images += $img
}
[ordered]@{ languages = $available; used = @($engines | ForEach-Object { $_.tag }); images = $images } | ConvertTo-Json -Depth 8 -Compress

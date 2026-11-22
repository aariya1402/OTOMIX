# OTOMIX - P12-T01-S01-M01 fix pass #3 (import path only)
$RepoRoot = "C:\Oto Dj - Oto Mix\Oto Mix"
Set-Location $RepoRoot
$sb = New-Object System.Text.StringBuilder
function Log($text) { Write-Host $text; [void]$sb.AppendLine($text) }
function Section($title) { Log ""; Log "===== $title =====" }

$engineFile = Join-Path $RepoRoot "packages\adapter\src\essentia-engine.ts"
$content = Get-Content $engineFile -Raw
$old = "await import('essentia.js');"
$new = "await import('essentia.js/index.js');"
$found = $content.Contains($old)
$content = $content.Replace($old, $new)
Set-Content -Path $engineFile -Value $content -Encoding UTF8 -NoNewline
Section "1/3 Patched import path (found=$found)"
Log "Now importing: 'essentia.js/index.js' (as Node's own resolver suggested)"

Section "2/3 Rebuilding adapter then workers"
Log (pnpm --filter @otomix/adapter build 2>&1 | Out-String)
Log (pnpm --filter @otomix/workers build 2>&1 | Out-String)

Section "3/3 Running the test"
Log (pnpm vitest run packages/workers/test/engine-isolated.real.spec.ts --root $RepoRoot 2>&1 | Out-String)

$report = $sb.ToString()
$report | Set-Clipboard
Write-Host ""
Write-Host "Copied to clipboard ($([math]::Round($report.Length/1KB,1)) KB). Paste it back." -ForegroundColor Green

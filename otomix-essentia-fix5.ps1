# OTOMIX - P12-T01-S01-M01 fix pass #4 (TS declaration for the subpath)
$RepoRoot = "C:\Oto Dj - Oto Mix\Oto Mix"
Set-Location $RepoRoot
$sb = New-Object System.Text.StringBuilder
function Log($text) { Write-Host $text; [void]$sb.AppendLine($text) }
function Section($title) { Log ""; Log "===== $title =====" }

$dtsFile = Join-Path $RepoRoot "packages\adapter\src\essentia-js.d.ts"
Set-Content -Path $dtsFile -Value "declare module 'essentia.js';`ndeclare module 'essentia.js/index.js';" -Encoding UTF8
Section "1/3 Updated essentia-js.d.ts"
Log (Get-Content $dtsFile -Raw)

Section "2/3 Rebuilding adapter then workers (clean dist first, to rule out stale emit)"
Remove-Item (Join-Path $RepoRoot "packages\adapter\dist") -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $RepoRoot "packages\workers\dist") -Recurse -Force -ErrorAction SilentlyContinue
Log (pnpm --filter @otomix/adapter build 2>&1 | Out-String)
Log (pnpm --filter @otomix/workers build 2>&1 | Out-String)

Section "3/3 Running the test"
Log (pnpm vitest run packages/workers/test/engine-isolated.real.spec.ts --root $RepoRoot 2>&1 | Out-String)

$report = $sb.ToString()
$report | Set-Clipboard
Write-Host ""
Write-Host "Copied to clipboard ($([math]::Round($report.Length/1KB,1)) KB). Paste it back." -ForegroundColor Green

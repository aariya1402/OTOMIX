# OTOMIX - P12-T01-S01-M01 fix pass #5 (root cause: missing direct dependency)
$RepoRoot = "C:\Oto Dj - Oto Mix\Oto Mix"
Set-Location $RepoRoot
$sb = New-Object System.Text.StringBuilder
function Log($text) { Write-Host $text; [void]$sb.AppendLine($text) }
function Section($title) { Log ""; Log "===== $title =====" }

Section "1/4 Adding essentia.js as a DIRECT dependency of @otomix/adapter"
Log (pnpm --filter @otomix/adapter add essentia.js@0.1.3 2>&1 | Out-String)

Section "2/4 Reverting the import path to plain 'essentia.js' (the version that worked in the spike)"
$engineFile = Join-Path $RepoRoot "packages\adapter\src\essentia-engine.ts"
$content = Get-Content $engineFile -Raw
$content = $content.Replace("await import('essentia.js/index.js');", "await import('essentia.js');")
Set-Content -Path $engineFile -Value $content -Encoding UTF8 -NoNewline
Log (Select-String -Path $engineFile -Pattern "await import" | Out-String)

Section "3/4 Rebuilding adapter then workers (clean dist first)"
Remove-Item (Join-Path $RepoRoot "packages\adapter\dist") -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $RepoRoot "packages\workers\dist") -Recurse -Force -ErrorAction SilentlyContinue
Log (pnpm --filter @otomix/adapter build 2>&1 | Out-String)
Log (pnpm --filter @otomix/workers build 2>&1 | Out-String)

Section "4/4 Running the test"
Log (pnpm vitest run packages/workers/test/engine-isolated.real.spec.ts --root $RepoRoot 2>&1 | Out-String)

$report = $sb.ToString()
$report | Set-Clipboard
Write-Host ""
Write-Host "Copied to clipboard ($([math]::Round($report.Length/1KB,1)) KB). Paste it back." -ForegroundColor Green

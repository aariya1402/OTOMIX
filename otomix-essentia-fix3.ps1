# OTOMIX - P12-T01-S01-M01 fix pass #2
# Patches the known-broken index.ts export lines directly, verifies the
# test file, rebuilds, retries the test, and copies EVERYTHING to the
# clipboard for real this time.
$ErrorActionPreference = "Continue"
$RepoRoot = "C:\Oto Dj - Oto Mix\Oto Mix"
Set-Location $RepoRoot
$sb = New-Object System.Text.StringBuilder
function Log($text) {
    Write-Host $text
    [void]$sb.AppendLine($text)
}
function Section($title) {
    Log ""
    Log "===== $title ====="
}

$indexFile = Join-Path $RepoRoot "packages\adapter\src\index.ts"

Section "BEFORE: current index.ts"
$before = Get-Content $indexFile -Raw
Log $before

Section "1/4 Patching the two known-broken export lines in index.ts"
$oldExportA = "export { initializeEssentia, runAnalysis, shutdownEssentia } from './essentia-engine.js';"
$newExportA = "export { getEssentia, analyzeWithEssentia } from './essentia-engine.js';"
$oldExportB = "export type { EngineInput, EngineOutput } from './essentia-engine.js';"
$newExportB = "export type { EssentiaRawOutput } from './essentia-engine.js';"

$content = Get-Content $indexFile -Raw
$replacedA = $content.Contains($oldExportA)
$replacedB = $content.Contains($oldExportB)
$content = $content.Replace($oldExportA, $newExportA)
$content = $content.Replace($oldExportB, $newExportB)
Set-Content -Path $indexFile -Value $content -Encoding UTF8 -NoNewline
Log "Replaced export line A (found=$replacedA): $newExportA"
Log "Replaced export line B (found=$replacedB): $newExportB"

Section "AFTER: patched index.ts"
Log (Get-Content $indexFile -Raw)

Section "2/4 Verifying the test file exists"
$testFile = Join-Path $RepoRoot "packages\workers\test\engine-isolated.real.spec.ts"
if (Test-Path $testFile) {
    Log "FOUND: $testFile"
    Log "Size: $((Get-Item $testFile).Length) bytes"
} else {
    Log "MISSING: $testFile -- this explains 'No test files found'. Listing packages\workers\test\ :"
    $testDir = Join-Path $RepoRoot "packages\workers\test"
    if (Test-Path $testDir) {
        Log (Get-ChildItem $testDir | Out-String)
    } else {
        Log "packages\workers\test\ directory does not exist at all."
    }
}

Section "3/4 Rebuilding adapter then workers"
$adapterBuild = pnpm --filter @otomix/adapter build 2>&1 | Out-String
Log $adapterBuild
$workersBuild = pnpm --filter @otomix/workers build 2>&1 | Out-String
Log $workersBuild

Section "4/4 Running the test (trying repo-root-relative path, the robust form)"
$testRun = pnpm --filter @otomix/workers exec vitest run packages/workers/test/engine-isolated.real.spec.ts --root $RepoRoot 2>&1 | Out-String
Log $testRun

if ($testRun -match "No test files found") {
    Section "Fallback attempt: plain substring filter from repo root"
    $testRun2 = pnpm vitest run engine-isolated.real.spec.ts --root $RepoRoot 2>&1 | Out-String
    Log $testRun2
}

$report = $sb.ToString()
$report | Set-Clipboard
Write-Host ""
Write-Host "Full report copied to clipboard ($([math]::Round($report.Length/1KB,1)) KB). Paste it into the chat." -ForegroundColor Green

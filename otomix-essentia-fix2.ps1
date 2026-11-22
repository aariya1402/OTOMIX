# OTOMIX - P12-T01-S01-M01 fix pass #1 (parser-safe rewrite)
$ErrorActionPreference = "Stop"
$RepoRoot = "C:\Oto Dj - Oto Mix\Oto Mix"
Set-Location $RepoRoot

Write-Host ""
Write-Host "[1/4] Removing leftover files from earlier abandoned attempts..." -ForegroundColor Cyan
$leftovers = @(
  "test-essentia.cjs",
  "test-essentia.mjs",
  "packages\workers\test-essentia.cjs",
  "packages\workers\test-keyresult.cjs"
)
foreach ($f in $leftovers) {
  $full = Join-Path $RepoRoot $f
  if (Test-Path $full) {
    Remove-Item $full -Force
    Write-Host "  removed $f"
  }
}
$scratchPath = Join-Path $RepoRoot "scratch"
if (Test-Path $scratchPath) {
  Remove-Item $scratchPath -Recurse -Force
  Write-Host "  removed scratch folder"
}

Write-Host ""
Write-Host "[2/4] Adding ambient module declaration for essentia.js..." -ForegroundColor Cyan
$dtsPath = Join-Path $RepoRoot "packages\adapter\src\essentia-js.d.ts"
Set-Content -Path $dtsPath -Value "declare module 'essentia.js';" -Encoding UTF8

Write-Host ""
Write-Host "[3/4] Fixing exactOptionalPropertyTypes assignment in essentia-engine.ts..." -ForegroundColor Cyan
$engineFile = Join-Path $RepoRoot "packages\adapter\src\essentia-engine.ts"
$content = Get-Content $engineFile -Raw

$oldA = "out.key_temperley = keyProfileToPitchClass(essentia, vector, 'temperley');"
$newA = "const temperley = keyProfileToPitchClass(essentia, vector, 'temperley');`n  if (temperley !== undefined) out.key_temperley = temperley;"
$content = $content.Replace($oldA, $newA)

$oldB = "out.key_krumhansl = keyProfileToPitchClass(essentia, vector, 'krumhansl');"
$newB = "const krumhansl = keyProfileToPitchClass(essentia, vector, 'krumhansl');`n  if (krumhansl !== undefined) out.key_krumhansl = krumhansl;"
$content = $content.Replace($oldB, $newB)

$oldC = "out.key_edma = keyProfileToPitchClass(essentia, vector, 'edma');"
$newC = "const edma = keyProfileToPitchClass(essentia, vector, 'edma');`n  if (edma !== undefined) out.key_edma = edma;"
$content = $content.Replace($oldC, $newC)

Set-Content -Path $engineFile -Value $content -Encoding UTF8 -NoNewline

Write-Host ""
Write-Host "[4/4] Rebuilding and re-running the test directly..." -ForegroundColor Cyan
pnpm --filter @otomix/adapter build
pnpm --filter @otomix/workers build
Push-Location (Join-Path $RepoRoot "packages\workers")
pnpm exec vitest run test/engine-isolated.real.spec.ts
Pop-Location

Write-Host ""
Write-Host "Done. Copy ALL output above back to the chat, including any remaining tsc errors." -ForegroundColor Green
Write-Host ""
Write-Host "IMPORTANT - also run this separately and paste its output, I need to see index.ts:" -ForegroundColor Yellow
Write-Host "  Get-Content (Join-Path '$RepoRoot' 'packages\adapter\src\index.ts')" -ForegroundColor Yellow

# OTOMIX — P12-T01-S01-M01 fix pass #1
$ErrorActionPreference = "Stop"
$RepoRoot = "C:\Oto Dj - Oto Mix\Oto Mix"
Set-Location $RepoRoot

Write-Host "`n[1/4] Removing leftover files from earlier abandoned attempts..." -ForegroundColor Cyan
$leftovers = @(
  "test-essentia.cjs", "test-essentia.mjs",
  "packages\workers\test-essentia.cjs", "packages\workers\test-keyresult.cjs"
)
foreach ($f in $leftovers) {
  $full = Join-Path $RepoRoot $f
  if (Test-Path $full) { Remove-Item $full -Force; Write-Host "  removed $f" }
}
if (Test-Path "$RepoRoot\scratch") { Remove-Item "$RepoRoot\scratch" -Recurse -Force; Write-Host "  removed scratch/" }

Write-Host "`n[2/4] Adding ambient module declaration for essentia.js (no official types)..." -ForegroundColor Cyan
$dts = "declare module 'essentia.js';`n"
Set-Content -Path "$RepoRoot\packages\adapter\src\essentia-js.d.ts" -Value $dts -Encoding UTF8

Write-Host "`n[3/4] Fixing exactOptionalPropertyTypes assignment in essentia-engine.ts..." -ForegroundColor Cyan
$file = "$RepoRoot\packages\adapter\src\essentia-engine.ts"
$content = Get-Content $file -Raw
$content = $content -replace `
  "out\.key_temperley = keyProfileToPitchClass\(essentia, vector, 'temperley'\);\s*`r?`n\s*out\.key_krumhansl = keyProfileToPitchClass\(essentia, vector, 'krumhansl'\);\s*`r?`n\s*out\.key_edma = keyProfileToPitchClass\(essentia, vector, 'edma'\);", `
  @'
const temperley = keyProfileToPitchClass(essentia, vector, 'temperley');
  if (temperley !== undefined) out.key_temperley = temperley;
  const krumhansl = keyProfileToPitchClass(essentia, vector, 'krumhansl');
  if (krumhansl !== undefined) out.key_krumhansl = krumhansl;
  const edma = keyProfileToPitchClass(essentia, vector, 'edma');
  if (edma !== undefined) out.key_edma = edma;
'@
Set-Content -Path $file -Value $content -Encoding UTF8 -NoNewline

Write-Host "`n[4/4] Rebuilding and re-running the test directly (bypassing package.json script ambiguity)..." -ForegroundColor Cyan
pnpm --filter @otomix/adapter build
pnpm --filter @otomix/workers build
Push-Location "$RepoRoot\packages\workers"
pnpm exec vitest run test/engine-isolated.real.spec.ts
Pop-Location

Write-Host "`nDone. Copy ALL output above back to the chat — including any remaining tsc errors." -ForegroundColor Green
Write-Host "`nIMPORTANT: also run this and paste the output, I need to see what's currently in index.ts:" -ForegroundColor Yellow
Write-Host "  Get-Content '$RepoRoot\packages\adapter\src\index.ts'" -ForegroundColor Yellow

#Requires -Version 5.1
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$ProjectRoot = (Get-Location).Path,
    [switch]$RunBuild
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path (Join-Path $ProjectRoot 'packages/ui'))) {
    Write-Host "Not a valid OTOMIX root: $ProjectRoot" -ForegroundColor Red
    Write-Host "Run from inside 'C:\Oto Dj - Oto Mix\Oto Mix' or pass -ProjectRoot." -ForegroundColor Red
    exit 1
}

$stamp      = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupRoot = Join-Path $ProjectRoot ".fix-backups\$stamp"
$script:results = @()

function Report([string]$item, [string]$status, [string]$detail = '') {
    $color = switch ($status) {
        'PASS' { 'Green' } 'FAIL' { 'Red' } 'FIX' { 'Yellow' } default { 'Gray' }
    }
    Write-Host ("[{0}] {1}" -f $status, $item) -ForegroundColor $color
    if ($detail) { Write-Host "        $detail" -ForegroundColor DarkGray }
    $script:results += [pscustomobject]@{ Item=$item; Status=$status; Detail=$detail }
}
function Backup-File([string]$p) {
    if (-not (Test-Path $p)) { return }
    $rel  = $p.Substring($ProjectRoot.Length).TrimStart('\','/')
    $dest = Join-Path $backupRoot $rel
    New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
    Copy-Item $p $dest -Force
}
function Find-One([string]$filter) {
    Get-ChildItem -Path (Join-Path $ProjectRoot 'packages/ui/src') -Recurse -File -Filter $filter -ErrorAction SilentlyContinue |
        Select-Object -First 1
}

Write-Host "`n=== OTOMIX FIX VERIFIER ===" -ForegroundColor Cyan
Write-Host "ProjectRoot: $ProjectRoot`n" -ForegroundColor Gray

# -------- 1) Upload path ---------------------------------------------------
$client = Join-Path $ProjectRoot 'packages/ui/src/api/client.ts'
if (Test-Path $client) {
    $c = Get-Content $client -Raw
    if ($c -match '/api/v1/ingest') {
        Report '1a. client.ts ingest path' 'PASS' '/api/v1/ingest present'
    } elseif ($c -match "['`"]/ingest['`"]") {
        Report '1a. client.ts ingest path' 'FAIL' 'still /ingest — needs manual fix'
    } else {
        Report '1a. client.ts ingest path' 'FAIL' 'no ingest string found'
    }
} else { Report '1a. client.ts' 'FAIL' "not found: $client" }

$ar = Join-Path $ProjectRoot 'packages/gateway/src/routes/audio.ts'
if (Test-Path $ar) {
    if ((Get-Content $ar -Raw) -match 'ingest') { Report '1b. gateway routes/audio.ts' 'PASS' }
    else { Report '1b. gateway routes/audio.ts' 'FAIL' 'no ingest route' }
} else { Report '1b. gateway routes/audio.ts' 'FAIL' 'not found' }

# -------- 2) Audio playback ------------------------------------------------
$apc = Find-One 'AudioPlayerContext.tsx'
if ($apc) {
    $a = Get-Content $apc.FullName -Raw
    $hasBlob   = $a -match 'createObjectURL'
    $hasResume = $a -match '\.resume\s*\('
    $hasRevoke = $a -match 'revokeObjectURL'
    if ($hasBlob -and $hasResume -and $hasRevoke) {
        Report '2. AudioPlayerContext (blob+resume+revoke)' 'PASS'
    } else {
        $miss = @(); if(-not $hasBlob){$miss+='createObjectURL'}; if(-not $hasResume){$miss+='resume()'}; if(-not $hasRevoke){$miss+='revokeObjectURL'}
        Report '2. AudioPlayerContext' 'FAIL' ("missing: " + ($miss -join ', '))
    }
} else { Report '2. AudioPlayerContext.tsx' 'FAIL' 'not found' }

# -------- 3) Drag & Drop ---------------------------------------------------
$qc = Find-One 'QueueColumn.tsx'
$lc = Find-One 'LibraryColumn.tsx'
if ($qc -and ((Get-Content $qc.FullName -Raw) -match 'preventDefault')) { Report '3a. QueueColumn preventDefault' 'PASS' }
else { Report '3a. QueueColumn' 'FAIL' 'no preventDefault' }

if ($lc -and ((Get-Content $lc.FullName -Raw) -match "dataTransfer\.setData\s*\(\s*['`"]text/plain")) { Report '3b. LibraryColumn setData' 'PASS' }
else { Report '3b. LibraryColumn' 'FAIL' 'no setData text/plain' }

# -------- 4) CSS -----------------------------------------------------------
$css = Join-Path $ProjectRoot 'packages/ui/src/index.css'
if (Test-Path $css) {
    $cc = Get-Content $css -Raw
    if ($cc -match '\.library-row\s*\{[^}]*grid-template-columns\s*:\s*minmax\(200px') { Report '4a. CSS library-row grid' 'PASS' }
    else { Report '4a. CSS library-row grid' 'FAIL' 'not minmax(200px,...)' }
    if ($cc -match '\.cell\.title\s*\{[^}]*text-overflow\s*:\s*ellipsis') { Report '4b. CSS .cell.title ellipsis' 'PASS' }
    else { Report '4b. CSS .cell.title' 'FAIL' 'no ellipsis' }
} else { Report '4. index.css' 'FAIL' 'not found' }

# -------- 5) MixPlan loop --------------------------------------------------
$mix = Find-One 'MixPlanApp.tsx'
if ($mix) {
    $m = Get-Content $mix.FullName -Raw
    if ($m -match 'MIXPLAN_AUTOFILL' -or $m -match 'for\s*\(.*slice\(0,\s*1?0?\)' -or $m -match 'for\s*\(\s*const\s+\w+\s+of\s+') {
        Report '5. MixPlanApp multi-add loop' 'PASS'
    } else { Report '5. MixPlanApp' 'FAIL' 'no loop found' }
} else { Report '5. MixPlanApp.tsx' 'FAIL' 'not found' }

# -------- 7) preview-controller TS errors ---------------------------------
Write-Host ""
$pc = Join-Path $ProjectRoot 'packages/ui/src/mixplan/preview-controller.ts'
if (-not (Test-Path $pc)) {
    $f = Find-One 'preview-controller.ts'
    if ($f) { $pc = $f.FullName }
}
if (Test-Path $pc) {
    $raw   = Get-Content $pc -Raw
    $fixed1 = $raw -match 'listeners\[key\]\?\.clear\s*\(\s*\)'
    $fixed2 = $raw -notmatch '(?m)^\s*const\s+currentBar\s*=\s*getCurrentBar\('

    if ($fixed1 -and $fixed2) {
        Report '7a. preview-controller: listeners[key]?.clear()' 'PASS'
        Report '7b. preview-controller: currentBar removed' 'PASS'
    } else {
        Write-Host "[FIX] Applying safe fixes to preview-controller.ts..." -ForegroundColor Yellow
        Backup-File $pc
        $new = $raw

        if (-not $fixed1) {
            $new = [regex]::Replace($new, 'listeners\[key\]\.clear\s*\(\s*\)', 'listeners[key]?.clear()')
        }
        if (-not $fixed2) {
            # comment out instead of delete (preserves line structure for any future edits)
            $new = [regex]::Replace(
                $new,
                '(?m)^(\s*)const\s+currentBar\s*=\s*getCurrentBar\(([^;]*)\);\s*$',
                '$1// [fix-otomix] unused: const currentBar = getCurrentBar($2);'
            )
        }
        Set-Content -Path $pc -Value $new -NoNewline -Encoding UTF8

        # verify
        $after = Get-Content $pc -Raw
        if ($after -match 'listeners\[key\]\?\.clear\s*\(\s*\)') { Report '7a. preview-controller: listeners[key]?.clear()' 'FIX' }
        else { Report '7a. preview-controller' 'FAIL' 'could not patch listeners[key].clear()' }

        if ($after -notmatch '(?m)^\s*const\s+currentBar\s*=\s*getCurrentBar\(') { Report '7b. preview-controller: currentBar removed' 'FIX' }
        else { Report '7b. preview-controller' 'FAIL' 'could not patch currentBar' }
    }
} else { Report '7. preview-controller.ts' 'FAIL' 'not found anywhere' }

# -------- Build ------------------------------------------------------------
if ($RunBuild) {
    Write-Host "`n=== BUILD: pnpm --filter @otomix/ui build ===" -ForegroundColor Cyan
    Push-Location $ProjectRoot
    try {
        $out = & pnpm --filter '@otomix/ui' build 2>&1 | Out-String
        Write-Host $out
        if ($LASTEXITCODE -eq 0) { Report 'BUILD' 'PASS' 'exit 0' }
        else                      { Report 'BUILD' 'FAIL' "exit $LASTEXITCODE" }
    } finally { Pop-Location }
}

# -------- Summary ----------------------------------------------------------
Write-Host "`n=== SUMMARY ===" -ForegroundColor Cyan
$pass = @($script:results | Where-Object { $_.Status -eq 'PASS' }).Count
$fail = @($script:results | Where-Object { $_.Status -eq 'FAIL' }).Count
$fix  = @($script:results | Where-Object { $_.Status -eq 'FIX'  }).Count
Write-Host ("PASS: {0}   FIX: {1}   FAIL: {2}" -f $pass, $fix, $fail) -ForegroundColor White

if ($fail -eq 0 -and $fix -eq 0) {
    Write-Host "`n✓ همه چیز از قبل OK است." -ForegroundColor Green
} elseif ($fail -eq 0) {
    Write-Host "`n✓ همه مشکلات رفع شد. برای تأیید نهایی: .\verify-otomix.ps1 -RunBuild" -ForegroundColor Green
} else {
    Write-Host "`n✗ موارد FAIL (نیاز به بررسی دستی):" -ForegroundColor Red
    $script:results | Where-Object { $_.Status -eq 'FAIL' } | ForEach-Object {
        Write-Host ("  - {0}: {1}" -f $_.Item, $_.Detail) -ForegroundColor Red
    }
}

if (Test-Path $backupRoot) {
    Write-Host "`nBackups: $backupRoot" -ForegroundColor Cyan
}

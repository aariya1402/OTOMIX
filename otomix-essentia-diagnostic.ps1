# OTOMIX Essentia Integration Diagnostic
# Collects everything needed to answer: "how do we wire real Essentia into
# the existing adapter/worker-registry architecture (no library swap)?"
# Copies the full report to the clipboard. Paste it directly into the chat.

$RepoRoot = "C:\Oto Dj - Oto Mix\Oto Mix"
$sb = New-Object System.Text.StringBuilder

function Add-Section($title, $content) {
    [void]$sb.AppendLine("`n===== $title =====")
    if ($content) { [void]$sb.AppendLine($content) } else { [void]$sb.AppendLine("(no output / not found)") }
}

Set-Location $RepoRoot

# 1. Environment
$envInfo = @"
Node:   $(node -v 2>&1)
npm:    $(npm -v 2>&1)
pnpm:   $(pnpm -v 2>&1)
OS:     $([System.Environment]::OSVersion.VersionString)
Arch:   $([System.Environment]::Is64BitOperatingSystem)
Python: $(python --version 2>&1)
"@
Add-Section "ENVIRONMENT" $envInfo

# 2. Is a Python runtime available for real `essentia` (the Python package, not essentia.js)?
$pipEssentia = pip show essentia 2>&1
Add-Section "PIP SHOW essentia (native Python Essentia)" $pipEssentia

# 3. Any Essentia-related packages already installed anywhere in the workspace
$pnpmLockHits = Select-String -Path "$RepoRoot\pnpm-lock.yaml" -Pattern "essentia" -SimpleMatch -ErrorAction SilentlyContinue |
    ForEach-Object { $_.Line.Trim() } | Select-Object -Unique
Add-Section "pnpm-lock.yaml matches for 'essentia'" ($pnpmLockHits -join "`n")

$nodeModHits = Get-ChildItem "$RepoRoot\node_modules\.pnpm" -Directory -Filter "*essentia*" -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty Name
Add-Section "node_modules/.pnpm dirs matching 'essentia'" ($nodeModHits -join "`n")

# 4. Does a WASM build of essentia.js already exist anywhere (e.g. downloaded manually)?
$wasmHits = Get-ChildItem $RepoRoot -Recurse -Include "essentia-wasm*","*.wasm" -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch "node_modules\\\.pnpm\\(?!.*essentia)" } |
    Select-Object -ExpandProperty FullName -First 30
Add-Section "WASM / essentia build artifacts found on disk" ($wasmHits -join "`n")

# 5. The adapter-boundary files (this is the API seam the architecture requires)
$filesToShow = @(
    "packages\adapter\src\engine-client.ts",
    "packages\adapter\src\extract-features.ts",
    "packages\adapter\src\fallback-rms.ts",
    "packages\adapter\src\map.ts",
    "packages\adapter\src\normalize.ts",
    "packages\workers\src\engine-isolated.ts",
    "packages\core\src\registry\worker-registry.ts",
    "packages\core\src\config\analysis.ts"
)
foreach ($f in $filesToShow) {
    $full = Join-Path $RepoRoot $f
    if (Test-Path $full) {
        Add-Section "FILE: $f" (Get-Content $full -Raw)
    } else {
        Add-Section "FILE: $f" "NOT FOUND at this path"
    }
}

# 6. package.json dependency lists for the packages that would host the engine
$pkgFiles = @("packages\adapter\package.json","packages\workers\package.json","packages\core\package.json")
foreach ($p in $pkgFiles) {
    $full = Join-Path $RepoRoot $p
    if (Test-Path $full) { Add-Section "PACKAGE.JSON: $p" (Get-Content $full -Raw) }
}

# 7. Current git state
$gitInfo = @"
Branch: $(git rev-parse --abbrev-ref HEAD 2>&1)
HEAD:   $(git rev-parse --short HEAD 2>&1)
Status: $(git status --short 2>&1 | Out-String)
"@
Add-Section "GIT STATE" $gitInfo

# Output + clipboard
$report = $sb.ToString()
$report | Set-Clipboard
Write-Host "`nReport copied to clipboard ($([math]::Round($report.Length/1KB,1)) KB). Paste it into the chat." -ForegroundColor Green

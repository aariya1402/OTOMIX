<#
.SYNOPSIS
    Starts and verifies all OTOMIX local development services.
#>
$ErrorActionPreference = 'Stop'

function Wait-ForTcpListener {
    param(
        [string]$ComputerName,
        [int]$Port,
        [int]$TimeoutSeconds = 30
    )

    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    while ([DateTime]::UtcNow -lt $deadline) {
        $client = [System.Net.Sockets.TcpClient]::new()
        try {
            $connection = $client.ConnectAsync($ComputerName, $Port)
            if ($connection.Wait(500) -and $client.Connected) { return }
        } catch {
            Start-Sleep -Milliseconds 250
        } finally {
            $client.Dispose()
        }
    }

    throw "Timed out waiting for ${ComputerName}:$Port"
}

function Invoke-CheckedCommand {
    param(
        [string]$Name,
        [scriptblock]$Command
    )

    Write-Host "$Name..." -ForegroundColor Cyan
    & $Command
    if ($LASTEXITCODE -ne 0) {
        throw "$Name failed with exit code $LASTEXITCODE"
    }
}

function Get-HttpStatus {
    param(
        [string]$Uri,
        [string]$Token
    )

    $arguments = @('--noproxy', '*', '--silent', '--show-error', '--output', 'NUL', '--write-out', '%{http_code}')
    if ($Token) {
        $arguments += @('--header', "Authorization: Bearer $Token")
    }
    $arguments += $Uri
    $status = & curl.exe @arguments 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    return [int]("$status".Trim())
}

Write-Host 'Checking for stale Node listeners on ports 8080, 5173, and 8443...' -ForegroundColor Yellow
foreach ($port in @(8080, 5173, 8443)) {
    $processIds = @(
        Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
            Select-Object -ExpandProperty OwningProcess -Unique
    )
    foreach ($processId in $processIds) {
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId = $processId" -ErrorAction SilentlyContinue
        if (-not $owner) { continue }
        if ($owner.Name -notlike 'node*') {
            throw "Port $port is held by non-Node process $($owner.Name) (PID $processId); stop it before continuing."
        }
        Stop-Process -Id ([int]$processId) -Force -ErrorAction Stop
        Write-Host "Stopped stale Node process $processId on port $port."
    }
}

Write-Host 'Starting PostgreSQL and Redis containers...' -ForegroundColor Cyan
docker start otomix-postgres otomix-redis
if ($LASTEXITCODE -ne 0) { throw "Docker could not start PostgreSQL and Redis (exit code $LASTEXITCODE)." }
Wait-ForTcpListener -ComputerName '127.0.0.1' -Port 5434
Wait-ForTcpListener -ComputerName '127.0.0.1' -Port 6379
Write-Host 'PostgreSQL and Redis are ready.' -ForegroundColor Green

$adminDatabaseUrl = 'postgresql://postgres:postgres@localhost:5434/otomix'
$gatewayDatabaseUrl = 'postgresql://otomix_app:otomix_app@localhost:5434/otomix'
$originalDatabaseUrl = $env:DATABASE_URL
try {
    $env:DATABASE_URL = $adminDatabaseUrl
    Invoke-CheckedCommand -Name 'Running database migrations' -Command {
        pnpm --filter @otomix/db migrate
    }
    Invoke-CheckedCommand -Name 'Applying local database seeds' -Command {
        pnpm --filter @otomix/db seed
    }
} finally {
    $env:DATABASE_URL = $originalDatabaseUrl
}

Write-Host 'Starting JWKS server (8443)...' -ForegroundColor Cyan
$jwksCommand = "Set-Location -LiteralPath '$PSScriptRoot'; node .p09-tmp/jwks-https-server.mjs"
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoExit', '-Command', $jwksCommand) | Out-Null
Wait-ForTcpListener -ComputerName '127.0.0.1' -Port 8443
Write-Host 'JWKS server is ready.' -ForegroundColor Green

Write-Host 'Generating a local development token...' -ForegroundColor Cyan
Push-Location (Join-Path $PSScriptRoot 'packages/ui')
try {
    node scripts/generate-dev-token.mjs
    if ($LASTEXITCODE -ne 0) { throw "Development token generation failed with exit code $LASTEXITCODE." }
} finally {
    Pop-Location
}
$tokenLine = Get-Content (Join-Path $PSScriptRoot 'packages\ui\.env.local') |
    Where-Object { $_ -match '^VITE_DEV_TOKEN=' } |
    Select-Object -First 1
if (-not $tokenLine) { throw 'Generated VITE_DEV_TOKEN was not found in packages/ui/.env.local.' }
$devToken = ($tokenLine -split '=', 2)[1]

$jwksCertificate = Join-Path $PSScriptRoot '.p09-tmp\jwks-assets\tls-cert.pem'
$gatewayCommand = "Set-Location -LiteralPath '$PSScriptRoot'; " +
    "`$env:DATABASE_URL = '$gatewayDatabaseUrl'; " +
    "`$env:REDIS_URL = 'redis://127.0.0.1:6379'; " +
    "`$env:GATEWAY_TENANT_ID = 'otomix'; " +
    "`$env:GATEWAY_JWKS_URL = 'https://127.0.0.1:8443/.well-known/jwks.json'; " +
    "`$env:NODE_EXTRA_CA_CERTS = '$jwksCertificate'; " +
    "`$env:PORT = '8080'; " +
    'pnpm --filter @otomix/gateway dev'

Write-Host 'Starting Gateway (8080)...' -ForegroundColor Cyan
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoExit', '-Command', $gatewayCommand) | Out-Null
Wait-ForTcpListener -ComputerName '127.0.0.1' -Port 8080

$gatewayReady = $false
$healthDeadline = [DateTime]::UtcNow.AddSeconds(60)
while (-not $gatewayReady -and [DateTime]::UtcNow -lt $healthDeadline) {
    $gatewayReady = (Get-HttpStatus -Uri 'http://127.0.0.1:8080/health' -Token $devToken) -eq 200
    if (-not $gatewayReady) { Start-Sleep -Milliseconds 500 }
}
if (-not $gatewayReady) { throw 'Gateway did not become healthy on port 8080.' }
Write-Host 'Gateway listening and healthy.' -ForegroundColor Green

Write-Host 'Starting UI (5173)...' -ForegroundColor Cyan
$uiCommand = "Set-Location -LiteralPath '$PSScriptRoot'; pnpm --filter @otomix/ui run dev -- --host 127.0.0.1"
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoExit', '-Command', $uiCommand) | Out-Null
Wait-ForTcpListener -ComputerName '127.0.0.1' -Port 5173
$uiStatus = Get-HttpStatus -Uri 'http://127.0.0.1:5173/' -Token ''
if ($uiStatus -ne 200) { throw "UI did not respond successfully (HTTP $uiStatus)." }
Write-Host "UI responded with HTTP $uiStatus." -ForegroundColor Green

$apiStatus = Get-HttpStatus -Uri 'http://127.0.0.1:8080/api/v1/catalog/features?limit=200' -Token $devToken
if ($apiStatus -ne 200) { throw "Catalog API did not respond successfully (HTTP $apiStatus)." }
Write-Host "Catalog API responded with HTTP $apiStatus." -ForegroundColor Green

Write-Host 'All 5 services are running: PostgreSQL, Redis, JWKS, Gateway, and UI.' -ForegroundColor Green

<# 
.SYNOPSIS
    Starts all OTOMIX services.
#>
function Wait-ForTcpListener {
    param(
        [string]$ComputerName,
        [int]$Port,
        [int]$TimeoutSeconds = 20
    )

    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    while ([DateTime]::UtcNow -lt $deadline) {
        $client = [System.Net.Sockets.TcpClient]::new()
        try {
            $connection = $client.ConnectAsync($ComputerName, $Port)
            if ($connection.Wait(500) -and $client.Connected) { return }
        } catch {
        } finally {
            $client.Dispose()
        }
    }

    throw "Timed out waiting for ${ComputerName}:$Port"
}

docker start otomix-postgres 2>$null
docker start otomix-redis 2>$null
Start-Sleep -Seconds 2

Write-Host 'Killing existing processes on ports 8080, 5173, 8443...' -ForegroundColor Yellow
$ports = @(8080, 5173, 8443)
foreach ($port in $ports) {
    $process = Get-NetTCPConnection -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess
    if ($process) { Stop-Process -Id $process -Force -ErrorAction SilentlyContinue }
}
Start-Sleep -Seconds 1

Write-Host 'Starting JWKS Server (8443)...' -ForegroundColor Cyan
Start-Process powershell -ArgumentList '-NoExit', '-Command', "cd '$PSScriptRoot'; node .p09-tmp/jwks-https-server.mjs"
Wait-ForTcpListener -ComputerName '127.0.0.1' -Port 8443
Write-Host 'JWKS server is ready; generating a fresh local development token...' -ForegroundColor Cyan
Push-Location (Join-Path $PSScriptRoot 'packages/ui')
try {
    node scripts/generate-dev-token.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Local development token generation failed' }
} finally {
    Pop-Location
}

Write-Host 'Starting Gateway (8080)...' -ForegroundColor Cyan
if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) { throw 'DATABASE_URL must be set in the environment before starting the Gateway.' }

$gatewayCmd = "cd '$PSScriptRoot'; `$env:GATEWAY_TENANT_ID='otomix'; `$env:PORT='8080'; `$env:REDIS_URL='redis://127.0.0.1:6379'; `$env:GATEWAY_JWKS_URL='https://127.0.0.1:8443/.well-known/jwks.json'; `$env:NODE_EXTRA_CA_CERTS='../../.p09-tmp/jwks-assets/tls-cert.pem'; pnpm --filter @otomix/gateway dev"
Start-Process powershell -ArgumentList '-NoExit', '-Command', $gatewayCmd
Start-Sleep -Seconds 3

Write-Host 'Starting Frontend (5173)...' -ForegroundColor Cyan
Start-Process powershell -ArgumentList '-NoExit', '-Command', "cd '$PSScriptRoot'; pnpm --filter @otomix/ui dev"

Write-Host 'All services started!' -ForegroundColor Green

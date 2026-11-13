param([switch]$ServerOnly)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$serverDirectory = Join-Path $projectRoot 'server'
$executable = Join-Path $projectRoot 'desktop\src-tauri\target\release\ZHCKT Overlay App.exe'
if (-not $ServerOnly -and -not (Test-Path -LiteralPath $executable -PathType Leaf)) { throw 'Build the desktop first: npm.cmd run tauri -- build --no-bundle' }
function Get-Health {
    try { Invoke-RestMethod -Uri 'http://127.0.0.1:3000/health' -TimeoutSec 2 } catch { $null }
}
$health = Get-Health
if ($health -and ($health.service -ne 'zhckt' -or $health.studio -ne 1)) { throw 'Port 3000 is occupied by an older or different server. Close that server before starting ZHCKT.' }
if (-not $health) {
    $nodeExecutable = (Get-Command node.exe -ErrorAction Stop).Source
    $database = Join-Path $serverDirectory 'data\zhckt.sqlite'
    if (Test-Path -LiteralPath $database) {
        & $nodeExecutable (Join-Path $serverDirectory 'src\backup.js')
        if ($LASTEXITCODE -ne 0) { throw 'Database backup failed. Server was not started.' }
    }
    $logDirectory = Join-Path $serverDirectory 'data\logs'
    New-Item -ItemType Directory -Force -Path $logDirectory | Out-Null
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $stdout = Join-Path $logDirectory "server-$stamp.log"
    $stderr = Join-Path $logDirectory "server-$stamp.error.log"
    $env:ZHCKT_PORT = '3000'
    $env:NODE_ENV = 'production'
    $entry = Join-Path $serverDirectory 'src\index.js'
    $process = Start-Process -FilePath $nodeExecutable -ArgumentList ('"' + $entry + '"') -WorkingDirectory $serverDirectory -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    @{ pid = $process.Id; startedAt = $process.StartTime.ToUniversalTime().ToString('o'); executable = $nodeExecutable; entry = $entry } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $serverDirectory 'data\server-process.json') -Encoding UTF8
    for ($attempt = 0; $attempt -lt 40; $attempt++) {
        Start-Sleep -Milliseconds 250
        $health = Get-Health
        if ($health.service -eq 'zhckt' -and $health.studio -eq 1) { break }
        if ($process.HasExited) { throw "Server failed to start. See $stderr" }
    }
    if ($health.service -ne 'zhckt' -or $health.studio -ne 1) { throw "Server did not become ready. See $stderr" }
}
Write-Host 'ZHCKT server: http://127.0.0.1:3000'
Write-Host 'OBS: http://127.0.0.1:3000/overlay (1920 x 1080)'
if (-not $ServerOnly) { Start-Process -FilePath $executable -WorkingDirectory $projectRoot }

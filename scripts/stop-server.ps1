$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$receipt = Join-Path $projectRoot 'server\data\server-process.json'
if (-not (Test-Path -LiteralPath $receipt)) { Write-Host 'No server started by the ZHCKT launcher was found.'; exit 0 }
$record = Get-Content -Raw -LiteralPath $receipt | ConvertFrom-Json
$process = Get-Process -Id $record.pid -ErrorAction SilentlyContinue
if ($process) {
    $recordedStart = [datetime]$record.startedAt
    if ($process.ProcessName -ne 'node' -or $process.Path -ne $record.executable -or $process.StartTime.ToUniversalTime().Ticks -ne $recordedStart.ToUniversalTime().Ticks) { throw 'The recorded process ID belongs to another process. Nothing was stopped.' }
    $details = Get-CimInstance Win32_Process -Filter ("ProcessId = " + [int]$record.pid)
    $expectedEntry = Join-Path $projectRoot 'server\src\index.js'
    if ($record.entry -ne $expectedEntry -or -not $details.CommandLine.Contains($expectedEntry)) { throw 'The process is not the ZHCKT server. Nothing was stopped.' }
    Stop-Process -Id $process.Id -ErrorAction Stop
    $process.WaitForExit(5000) | Out-Null
}
Remove-Item -LiteralPath $receipt
Write-Host 'ZHCKT server stopped. OBS sources will be disconnected until the next start.'

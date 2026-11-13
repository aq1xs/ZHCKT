param([int]$OwnerPid = 0)
$ErrorActionPreference = 'Stop'
$current = Join-Path $PSScriptRoot 'current'
$exe = Join-Path $current 'BlueBottleClient.Interface.exe'
$node = Get-Command node -ErrorAction Stop
if ([int](& $node.Source -p 'process.versions.node.split(".")[0]') -lt 24) { throw 'Node.js 24+ required.' }
function Install-OfflineCache {
    $cacheOutput = & $node.Source (Join-Path $PSScriptRoot 'offline-cache.cjs') install 2>&1
    $cacheOutput | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'cache-startup.log') -Encoding UTF8
    if ($LASTEXITCODE -ne 0) { throw 'BlueBottle offline cache failed validation. See the startup log.' }
}
$instances = @(Get-Process -Name 'BlueBottleClient.Interface' -ErrorAction SilentlyContinue)
if (!$OwnerPid) {
    if ($instances | Where-Object Path -ne $exe) { throw 'Close the other League Broadcast instance first.' }
    if (!$instances) { Install-OfflineCache; Start-Process -FilePath $exe -WorkingDirectory $current -WindowStyle Hidden }
    & $node.Source (Join-Path $PSScriptRoot 'relay.cjs')
    exit $LASTEXITCODE
}

$owner = Get-Process -Id $OwnerPid
$mutex = [Threading.Mutex]::new($false, 'Local\ZHCKT-BlueBottle-Managed')
$acquired = $false
$client = $null
$relay = $null
try {
    try { $acquired = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (!$acquired) { exit 0 }
    $port = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 58871)
    try { $port.Start() } finally { $port.Stop() }
    $env:RIFT_BROADCAST_RELAY_PORT = '58871'
    Remove-Item Env:RIFT_BROADCAST_PUSH_URL,Env:RIFT_BROADCAST_PUSH_TOKEN -ErrorAction SilentlyContinue
    $env:ZHCKT_MANAGED_RELAY = '1'
    $instances = @(Get-Process -Name 'BlueBottleClient.Interface' -ErrorAction SilentlyContinue)
    if (!$instances) { Install-OfflineCache; $client = Start-Process -FilePath $exe -WorkingDirectory $current -WindowStyle Hidden -PassThru }
    $relayPath = Join-Path $PSScriptRoot 'relay.cjs'
    $relay = Start-Process -FilePath $node.Source -ArgumentList ('"' + $relayPath + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
    while (!$owner.HasExited -and !$relay.HasExited -and (!$client -or !$client.HasExited)) {
        Start-Sleep -Milliseconds 300
    }
} finally {
    foreach ($child in @($relay, $client)) {
        if ($child -and !$child.HasExited) {
            try { $child.Kill(); [void]$child.WaitForExit(3000) } catch { Write-Warning $_.Exception.Message }
        }
    }
    if ($acquired) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}

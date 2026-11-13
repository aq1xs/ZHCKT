$pipeName = "riftbroadcast-scanner"

Write-Host "==========================================" -ForegroundColor Cyan
Write-Host " RiftBroadcast Scanner Pipe Test"
Write-Host "==========================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Connecting to: \\.\pipe\$pipeName"
Write-Host ""

$pipe = New-Object System.IO.Pipes.NamedPipeClientStream(
    ".",
    $pipeName,
    [System.IO.Pipes.PipeDirection]::InOut
)

try {
    $pipe.Connect(5000)

    Write-Host "PIPE CONNECTED!" -ForegroundColor Green
    Write-Host ""

    Write-Host "IsConnected: $($pipe.IsConnected)"
    Write-Host "CanRead:     $($pipe.CanRead)"
    Write-Host "CanWrite:    $($pipe.CanWrite)"
    Write-Host ""

    $buffer = New-Object byte[] 65536

    Write-Host "Waiting for data..."
    Write-Host "Enter spectator/game."
    Write-Host ""

    while ($true) {

        $count = $pipe.Read($buffer, 0, $buffer.Length)

        if ($count -le 0) {
            Write-Host "Pipe closed."
            break
        }

        Write-Host ""
        Write-Host "==========================================" -ForegroundColor Yellow
        Write-Host "RECEIVED $count BYTES"
        Write-Host "=========================================="

        $hex = [BitConverter]::ToString(
            $buffer,
            0,
            [Math]::Min($count, 512)
        )

        Write-Host ""
        Write-Host "HEX:"
        Write-Host $hex

        Write-Host ""
        Write-Host "TEXT:"

        try {
            $text = [System.Text.Encoding]::UTF8.GetString(
                $buffer,
                0,
                $count
            )

            Write-Host $text
        }
        catch {
            Write-Host "[binary data]"
        }
    }
}
catch {
    Write-Host ""
    Write-Host "ERROR:" -ForegroundColor Red
    Write-Host $_.Exception.Message
}
finally {
    if ($pipe) {
        $pipe.Dispose()
    }
}
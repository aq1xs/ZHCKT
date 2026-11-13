$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$payload = [Console]::In.ReadToEnd() | ConvertFrom-Json
$bytes = [Convert]::FromBase64String($payload.data)
$entropy = [Text.Encoding]::UTF8.GetBytes('ZHCKT studio access v1')
if ($payload.action -eq 'protect') {
    $result = [Security.Cryptography.ProtectedData]::Protect($bytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
} elseif ($payload.action -eq 'unprotect') {
    $result = [Security.Cryptography.ProtectedData]::Unprotect($bytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
} else { throw 'Invalid session storage operation' }
[Console]::Out.Write([Convert]::ToBase64String($result))

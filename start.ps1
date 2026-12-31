param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$url = 'http://127.0.0.1:4747/'
function Test-AgentDeskService {
    try { return (Invoke-RestMethod -Uri ($url + 'api/health') -TimeoutSec 1).app -eq 'AgentDesk' }
    catch { return $false }
}
if (-not (Test-AgentDeskService)) {
    Start-Process -FilePath (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source -ArgumentList 'server.mjs' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
    for ($i=0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 200
        if (Test-AgentDeskService) { break }
    }
}
if (-not (Test-AgentDeskService)) { throw 'AgentDesk failed to start. Run npm start to see diagnostics.' }
if (-not $NoBrowser) { Start-Process $url }
Write-Output $url

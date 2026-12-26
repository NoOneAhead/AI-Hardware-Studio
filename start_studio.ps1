param(
    [int]$Port = 8780,
    [string]$BindHost = "127.0.0.1"
)

$ErrorActionPreference = "Stop"
$StudioRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $StudioRoot "backend"

Write-Host "Starting AI-Hardware-Studio on http://${BindHost}:${Port} ..." -ForegroundColor Cyan
$env:PYTHONPATH = $BackendDir
$env:PYTHONUTF8 = "1"
python -m uvicorn app.main:app --host $BindHost --port $Port

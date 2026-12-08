# Sets up the TIDAL Sing helper: a Python virtual environment with the separation model runtime.
# Run from this folder:  powershell -ExecutionPolicy Bypass -File install.ps1
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$py = (Get-Command python -ErrorAction SilentlyContinue)
if (-not $py) { throw "Python 3.10+ is required: https://www.python.org/downloads/" }
if (-not (Test-Path .venv)) { python -m venv .venv }
.\.venv\Scripts\python -m pip install --upgrade pip
.\.venv\Scripts\python -m pip install -r requirements.txt
Write-Host ""
Write-Host "Done. In TIDAL: Luna Settings -> TidalSing -> Helper folder:" -ForegroundColor Green
Write-Host "  $PSScriptRoot"

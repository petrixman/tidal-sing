# Sets up the TIDAL Sing helper: a Python virtual environment with the separation model runtime.
# Run from this folder:  powershell -ExecutionPolicy Bypass -File install.ps1
#
# Picks GPU support automatically:
#   NVIDIA GPU          -> PyTorch + ONNX Runtime with CUDA (both models run on the GPU)
#   AMD / Intel GPU     -> ONNX Runtime with DirectML (the fast model runs on the GPU)
#   none                -> CPU only
# Override with  -Device cuda | directml | cpu
param([ValidateSet("auto", "cuda", "directml", "cpu")][string]$Device = "auto")
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$py = (Get-Command python -ErrorAction SilentlyContinue)
if (-not $py) { throw "Python 3.10+ is required: https://www.python.org/downloads/" }

if ($Device -eq "auto") {
	$gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
	if ((Get-Command nvidia-smi -ErrorAction SilentlyContinue) -or ($gpus -match "NVIDIA")) { $Device = "cuda" }
	elseif ($gpus -match "AMD|Radeon|Intel.*(Arc|Iris|UHD|Graphics)") { $Device = "directml" }
	else { $Device = "cpu" }
	Write-Host "GPU(s): $($gpus -join ', ')"
}
Write-Host "Installing for: $Device" -ForegroundColor Cyan

if (-not (Test-Path .venv)) { python -m venv .venv }
function Invoke-Pip {
	& .\.venv\Scripts\python -m pip @args
	if ($LASTEXITCODE -ne 0) { throw "pip $args failed" }
}
Invoke-Pip install --upgrade pip
Invoke-Pip install -r requirements.txt

# Only one ONNX Runtime flavour may be installed at a time (pip warns about the ones that aren't)
$ErrorActionPreference = "Continue"
& .\.venv\Scripts\python -m pip uninstall -y -q onnxruntime onnxruntime-gpu onnxruntime-directml 2>&1 | Out-Null
$ErrorActionPreference = "Stop"
switch ($Device) {
	"cuda" {
		Invoke-Pip install --upgrade torch torchaudio --index-url https://download.pytorch.org/whl/cu128
		Invoke-Pip install onnxruntime-gpu
	}
	"directml" { Invoke-Pip install onnxruntime-directml }
	default { Invoke-Pip install onnxruntime }
}

Write-Host ""
& .\.venv\Scripts\python -c "import torch, onnxruntime as o; print('PyTorch CUDA:', torch.cuda.is_available(), '| ONNX Runtime providers:', o.get_available_providers())"
Write-Host ""
Write-Host "Done. In TIDAL: Luna Settings -> TidalSing -> Helper folder:" -ForegroundColor Green
Write-Host "  $PSScriptRoot"

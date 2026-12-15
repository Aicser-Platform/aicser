<#
Runs Aicser's own model on this Windows computer's graphics chip (Intel, AMD or NVIDIA), outside Docker.

  powershell -ExecutionPolicy Bypass -File aicser-llm-native.ps1 -Model C:\models\gemma-4-E4B-it-qat-UD-Q4_K_XL.gguf

Then, in deploy/.env.ee:  AISER_MODEL_RUNTIME_URL=http://host.docker.internal:8080/v1
Stop the aicser-llm container first, so that only one copy of the model is in memory. Ctrl+C stops this server.

Needs llama-server.exe on the PATH (a llama.cpp Vulkan build), or LM Studio with its Vulkan runtime (found by itself).
A drafter (mtp-*.gguf) for the same model size, beside the model or in its MTP folder, is used by itself.
The server listens on this computer only; Docker Desktop still reaches it as host.docker.internal.
#>
param(
  [Parameter(Mandatory = $true)][string]$Model,
  [string]$Draft = '',            # drafter file; 'none' turns it off
  [string]$Mmproj = '',           # vision projector, to read pictures
  [string]$Name = 'aicser-llm-v1.0-e4b',
  [int]$Port = 8080,
  [int]$Context = 16384,
  [int]$Slots = 1,
  [int]$DraftTokens = 2,
  [int]$CacheRam = 512,           # finished prompts kept for the next question, MiB
  [string]$Server = '',           # path of llama-server.exe
  [switch]$Check                  # print the command and stop
)
$ErrorActionPreference = 'Stop'

$Model = (Resolve-Path -LiteralPath $Model).Path
if (-not $Server) {
  $found = Get-Command llama-server.exe -ErrorAction SilentlyContinue
  if ($found) { $Server = $found.Source }
  else {
    $backends = Join-Path $env:USERPROFILE '.lmstudio\extensions\backends'
    $newest = Get-ChildItem $backends -Directory -Filter 'llama.cpp-win-x86_64-vulkan-*' -ErrorAction SilentlyContinue |
      Where-Object { Test-Path (Join-Path $_.FullName 'llama-server.exe') } |
      Sort-Object { [version](($_.Name -split '-')[-1]) } | Select-Object -Last 1
    if ($newest) {
      $Server = Join-Path $newest.FullName 'llama-server.exe'
      # LM Studio keeps the libraries its server needs in separate folders.
      $vendor = Get-ChildItem (Join-Path $backends 'vendor') -Directory -Filter 'win-llama-vulkan-*' | Sort-Object Name -Descending
      $env:PATH = (@($newest.FullName) + @($vendor | ForEach-Object { $_.FullName }) + $env:PATH) -join ';'
    }
  }
}
if (-not $Server) { throw 'llama-server was not found. Install a llama.cpp Vulkan build, or LM Studio, or pass -Server.' }

if (-not $Draft -and (Split-Path $Model -Leaf) -match '(?i)\b(E2B|E4B|12B|26B|31B)\b') {
  $size = $Matches[1]; $dir = Split-Path $Model
  $Draft = @($dir, (Join-Path $dir 'MTP')) | Where-Object { Test-Path -LiteralPath $_ } |
    ForEach-Object { Get-ChildItem -LiteralPath $_ -Filter 'mtp-*.gguf' } |
    Where-Object { $_.Name -match "(?i)\b$size\b" } | Sort-Object Length | Select-Object -First 1 |
    ForEach-Object { $_.FullName }
}

$run = @('-m', $Model, '--alias', $Name, '--host', '127.0.0.1', '--port', $Port, '-c', $Context, '--jinja',
  '--parallel', $Slots, '--kv-unified', '--flash-attn', 'on', '-ngl', '99', '--cache-ram', $CacheRam)
if ($Mmproj) { $run += @('--mmproj', (Resolve-Path -LiteralPath $Mmproj).Path) }
if ($Draft -and $Draft -ne 'none') {
  $run += @('-md', (Resolve-Path -LiteralPath $Draft).Path, '--spec-type', 'draft-mtp',
    '--spec-draft-n-max', $DraftTokens, '--spec-draft-ngl', '99')
}
Write-Host "$Server $($run -join ' ')"
if ($Check) { exit 0 }

if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
  throw "Port $Port is already in use. Choose another with -Port."
}
$freeGB = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1MB
$needGB = (Get-Item -LiteralPath $Model).Length / 1GB + 1
if ($freeGB -lt $needGB) {
  Write-Warning ('{0:n1} GB of memory is free and this model wants about {1:n1} GB. Close other programs, or it will be slow.' -f $freeGB, $needGB)
}
# The server reports its progress on the error stream; that is not a failure of this script.
$ErrorActionPreference = 'Continue'
& $Server @run
exit $LASTEXITCODE

# Installs CursorSTYH 4Miblo for the Windows user who runs it.
# Uses the Cursor account already signed in on this computer, and the Miblo
# already installed here. Never copies tokens into the project.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Find-Node {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $fallback = Join-Path ${env:ProgramFiles} 'nodejs\node.exe'
  if (Test-Path $fallback) { return $fallback }
  throw 'Node.js 20+ is required.'
}

$node = Find-Node
if (-not (Test-Path (Join-Path $env:LOCALAPPDATA 'Miblo\data\sdk.token'))) {
  throw 'Miblo is not installed, or the Status API token is missing.'
}

if (-not (Test-Path (Join-Path $root 'node_modules\@miblo\status'))) {
  if (Test-Path (Join-Path $root 'miblo-status-2.4.0.tgz')) {
    & npm install --omit=dev
  } else {
    throw 'Run npm install in this folder first, with the official @miblo/status package.'
  }
}

# CPU on this Dell answers only to an elevated reader. Start it when the task
# is already registered; registering itself needs one admin approval.
$cpuTask = Get-ScheduledTask -TaskName 'CursorSTYH-CPU' -ErrorAction SilentlyContinue
if ($cpuTask) { Start-ScheduledTask -TaskName 'CursorSTYH-CPU' -ErrorAction SilentlyContinue }

$startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\CursorSTYH-4Miblo.vbs'
$vbs = @"
Set sh = CreateObject("Wscript.Shell")
sh.CurrentDirectory = "$root"
sh.Run """$node"" src\run.mjs", 0, False
"@
Set-Content -Path $startup -Value $vbs -Encoding ASCII

# The supervisor goes first, or it would bring the old companion back.
foreach ($name in 'run', 'watch') {
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -match "src[/\\]$name\.mjs" } | ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
  }
}

$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$health = Join-Path $root 'state\health.json'
Remove-Item $health -Force -ErrorAction SilentlyContinue
Start-Process -FilePath $node -ArgumentList 'src\run.mjs' -WorkingDirectory $root -WindowStyle Hidden

# Only says it is installed once the new version is really the one running.
$running = $null
for ($i = 0; $i -lt 30 -and $running -ne $version; $i++) {
  Start-Sleep -Seconds 1
  try { $running = (Get-Content $health -Raw -ErrorAction Stop | ConvertFrom-Json).version } catch { $running = $null }
}
if ($running -ne $version) {
  throw "CursorSTYH 4Miblo $version did not start. See state\companion.log"
}
Write-Output "CursorSTYH 4Miblo $version is running. It uses the Cursor account signed in on this computer."

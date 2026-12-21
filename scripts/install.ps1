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

$startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\CursorSTYH-4Miblo.vbs'
$vbs = @"
Set sh = CreateObject("Wscript.Shell")
sh.CurrentDirectory = "$root"
sh.Run """$node"" src\watch.mjs", 0, False
"@
Set-Content -Path $startup -Value $vbs -Encoding ASCII

Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'src[/\\]watch\.mjs' } | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}

Start-Process -FilePath $node -ArgumentList 'src\watch.mjs' -WorkingDirectory $root -WindowStyle Hidden
Write-Output 'CursorSTYH 4Miblo installed. It uses the Cursor account signed in on this computer.'

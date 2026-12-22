# Starts CursorSTYH 4Miblo when Cursor opens a folder, if it is not already
# running. Status only: it never approves, answers or starts a task.
# Dot-source this file to reuse Start-CursorStyh from another hook.

$ErrorActionPreference = 'Continue'

function Start-CursorStyh {
  $root = Split-Path -Parent $PSScriptRoot
  $state = Join-Path $root 'state'
  $health = Join-Path $state 'health.json'
  $lock = Join-Path $state 'wake.lock'
  try {
    if (Test-Path $health) {
      $h = Get-Content $health -Raw -ErrorAction Stop | ConvertFrom-Json
      $age = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [int64]$h.t
      if ($age -ge 0 -and $age -lt 15000) { return }
    }
  } catch {}
  if (-not (Test-Path $state)) { New-Item -ItemType Directory -Force -Path $state | Out-Null }
  if (Test-Path $lock) {
    $lockAge = ((Get-Date) - (Get-Item $lock).LastWriteTime).TotalSeconds
    if ($lockAge -ge 0 -and $lockAge -lt 20) { return }
  }
  Set-Content -Path $lock -Value '1' -Encoding ASCII
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  $node = if ($nodeCmd) { $nodeCmd.Source } else { Join-Path ${env:ProgramFiles} 'nodejs\node.exe' }
  $run = Join-Path $root 'src\run.mjs'
  if (-not (Test-Path $node) -or -not (Test-Path $run)) { return }
  Start-Process -FilePath $node -ArgumentList 'src\run.mjs' -WorkingDirectory $root -WindowStyle Hidden
}

if ($MyInvocation.InvocationName -ne '.') {
  $null = [Console]::In.ReadToEnd()
  try { Start-CursorStyh } catch {}
  [Console]::Out.Write('{}')
  exit 0
}

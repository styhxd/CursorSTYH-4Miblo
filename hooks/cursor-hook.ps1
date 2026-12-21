# Cursor 3.35 on this PC runs hooks through PowerShell. Miblo's official
# command is cmd.exe syntax, so every hook exits 1 and Cursor never appears.
# This wrapper is valid in Windows PowerShell 5.1. It never decides allow/deny:
# it only forwards the official Miblo hook and records a status-only event.

$ErrorActionPreference = 'Continue'
$raw = [Console]::In.ReadToEnd()
$root = Split-Path -Parent $PSScriptRoot
$stateDir = Join-Path $root 'state'
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$node = if ($nodeCmd) { $nodeCmd.Source } else { Join-Path ${env:ProgramFiles} 'nodejs\node.exe' }
$hook = Join-Path $env:LOCALAPPDATA 'Miblo\bin\hook.js'
$data = (Join-Path $env:LOCALAPPDATA 'Miblo\data') -replace '\\', '/'

function Get-FallbackReply([string]$json) {
  $ev = ''
  try { $ev = [string](($json | ConvertFrom-Json).hook_event_name) } catch { $ev = '' }
  if ($ev -eq 'beforeSubmitPrompt') { return '{"continue":true}' }
  return '{}'
}

function Write-StatusEvent([string]$json) {
  try {
    if (-not (Test-Path $stateDir)) { New-Item -ItemType Directory -Force -Path $stateDir | Out-Null }
    $p = $json | ConvertFrom-Json
    $folder = ''
    $roots = @($p.workspace_roots)
    if ($roots.Count -gt 0 -and $roots[0]) {
      $folder = Split-Path -Leaf ([string]$roots[0]).TrimEnd('\', '/')
    } elseif ($p.cwd) {
      $folder = Split-Path -Leaf ([string]$p.cwd).TrimEnd('\', '/')
    }
    $tool = ''
    if ($p.tool_name) { $tool = [string]$p.tool_name }
    elseif ($p.hook_event_name -eq 'afterShellExecution') { $tool = 'Shell' }
    elseif ($p.hook_event_name -eq 'afterMCPExecution') { $tool = 'MCP' }
    elseif ($p.hook_event_name -eq 'afterFileEdit') { $tool = 'Edit' }
    $file = ''
    $input = $p.tool_input
    if ($input) {
      foreach ($k in @('file_path', 'notebook_path', 'path', 'target_notebook')) {
        if ($input.$k) {
          $file = Split-Path -Leaf ([string]$input.$k)
          break
        }
      }
    }
    $conversation = ''
    if ($p.conversation_id) { $conversation = [string]$p.conversation_id }
    elseif ($p.session_id) { $conversation = [string]$p.session_id }
    $rec = [ordered]@{
      t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
      event = [string]$p.hook_event_name
      tool = $tool
      folder = $folder
      file = $file
      conversation = $conversation
    }
    $line = ($rec | ConvertTo-Json -Compress)
    $eventFile = Join-Path $stateDir 'events.jsonl'
    for ($i = 0; $i -lt 8; $i++) {
      try {
        [System.IO.File]::AppendAllText($eventFile, $line + [Environment]::NewLine)
        break
      } catch {
        Start-Sleep -Milliseconds 40
      }
    }
  } catch {
    # status recording must never block Cursor
  }
}

Write-StatusEvent $raw

$out = ''
if ((Test-Path $node) -and (Test-Path $hook)) {
  try {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $node
    $psi.Arguments = "`"$hook`" --harness cursor --data `"$data`""
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    $proc = [System.Diagnostics.Process]::Start($psi)
    $proc.StandardInput.Write($raw)
    $proc.StandardInput.Close()
    if (-not $proc.WaitForExit(4000)) {
      try { $proc.Kill() } catch {}
    }
    $out = $proc.StandardOutput.ReadToEnd()
  } catch {
    $out = ''
  }
}

if ([string]::IsNullOrWhiteSpace($out)) {
  $out = Get-FallbackReply $raw
}
[Console]::Out.Write($out.Trim())
exit 0

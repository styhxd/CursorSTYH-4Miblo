# Same PowerShell wrapper for Miblo+ reply-hook.js on Cursor stop.
$ErrorActionPreference = 'Continue'
$raw = [Console]::In.ReadToEnd()
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$node = if ($nodeCmd) { $nodeCmd.Source } else { Join-Path ${env:ProgramFiles} 'nodejs\node.exe' }
$hook = Join-Path $env:LOCALAPPDATA 'Miblo\bin\reply-hook.js'
$data = (Join-Path $env:LOCALAPPDATA 'Miblo\data') -replace '\\', '/'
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
if (-not [string]::IsNullOrWhiteSpace($out)) {
  [Console]::Out.Write($out.Trim())
}
exit 0

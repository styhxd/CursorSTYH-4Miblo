# Looks at Cursor windows for a real approval / question card.
# Only buttons count: chat text that mentions approval must never trip this.
# Never clicks, never types, never approves.
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$approveButtons = @(
  'Approve',
  'Aprovar',
  'Accept',
  'Aceitar',
  'Run command',
  'Run',
  'Allow',
  'Permitir',
  'Allowlist'
)
$denyButtons = @(
  'Reject',
  'Deny',
  'Skip',
  'Cancel',
  'Recusar',
  'Pular',
  'Cancelar',
  'Reject all'
)
$askButtons = @(
  'Skip all questions',
  'Pular todas as perguntas',
  'Ask question'
)

function Test-Name([string]$name, [string[]]$list) {
  if ([string]::IsNullOrWhiteSpace($name)) { return $false }
  foreach ($n in $list) {
    if ($name.Equals($n, [StringComparison]::OrdinalIgnoreCase)) { return $true }
    if ($name.StartsWith($n + ' ', [StringComparison]::OrdinalIgnoreCase)) { return $true }
  }
  return $false
}

function Test-Visible($el) {
  try {
    if ($el.Current.IsOffscreen) { return $false }
    $r = $el.Current.BoundingRectangle
    if ($r.Width -lt 8 -or $r.Height -lt 8) { return $false }
    return $true
  } catch {
    return $false
  }
}

$found = $false
$reason = ''
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
  [System.Windows.Automation.ControlType]::Window
)
$windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
foreach ($w in $windows) {
  $procId = $w.Current.ProcessId
  $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
  if (-not $proc -or $proc.ProcessName -ne 'Cursor') { continue }

  $btnCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button
  )
  $buttons = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
  $hasApprove = $false
  $hasDeny = $false
  $hasAsk = $false
  $approveName = ''
  foreach ($b in $buttons) {
    if (-not (Test-Visible $b)) { continue }
    $name = [string]$b.Current.Name
    if (Test-Name $name $approveButtons) { $hasApprove = $true; $approveName = $name }
    if (Test-Name $name $denyButtons) { $hasDeny = $true }
    if (Test-Name $name $askButtons) { $hasAsk = $true; $approveName = $name }
  }
  if (($hasApprove -and $hasDeny) -or $hasAsk) {
    $found = $true
    $reason = if ($hasAsk) { 'pergunta no Cursor' } else { 'aprove no Cursor' }
    break
  }
}

@{ waiting = $found; reason = $reason } | ConvertTo-Json -Compress

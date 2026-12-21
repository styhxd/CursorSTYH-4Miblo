# Reads Cursor usage percentages from the Cursor window text, if the usage UI is visible.
# Never clicks, never types, never reads tokens.
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
  [System.Windows.Automation.ControlType]::Window
)
$windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
$texts = New-Object System.Collections.Generic.List[string]
foreach ($w in $windows) {
  $procId = $w.Current.ProcessId
  $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
  if (-not $proc -or $proc.ProcessName -ne 'Cursor') { continue }
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $stack = New-Object System.Collections.Stack
  $stack.Push(@($w, 0))
  $seen = 0
  while ($stack.Count -gt 0 -and $seen -lt 700) {
    $item = $stack.Pop()
    $el = $item[0]
    $depth = [int]$item[1]
    $seen++
    $name = [string]$el.Current.Name
    if ($name -and $name.Length -lt 120) { $texts.Add($name) }
    if ($depth -ge 14) { continue }
    $child = $walker.GetFirstChild($el)
    while ($child -ne $null) {
      $stack.Push(@($child, $depth + 1))
      $child = $walker.GetNextSibling($child)
    }
  }
}

$joined = ($texts -join ' | ')
$total = $null; $auto = $null; $api = $null
if ($joined -match '(?i)(?:included usage|uso inclu[ií]do|you.?ve used|voc[eê] usou)[^\d]{0,24}(\d{1,3})\s*%') { $total = [int]$Matches[1] }
if ($joined -match '(?i)(?:auto(?: mode)?|modelos? auto)[^\d]{0,24}(\d{1,3})\s*%') { $auto = [int]$Matches[1] }
if ($joined -match '(?i)(?:api(?: usage)?|modelos? nomeados|named models)[^\d]{0,24}(\d{1,3})\s*%') { $api = [int]$Matches[1] }

@{
  ok = ($total -ne $null -or $auto -ne $null -or $api -ne $null)
  total = $total
  auto = $auto
  api = $api
  seen = [Math]::Min(12, $texts.Count)
} | ConvertTo-Json -Compress

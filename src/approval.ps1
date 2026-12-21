# Looks at Cursor windows for a real approval / question card.
# Only buttons count: chat text that mentions approval must never trip this.
# Never clicks, never types, never approves.
#
# Without arguments: one scan, one JSON line.
# With -Loop: one JSON line per scan until the parent process ends. The
# companion restarts this program when the lines stop coming.
#
# Keep this file ASCII: Windows PowerShell 5.1 reads it as ANSI.
param([switch]$Loop, [int]$ParentPid = 0, [int]$EveryMs = 900)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$AE = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$TS = [System.Windows.Automation.TreeScope]

# A shortcut hint may follow the label ("Run Ctrl+Enter").
$tail = '(\s*[^\p{L}\p{N}\s].*|\s+(Ctrl|Shift|Alt|Enter|Esc|Tab|Cmd)\b.*)?$'
$runRe = '^(Run|Run command|Run script|Run anyway|Executar|Executar comando|Always run|Sempre executar)' + $tail
$approveRe = '^(Approve|Aprovar|Aprovar ferramenta.*|Allow|Allow once|Permitir|Permitir uma vez|Accept|Aceitar)' + $tail
$denyRe = '^(Skip|Pular|Reject|Rejeitar|Recusar|Deny|Negar|Not now|Agora n.o|Cancel|Cancelar)' + $tail
$askRe = '^(Skip all questions|Pular todas as perguntas)' + $tail

$cache = New-Object System.Windows.Automation.CacheRequest
$cache.Add($AE::NameProperty)
$cache.Add($AE::BoundingRectangleProperty)
$cache.AutomationElementMode = [System.Windows.Automation.AutomationElementMode]::None

$winCond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Window)
$btnCond = New-Object System.Windows.Automation.OrCondition(
  (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Button)),
  (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::SplitButton))
)

function Test-Near($a, $b) {
  # Same card: neighbours in reading order and, when both have a place on the
  # screen, on about the same line. A card scrolled out of view still counts.
  if ([Math]::Abs($a.i - $b.i) -gt 6) { return $false }
  if ($a.r.IsEmpty -or $b.r.IsEmpty) { return $true }
  return ([Math]::Abs($a.r.Y - $b.r.Y) -le 80)
}

function Invoke-Scan {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $res = [ordered]@{ ok = $true; waiting = $false; kind = ''; windows = 0; buttons = 0; blind = $false; ms = 0; labels = @() }
  try {
    $ids = @(Get-Process -Name Cursor | ForEach-Object { $_.Id })
    foreach ($w in $AE::RootElement.FindAll($TS::Children, $winCond)) {
      if ($ids -notcontains $w.Current.ProcessId) { continue }
      $res.windows++
      $scope = $cache.Activate()
      try { $found = $w.FindAll($TS::Descendants, $btnCond) } finally { $scope.Dispose() }

      $yes = @(); $no = @(); $i = 0
      foreach ($b in $found) {
        $i++
        $name = ([string]$b.Cached.Name).Trim()
        if (-not $name -or $name.Length -gt 60) { continue }
        $res.buttons++
        $item = @{ i = $i; r = $b.Cached.BoundingRectangle; n = $name; k = '' }
        if ($name -match $askRe) { $res.waiting = $true; $res.kind = 'ask'; $res.labels = @($name) }
        elseif ($name -match $runRe) { $item.k = 'run'; $yes += $item }
        elseif ($name -match $approveRe) { $item.k = 'approve'; $yes += $item }
        elseif ($name -match $denyRe) { $no += $item }
      }
      foreach ($y in $yes) {
        foreach ($n in $no) {
          if (Test-Near $y $n) {
            $res.waiting = $true
            if ($res.kind -ne 'ask') { $res.kind = $y.k }
            $res.labels = @($y.n, $n.n)
          }
        }
      }
      if (-not $res.waiting) { $res.labels += @(@($yes + $no) | ForEach-Object { $_.n } | Select-Object -First 6) }
      if ($res.waiting) { break }
    }
    # Cursor is there but shows no buttons at all: the scan cannot see it.
    $res.blind = ($res.buttons -eq 0)
  } catch {
    $res.ok = $false
  }
  $res.ms = [int]$sw.ElapsedMilliseconds
  [Console]::Out.WriteLine(($res | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}

if (-not $Loop) { Invoke-Scan; exit 0 }
while ($true) {
  if ($ParentPid -gt 0 -and -not (Get-Process -Id $ParentPid)) { exit 0 }
  Invoke-Scan
  Start-Sleep -Milliseconds $EveryMs
}

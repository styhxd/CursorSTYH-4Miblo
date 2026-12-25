# Reads temperatures for the CursorSTYH Desk page. Status only: it never
# changes fans, clocks or thermal profiles.
# SSD: NVMe health log. GPU: the NVIDIA driver. CPU: Dell AWCC, which Windows
# only answers for an elevated reader. -CpuLoop writes state/cpu.json.

param([switch]$CpuLoop, [int]$ParentPid = 0)

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$state = Join-Path $root 'state'
$cpuFile = Join-Path $state 'cpu.json'

function Read-Awcc([int]$sensor) {
  try {
    $inst = Get-CimInstance -Namespace root\wmi -ClassName AWCCWmiMethodFunction -ErrorAction Stop
    $arg = [uint32](($sensor -shl 8) -bor 4)
    $r = Invoke-CimMethod -InputObject $inst -MethodName Thermal_Information -Arguments @{ arg2 = $arg } -ErrorAction Stop
    $v = [int]$r.argr
    if ($v -gt 0 -and $v -lt 120) { return $v }
  } catch {}
  return $null
}

if ($CpuLoop) {
  if (-not (Test-Path $state)) { New-Item -ItemType Directory -Force -Path $state | Out-Null }
  while ($true) {
    if ($ParentPid -gt 0) {
      try { Get-Process -Id $ParentPid -ErrorAction Stop | Out-Null } catch { exit 0 }
    }
    $cpu = Read-Awcc 1
    $gpu = Read-Awcc 6
    $rec = [ordered]@{ t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); cpu = $cpu; gpu = $gpu }
    try { ($rec | ConvertTo-Json -Compress) | Set-Content -Path $cpuFile -Encoding ASCII } catch {}
    Start-Sleep -Seconds 3
  }
}

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class NvmeTemp {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr sec, uint disp, uint flags, IntPtr templ);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool DeviceIoControl(IntPtr h, uint code, byte[] inBuf, int inLen, byte[] outBuf, int outLen, out int ret, IntPtr ov);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  public static int Read(int index) {
    IntPtr h = CreateFile("\\\\.\\PhysicalDrive" + index, 0, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
    if (h == new IntPtr(-1)) return -1;
    try {
      byte[] q = new byte[8 + 48 + 512];
      BitConverter.GetBytes(50).CopyTo(q, 0);
      BitConverter.GetBytes(3).CopyTo(q, 8);
      BitConverter.GetBytes(2).CopyTo(q, 12);
      BitConverter.GetBytes(2).CopyTo(q, 16);
      BitConverter.GetBytes(48).CopyTo(q, 24);
      BitConverter.GetBytes(512).CopyTo(q, 28);
      byte[] o = new byte[q.Length];
      int ret;
      if (!DeviceIoControl(h, 0x2D1400, q, q.Length, o, o.Length, out ret, IntPtr.Zero)) return -1;
      int at = 8 + BitConverter.ToInt32(o, 24);
      if (at + 3 > o.Length) return -1;
      int k = o[at + 1] | (o[at + 2] << 8);
      if (k < 200 || k > 400) return -1;
      return k - 273;
    } finally { CloseHandle(h); }
  }
}
"@

function Short-Name([string]$name) {
  $n = ($name -replace '\s+', ' ').Trim()
  if ($n -match 'WD|SN740') { return 'WD' }
  if ($n -match 'ADATA|IM2P') { return 'ADATA' }
  $bit = ($n -split ' ')[0]
  if ($bit.Length -gt 8) { $bit = $bit.Substring(0, 8) }
  if (-not $bit) { return 'SSD' }
  return $bit
}

$disks = @()
try {
  Get-PhysicalDisk | Where-Object { $_.BusType -eq 'NVMe' } | Sort-Object DeviceId | ForEach-Object {
    $c = [NvmeTemp]::Read([int]$_.DeviceId)
    $disks += [ordered]@{ name = (Short-Name $_.FriendlyName); c = $(if ($c -ge 0) { $c } else { $null }) }
  }
} catch {}

$gpu = $null
try {
  $line = & nvidia-smi --query-gpu=temperature.gpu --format=csv,noheader,nounits 2>$null | Select-Object -First 1
  $n = 0
  if ([int]::TryParse(([string]$line).Trim(), [ref]$n) -and $n -gt 0 -and $n -lt 120) { $gpu = $n }
} catch {}

$cpu = $null
try {
  if (Test-Path $cpuFile) {
    $saved = Get-Content $cpuFile -Raw | ConvertFrom-Json
    $age = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [int64]$saved.t
    if ($age -ge 0 -and $age -lt 20000 -and $null -ne $saved.cpu) { $cpu = [int]$saved.cpu }
    if ($null -eq $gpu -and $null -ne $saved.gpu -and $age -ge 0 -and $age -lt 20000) { $gpu = [int]$saved.gpu }
  }
} catch {}

$out = [ordered]@{ cpu = $cpu; gpu = $gpu; disks = $disks }
[Console]::Out.Write(($out | ConvertTo-Json -Compress -Depth 4))

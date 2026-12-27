# Window and process work for the launcher on Windows. One process that stays up and answers one JSON line
# per request, because starting PowerShell for every question would cost more than the question.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$in = [System.IO.StreamReader]::new([Console]::OpenStandardInput(), [System.Text.UTF8Encoding]::new($false))
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Namespace Phobos -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int he, bool repaint);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int cmd);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool SetWindowText(IntPtr h, string t);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
'@
[void][Phobos.Win]::SetProcessDPIAware()

$labelled = @{}

function Find($id) { Get-Process -Id $id -ErrorAction SilentlyContinue }

function Answer($q) {
  switch ($q.op) {
    'poll' {
      $list = @()
      foreach ($id in $q.pids) {
        $p = Find $id
        if (-not $p) { continue }
        $h = $p.MainWindowHandle
        $label = if ($q.labels) { $q.labels."$id" } else { $null }
        if ($label -and $h -ne [IntPtr]::Zero -and $p.MainWindowTitle -and -not $p.MainWindowTitle.StartsWith("$label - ")) {
          # The label changes when somebody picks another alt or renames the game.
          $title = $p.MainWindowTitle
          $old = $labelled["$id"]
          if ($old -and $title.StartsWith("$old - ")) { $title = $title.Substring($old.Length + 3) }
          [void][Phobos.Win]::SetWindowText($h, "$label - $title")
          $labelled["$id"] = $label
        }
        $list += @{ pid = $id; rss = $p.WorkingSet64; cpuMs = $p.TotalProcessorTime.TotalMilliseconds
          responding = ($h -eq [IntPtr]::Zero) -or $p.Responding; window = $h -ne [IntPtr]::Zero }
      }
      return @{ procs = $list }
    }
    'area' {
      $a = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
      return @{ x = $a.X; y = $a.Y; w = $a.Width; h = $a.Height }
    }
    'arrange' {
      $moved = 0
      foreach ($r in $q.rects) {
        $p = Find $r.pid
        if (-not $p -or $p.MainWindowHandle -eq [IntPtr]::Zero) { continue }
        $h = $p.MainWindowHandle
        if ([Phobos.Win]::IsIconic($h) -or [Phobos.Win]::IsZoomed($h)) { [void][Phobos.Win]::ShowWindowAsync($h, 9); Start-Sleep -Milliseconds 80 }
        if ([Phobos.Win]::MoveWindow($h, $r.x, $r.y, $r.w, $r.h, $true)) { $moved++ }
      }
      return @{ moved = $moved }
    }
    'rect' {
      $r = New-Object 'Phobos.Win+RECT'
      [void][Phobos.Win]::GetWindowRect((Find $q.pid).MainWindowHandle, [ref]$r)
      return @{ x = $r.Left; y = $r.Top; w = $r.Right - $r.Left; h = $r.Bottom - $r.Top; title = (Find $q.pid).MainWindowTitle }
    }
    'focus' {
      $h = (Find $q.pid).MainWindowHandle
      if ([Phobos.Win]::IsIconic($h)) { [void][Phobos.Win]::ShowWindowAsync($h, 9) }
      return @{ ok = [Phobos.Win]::SetForegroundWindow($h) }
    }
    'close' {
      $h = (Find $q.pid).MainWindowHandle
      if ($h -eq [IntPtr]::Zero) { return @{ ok = $false } }
      # What the X button sends (WM_SYSCOMMAND, SC_CLOSE). Older Minecraft ignores a bare WM_CLOSE.
      return @{ ok = [Phobos.Win]::PostMessage($h, 0x112, [IntPtr]0xF060, [IntPtr]::Zero) }
    }
    'cmdline' {
      $p = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$q.pid)"
      return @{ text = [string]$p.CommandLine }
    }
  }
  throw "unknown request $($q.op)"
}

while ($null -ne ($line = $in.ReadLine())) {
  if (-not $line) { continue }
  $q = $line | ConvertFrom-Json
  try { $a = Answer $q } catch { $a = @{ error = $_.Exception.Message } }
  $a.id = $q.id
  [Console]::Out.WriteLine(($a | ConvertTo-Json -Depth 5 -Compress))
  [Console]::Out.Flush()
}

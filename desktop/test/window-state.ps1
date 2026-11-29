param([Parameter(Mandatory=$true)][ValidateSet('bounds','inspect')][string]$Mode, [long]$Handle)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class WindowQA {
    public struct Rect { public int left,top,right,bottom; }
    public struct Point { public int x,y; }
    public delegate bool EnumWindow(IntPtr hwnd, IntPtr unused);
    [DllImport("user32")] public static extern bool EnumWindows(EnumWindow cb, IntPtr unused);
    [DllImport("user32")] public static extern IntPtr GetWindow(IntPtr h, uint relation);
    [DllImport("user32",CharSet=CharSet.Unicode)] public static extern IntPtr GetProp(IntPtr h,string key);
    [DllImport("user32")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32")] public static extern int GetWindowRgn(IntPtr h, IntPtr region);
    [DllImport("gdi32")] public static extern IntPtr CreateRectRgn(int a,int b,int c,int d);
    [DllImport("gdi32")] public static extern bool RectInRegion(IntPtr region, ref Rect rect);
    [DllImport("gdi32")] public static extern bool DeleteObject(IntPtr obj);
    [DllImport("user32")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
    [DllImport("user32")] public static extern bool GetClientRect(IntPtr h, out Rect r);
    [DllImport("user32")] public static extern bool ClientToScreen(IntPtr h, ref Point p);
    [DllImport("user32")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int index);
    [DllImport("user32")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
'@
[void][WindowQA]::SetProcessDpiAwarenessContext([IntPtr](-4))
$game = Get-Process -Name Endfield | Where-Object MainWindowTitle -CEQ Endfield | Select-Object -First 1
if (!$game) { throw 'Game window unavailable.' }
$hwnd = $game.MainWindowHandle
if ($Mode -eq 'bounds') {
    $rect = New-Object WindowQA+Rect
    [void][WindowQA]::GetWindowRect($hwnd,[ref]$rect)
    @{ x=$rect.left; y=$rect.top; width=$rect.right-$rect.left; height=$rect.bottom-$rect.top } | ConvertTo-Json -Compress
    exit
}
$script:found = $false
[void][WindowQA]::EnumWindows({
    param($w,$unused)
    if (![WindowQA]::IsWindowVisible($w) -or [WindowQA]::GetProp($w,'EndfieldPuzzler.Target') -ne $hwnd) { return $true }
    [uint32]$ownerPid = 0
    [void][WindowQA]::GetWindowThreadProcessId($w,[ref]$ownerPid)
    if ((Get-Process -Id $ownerPid -ErrorAction SilentlyContinue).ProcessName -ne 'WindowCapture') { return $true }
    $client = New-Object WindowQA+Rect
    $pos = New-Object WindowQA+Point
    $rect = New-Object WindowQA+Rect
    [void][WindowQA]::GetClientRect($hwnd,[ref]$client)
    [void][WindowQA]::ClientToScreen($hwnd,[ref]$pos)
    [void][WindowQA]::GetWindowRect($w,[ref]$rect)
    $style = [WindowQA]::GetWindowLongPtr($w,-20).ToInt64()
    $cover = New-Object WindowQA+Rect
    [void][WindowQA]::GetClientRect([IntPtr]$Handle,[ref]$cover)
    $origin = New-Object WindowQA+Point
    [void][WindowQA]::ClientToScreen([IntPtr]$Handle,[ref]$origin)
    $cover.left = $origin.x-$pos.x+4
    $cover.top = $origin.y-$pos.y+4
    $cover.right = $cover.left+$cover.right-8
    $cover.bottom = $cover.top+$cover.bottom-8
    $region = [WindowQA]::CreateRectRgn(0,0,0,0)
    $regionType = [WindowQA]::GetWindowRgn($w,$region)
    $intersects = [WindowQA]::RectInRegion($region,[ref]$cover)
    $above = $false
    for ($other=[WindowQA]::GetWindow($hwnd,3); $other -ne [IntPtr]::Zero; $other=[WindowQA]::GetWindow($other,3)) {
        if ($other -eq [IntPtr]$Handle) { $above=$true; break }
    }
    $clipped = $above -and $regionType -gt 0 -and !$intersects
    [void][WindowQA]::DeleteObject($region)
    $script:found = $clipped -and $rect.left -eq $pos.x -and $rect.top -eq $pos.y -and ($rect.right-$rect.left) -eq $client.right -and ($rect.bottom-$rect.top) -eq $client.bottom -and ($style -band 0x08080020) -eq 0x08080020
    if (!$script:found) {
        [Console]::Error.WriteLine("above=$above coverVisible=$([WindowQA]::IsWindowVisible([IntPtr]$Handle)) regionType=$regionType intersects=$intersects cover=$($cover.left),$($cover.top),$($cover.right),$($cover.bottom) overlay=$($rect.left),$($rect.top),$($rect.right),$($rect.bottom) client=$($pos.x),$($pos.y) $($client.right)x$($client.bottom) style=$style")
    }
    return $false
}, [IntPtr]::Zero)
if (!$script:found) { throw 'Target overlay style, physical bounds, or occlusion check failed.' }
'overlay-target-styles-pixel-bounds-occlusion-ok'

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$out = Join-Path $root 'release/native'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$locator = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$vs = & $locator -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Install Visual Studio Build Tools with Desktop development with C++ and Windows SDK.' }
Import-Module (Join-Path $vs 'Common7/Tools/Microsoft.VisualStudio.DevShell.dll')
Enter-VsDevShell -VsInstallPath $vs -SkipAutomaticLocation -DevCmdArguments '-arch=x64 -host_arch=x64'
Push-Location $out
try {
    & cl.exe /nologo /std:c++20 /EHsc /O2 /MT /utf-8 /DUNICODE /D_UNICODE (Join-Path $PSScriptRoot 'window.cpp') /Fe:WindowCapture.exe /link windowsapp.lib user32.lib gdi32.lib dwmapi.lib d3d11.lib
    if ($LASTEXITCODE) { throw 'Window capture build failed.' }
    & cl.exe /nologo /std:c++20 /EHsc /O2 /MT (Join-Path $root 'test/hover.cpp') /Fe:HoverTest.exe /link user32.lib
    if ($LASTEXITCODE) { throw 'Hover test build failed.' }
    & .\HoverTest.exe
    if ($LASTEXITCODE) { throw 'Hover hit testing or opacity regression.' }
} finally { Pop-Location }

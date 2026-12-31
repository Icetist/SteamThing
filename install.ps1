# Installs SteamThing, or puts the latest release over the copy that is there:
#   irm https://raw.githubusercontent.com/Icetist/SteamThing/main/install.ps1 | iex
& {
  $ErrorActionPreference = 'Stop'
  $release = 'https://github.com/Icetist/SteamThing/releases/latest/download'
  $dir = "$env:LOCALAPPDATA\Programs\SteamThing"
  $mine = "$env:APPDATA\SteamThing"
  $run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  $options = @()

  $exe = "$dir\steamthing.exe"
  $zip = "$dir\SteamThing.zip"
  function Get-File($name, $to) {
    & "$env:SystemRoot\System32\curl.exe" -f -L --retry 3 -sS -o $to "$release/$name"
    if ($LASTEXITCODE) { throw "$name could not be downloaded. Check your internet connection and try again." }
  }
  # The program says what went wrong itself, right above.
  function Invoke-SteamThing {
    & $exe @options @args | Out-Host
    if ($LASTEXITCODE) { throw "steamthing $args did not work." }
  }

  try {
    New-Item -ItemType Directory -Force $dir | Out-Null
    Write-Host 'Downloading SteamThing...'
    Get-File 'latest.json' "$dir\latest.json"
    Get-File 'SteamThing.zip' $zip
    $wanted = (Get-Content -Raw "$dir\latest.json" | ConvertFrom-Json).sha256
    if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $wanted) { throw 'The download is damaged. Try again.' }

    $old = Get-Process steamthing -ErrorAction SilentlyContinue | Where-Object Path -eq $exe
    if ($old) {
      & $exe quit | Out-Null
      $old | Wait-Process -Timeout 60 -ErrorAction SilentlyContinue
      if ($old | Where-Object { -not $_.HasExited }) { throw 'The SteamThing that is running does not close. Restart the PC and try again.' }
    }

    & "$env:SystemRoot\System32\tar.exe" -xf $zip -C $dir
    if ($LASTEXITCODE) { throw 'The download could not be unpacked.' }

    # Stops here in a window that belongs to another Windows account.
    Invoke-SteamThing setup
    foreach ($kind in 'themes', 'plugins') { Get-ChildItem "$dir\$kind" | Copy-Item -Destination "$mine\$kind" -Recurse -Force }
    Invoke-SteamThing theme on Mica
    Invoke-SteamThing plugin on big-picture

    if (-not (Test-Path $run)) { New-Item $run -Force | Out-Null }
    Set-ItemProperty $run SteamThing "`"$exe`""
    Set-Alias steamthing $exe -Scope Global
    & $exe @options
    Write-Host 'SteamThing is installed and starts with Windows.' -ForegroundColor Green
    Write-Host 'Now click Steam > Exit and open Steam again. Closing its window is not enough.'
  } catch {
    Write-Host "SteamThing is not installed: $($_.Exception.Message)" -ForegroundColor Red
  }
}

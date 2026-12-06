# Run the existing packaged Desktop smoke against the real per-user NSIS installation.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Commit,
  [Parameter(Mandatory)][string]$DesktopStage,
  [Parameter(Mandatory)][string]$PreviousSetup,
  [Parameter(Mandatory)][string]$EvidenceDirectory
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'H-05 requires a GitHub-hosted Windows runner.'
}
$os = Get-CimInstance Win32_OperatingSystem
if ($os.Caption -notmatch '\bWindows Server\b' -or $env:GITHUB_SHA -cne $Commit) { throw 'Windows Server or the workflow run SHA differs.' }
$runnerTemp = (Resolve-Path -LiteralPath $env:RUNNER_TEMP).Path
$evidence = [IO.Path]::GetFullPath($EvidenceDirectory)
if ((Split-Path -Parent $evidence) -ne $runnerTemp) { throw 'Evidence must be directly under RUNNER_TEMP.' }
$null = New-Item -ItemType Directory -Force -Path $evidence
$work = Join-Path $runnerTemp ('h05-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
$null = New-Item -ItemType Directory -Path $work
$owner = [Security.Principal.WindowsIdentity]::GetCurrent()
$install = Join-Path $env:LOCALAPPDATA 'Programs/PointerCAD'
$settings = Join-Path $env:APPDATA 'PointerCAD'
$installedExe = Join-Path $install 'PointerCAD.exe'
$uninstaller = Join-Path $install 'Uninstall PointerCAD.exe'
$installedApp = Join-Path $install 'resources/app'
$installedManifest = Join-Path $installedApp 'desktop-package.json'
$installedMetadata = Join-Path $install 'resources/app/package.json'
$unknownDocument = Join-Path $install 'h05-user-document.pcad'
$settingsMarker = Join-Path $settings 'h05-preserved.txt'
# The runner image's 7-Zip expands each setup and its embedded application package below $work, never into $install.
$sevenZipPath = Join-Path $env:ProgramFiles '7-Zip\7z.exe'
# One 7-Zip run writes at most about 0.7 GB (the v1.0.3 setup is 489,373,059 bytes); 600 s still allows about 1.2 MB/s.
$sevenZipTimeout = 600
# Every install copies the running setup here (<package name>-updater\installer.exe); the uninstaller keeps it.
$updaterCache = Join-Path $env:LOCALAPPDATA 'pointercad-updater'
$updaterCopyName = 'installer.exe'
# The per-user install creates $SMPROGRAMS\<product name>.lnk; removal without --keep-shortcuts deletes it.
$startMenuLink = Join-Path ([Environment]::GetFolderPath('Programs')) 'PointerCAD.lnk'
$oldVersion = '1.0.3'
$newVersion = '1.0.4'
$oldCommit = 'e2cd654d23f205e22a631707cbb160c3e854e4f0'
$oldManifestSha = 'c716e383bf76b83a0c0eee324069f0d83a361cbeeb04b028842b4400638a93dd'
$timeout = 1200
$registryRoots = @(
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKCU:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
)
# apps/desktop/electron-builder.yml sets no nsis.guid and no nsis.uninstallDisplayName, so app-builder-lib 26.15.3 names the
# uninstall key UUID v5 of the appId org.pointercad.desktop (out/targets/nsis/NsisTarget.js guid, namespace
# 50e065bc-3134-11e6-9bab-38c9862bdaf3) and writes DisplayName "${productName} ${version}" (NsisTarget.js
# UNINSTALL_DISPLAY_NAME, templates/nsis/include/installer.nsh registryAddInstallInfo). The per-user install writes it below HKCU.
$registrationKeyName = '88c87dcd-fcfc-5ec3-8e2d-c7eff31b57f2'
$expectedRegistrationKey = 'HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\' + $registrationKeyName
# The install key is Software\<the same GUID> (templates/nsis/multiUser.nsh INSTALL_REGISTRY_KEY); the uninstaller deletes both keys.
$userRegistrationPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\' + $registrationKeyName
$userInstallKey = 'HKCU:\Software\' + $registrationKeyName
$machineInstallKey = 'HKLM:\Software\' + $registrationKeyName

function Write-Receipt([string]$Path, $Value) {
  $Value | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $Path -Encoding utf8NoBOM
}

function Get-Pin([string]$Path) {
  $file = Get-Item -LiteralPath $Path
  if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Expected a regular file: $Path" }
  @{ name = $file.Name; path = $file.FullName; bytes = $file.Length; sha256 = (Get-FileHash -LiteralPath $file.FullName).Hash.ToLowerInvariant() }
}

function Get-Registration {
  # Every entry that may belong to PointerCAD: the product's key name in any root, or any display name that begins with the
  # product name. Collecting widely lets the exact count checks catch a second or stray entry; Get-Installed then compares
  # the single entry's key, display name, version and removal command exactly.
  foreach ($parent in $registryRoots) {
    if (!(Test-Path -LiteralPath $parent)) { continue }
    foreach ($key in Get-ChildItem -LiteralPath $parent) {
      $name = $key.GetValue('DisplayName')
      if ($key.PSChildName -ieq $registrationKeyName -or
          ($name -is [string] -and $name.StartsWith('PointerCAD', [StringComparison]::OrdinalIgnoreCase))) {
        @{ key = $key.Name; name = $name; version = $key.GetValue('DisplayVersion')
          uninstall = $key.GetValue('QuietUninstallString'); interactiveUninstall = $key.GetValue('UninstallString') }
      }
    }
  }
}

function Assert-AppClosed {
  if (Get-Process -Name PointerCAD -ErrorAction SilentlyContinue) { throw 'PointerCAD is still running.' }
}

function Get-OrdinalSorted($Values) {
  $sorted = [string[]]@(foreach ($value in @($Values)) { if ($null -ne $value) { [string]$value } })
  [Array]::Sort($sorted, [StringComparer]::Ordinal)
  , $sorted
}

function Get-TreeInventory([string]$Root) {
  # Every entry below $Root, keyed ignoring case. Links, special entries, escapes, duplicates and runaway trees stop the run.
  $top = Get-Item -LiteralPath $Root -Force
  if (!$top.PSIsContainer -or ($top.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw "Expected a directory without reparse points: $Root"
  }
  $base = $top.FullName.TrimEnd([IO.Path]::DirectorySeparatorChar)
  $prefix = $base + [IO.Path]::DirectorySeparatorChar
  $files = [Collections.Generic.Dictionary[string, object]]::new([StringComparer]::OrdinalIgnoreCase)
  $directories = [Collections.Generic.Dictionary[string, string]]::new([StringComparer]::OrdinalIgnoreCase)
  $pending = [Collections.Generic.Stack[object]]::new()
  $pending.Push(@($base, 0))
  $visited = 0
  while ($pending.Count -gt 0) {
    $next = $pending.Pop()
    if ($next[1] -gt 32) { throw "Folders are too deep below $Root" }
    foreach ($item in @(Get-ChildItem -LiteralPath $next[0] -Force)) {
      $visited++
      if ($visited -gt 40000) { throw "Too many entries below $Root" }
      if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link: $($item.FullName)" }
      if (!$item.FullName.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw "Entry outside the tree: $($item.FullName)" }
      $local = $item.FullName.Substring($prefix.Length).Replace([IO.Path]::DirectorySeparatorChar, '/')
      if ($files.ContainsKey($local) -or $directories.ContainsKey($local)) { throw "Duplicate entry ignoring case: $local" }
      if ($item -is [IO.DirectoryInfo]) {
        $directories.Add($local, $local)
        $pending.Push(@($item.FullName, ($next[1] + 1)))
      } elseif ($item -is [IO.FileInfo]) {
        $files.Add($local, @{ path = $local; item = $item })
      } else {
        throw "Special entry: $($item.FullName)"
      }
    }
  }
  @{ root = $base; files = $files; directories = $directories }
}

function Get-Extractor {
  if ($null -eq $script:extractor) {
    if (!(Test-Path -LiteralPath $sevenZipPath -PathType Leaf)) { throw "The runner image has no 7-Zip at $sevenZipPath" }
    $version = (Get-Item -LiteralPath $sevenZipPath).VersionInfo
    $script:extractor = (Get-Pin $sevenZipPath) + @{ fileVersion = $version.FileVersion; productVersion = $version.ProductVersion }
  }
  $script:extractor
}

function Invoke-SevenZip([string]$Archive, [string]$Destination, [string]$Log) {
  # Only the exit code and the expanded files are used. The console text is kept as evidence and never parsed.
  $tool = Get-Extractor
  if ((Get-Pin $tool.path).sha256 -cne $tool.sha256) { throw '7-Zip changed during the run.' }
  if ($Archive.Contains('"') -or $Destination.Contains('"')) { throw 'Paths given to 7-Zip must not contain quotes.' }
  $null = New-Item -ItemType Directory -Path $Destination
  $started = [DateTimeOffset]::UtcNow
  $arguments = 'x -y -aou -bd "-o' + $Destination + '" -- "' + $Archive + '"'
  $options = @{
    FilePath = $tool.path; ArgumentList = $arguments; PassThru = $true; WindowStyle = 'Hidden'
    RedirectStandardOutput = $Log + '.stdout.log'; RedirectStandardError = $Log + '.stderr.log'
  }
  $process = Start-Process @options
  $null = $process.Handle
  $observation = [ordered]@{
    executable = $tool; arguments = $arguments; pid = $process.Id
    startedAt = $started.ToString('o'); waitLimitSeconds = $sevenZipTimeout; exitCode = $null
  }
  try {
    if (!$process.WaitForExit($sevenZipTimeout * 1000)) { throw "7-Zip did not exit within $sevenZipTimeout seconds for $Archive" }
    $observation.exitCode = $process.ExitCode
    if ($process.ExitCode -ne 0) { throw "7-Zip returned $($process.ExitCode) for $Archive" }
  } finally {
    $observation['endedAt'] = [DateTimeOffset]::UtcNow.ToString('o')
    Write-Receipt ($Log + '.process.json') $observation
  }
}

function Remove-OwnedTree([string]$Path) {
  $workRoot = (Get-Item -LiteralPath $work -Force).FullName.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  $full = [IO.Path]::GetFullPath($Path)
  if (!$full.StartsWith($workRoot, [StringComparison]::OrdinalIgnoreCase)) { throw "Refusing to remove a folder outside the owned work folder: $full" }
  $null = Get-TreeInventory $full
  for ($attempt = 1; $true; $attempt++) {
    try {
      Remove-Item -LiteralPath $full -Recurse -Force
      break
    } catch {
      if ($attempt -ge 5) { throw "Could not remove the expanded setup at $full ($($_.Exception.Message))" }
      Start-Sleep -Seconds 2
    }
  }
  if (Test-Path -LiteralPath $full) { throw "The expanded setup remains at $full" }
}

function New-ExpectedInstall($Setup, [string]$Version, [string]$SourceCommit, [string]$ManifestSha) {
  # The expected installed folder comes from this version's pinned setup bytes, never from an installed folder.
  $label = "expected-installed-v$Version"
  $root = Join-Path $work ('x' + $Version.Replace('.', ''))
  $result = [ordered]@{ version = $Version; sourceCommit = $SourceCommit; setup = $Setup; status = 'failed'; step = 'setup'
    startedAt = [DateTimeOffset]::UtcNow.ToString('o'); expandedAt = $root; extractor = $null; inventory = $null }
  try {
    $current = Get-Pin $Setup.path
    if ($current.sha256 -cne $Setup.sha256 -or $current.bytes -ne $Setup.bytes) { throw "Setup bytes changed: $($Setup.path)" }
    if (Test-Path -LiteralPath $root) { throw "The expansion folder already exists: $root" }
    $null = New-Item -ItemType Directory -Path $root
    $result.extractor = Get-Extractor
    $result.step = 'expand-setup'
    $outer = Join-Path $root 'o'
    Invoke-SevenZip $Setup.path $outer (Join-Path $evidence "$label-setup")
    $setupTree = Get-TreeInventory $outer
    $result.step = 'identify-setup-items'
    $setupItems = @($setupTree.files.Values)
    # An x64 build embeds $PLUGINSDIR\app-64.<zip|7z> and writes the uninstaller with File /oname (app-builder-lib 26.15.3
    # templates/nsis/include/extractAppPackage.nsh and include/installer.nsh). Renamed duplicates also match these patterns.
    $packages = @($setupItems | Where-Object { $_.item.Name -match '^app-[0-9a-z]+(_[0-9]+)?\.(zip|7z)$' })
    if ($packages.Count -ne 1 -or $packages[0].item.Name -cnotin @('app-64.zip', 'app-64.7z')) {
      throw "Expected exactly one embedded x64 application package, found: $(@($packages | ForEach-Object { $_.path }) -join ', ')"
    }
    $uninstallerName = Split-Path -Leaf $uninstaller
    $uninstallerPattern = '^' + [regex]::Escape([IO.Path]::GetFileNameWithoutExtension($uninstallerName)) + '(_[0-9]+)?\.exe$'
    $uninstallers = @($setupItems | Where-Object { $_.item.Name -match $uninstallerPattern })
    if ($uninstallers.Count -ne 1 -or $uninstallers[0].item.Name -cne $uninstallerName) {
      throw "Expected exactly one $uninstallerName in the setup, found: $(@($uninstallers | ForEach-Object { $_.path }) -join ', ')"
    }
    $icons = @($setupItems | Where-Object { $_.item.Name -match '^uninstallerIcon(_[0-9]+)?\.ico$' })
    if ($icons.Count -gt 1 -or ($icons.Count -eq 1 -and $icons[0].item.Name -cne 'uninstallerIcon.ico')) {
      throw "Expected at most one uninstallerIcon.ico in the setup, found: $(@($icons | ForEach-Object { $_.path }) -join ', ')"
    }
    $result.step = 'expand-application-package'
    $packagePin = (Get-Pin $packages[0].item.FullName) + @{ setupItem = $packages[0].path }
    $app = Join-Path $root 'a'
    Invoke-SevenZip $packagePin.path $app (Join-Path $evidence "$label-application")
    $appTree = Get-TreeInventory $app
    $result.step = 'hash-expanded-files'
    $files = [Collections.Generic.Dictionary[string, object]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($local in (Get-OrdinalSorted $appTree.files.Keys)) {
      $pin = Get-Pin $appTree.files[$local].item.FullName
      $files.Add($local, [ordered]@{ path = $local; bytes = $pin.bytes; sha256 = $pin.sha256; origin = 'application-package' })
    }
    foreach ($entry in @($uninstallers) + @($icons)) {
      $name = $entry.item.Name
      if ($files.ContainsKey($name)) { throw "An installer-generated file collides with the application package: $name" }
      $pin = Get-Pin $entry.item.FullName
      $files.Add($name, [ordered]@{ path = $name; bytes = $pin.bytes; sha256 = $pin.sha256; origin = 'nsis-generated'; setupItem = $entry.path })
    }
    $executableName = Split-Path -Leaf $installedExe
    if (!$files.ContainsKey($executableName) -or $files[$executableName].path -cne $executableName -or
        $files[$executableName].origin -cne 'application-package') {
      throw "The application package has no $executableName"
    }
    $result.step = 'compare-package-manifest'
    # desktop-package.json names all resources/app files apart from itself; its bytes are pinned for both versions.
    $manifestPath = 'resources/app/desktop-package.json'
    if (!$files.ContainsKey($manifestPath) -or $files[$manifestPath].path -cne $manifestPath -or $files[$manifestPath].sha256 -cne $ManifestSha) {
      throw "The setup application manifest differs from the official package manifest $ManifestSha"
    }
    $manifestData = Get-Content -Raw -LiteralPath $appTree.files[$manifestPath].item.FullName | ConvertFrom-Json
    if ($manifestData.format -cne 'pointercad-desktop-package/1' -or $manifestData.version -cne $Version -or
        $manifestData.sourceCommit -cne $SourceCommit -or $manifestData.platform -cne 'win32' -or $manifestData.arch -cne 'x64') {
      throw "The setup application manifest differs from $Version / $SourceCommit."
    }
    if ($manifestData.files -isnot [array] -or $manifestData.files.Count -eq 0) { throw 'The setup application manifest is empty or invalid.' }
    $listed = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $null = $listed.Add($manifestPath)
    foreach ($row in $manifestData.files) {
      if ($row.path -isnot [string] -or $row.path -match '(^|/)(\.|\.\.)(/|$)|[\\:]|^/|/$|//' -or
          [string]::IsNullOrWhiteSpace($row.path) -or
          ($row.bytes -isnot [long] -and $row.bytes -isnot [int]) -or $row.bytes -lt 0 -or
          $row.sha256 -isnot [string] -or $row.sha256 -cnotmatch '^[0-9a-f]{64}$') {
        throw 'Invalid application manifest entry.'
      }
      $key = 'resources/app/' + $row.path
      if (!$listed.Add($key)) { throw "Duplicate application manifest entry: $key" }
      if (!$files.ContainsKey($key) -or $files[$key].path -cne $key -or $files[$key].origin -cne 'application-package' -or
          $files[$key].bytes -ne $row.bytes -or $files[$key].sha256 -cne $row.sha256) {
        throw "The setup application package differs from its manifest at $key"
      }
    }
    $unlisted = Get-OrdinalSorted @($files.Keys | Where-Object {
      $_.StartsWith('resources/app/', [StringComparison]::OrdinalIgnoreCase) -and !$listed.Contains($_) })
    if ($unlisted.Count -ne 0) { throw "The setup application package has files missing from its manifest: $($unlisted -join ', ')" }
    $result.step = 'compare-updater-cache-name'
    # The builder names the updater cache <sanitized package.json name in lower case>-updater (app-builder-lib out/appInfo.js).
    $metadataPath = 'resources/app/package.json'
    if (!$files.ContainsKey($metadataPath) -or $files[$metadataPath].path -cne $metadataPath) { throw "The application package has no $metadataPath" }
    $packageName = (Get-Content -Raw -LiteralPath $appTree.files[$metadataPath].item.FullName | ConvertFrom-Json).name
    if ($packageName -isnot [string] -or $packageName -cnotmatch '^[A-Za-z0-9._-]+$' -or
        ($packageName.ToLowerInvariant() + '-updater') -cne (Split-Path -Leaf $updaterCache)) {
      throw "The application package name does not give the updater cache $updaterCache"
    }
    $result.step = 'write-inventory'
    $chosen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($entry in @($packages) + @($uninstallers) + @($icons)) { $null = $chosen.Add($entry.path) }
    $otherItems = @(foreach ($local in (Get-OrdinalSorted $setupTree.files.Keys)) {
      if (!$chosen.Contains($local)) {
        $pin = Get-Pin $setupTree.files[$local].item.FullName
        [ordered]@{ path = $local; bytes = $pin.bytes; sha256 = $pin.sha256 }
      }
    })
    $directories = [Collections.Generic.Dictionary[string, string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($local in (Get-OrdinalSorted $appTree.directories.Keys)) { $directories.Add($local, $local) }
    $inventoryPath = Join-Path $evidence "$label.json"
    Write-Receipt $inventoryPath ([ordered]@{
      format = 'pointercad-h05-expected-install/1'; version = $Version; sourceCommit = $SourceCommit
      setup = $Setup; extractor = $result.extractor; applicationPackage = $packagePin; packageManifestSha256 = $ManifestSha
      packageName = $packageName; updaterCache = $updaterCache
      files = @(foreach ($local in (Get-OrdinalSorted $files.Keys)) { $files[$local] })
      directories = Get-OrdinalSorted $directories.Keys
      setupOtherItems = $otherItems
      counts = [ordered]@{ applicationFiles = @($files.Values | Where-Object { $_.origin -ceq 'application-package' }).Count
        generatedFiles = @($files.Values | Where-Object { $_.origin -ceq 'nsis-generated' }).Count; directories = $directories.Count }
    })
    $result.step = 'remove-expansion'
    Remove-OwnedTree $root
    $result.inventory = Get-Pin $inventoryPath
    $result.status = 'passed'
  } catch {
    $result['failure'] = $_.Exception.Message
    throw
  } finally {
    $result['endedAt'] = [DateTimeOffset]::UtcNow.ToString('o')
    Write-Receipt (Join-Path $evidence "$label.result.json") $result
  }
  @{ version = $Version; receipt = $result.inventory; files = $files; directories = $directories }
}

function Confirm-InstalledFiles($Expected, $Manifest, [string]$Directory) {
  # Every entry below the install folder must match the inventory built from this version's setup bytes.
  if ($null -eq $Expected) { throw 'The setup inventory for this version was not prepared.' }
  $observed = Get-TreeInventory $install
  $actual = $observed.files
  $unknownName = Split-Path -Leaf $unknownDocument
  if ($Expected.files.ContainsKey($unknownName)) { throw "The setup inventory already names the preserved user file $unknownName" }
  $preserved = @()
  if ($null -ne $script:prepared) {
    $entry = $null
    if ($actual.ContainsKey($unknownName)) { $entry = $actual[$unknownName] }
    $pin = $null
    if ($null -ne $entry) { $pin = Get-Pin $entry.item.FullName }
    $kept = $null -ne $pin -and $entry.path -ceq $unknownName -and $pin.sha256 -ceq $script:prepared.unknown.sha256
    $preserved = @([ordered]@{ path = $unknownName; expected = $script:prepared.unknown; actual = $pin; agrees = $kept })
    $null = $actual.Remove($unknownName)
  }
  $files = @(foreach ($local in (Get-OrdinalSorted $Expected.files.Keys)) {
    $row = $Expected.files[$local]
    $entry = $null
    if ($actual.ContainsKey($local)) { $entry = $actual[$local] }
    $pin = $null
    $actualPath = $null
    if ($null -ne $entry) {
      $pin = Get-Pin $entry.item.FullName
      $actualPath = $entry.path
    }
    $null = $actual.Remove($local)
    $agrees = $null -ne $pin -and $actualPath -ceq $row.path -and $pin.bytes -eq $row.bytes -and $pin.sha256 -ceq $row.sha256
    [ordered]@{ path = $row.path; origin = $row.origin; expected = [ordered]@{ bytes = $row.bytes; sha256 = $row.sha256 }
      actualPath = $actualPath; actual = $pin; agrees = $agrees }
  })
  $missingDirectories = @(foreach ($local in (Get-OrdinalSorted $Expected.directories.Keys)) {
    $found = $observed.directories.ContainsKey($local) -and $observed.directories[$local] -ceq $local
    $null = $observed.directories.Remove($local)
    if (!$found) { $local }
  })
  $unexpectedDirectories = Get-OrdinalSorted $observed.directories.Values
  $unexpected = Get-OrdinalSorted @(foreach ($entry in $actual.Values) { $entry.path })
  $mismatched = @($files | Where-Object { !$_.agrees })
  $lost = @($preserved | Where-Object { !$_.agrees })
  $receipt = Join-Path $Directory 'installed-files.json'
  Write-Receipt $receipt ([ordered]@{ expected = $Expected.receipt; version = $Expected.version; manifest = $Manifest
    files = $files; preserved = $preserved; unexpected = $unexpected
    missingDirectories = $missingDirectories; unexpectedDirectories = $unexpectedDirectories
    checked = $files.Count; mismatched = $mismatched.Count })
  if ($mismatched.Count -ne 0 -or $lost.Count -ne 0 -or $unexpected.Count -ne 0 -or
      $missingDirectories.Count -ne 0 -or $unexpectedDirectories.Count -ne 0) {
    throw ("Installed files differ from the setup inventory: $($mismatched.Count) missing or changed, " +
      "$($unexpected.Count) unexpected, $($lost.Count) preserved user files changed, " +
      "$($missingDirectories.Count) folders missing, $($unexpectedDirectories.Count) folders unexpected (see installed-files.json).")
  }
  Get-Pin $receipt
}

function Confirm-UpdaterCopy($Setup, [string]$Directory) {
  # NSIS copies the running setup to the updater cache at every install and ignores copy errors (app-builder-lib 26.15.3
  # templates/nsis/include/installer.nsh copyFile and include/installUtil.nsh CopyFiles /SILENT). Only that copy may be there.
  $tree = Get-TreeInventory $updaterCache
  $names = Get-OrdinalSorted @(foreach ($entry in $tree.files.Values) { $entry.path })
  if ($names.Count -ne 1 -or $names[0] -cne $updaterCopyName -or $tree.directories.Count -ne 0) {
    throw "Unexpected updater cache content: $((@($names) + @($tree.directories.Values)) -join ', ')"
  }
  $copy = Get-Pin (Join-Path $updaterCache $updaterCopyName)
  if ($copy.sha256 -cne $Setup.sha256 -or $copy.bytes -ne $Setup.bytes) { throw "The updater copy differs from the setup of this stage: $($copy.sha256)" }
  if ($Directory) { Write-Receipt (Join-Path $Directory 'updater-copy.json') @{ setup = $Setup; copy = $copy } }
  $copy
}

function Remove-UpdaterCopy {
  # Restore the state before the run: the updater cache did not exist (checked before the baseline install).
  $record = [ordered]@{ path = $updaterCache; startedAt = [DateTimeOffset]::UtcNow.ToString('o'); copy = $null; removed = $false }
  try {
    $record.copy = Confirm-UpdaterCopy $prior ''
    for ($attempt = 1; $true; $attempt++) {
      try {
        Remove-Item -LiteralPath $updaterCache -Recurse -Force
        break
      } catch {
        if ($attempt -ge 5) { throw "Could not remove the updater cache at $updaterCache ($($_.Exception.Message))" }
        Start-Sleep -Seconds 2
      }
    }
    if (Test-Path -LiteralPath $updaterCache) { throw "The updater cache remains at $updaterCache" }
    $record.removed = $true
  } catch {
    $record['failure'] = $_.Exception.Message
    throw
  } finally {
    $record['endedAt'] = [DateTimeOffset]::UtcNow.ToString('o')
    Write-Receipt (Join-Path $evidence 'updater-cleanup.json') $record
  }
}

function Get-Installed([string]$Version, [string]$SourceCommit, [string]$Directory) {
  Assert-AppClosed
  $registrations = @(Get-Registration)
  $expectedUninstall = '"' + $uninstaller + '" /currentuser /S'
  $expectedInteractiveUninstall = '"' + $uninstaller + '" /currentuser'
  $installLocation = $null
  if (Test-Path -LiteralPath $userInstallKey) { $installLocation = (Get-Item -LiteralPath $userInstallKey).GetValue('InstallLocation') }
  # Registry key paths and file paths are case-insensitive; the display name and version are compared exactly.
  if ($registrations.Count -ne 1 -or $registrations[0].key -ine $expectedRegistrationKey -or
      $registrations[0].name -cne "PointerCAD $Version" -or
      $registrations[0].version -cne $Version -or $registrations[0].uninstall -ine $expectedUninstall -or
      $registrations[0].interactiveUninstall -ine $expectedInteractiveUninstall -or $installLocation -ine $install) {
    throw "Unexpected per-user registration: $($registrations | ConvertTo-Json -Compress) InstallLocation=$installLocation"
  }
  $manifest = Get-Pin $installedManifest
  $expectedManifestSha = if ($Version -ceq $oldVersion) { $oldManifestSha } else { $stagedManifest.sha256 }
  if ($manifest.sha256 -cne $expectedManifestSha) { throw "Installed manifest differs from the official package: $($manifest.sha256)" }
  $package = Get-Content -Raw -LiteralPath $installedManifest | ConvertFrom-Json
  if ($package.format -cne 'pointercad-desktop-package/1' -or $package.version -cne $Version -or
      $package.sourceCommit -cne $SourceCommit -or $package.platform -cne 'win32' -or $package.arch -cne 'x64') {
    throw "Installed package differs from $Version / $SourceCommit."
  }
  $expected = if ($Version -ceq $oldVersion) { $script:expectedOld } else { $script:expectedNew }
  $inventory = if ($Directory) { Confirm-InstalledFiles $expected $manifest $Directory } else { $null }
  # Every install here runs the setup with /S only (no --updated), so the setup recreates the shortcut (installSection.nsh keepShortcuts).
  if ($Directory -and !(Test-Path -LiteralPath $startMenuLink -PathType Leaf)) { throw "The start menu shortcut is missing after install: $startMenuLink" }
  $setupOfStage = if ($Version -ceq $oldVersion) { $prior } else { $new }
  $updaterCopy = if ($Directory) { Confirm-UpdaterCopy $setupOfStage $Directory } else { $null }
  @{ version = $Version; sourceCommit = $SourceCommit; registration = $registrations[0]; manifest = $manifest
    inventory = $inventory; metadata = Get-Pin $installedMetadata; executable = Get-Pin $installedExe; uninstaller = Get-Pin $uninstaller
    updaterCopy = $updaterCopy }
}

$lastStageReceipt = $null
$prepared = $null
$expectedOld = $null
$expectedNew = $null
$extractor = $null

function Invoke-Stage([string]$Name, [scriptblock]$Body) {
  $directory = Join-Path $evidence $Name
  $null = New-Item -ItemType Directory -Path $directory
  $record = [ordered]@{ stage = $Name; startedAt = [DateTimeOffset]::UtcNow.ToString('o'); status = 'failed'; observation = $null; prior = $script:lastStageReceipt }
  try {
    $record.observation = & $Body $directory
    $record.status = 'passed'
  } catch {
    $record['failure'] = $_.Exception.Message
    throw
  } finally {
    $record['endedAt'] = [DateTimeOffset]::UtcNow.ToString('o')
    Write-Receipt (Join-Path $directory 'result.json') $record
  }
  $script:lastStageReceipt = Get-Pin (Join-Path $directory 'result.json')
  $record.observation
}

function Invoke-Nsis($Pin, [string[]]$Arguments, [string]$Directory) {
  Assert-AppClosed
  $current = Get-Pin $Pin.path
  if ($current.sha256 -cne $Pin.sha256 -or $current.bytes -ne $Pin.bytes) { throw "Executable bytes changed: $($Pin.path)" }
  $temporary = Join-Path $work (Split-Path -Leaf $Directory)
  $null = New-Item -ItemType Directory -Path $temporary
  $started = [DateTimeOffset]::UtcNow
  $options = @{
    FilePath = $Pin.path; ArgumentList = $Arguments; PassThru = $true; WindowStyle = 'Hidden'
    Environment = @{ TEMP = $temporary; TMP = $temporary; TMPDIR = $temporary }
    RedirectStandardOutput = Join-Path $Directory 'stdout.log'; RedirectStandardError = Join-Path $Directory 'stderr.log'
  }
  $process = Start-Process @options
  $observation = [ordered]@{
    executable = $current; arguments = $Arguments; pid = $process.Id; temp = $temporary
    startedAt = $started.ToString('o'); waitLimitSeconds = $timeout; exitCode = $null
  }
  try {
    if (!$process.WaitForExit($timeout * 1000)) { throw "NSIS did not exit within $timeout seconds." }
    $observation.exitCode = $process.ExitCode
    if ($process.ExitCode -ne 0) { throw "NSIS returned $($process.ExitCode)." }
    # Silent NSIS removal may continue from a copy under this invocation's TEMP.
    $prefix = $temporary + [IO.Path]::DirectorySeparatorChar
    $empty = 0
    do {
      $active = @(Get-CimInstance Win32_Process | Where-Object {
        $_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)
      } | Select-Object ProcessId, ExecutablePath)
      $observation['detachedProcesses'] = $active
      $empty = if ($active.Count -eq 0) { $empty + 1 } else { 0 }
      if ($empty -ge 2) { break }
      Start-Sleep -Seconds 2
    } while (([DateTimeOffset]::UtcNow - $started).TotalSeconds -lt $timeout)
    if ($empty -lt 2) { throw 'An NSIS process in its owned temporary directory did not exit.' }
    Assert-AppClosed
  } finally {
    $observation['endedAt'] = [DateTimeOffset]::UtcNow.ToString('o')
    Write-Receipt (Join-Path $Directory 'process.json') $observation
  }
}


function Invoke-InstalledLaunch([string]$Phase, [string]$Candidate, [string]$Directory) {
  $env:PCAD_PACKAGED_CANDIDATE = $Candidate
  $env:PCAD_PACKAGED_EXECUTABLE = $installedExe
  $env:PCAD_H05_ROOT = $work
  $env:PCAD_H05_PHASE = $Phase
  $output = Join-Path $Directory 'playwright'
  try {
    & pnpm exec playwright test --config e2e/packaged-desktop.config.ts --output $output 2>&1 |
      Tee-Object -LiteralPath (Join-Path $Directory 'playwright.log') | Write-Host
    if ($LASTEXITCODE -ne 0) { throw "Packaged Desktop Playwright returned $LASTEXITCODE." }
  } finally {
    Remove-Item Env:PCAD_H05_ROOT,Env:PCAD_H05_PHASE,Env:PCAD_PACKAGED_CANDIDATE,Env:PCAD_PACKAGED_EXECUTABLE
  }
  $reports = @(Get-ChildItem -LiteralPath $output -Recurse -File -Filter 'packaged-desktop-results.json')
  if ($reports.Count -ne 1) { throw 'Expected one packaged Desktop launch result.' }
  $report = Get-Content -Raw -LiteralPath $reports[0].FullName | ConvertFrom-Json
  $profile = (Resolve-Path -LiteralPath (Join-Path $work 'u')).Path
  if ($report.evidence.userData.reported -ine $profile -or $report.evidence.h05Phase -cne $Phase) {
    throw 'The launched app did not use the owned profile.'
  }
  $restoration = $null
  if ($Phase -ceq 'updated') {
    if ($report.evidence.h05OpenedOldDocumentSha256 -cne $prepared.document.sha256) {
      throw 'The updated app did not open the document captured from the old version.'
    }
    $restored = Get-Pin (Join-Path $reports[0].DirectoryName 'h05-restored.pcad')
    $observed = $report.evidence.h05Restoration
    if ($observed.marker -cne $prepared.marker -or $observed.oldBackupSha256 -cne $prepared.backup.sha256 -or
        $observed.restoredSha256 -cne $restored.sha256) { throw 'The updated app did not restore the old backup through its UI.' }
    $restoration = @{ recoveredDocument = $restored; ui = $observed }
  }
  $oldBackup = if ($Phase -ceq 'old') { $report.evidence.h05OldBackup } else { $null }
  Assert-AppClosed
  @{ packagedResult = Get-Pin $reports[0].FullName; restoration = $restoration; oldBackup = $oldBackup
    userData = $profile; profileOwner = (Get-Acl -LiteralPath $profile).GetOwner([Security.Principal.SecurityIdentifier]).Value; runnerAccount = $owner.User.Value }
}

function Assert-Preserved {
  foreach ($pin in $prepared.document, $prepared.backup, $prepared.unknown, $prepared.settings) {
    if ((Get-Pin $pin.path).sha256 -cne $pin.sha256) { throw "Preserved file changed: $($pin.path)" }
  }
}

function Remove-Candidate($Installed, [string]$Directory) {
  Assert-Preserved
  $paths = @(Get-ChildItem -LiteralPath $install -Recurse -File |
    Where-Object FullName -NE $unknownDocument | Select-Object -ExpandProperty FullName)
  if ($paths -notcontains $installedExe -or $paths -notcontains $uninstaller) { throw 'Application or uninstaller missing.' }
  if ($Installed.registration.key -ine $expectedRegistrationKey) { throw "The removal must start from the observed per-user registration: $($Installed.registration.key)" }
  $before = @{ uninstaller = $Installed.uninstaller; ownedPaths = $paths; profile = Join-Path $work 'u'; registration = $Installed.registration }
  Write-Receipt (Join-Path $Directory 'before-removal.json') $before
  Invoke-Nsis $before.uninstaller @('/currentuser', '/S', '/KEEP_APP_DATA') $Directory
  $before
}

function Assert-Removed($Before) {
  Assert-AppClosed
  Assert-Preserved
  if ($Before.registration.key -ine $expectedRegistrationKey) { throw 'The removal record has no observed per-user registration.' }
  if (Test-Path -LiteralPath $userRegistrationPath) { throw "The observed registration remains after uninstall: $($Before.registration.key)" }
  if (Test-Path -LiteralPath $userInstallKey) { throw "The install key remains after uninstall: $userInstallKey" }
  $remainingRegistration = @(Get-Registration)
  if ($remainingRegistration.Count -ne 0) { throw "PointerCAD registration remains after uninstall: $($remainingRegistration | ConvertTo-Json -Compress)" }
  $remaining = @($Before.ownedPaths | Where-Object { Test-Path -LiteralPath $_ })
  if ($remaining.Count -ne 0) { throw "Previously installed files remain: $($remaining -join ', ')" }
  # After removal only the preserved user document may remain below the install folder (no owned file, folder or removal backup).
  $left = Get-TreeInventory $install
  $leftFiles = Get-OrdinalSorted @(foreach ($entry in $left.files.Values) { $entry.path })
  $leftDirectories = Get-OrdinalSorted $left.directories.Values
  if ($leftFiles.Count -ne 1 -or $leftFiles[0] -cne (Split-Path -Leaf $unknownDocument) -or $leftDirectories.Count -ne 0) {
    throw "The install folder holds more than the preserved user document after uninstall: $((@($leftFiles) + @($leftDirectories)) -join ', ')"
  }
  if (Test-Path -LiteralPath $startMenuLink) { throw "The start menu shortcut remains after uninstall: $startMenuLink" }
  # Both removals follow an install of the new setup; the uninstaller leaves its updater copy in place.
  $updaterCopy = Confirm-UpdaterCopy $new ''
  if (!(Test-Path -LiteralPath $Before.profile -PathType Container)) { throw 'Owned profile disappeared.' }
  @{ removedFiles = $Before.ownedPaths.Count; remainingRegistration = @(); profile = $Before.profile
    remainingFiles = $leftFiles; remainingDirectories = $leftDirectories; startMenuLink = $startMenuLink
    updaterCopyAfterRemoval = $updaterCopy }
}

Write-Receipt (Join-Path $evidence 'runner.json') @{
  os = $os.Caption; version = $os.Version; build = $os.BuildNumber; image = $env:ImageOS; imageVersion = $env:ImageVersion
  sourceCommit = $Commit; headSha = $env:GITHUB_SHA; run = $env:GITHUB_RUN_ID; attempt = $env:GITHUB_RUN_ATTEMPT
  account = $owner.Name; sid = $owner.User.Value; install = $install; settings = $settings; work = $work
}
Assert-AppClosed
$existingRegistration = @(Get-Registration)
if ((Test-Path -LiteralPath $install) -or (Test-Path -LiteralPath $settings) -or (Test-Path -LiteralPath $updaterCache) -or
    (Test-Path -LiteralPath $userInstallKey) -or (Test-Path -LiteralPath $machineInstallKey) -or (Test-Path -LiteralPath $startMenuLink) -or
    $existingRegistration.Count -ne 0) {
  throw "This VM already contains PointerCAD files, shortcut or registration: $($existingRegistration | ConvertTo-Json -Compress)"
}
$prior = Get-Pin $PreviousSetup
if ($prior.name -cne "PointerCAD-$oldVersion-windows-x64-setup.exe" -or $prior.bytes -ne 489373059 -or
    $prior.sha256 -cne '16882aec469871eaa696edf6322413436eeb7f16baaf941af7c2dec4235e4f2a') { throw 'Published v1.0.3 setup pin differs.' }
$candidatePath = Join-Path $DesktopStage 'candidate.json'
$candidate = Get-Content -Raw -LiteralPath $candidatePath | ConvertFrom-Json
if ($candidate.format -cne 'pointercad-desktop-candidate/1' -or $candidate.sourceCommit -cne $Commit -or
    $candidate.platform -cne 'win32' -or $candidate.arch -cne 'x64' -or $candidate.version -cne $newVersion) { throw 'Unexpected Windows release candidate.' }
$setupName = "PointerCAD-$newVersion-windows-x64-setup.exe"
$new = Get-Pin (Join-Path $DesktopStage "artifacts/$setupName")
$listed = @($candidate.assets | Where-Object name -CEQ $setupName)
if ($listed.Count -ne 1 -or $listed[0].sha256 -cne $new.sha256 -or $listed[0].bytes -ne $new.bytes) { throw 'Candidate setup differs from its manifest.' }
$stagedManifest = Get-Pin (Join-Path $DesktopStage 'app/desktop-package.json')
Write-Receipt (Join-Path $evidence 'input-assets.json') @{
  previous = $prior + @{ version = $oldVersion; sourceCommit = $oldCommit }; candidate = $new + @{ version = $newVersion; sourceCommit = $Commit }
  candidateJson = Get-Pin $candidatePath; stagedPackageManifest = $stagedManifest
}


$source = Get-Pin 'e2e/release/packagedDesktop.spec.ts'
if ($source.sha256 -cne 'f410fa917d8f8acffaf008ae9aa312e5fff72b4c585d2fe660b241e48fc3356b') {
  throw 'The checkout does not contain the H-05 packaged Desktop spec.'
}
Write-Receipt (Join-Path $evidence 'launch-source.json') @{
  spec = $source; config = Get-Pin 'e2e/packaged-desktop.config.ts'
}

# Each version's expected installed folder is built once from its pinned setup and reused by that version's two installed stages.
$expectedOld = New-ExpectedInstall $prior $oldVersion $oldCommit $oldManifestSha
$expectedNew = New-ExpectedInstall $new $newVersion $Commit $stagedManifest.sha256

$baseline = Invoke-Stage 'baseline' {
  param($directory)
  Invoke-Nsis $prior @('/S') $directory
  Get-Installed $oldVersion $oldCommit $directory
}
$oldCandidatePath = Join-Path $evidence 'observed-installed-v1.0.3.json'
$oldPackage = Get-Content -Raw -LiteralPath $installedManifest | ConvertFrom-Json
Write-Receipt $oldCandidatePath @{
  format = 'pointercad-desktop-candidate/1'; version = $oldVersion; sourceCommit = $oldCommit; platform = 'win32'; arch = 'x64'
  application = @{ files = $oldPackage.files.Count + 1; manualBuildId = $oldPackage.manualBuildId; pdfVolumes = $oldPackage.pdfVolumes
    applicationMetadataSha256 = $baseline.metadata.sha256 }
}
$oldLaunch = Invoke-Stage 'launch-old' { param($directory) Invoke-InstalledLaunch 'old' $oldCandidatePath $directory }
$prepared = Invoke-Stage 'prepare-update' {
  param($directory)
  $null = Get-Installed $oldVersion $oldCommit
  $saved = Get-Pin (Join-Path $work 'old/packaged-saved.pcad')
  Copy-Item -LiteralPath $saved.path -Destination $unknownDocument
  if (!(Test-Path -LiteralPath $settings)) { $null = New-Item -ItemType Directory -Path $settings }
  New-Item -ItemType File -Path $settingsMarker -Value "Owner: $($owner.User.Value)" | Out-Null
  $backup = Get-Pin (Join-Path $work 'old/auto-save-backup.pcad')
  if ($backup.sha256 -cne $oldLaunch.oldBackup.sha256 -or $backup.sha256 -ceq $saved.sha256 -or
      [string]::IsNullOrWhiteSpace($oldLaunch.oldBackup.marker)) { throw 'The old run did not leave a distinct autosave backup.' }
  Copy-Item -LiteralPath $backup.path -Destination (Join-Path $directory 'old-autosave.pcad')
  @{ document = $saved; backup = $backup; marker = $oldLaunch.oldBackup.marker
    unknown = Get-Pin $unknownDocument; settings = Get-Pin $settingsMarker }
}

function Install-Candidate([string]$Directory) {
  Invoke-Nsis $new @('/S') $Directory
  Assert-Preserved
  $observed = Get-Installed $newVersion $Commit $Directory
  if ($observed.metadata.sha256 -cne $candidate.application.applicationMetadataSha256) {
    throw 'Installed application metadata differs from the candidate receipt.'
  }
  $observed
}

$updated = Invoke-Stage 'update' { param($directory) Install-Candidate $directory }
$null = Invoke-Stage 'launch-updated' { param($directory) Invoke-InstalledLaunch 'updated' $candidatePath $directory }
$removedUpdated = Invoke-Stage 'remove-updated' { param($directory) Remove-Candidate $updated $directory }
$null = Invoke-Stage 'verify-updated-removed' { Assert-Removed $removedUpdated }
$fresh = Invoke-Stage 'fresh-install' { param($directory) $null = Assert-Removed $removedUpdated; Install-Candidate $directory }
$null = Invoke-Stage 'launch-fresh' { param($directory) Invoke-InstalledLaunch 'fresh' $candidatePath $directory }
$removedFresh = Invoke-Stage 'remove-fresh' { param($directory) Remove-Candidate $fresh $directory }
$null = Invoke-Stage 'verify-fresh-removed' { Assert-Removed $removedFresh }
$null = Invoke-Stage 'restore-old' { param($directory) Invoke-Nsis $prior @('/S') $directory; Get-Installed $oldVersion $oldCommit $directory }
$null = Invoke-Stage 'finish' {
  Assert-Preserved
  $restored = Get-Installed $oldVersion $oldCommit
  if ($restored.manifest.sha256 -cne $baseline.manifest.sha256 -or $restored.executable.sha256 -cne $baseline.executable.sha256) {
    throw 'Restored old executable or package manifest differs from the baseline.'
  }
  $asset = Get-Pin $new.path
  if ($asset.sha256 -cne $new.sha256 -or $asset.bytes -ne $new.bytes) { throw 'The tested setup changed before artifact upload.' }
  @{ previous = $restored; testedSetup = $asset; retainedUserDocument = Get-Pin $unknownDocument; retainedSettings = Get-Pin $settingsMarker }
}
Remove-UpdaterCopy

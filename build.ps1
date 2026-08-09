# Builds the Chrome Web Store upload package.
# Usage:  powershell -ExecutionPolicy Bypass -File build.ps1
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$manifest = Get-Content (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json
$version = $manifest.version

# Only what the extension actually loads. READMEs, build scripts and store
# copy must stay out of the package.
$include = @(
    'manifest.json',
    'background.js',
    'content.js',
    'sidepanel.html',
    'sidepanel.js',
    '_locales',
    'images'
)

$dist = Join-Path $root 'dist'
$stage = Join-Path $dist 'stage'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

foreach ($item in $include) {
    $src = Join-Path $root $item
    if (-not (Test-Path $src)) { throw "Missing required file: $item" }
    Copy-Item $src -Destination $stage -Recurse -Force
}

$zip = Join-Path $dist "notebooklm-youtube-companion-v$version.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }

# Entry names are built by hand with forward slashes. Neither Compress-Archive
# nor ZipFile::CreateFromDirectory can be used here: on Windows PowerShell 5.1
# both write backslashes, which the Chrome Web Store reads as literal filenames
# instead of folders (the extension then fails to load its icons and locales).
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$stream = [System.IO.File]::Open($zip, [System.IO.FileMode]::Create)
$archive = New-Object System.IO.Compression.ZipArchive($stream, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    Get-ChildItem -Path $stage -Recurse -File | ForEach-Object {
        $entryName = $_.FullName.Substring($stage.Length + 1).Replace('\', '/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $archive, $_.FullName, $entryName,
            [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally {
    $archive.Dispose()
    $stream.Dispose()
}
Remove-Item $stage -Recurse -Force

# Guard against a regression: manifest.json must sit at the root and every
# path separator must be a forward slash.
$check = [System.IO.Compression.ZipFile]::OpenRead($zip)
try {
    $names = $check.Entries | ForEach-Object { $_.FullName }
    if ($names -notcontains 'manifest.json') { throw 'manifest.json is not at the zip root' }
    $bad = $names | Where-Object { $_ -like '*\*' }
    if ($bad) { throw "Backslash in zip entries: $($bad -join ', ')" }
} finally {
    $check.Dispose()
}

$sizeKb = [math]::Round((Get-Item $zip).Length / 1KB, 1)
Write-Host "Built v$version -> $zip ($sizeKb KB)"

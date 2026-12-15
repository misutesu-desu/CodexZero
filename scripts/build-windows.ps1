[CmdletBinding()]
param([switch]$CheckOnly, [string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pin = (Get-Content -LiteralPath (Join-Path $root 'config\compatibility.json') -Raw | ConvertFrom-Json).core
if ($pin.upstreamTag -notmatch '^rust-v(\d+\.\d+\.\d+)$' -or $pin.upstreamCommit -notmatch '^[0-9a-f]{40}$') {
    throw 'Invalid upstream pin.'
}
$version = $pin.upstreamTag.Substring(6)
$patch = Join-Path $root "patches\codex-$($pin.upstreamTag).patch"
if (!(Test-Path -LiteralPath $patch -PathType Leaf)) { throw 'Missing core patch.' }
$work = Join-Path $root 'work'
$source = Join-Path $work ("core-$version-" + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $source

function Invoke-CoreGit {
    & git -c core.longpaths=true -c core.autocrlf=false -C $source @args
    if ($LASTEXITCODE -ne 0) { throw 'Upstream Git operation failed.' }
}

Invoke-CoreGit init --quiet
Invoke-CoreGit fetch --quiet --depth=1 https://github.com/openai/codex.git "refs/tags/$($pin.upstreamTag)"
if ((Invoke-CoreGit rev-parse 'FETCH_HEAD^{commit}') -ne $pin.upstreamCommit) { throw 'Unexpected upstream commit.' }
Invoke-CoreGit read-tree --reset -u $pin.upstreamCommit
Invoke-CoreGit apply --check $patch
Invoke-CoreGit apply $patch
Write-Output "Verified source: $source"
if ($CheckOnly) { return }

$previousFetch = $env:CARGO_NET_GIT_FETCH_WITH_CLI
$previousRc = $env:RC_PATH
Push-Location (Join-Path $source 'codex-rs')
try {
    $env:CARGO_NET_GIT_FETCH_WITH_CLI = 'true'
    if (!$env:RC_PATH) {
        $rc = Get-Command rc.exe -ErrorAction SilentlyContinue
        if ($rc) {
            $env:RC_PATH = $rc.Source
        } else {
            $sdk = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
            $env:RC_PATH = Get-ChildItem -Path "$sdk\10.*\x64\rc.exe" -File |
                Sort-Object { [version]$_.Directory.Parent.Name } -Descending |
                Select-Object -First 1 -ExpandProperty FullName
        }
        if (!$env:RC_PATH) { throw 'Windows SDK rc.exe is required.' }
    }
    & cargo test --locked -p codex-zero-codec
    if ($LASTEXITCODE -ne 0) { throw 'Codec tests failed.' }
    & cargo build --locked --bin codex -p codex-cli
    if ($LASTEXITCODE -ne 0) { throw 'CLI build failed.' }
    $target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { 'target' }
    $core = Join-Path $source 'codex-zero-core.exe'
    Copy-Item -LiteralPath (Join-Path $target 'debug\codex.exe') -Destination $core
    $reported = & $core --version
    if ($LASTEXITCODE -ne 0 -or $reported -ne "codex-cli $version") { throw "Unexpected CLI version: $reported" }
} finally {
    Pop-Location
    $env:CARGO_NET_GIT_FETCH_WITH_CLI = $previousFetch
    $env:RC_PATH = $previousRc
}
$companions = @{
    'codex-code-mode-host' = '62e3c8308cdfdb0bfe300108b10ca33fbd8ca1dc9bd6bf8c9d408501f1a85be6'
    'codex-command-runner' = 'b5933ab6a17e6226f36ad45631aa387ae6951d0935a2ab1eeb94f05d23b08a8b'
    'codex-windows-sandbox-service' = 'cf4ccbf91524bbaac02470655cee08a6fadb04af9059813fe680feb709fca37e'
    'codex-windows-sandbox-setup' = 'f136a2e50461c972a9fd5547aa9a29e5387db9657a4f7088acec691ff3c6a123'
}
foreach ($name in $companions.Keys) {
    $url = "https://github.com/openai/codex/releases/download/$($pin.upstreamTag)/$name-x86_64-pc-windows-msvc.exe"
    $file = Join-Path $source "$name.exe"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile "$file.part"
    if ((Get-FileHash -LiteralPath "$file.part" -Algorithm SHA256).Hash -ne $companions[$name]) {
        throw "Unexpected checksum for $name"
    }
    Move-Item -LiteralPath "$file.part" -Destination $file
}
& (Join-Path $PSScriptRoot 'build-provider-local.ps1') -CoreBinary $core -OutputDirectory $OutputDirectory

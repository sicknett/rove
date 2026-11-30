# Signs files with Azure Artifact Signing (Microsoft's code signing service).
#   tools\sign.ps1 file1.exe [file2.exe ...]
#
# Needs, on this PC:
#   - signtool.exe (Windows SDK)
#   - the signing client library:  winget install -e --id Microsoft.Azure.ArtifactSigningClientTools
#     (it needs the .NET 8 runtime:  winget install -e --id Microsoft.DotNet.Runtime.8)
#   - a sign-in that may use the certificate profile:  az login   (Azure CLI). That account needs
#     the role "Artifact Signing Certificate Profile Signer" on the signing account; owning the
#     subscription is not enough, and without it signing fails with 403.
#   - tools\signing.local  (never committed), JSON with the account's own values:
#       { "Endpoint": "https://eus.codesigning.azure.net/",
#         "CodeSigningAccountName": "<account>",
#         "CertificateProfileName": "<profile>" }
# Exits with an error if any file could not be signed and verified.
param([Parameter(Mandatory, ValueFromRemainingArguments)][string[]]$Files)
$ErrorActionPreference = 'Stop'

$config = Join-Path $PSScriptRoot 'signing.local'
if (-not (Test-Path $config)) { throw "No signing settings: $config is missing (see the top of tools\sign.ps1)." }
$settings = Get-Content $config -Raw | ConvertFrom-Json
foreach ($k in 'Endpoint', 'CodeSigningAccountName', 'CertificateProfileName') {
    if (-not $settings.$k) { throw "tools\signing.local has no $k." }
}

$signtool = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin' -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\x64\\' } | Sort-Object FullName | Select-Object -Last 1
if (-not $signtool) { throw 'signtool.exe (Windows SDK) was not found.' }

# Wherever the client tools put the library: the service was renamed (Trusted Signing, then
# Artifact Signing) and the folder with it. ROVE_SIGNING_DLIB names it outright.
$dlib = if ($env:ROVE_SIGNING_DLIB) { Get-Item $env:ROVE_SIGNING_DLIB } else {
    @($env:LOCALAPPDATA, "$env:LOCALAPPDATA\Microsoft", $env:ProgramFiles, ${env:ProgramFiles(x86)}, "$env:ProgramFiles\Microsoft", "${env:ProgramFiles(x86)}\Microsoft") |
        Where-Object { $_ -and (Test-Path $_) } |
        ForEach-Object { Get-ChildItem $_ -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(Trusted|Artifact)\s?Signing' } } |
        ForEach-Object { Get-ChildItem $_.FullName -Recurse -Filter 'Azure.CodeSigning.Dlib.dll' -ErrorAction SilentlyContinue } |
        # Older packages keep an x64 copy in its own folder; the current one has a single 64-bit library.
        Sort-Object @{ Expression = { $_.FullName -match 'x64' } }, LastWriteTime | Select-Object -Last 1
}
if (-not $dlib) { throw 'The signing client library was not found (winget install -e --id Microsoft.Azure.ArtifactSigningClientTools).' }

# The sign-in comes from the Azure CLI. A terminal opened before it was installed does not have
# it on its path yet, so its usual folder is added when `az` is not found.
if (-not (Get-Command az -ErrorAction SilentlyContinue)) {
    $cli = Join-Path $env:ProgramFiles 'Microsoft SDKs\Azure\CLI2\wbin'
    if (Test-Path (Join-Path $cli 'az.cmd')) { $env:Path = "$cli;$env:Path" } else { throw 'The Azure CLI was not found (winget install -e --id Microsoft.AzureCLI), and signing needs its sign-in (az login).' }
}

# The library reads the account from a metadata file.
$metadata = Join-Path $env:TEMP "rove-signing-$PID.json"
@{
    Endpoint               = $settings.Endpoint
    CodeSigningAccountName = $settings.CodeSigningAccountName
    CertificateProfileName = $settings.CertificateProfileName
    ExcludeCredentials     = @('ManagedIdentityCredential', 'EnvironmentCredential', 'WorkloadIdentityCredential', 'SharedTokenCacheCredential', 'VisualStudioCredential', 'VisualStudioCodeCredential', 'AzurePowerShellCredential', 'AzureDeveloperCliCredential', 'InteractiveBrowserCredential')
} | ConvertTo-Json | Set-Content $metadata -Encoding ascii

try {
    foreach ($file in $Files) {
        $path = (Resolve-Path $file).Path
        & $signtool.FullName sign /fd SHA256 /tr 'http://timestamp.acs.microsoft.com' /td SHA256 /dlib $dlib.FullName /dmdf $metadata $path | Out-Host
        if ($LASTEXITCODE) { throw "signing failed for $path" }
        $sig = Get-AuthenticodeSignature $path
        if ($sig.Status -ne 'Valid') { throw "the signature on $path does not verify ($($sig.Status))" }
        "signed: $path  ($($sig.SignerCertificate.Subject))"
    }
} finally {
    Remove-Item $metadata -ErrorAction SilentlyContinue
}

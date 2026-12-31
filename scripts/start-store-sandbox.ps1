param(
  [ValidateRange(1024, 65535)]
  [int] $Port = 41332
)

$ErrorActionPreference = 'Stop'

$testSecret = Read-Host 'Stripe sandbox secret key (sk_test_)' -AsSecureString
$publicKey = Read-Host 'Stripe sandbox publishable key (pk_test_)'
$secretBuffer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($testSecret)

try {
  $testKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretBuffer)
  if ($testKey -cnotmatch '^sk_test_[A-Za-z0-9]+$' -or $publicKey -cnotmatch '^pk_test_[A-Za-z0-9]+$') {
    throw 'Usa las dos claves del mismo sandbox de Stripe.'
  }

  $env:ACTV_STORE_STRIPE_SANDBOX_ORIGIN = "http://127.0.0.1:$Port"
  $env:ACTV_STORE_STRIPE_TEST_SECRET_KEY = $testKey
  $env:ACTV_STORE_STRIPE_TEST_PUBLISHABLE_KEY = $publicKey
  Push-Location -LiteralPath (Join-Path $PSScriptRoot '..')
  try {
    npm.cmd run dev -- --hostname 127.0.0.1 --port $Port
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo iniciar la vista previa.' }
  } finally {
    Pop-Location
  }
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretBuffer)
  $testSecret.Dispose()
  Remove-Item Env:ACTV_STORE_STRIPE_SANDBOX_ORIGIN, Env:ACTV_STORE_STRIPE_TEST_SECRET_KEY, Env:ACTV_STORE_STRIPE_TEST_PUBLISHABLE_KEY -ErrorAction SilentlyContinue
}

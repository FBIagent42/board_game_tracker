$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$secretPath = Join-Path $projectRoot 'config.secret.json'
$migrationPath = Join-Path $projectRoot 'supabase/migrations/20261130000100_plays_players_scorecards.sql'
$secret = Get-Content -LiteralPath $secretPath -Raw | ConvertFrom-Json
$accessToken = [string]$secret.SUPABASE_ACCESS_TOKEN
$projectRef = [string]$secret.SUPABASE_PROJECT_REF
if (-not $accessToken -or -not $projectRef) {
  throw 'Supabase access token or project ref is missing from config.secret.json.'
}

$query = Get-Content -LiteralPath $migrationPath -Raw
$uri = 'https://api.supabase.com/v1/projects/{0}/database/query' -f [uri]::EscapeDataString($projectRef)
$body = '{"query":' + (ConvertTo-Json -InputObject ([string]$query) -Compress) + '}'
try {
  Invoke-RestMethod -Uri $uri -Method Post -Headers @{ Authorization = "Bearer $accessToken" } -ContentType 'application/json' -Body $body | Out-Null
} catch {
  $statusCode = $_.Exception.Response.StatusCode.value__
  $response = $_.Exception.Response
  $responseText = ''
  if ($response -and $response.GetResponseStream()) {
    $reader = [System.IO.StreamReader]::new($response.GetResponseStream())
    $responseText = $reader.ReadToEnd()
    $reader.Dispose()
  }
  if (-not $responseText) { $responseText = [string]$_.ErrorDetails.Message }
  if (-not $responseText) { $responseText = $_.Exception.Message }
  if ($responseText.Length -gt 1200) { $responseText = $responseText.Substring(0, 1200) }
  throw "Supabase migration failed (HTTP $statusCode): $responseText"
}

Write-Output 'Applied player, play, scorecard, row security, and play-count schema.'

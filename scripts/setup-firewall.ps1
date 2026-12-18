param(
  [int]$Port = 48321
)

$ErrorActionPreference = "Stop"
$RuleName = "PhotoPortal Receiver (Private LAN)"

$existing = Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue
if ($existing) {
  Remove-NetFirewallRule -DisplayName $RuleName
}

New-NetFirewallRule `
  -DisplayName $RuleName `
  -Direction Inbound `
  -Action Allow `
  -Protocol TCP `
  -LocalPort $Port `
  -Profile Private | Out-Null

Write-Host "Configured Private-profile inbound TCP rule on port $Port ($RuleName)."

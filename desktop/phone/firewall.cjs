const { createHash } = require('node:crypto');
const { psExe, psArgs, run } = require('../hw/process.cjs');
const { PORT } = require('./discovery.cjs');

const profileScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$profiles = @(Get-NetConnectionProfile | Where-Object { $cfg.interfaces -contains $_.InterfaceAlias } | ForEach-Object {
  if ($_.NetworkCategory -eq 'DomainAuthenticated') { 'Domain' } else { [string]$_.NetworkCategory }
} | Sort-Object -Unique)
if (!$profiles.Count) { throw '未找到局域网网卡的网络类型，请先连接热点、Wi-Fi 或 USB 共享网络。' }
`;
const query = `
$policies = @(Get-NetFirewallProfile -PolicyStore ActiveStore -Name $profiles | ForEach-Object {
  @{ name=[string]$_.Name; enabled=[string]$_.Enabled; inbound=[string]$_.DefaultInboundAction; allowRules=[string]$_.AllowInboundRules }
})
$rules = @(Get-NetFirewallApplicationFilter -PolicyStore ActiveStore | Where-Object {
  $_.Program -and [Environment]::ExpandEnvironmentVariables($_.Program) -ieq $cfg.program
} | Get-NetFirewallRule | Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' } | ForEach-Object {
  $port = $_ | Get-NetFirewallPortFilter
  $addr = $_ | Get-NetFirewallAddressFilter
  $iface = $_ | Get-NetFirewallInterfaceFilter
  $service = $_ | Get-NetFirewallServiceFilter
  @{ profiles=[string]$_.Profile; action=[string]$_.Action; protocol=[string]$port.Protocol; ports=@($port.LocalPort)
     remotePorts=@($port.RemotePort); remote=@($addr.RemoteAddress); local=@($addr.LocalAddress)
     interfaces=@($iface.InterfaceAlias); service=[string]$service.Service }
})
@{ policies=$policies; rules=$rules } | ConvertTo-Json -Compress -Depth 5
`;
const install = `
foreach ($profile in $profiles) {
  foreach ($protocol in 'TCP','UDP') {
    $port = if ($protocol -eq 'TCP') { $cfg.port } else { $cfg.discoveryPort }
    $name = 'StarTide-Phone-' + $cfg.id + '-' + $profile + '-' + $protocol
    $rule = @{ Name=$name; Direction='Inbound'; Action='Allow'; Enabled='True'; Program=$cfg.program
               Profile=$profile; Protocol=$protocol; LocalPort=$port; RemoteAddress='LocalSubnet' }
    if (Get-NetFirewallRule -PolicyStore PersistentStore -Name $name -ErrorAction SilentlyContinue) {
      Set-NetFirewallRule @rule | Out-Null
    } else {
      New-NetFirewallRule @rule -DisplayName ('StarTide 手机互通 (' + $profile + ' ' + $protocol + ')') | Out-Null
    }
  }
}
`;
function coversPort(ports, port) {
  return ports.some(value => {
    if (value === 'Any') return true;
    const [lo, hi = lo] = String(value).split('-').map(Number);
    return lo <= port && port <= hi;
  });
}
function assess({ policies, rules }, port) {
  if (!policies.length) throw Error('无法确定当前网络类型');
  const missing = new Set();
  let blocked = false;
  for (const p of policies) {
    if (p.enabled === 'False') continue;
    for (const [proto, target] of [['TCP', port], ['UDP', PORT]]) {
      const applicable = rules.filter(r => {
        const profiles = r.profiles.split(/,\s*/);
        return (profiles.includes('Any') || profiles.includes(p.name)) &&
          (r.protocol === 'Any' || r.protocol === proto) && coversPort(r.ports, target);
      });
      const deny = applicable.some(r => r.action === 'Block');
      blocked ||= deny || p.allowRules === 'False';
      const allowed = applicable.some(r => r.action === 'Allow' && r.remotePorts.includes('Any') &&
        r.local.includes('Any') && (r.remote.includes('Any') || r.remote.includes('LocalSubnet')) &&
        r.interfaces.includes('Any') && r.service === 'Any');
      if (deny || p.allowRules === 'False' || (!allowed && p.inbound !== 'Allow')) missing.add(p.name);
    }
  }
  const labels = { Public: '公用', Private: '专用', Domain: '域' };
  const profiles = policies.map(p => p.name);
  if (!missing.size) return { state: 'allowed', profiles };
  const names = [...missing].map(p => labels[p] || p).join('、');
  return { state: 'needed', profiles, detail: blocked
    ? names + '网络有阻止入站的规则或策略。请在 Windows 防火墙中核对 StarTide 的阻止规则。'
    : names + '网络尚未放行 StarTide 的手机直连或短码发现。' };
}
async function firewall({ interfaces, port }, allow = false, { platform = process.platform, execute = run, program = process.execPath } = {}) {
  if (platform !== 'win32') return undefined;
  const unlimited = process.env.STARTIDE_FIREWALL_NO_TIMEOUT === '1';
  const id = createHash('sha256').update(program.toLowerCase()).digest('hex').slice(0, 16);
  const data = Buffer.from(JSON.stringify({ interfaces, port, discoveryPort: PORT, program, id })).toString('base64');
  // 提权进程不继承调用者给的脚本文本。路径和网卡名作为 JSON 数据传递，空格和引号不会改变命令。
  const prelude = "$cfg = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + data + "')) | ConvertFrom-Json\n" + profileScript;
  if (allow) {
    const args = psArgs(prelude + install).join(' ');
    const elevate = `$ErrorActionPreference='Stop'
try {
  $p = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList '${args}' -Verb RunAs -Wait -PassThru
  exit $p.ExitCode
} catch {
  if ($_.Exception.NativeErrorCode -eq 1223 -or $_.Exception.InnerException.NativeErrorCode -eq 1223) { exit 1223 }
  exit 1
}`;
    const result = await execute(psExe(), psArgs(elevate), { seconds: unlimited ? null : 120 });
    if (!result.ok) throw Error(result.code === 1223 ? '已取消管理员确认。Windows 防火墙可能继续阻止手机直连和短码发现。' : '未能添加防火墙规则，请用管理员账户确认，或检查组织的防火墙策略。');
  }
  try {
    const result = await execute(psExe(), psArgs(prelude + query), { separateStdout: true, seconds: unlimited ? null : 20 });
    if (result.ok) return assess(JSON.parse(result.stdout.trim()), port);
  } catch {}
  return { state: 'unknown', detail: '未能确认 Windows 防火墙的入站权限。请检查当前连接的网络类型和 StarTide 程序的入站规则。' };
}
module.exports = { firewall, assess };

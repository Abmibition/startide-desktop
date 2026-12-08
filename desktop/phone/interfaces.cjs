const net = require('node:net');

// 同一台电脑的 USB 共享和热点可能都是普通的「以太网」。只排除可识别的虚拟设备和保留网段。
const virtualName = /vmware|vmnet|virtualbox|vbox|hyper[ -]?v|vethernet|\bwsl\b|docker|^br-[\da-f]+|^veth|npcap|loopback|回环|环回|clash|(?:^|[^a-z])meta(?:$|[^a-z])|wintun|wireguard|tailscale|zerotier|teredo|isatap|tunnel|隧道|(?:^|[^a-z])(?:u?tun|tap|wg)(?=$|[^a-z])/i;
const localV4 = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/;
function lanInterfaces(interfaces) {
  const found = new Map();
  for (const [name, entries] of Object.entries(interfaces)) {
    if (virtualName.test(name)) continue;
    for (const entry of entries || []) {
      const { address, internal, cidr } = entry, family = net.isIP(address);
      if (internal || !family || found.has(address)) continue;
      // Windows 允许把 VMnet 重命名为「以太网」，厂商地址仍能识别这类宿主虚拟接口。
      if (/^(?:00:(?:50:56|0c:29|05:69|1c:14|15:5d)|0[8a]:00:27):/i.test(entry.mac || '')) continue;
      if (family === 4) {
        if (/^(?:0\.|127\.|192\.168\.56\.|172\.17\.|198\.1[89]\.)/.test(address) || Number(address.split('.')[0]) >= 224) continue;
      } else if (!/^(?:[23][0-9a-f]{3}:|f[cd][0-9a-f]{2}:)/i.test(address)) {
        // 链路本地 IPv6 需要手机一侧的作用域编号，不能把电脑自己的编号写进邀请。
        continue;
      }
      found.set(address, { name, address, family, cidr });
    }
  }
  const priority = i => i.family === 6 ? 3 : localV4.test(i.address) ? 0 : i.address.startsWith('169.254.') ? 2 : 1;
  return [...found.values()].sort((a, b) => priority(a) - priority(b));
}
const authority = (host, port) => (host.includes(':') ? '[' + host + ']' : host) + ':' + port;
module.exports = { lanInterfaces, authority };

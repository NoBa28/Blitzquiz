import os from 'node:os';

/** Private IPv4 addresses of this computer on the local network (Wi-Fi/LAN), e.g. 192.168.1.20. */
export function lanAddresses(): string[] {
  const result: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const addr of list ?? []) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(addr.address)) result.push(addr.address);
    }
  }
  // 192.168.x.x first: typical for home Wi-Fi (Docker/VPN usually use 172.x / 10.x)
  return result.sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.')));
}

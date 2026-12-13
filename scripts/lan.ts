// Helpers for LAN test mode: find the network address and show it as a QR code in the terminal.
import { renderUnicodeCompact } from 'uqr';
import { lanAddresses } from '../server/network.ts';

export function lanUrl(port: number): string {
  const ip = lanAddresses()[0];
  if (!ip) {
    console.error('\nNo Wi-Fi/LAN address found. Is this computer connected to a network?\n');
    process.exit(1);
  }
  return `http://${ip}:${port}`;
}

export function printBanner(url: string) {
  console.log(`\n  📱 LAN test mode – open this on your phone (same Wi-Fi):\n\n     ${url}\n`);
  console.log(
    renderUnicodeCompact(url, { border: 2 })
      .split('\n')
      .map((l) => `     ${l}`)
      .join('\n'),
  );
  console.log(
    `\n  Open the app on this computer via the same address (not localhost) so that links and logins match.` +
      `\n  Use only on trusted networks (not on public Wi-Fi).\n`,
  );
}

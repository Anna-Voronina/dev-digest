import { BlockList, isIP } from 'node:net';

/**
 * Which IP addresses count as public. A link typed by a user must never reach
 * this machine, the local network or a cloud metadata service (SSRF).
 */

const NON_PUBLIC_IPV4_RANGES: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

/** Inside the global range, but reserved for examples or able to carry an IPv4 address (Teredo, 6to4). */
const NON_PUBLIC_IPV6_RANGES: [string, number][] = [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
];

const nonPublicIpv4 = new BlockList();
for (const [network, prefix] of NON_PUBLIC_IPV4_RANGES) {
  nonPublicIpv4.addSubnet(network, prefix, 'ipv4');
}

const nonPublicIpv6 = new BlockList();
for (const [network, prefix] of NON_PUBLIC_IPV6_RANGES) {
  nonPublicIpv6.addSubnet(network, prefix, 'ipv6');
}

/** The only range IPv6 hands out for the public internet; loopback, private and IPv4-mapped are outside it. */
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

/** True only for an address on the public internet. Anything that isn't an IP address is not. */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);

  if (version === 4) {
    return !nonPublicIpv4.check(address, 'ipv4');
  }

  if (version === 6) {
    return globalIpv6.check(address, 'ipv6') && !nonPublicIpv6.check(address, 'ipv6');
  }

  return false;
}

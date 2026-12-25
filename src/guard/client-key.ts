// Derives the rate-limit key for a client address.
// IPv6 users (and attackers) typically control a whole /64, so IPv6 addresses
// are bucketed by /64. Otherwise one machine could rotate through 2^64
// addresses to bypass per-client limits.

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

function expandIpv6(ip: string): string[] | null {
  if (!/^[0-9a-f:]+$/i.test(ip) || ip.split('::').length > 2) return null;
  const [head, tail] = ip.includes('::') ? ip.split('::') : [ip, null];
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const missing = 8 - h.length - t.length;
  if (tail === null ? h.length !== 8 : missing < 1) return null;
  const parts = [...h, ...Array(tail === null ? 0 : missing).fill('0'), ...t];
  if (parts.length !== 8 || parts.some((p) => !/^[0-9a-f]{1,4}$/i.test(p))) return null;
  return parts.map((p) => p.toLowerCase().padStart(4, '0'));
}

export function clientKeyFromIp(raw: string | null | undefined): string {
  const ip = (raw ?? '').trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (IPV4.test(ip)) return `v4:${ip}`;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped && IPV4.test(mapped[1])) return `v4:${mapped[1]}`;
  const parts = expandIpv6(ip);
  if (parts) return `v6:${parts.slice(0, 4).join(':')}::/64`;
  // Unknown or malformed addresses all share ONE bucket (fail safe, not fail open).
  return 'unknown';
}

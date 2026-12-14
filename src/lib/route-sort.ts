export interface RouteSortable {
  route: string;
  bound?: string;
  service_type?: string;
}

interface ParsedRoute {
  prefix: string;
  num: number;
  suffix: string;
}

export function parseRouteCode(route: string): ParsedRoute {
  const clean = route.trim().toUpperCase();
  const match = /^([A-Z]*)(\d+)(.*)$/.exec(clean);
  if (!match) {
    return { prefix: clean, num: Number.MAX_SAFE_INTEGER, suffix: "" };
  }
  return {
    prefix: match[1] || "",
    num: Number(match[2]),
    suffix: match[3] || "",
  };
}

export function compareBusRoute(a: RouteSortable, b: RouteSortable): number {
  const pa = parseRouteCode(a.route);
  const pb = parseRouteCode(b.route);

  // Purely numeric-leading routes (no prefix letter) come before letter-prefixed routes (A/E/N/X...).
  if (pa.prefix !== pb.prefix) {
    if (pa.prefix === "") return -1;
    if (pb.prefix === "") return 1;
    return pa.prefix.localeCompare(pb.prefix);
  }

  if (pa.num !== pb.num) {
    return pa.num - pb.num;
  }

  if (pa.suffix !== pb.suffix) {
    return pa.suffix.localeCompare(pb.suffix);
  }

  const ba = a.bound || "";
  const bb = b.bound || "";
  if (ba !== bb) {
    // Outbound ('O') before Inbound ('I')
    if (ba === "O") return -1;
    if (bb === "O") return 1;
    return ba.localeCompare(bb);
  }

  const sa = Number(a.service_type || 0);
  const sb = Number(b.service_type || 0);
  if (Number.isFinite(sa) && Number.isFinite(sb) && sa !== sb) {
    return sa - sb;
  }
  return String(a.service_type || "").localeCompare(String(b.service_type || ""));
}

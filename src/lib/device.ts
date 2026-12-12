export interface ParsedDevice {
  deviceType: "mobile" | "tablet" | "desktop" | "bot" | "unknown";
  osName: string;
  browserName: string;
  deviceLabel: string;
  userAgent: string;
}

export function extractClientIp(headers: Headers): string {
  const nf = headers.get("x-nf-client-connection-ip")?.trim();
  if (nf) return nf;

  const xff = headers.get("x-forwarded-for")?.trim();
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  return "unknown";
}

export function parseUserAgent(rawUa: string | null | undefined): ParsedDevice {
  const ua = (rawUa || "").slice(0, 512);
  const lower = ua.toLowerCase();

  let deviceType: ParsedDevice["deviceType"] = "unknown";
  if (/bot|crawler|spider|curl|wget|python-httpx/i.test(lower)) {
    deviceType = "bot";
  } else if (/ipad|tablet|playbook|silk/i.test(lower)) {
    deviceType = "tablet";
  } else if (/iphone|ipod|android.*mobile|windows phone|mobile/i.test(lower)) {
    deviceType = "mobile";
  } else if (/windows|macintosh|linux|cros/i.test(lower)) {
    deviceType = "desktop";
  }

  let osName = "Unknown";
  if (/iphone|ipad|ipod/i.test(lower)) osName = /ipad/i.test(lower) ? "iPad" : "iPhone";
  else if (/android/i.test(lower)) osName = "Android";
  else if (/windows/i.test(lower)) osName = "Windows";
  else if (/mac os x|macintosh/i.test(lower)) osName = "macOS";
  else if (/cros/i.test(lower)) osName = "ChromeOS";
  else if (/linux/i.test(lower)) osName = "Linux";

  let browserName = "Unknown";
  if (/micromessenger/i.test(lower)) browserName = "WeChat";
  else if (/line\//i.test(lower)) browserName = "LINE";
  else if (/edg\//i.test(lower) || /edgios|edga/i.test(lower)) browserName = "Edge";
  else if (/opr\//i.test(lower) || /opera/i.test(lower)) browserName = "Opera";
  else if (/crios|chrome/i.test(lower)) browserName = "Chrome";
  else if (/fxios|firefox/i.test(lower)) browserName = "Firefox";
  else if (/safari/i.test(lower) && !/chrome|crios|android/i.test(lower)) browserName = "Safari";

  const deviceLabel =
    osName === "Unknown" && browserName === "Unknown"
      ? "Unknown"
      : `${osName} · ${browserName}`;

  return {
    deviceType,
    osName,
    browserName,
    deviceLabel,
    userAgent: ua,
  };
}

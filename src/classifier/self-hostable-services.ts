import type { RawFinding } from "../core/types/detection";
import { signalsOf } from "../data-flow/rule-signals";

const PACK = "self-hostable-services";

function serviceNameOf(finding: RawFinding): string {
  const named = finding.properties?.serviceName;
  return (typeof named === "string" && named.trim() ? named : finding.name).trim().toLowerCase();
}

/** The host of a finding that carries a URL or a host, in lower case. */
function hostOf(finding: RawFinding): string | undefined {
  const host = finding.properties?.host;
  if (typeof host === "string" && host) return host.toLowerCase();
  const url = finding.properties?.url;
  if (typeof url !== "string") return undefined;
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * A client of a self-hostable service (a search client, an APM agent) is the operator's own service, not a third party,
 * unless the code points at a hosted vendor endpoint (DATAP-1046). The products and the hosts of their hosted editions are
 * the rules of the `self-hostable-services` pack. A service is kept when a finding of the scan names a host of its hosted edition;
 * otherwise every finding of the service goes: imports, manifest entries (declared only) and driver settings alike.
 */
export function dropSelfHostedServices(findings: readonly RawFinding[]): RawFinding[] {
  const signals = signalsOf(PACK);
  const selfHostable = (finding: RawFinding): boolean => finding.pattern === "external_api_call" && signals.has(serviceNameOf(finding), "self_hostable_service");
  if (!findings.some(selfHostable)) return [...findings];
  const hosted = new Set<string>();
  for (const finding of findings) {
    const host = hostOf(finding);
    if (host) for (const service of signals.list(host, "hosted_endpoint") ?? []) hosted.add(service);
  }
  return findings.filter((finding) => !selfHostable(finding) || hosted.has(serviceNameOf(finding)));
}

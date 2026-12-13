/**
 * The third-party rule packs and their loader (DATAP-1007). The loader turns the rules back into
 * the shape the detectors read, so these tests pin that shape and the facts a rule id stands for.
 */
import {
  loadThirdPartyDetectionConfig,
  lookupGoogleApiService,
  lookupLlmModelPrefix,
  platformOfHost,
  platformRuleIds,
} from "../../../src/config/third-party-detection-config";
import { loadClassifierConfig } from "../../../src/classifier/config";
import { getRuleEngine } from "../../../src/rules";

describe("third-party-services pack", () => {
  const pack = getRuleEngine().pack("third-party-services", "third_party_service");

  it("lists each host of a url_host rule as a regex and as a domain, in the same order", () => {
    const hostRules = pack.rules.filter((rule) => rule.outcome.role === "url_host");
    expect(hostRules.length).toBeGreaterThan(0);
    for (const rule of hostRules) {
      const outcome = rule.outcome;
      if (outcome.role !== "url_host") continue;
      expect({ id: rule.id, regexes: rule.sources.length }).toEqual({ id: rule.id, regexes: outcome.domains.length });
      outcome.domains.forEach((domain, index) => {
        expect({ id: rule.id, domain, regex: rule.sources[index] }).toEqual({ id: rule.id, domain, regex: domain.split(".").join("\\.") });
      });
    }
  });

  it("gives each service one import rule and one host rule at most, in catalog order", () => {
    const { services } = loadThirdPartyDetectionConfig();
    const names = services.map((s) => s.serviceName);
    expect(new Set(names).size).toBe(names.length);
    expect(names.indexOf("x")).toBeLessThan(names.indexOf("twitter"));
    const stripe = services.find((s) => s.serviceName === "stripe");
    expect(stripe?.importRuleId).toBe("third-party-services/stripe-import");
    expect(stripe?.urlHostRuleId).toBe("third-party-services/stripe-url-host");
    expect(stripe?.urlHostPatterns).toEqual(["stripe.com", "api.stripe.com"]);
  });
});

describe("third-party-services pack and the third-party catalog", () => {
  it("has a catalog entry for every service that an import or host rule names", () => {
    const catalogNames = new Set(loadClassifierConfig().thirdParties.map((entry) => entry.serviceName));
    const missing = loadThirdPartyDetectionConfig()
      .services.map((service) => service.serviceName)
      .filter((name) => !catalogNames.has(name));
    expect(missing).toEqual([]);
  });
});

describe("third-party-routes pack", () => {
  const config = loadThirdPartyDetectionConfig();

  it("keeps the route of a shared host in file order, with the host's fallback service last", () => {
    expect(config.urlRoutes.map((route) => route.host)).toEqual([
      "graph.facebook.com",
      "fonts.googleapis.com",
      "fonts.gstatic.com",
      "www.google.com",
      "www.googleapis.com",
      "www.googletagmanager.com",
      "www.facebook.com",
    ]);
    const rules = config.urlRoutes[0]!.rules;
    expect(rules.map((rule) => rule.serviceName)).toEqual([
      "meta_conversions_api",
      "instagram",
      "whatsapp",
      "instagram",
      "facebook_messenger",
      "facebook_pixel",
      "facebook_graph",
    ]);
    expect(rules[3]!.ruleIds).toEqual(["third-party-routes/instagram-messages-path", "third-party-routes/instagram-messages-hint"]);
    expect(rules[5]!.ruleIds).toEqual(["third-party-routes/facebook-pixel-code-names-hint"]);
    expect(rules[5]!.hint).toBeDefined();
    expect(rules[6]!.path).toBeUndefined();
    expect(rules[6]!.hint).toBeUndefined();
    expect(rules[6]!.ruleIds).toEqual(["third-party-routes/graph-facebook-com-host"]);
  });

  it("requires a path and a hint for a URL whose host is only known at run time", () => {
    expect(config.urlPathRoutes.length).toBe(4);
    for (const rule of config.urlPathRoutes) {
      expect(rule.path).toBeInstanceOf(RegExp);
      expect(rule.hint).toBeInstanceOf(RegExp);
      expect(rule.ruleIds).toHaveLength(2);
    }
  });

  it("names a provider by model prefix and a Google product by API name, with the rule", () => {
    expect(lookupLlmModelPrefix("groq")).toEqual({ serviceName: "groq", ruleId: "third-party-routes/llm-model-prefix-groq" });
    expect(lookupLlmModelPrefix("not-a-provider")).toBeUndefined();
    expect(lookupGoogleApiService("gmail")).toEqual({ serviceName: "gmail", ruleId: "third-party-routes/google-api-gmail" });
    expect(lookupGoogleApiService("Gmail")).toBeUndefined();
  });
});

describe("platform-hosts pack", () => {
  it("names the platform of a host and the rule that says so", () => {
    expect(platformOfHost("My-Service-123.us-central1.run.app")).toBe("gcp/cloud_run");
    expect(platformRuleIds("my-service-123.us-central1.run.app")).toEqual(["platform-hosts/gcp-cloud-run"]);
    expect(platformOfHost("api.example.com")).toBeUndefined();
    expect(platformRuleIds("api.example.com")).toBeUndefined();
  });
});

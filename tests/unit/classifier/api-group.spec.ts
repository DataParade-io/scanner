import type { RawFinding } from "../../../src/core/types/detection";
import { classifyRawFindings } from "../../../src/classifier/component-factory";
import {
  apiGroupDisplayName,
  apiGroupProperties,
  isApiGroupComponent,
  wordsOfName,
} from "../../../src/classifier/api-group";
import { isExcludedFromMainApplicationHub } from "../../../src/classifier/main-application-selection";

function route(line: number, group: { key: string; name: string } | undefined, file = "config/routes.rb"): RawFinding {
  return {
    pattern: "express_route",
    name: group?.name ?? `GET /x${line}`,
    confidence: 0.9,
    location: { filePath: file, startLine: line, endLine: line, code: "route" },
    properties: {
      framework: "rails",
      httpMethods: ["GET"],
      path: `/x${line}`,
      section_id: "root",
      section_label: "root",
      ...(group ? apiGroupProperties(group) : {}),
    },
  };
}

describe("API group names", () => {
  it("splits controller paths and class names into words", () => {
    expect(wordsOfName("admin/site_settings")).toEqual(["admin", "site", "settings"]);
    expect(wordsOfName("GroupRepositoryInterface")).toEqual(["Group", "Repository", "Interface"]);
    expect(wordsOfName("WP_REST_Users")).toEqual(["WP", "REST", "Users"]);
  });

  it("names the API after the controller, and can drop a suffix word", () => {
    expect(apiGroupDisplayName("issues")).toBe("Issues API");
    expect(apiGroupDisplayName("admin/config/site_settings")).toBe("Admin Config Site Settings API");
    expect(apiGroupDisplayName("GroupRepositoryInterface", ["Interface"])).toBe("Group Repository API");
    expect(apiGroupDisplayName("Interface", ["Interface"])).toBe("Interface API");
  });
});

describe("classifier: one component per API group", () => {
  const issues = { key: "issues", name: "Issues API" };
  const users = { key: "users", name: "Users API" };

  it("merges the findings of one group and keeps the groups apart", () => {
    const components = classifyRawFindings([route(5, issues), route(9, users), route(7, issues), route(8, issues)]);
    const apis = components.filter((c) => c.subType === "api");

    expect(apis.map((c) => c.name).sort()).toEqual(["Issues API", "Users API"]);
    const issuesComponent = apis.find((c) => c.name === "Issues API")!;
    expect(issuesComponent.sourceLocations.map((l) => l.startLine)).toEqual([5, 7, 8]);
    expect(issuesComponent.properties.apiGroup).toBe("issues");
    expect(issuesComponent.properties).not.toHaveProperty("apiGroupName");
  });

  it("does not rename a group whose name looks like a route label", () => {
    const components = classifyRawFindings([route(3, { key: "get_started", name: "Get Started API" })]);
    expect(components[0]?.name).toBe("Get Started API");
  });

  it("keeps a finding without a group on the old path", () => {
    const components = classifyRawFindings([route(5, issues), route(6, undefined), route(7, undefined)]);
    expect(components.filter((c) => c.subType === "api").length).toBe(3);
  });

  it("is not the application hub", () => {
    const [component] = classifyRawFindings([route(5, issues)]);
    expect(isApiGroupComponent(component!)).toBe(true);
    expect(isExcludedFromMainApplicationHub(component!)).toBe(true);
  });

  it("keeps ids independent of the order of the findings", () => {
    const a = classifyRawFindings([route(5, issues), route(9, users)]);
    const b = classifyRawFindings([route(9, users), route(5, issues)]);
    expect(a.map((c) => `${c.name}:${c.sourceLocations.map((l) => l.startLine)}`)).toEqual(
      b.map((c) => `${c.name}:${c.sourceLocations.map((l) => l.startLine)}`),
    );
  });
});

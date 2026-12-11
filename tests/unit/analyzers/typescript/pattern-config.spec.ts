import { loadTypeScriptPatternConfig } from "../../../../src/analyzers/typescript/typescript-rules";

describe("analyzers/typescript/pattern-config - built from the rule packs", () => {
  it("builds the config from the rule packs", () => {
    const config = loadTypeScriptPatternConfig();

    expect(config.routes.frameworks.length).toBeGreaterThan(0);
    expect(config.dbClients.length).toBeGreaterThan(0);
    expect(config.auth.libraries.length).toBeGreaterThan(0);
    expect(config.configKeys.keys.length).toBeGreaterThan(0);
  });

  it("gives each framework the regexes of its rules", () => {
    const config = loadTypeScriptPatternConfig();
    const nest = config.routes.frameworks.find((f) => f.id === "nest");
    expect(nest?.controllerDecoratorRegexes).toHaveLength(1);
    expect(nest?.routeDecoratorRegexes).toHaveLength(1);
    const grpc = config.routes.frameworks.find((f) => f.id === "grpc");
    expect(grpc?.routeRegexes.map((r) => r.defaultMethod)).toEqual(["RPC", "RPC"]);
  });
});

import fs from "fs";
import os from "os";
import path from "path";

import { detectXmlRouteConfigFiles } from "../../../../src/analyzers/xml/route-config-files";

const WEBAPI = [
  '<?xml version="1.0"?>',
  "<routes>",
  '    <route url="/V1/groups/:id" method="GET">',
  '        <service class="Acme\\Api\\GroupRepositoryInterface" method="getById"/>',
  "    </route>",
  '    <route method="POST" url="/V1/groups">',
  '        <service class="Acme\\Api\\GroupRepositoryInterface" method="save"/>',
  "    </route>",
  '    <route url="/V1/me" method="GET">',
  '        <service class="Acme\\Api\\AccountManagementInterface" method="getMe"/>',
  "    </route>",
  "</routes>",
  "",
].join("\n");

function write(root: string, relative: string, content: string): void {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
}

describe("XML route files (Magento webapi.xml)", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xml-routes-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("gives every route of a service class the same API group, at the <route> line", async () => {
    write(root, "app/code/Acme/Customer/etc/webapi.xml", WEBAPI);
    const findings = await detectXmlRouteConfigFiles(root);

    expect(findings.map((f) => [f.location.startLine, f.properties.apiGroup, f.name])).toEqual([
      [3, "acme\\api\\grouprepositoryinterface", "Group Repository API"],
      [6, "acme\\api\\grouprepositoryinterface", "Group Repository API"],
      [9, "acme\\api\\accountmanagementinterface", "Account Management API"],
    ]);
    expect(findings.map((f) => f.properties.httpMethods)).toEqual([["GET"], ["POST"], ["GET"]]);
    expect(findings.map((f) => f.properties.path)).toEqual(["/V1/groups/:id", "/V1/groups", "/V1/me"]);
    expect(findings.every((f) => f.pattern === "express_route")).toBe(true);
    expect(findings[0]?.location.filePath).toBe("app/code/Acme/Customer/etc/webapi.xml");
  });

  it("reads only etc/webapi.xml", async () => {
    write(root, "app/code/Acme/Customer/etc/di.xml", WEBAPI);
    write(root, "app/code/Acme/Customer/webapi.xml", WEBAPI);
    expect(await detectXmlRouteConfigFiles(root)).toEqual([]);
  });

  it("returns the same findings in the same order on every scan", async () => {
    write(root, "app/code/B/etc/webapi.xml", WEBAPI);
    write(root, "app/code/A/etc/webapi.xml", WEBAPI);
    const first = await detectXmlRouteConfigFiles(root);
    const second = await detectXmlRouteConfigFiles(root);
    expect(first.map((f) => f.location.filePath)).toEqual(second.map((f) => f.location.filePath));
    expect(first[0]?.location.filePath).toBe("app/code/A/etc/webapi.xml");
  });
});

import { addServiceLayerIfMissing } from "../../../src/classifier/service-layer";
import type { DetectedComponent } from "../../../src/core/types/component";
import type { FileInfo } from "../../../src/core/types/file";
import type { ServiceSection } from "../../../src/core/sectioning/discover-service-sections";

const file = (path: string, language: string, content: string) => ({ path, language, content }) as unknown as FileInfo;
const asset = (id: string, subType: string, sectionId = "server") =>
  ({ id, name: id, type: "asset", subType, confidence: 1, detectedFrom: [], sourceLocations: [], properties: { section_id: sectionId } }) as unknown as DetectedComponent;
const section = (id: string) => ({ id, label: id, role: "service", sectionDir: id, manifestPaths: [] }) as unknown as ServiceSection;

const orders = file("server/shop/orders/service.py", "python", "import os\n\nclass OrderService:\n    pass");
const services = (components: DetectedComponent[]) => components.filter((component) => component.subType === "service");

describe("classifier/service-layer", () => {
  it("an application with an API and service classes gets one service component that cites the classes", () => {
    const mail = file("server/shop/mail/service.py", "python", "class MailService:\n    pass");
    const found = services(addServiceLayerIfMissing([asset("cmp_1", "api")], [orders, mail], [section("server")]));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: "cmp_2", name: "Services", type: "asset", properties: { section_id: "server" } });
    expect(found[0]!.sourceLocations.map((at) => `${at.filePath}:${at.startLine}`)).toEqual(["server/shop/mail/service.py:1", "server/shop/orders/service.py:3"]);
  });

  it("a section that has a service or an application, or has no API, is left as it is", () => {
    const withService = [asset("cmp_1", "api"), asset("cmp_2", "service")];
    expect(addServiceLayerIfMissing(withService, [orders], [section("server")])).toEqual(withService);
    const withApplication = [asset("cmp_1", "api"), asset("cmp_2", "application")];
    expect(addServiceLayerIfMissing(withApplication, [orders], [section("server")])).toEqual(withApplication);
    const noApi = [asset("cmp_1", "database")];
    expect(addServiceLayerIfMissing(noApi, [orders], [section("server")])).toEqual(noApi);
  });

  it("each section gets its own service layer", () => {
    const billing = file("billing/BillingService.java", "java", "public class BillingService {\n}");
    const found = services(addServiceLayerIfMissing([asset("cmp_1", "api"), asset("cmp_2", "api", "billing")], [orders, billing], [section("server"), section("billing")]));
    expect(found.map((component) => component.properties.section_id)).toEqual(["billing", "server"]);
  });

  it.each([
    ["a test", file("server/tests/orders/service.py", "python", "class OrderService:")],
    ["a sign-in service", file("server/shop/auth/service.py", "python", "class AuthService:")],
    ["a file without a class", file("server/shop/orders/service.py", "python", "LIMIT = 3")],
    ["an interface", file("server/src/shop/OrderService.java", "java", "public interface OrderService {")],
    ["a controller", file("server/app/controllers/orders_controller.rb", "ruby", "class OrdersController")],
  ])("%s is not a service layer", (_name, source) => {
    expect(services(addServiceLayerIfMissing([asset("cmp_1", "api")], [source], [section("server")]))).toEqual([]);
  });
});

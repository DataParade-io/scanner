import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import type { DetectedComponent } from "../../../src/core/types/component";

/**
 * Components round 5: Rails mailers and Noticed notifiers are services.
 */
async function servicesOf(name: string): Promise<DetectedComponent[]> {
  const config = createDefaultScanConfiguration({ enableAiInference: false });
  const { scanResult } = await scan(path.join(__dirname, "..", "..", "fixtures", "instances", name), config);
  return scanResult.components.filter((c) => c.type === "asset" && c.subType === "service");
}

function lines(component: DetectedComponent): string[] {
  return component.sourceLocations.map((location) => `${path.basename(location.filePath)}:${location.startLine}`).sort();
}

describe("Rails service classes (components round 5)", () => {
  it("makes each mailer and notifier class one service, through the application's own base classes", async () => {
    const services = await servicesOf("rails-services");
    expect(services.map((c) => c.name).sort()).toEqual(["Application Mailer", "Base Notifier", "Followup Notifier", "User Mailer"]);
    const byName = new Map(services.map((c) => [c.name, c]));
    // UserMailer < ApplicationMailer < ActionMailer::Base; FollowupNotifier < BaseNotifier < Noticed::Event (another file).
    expect(lines(byName.get("User Mailer")!)).toEqual(["user_mailer.rb:1"]);
    expect(lines(byName.get("Followup Notifier")!)).toEqual(["followup_notifier.rb:6"]);
  });

  it("leaves plain classes and models alone", async () => {
    const services = await servicesOf("rails-services");
    expect(services.some((c) => c.name.includes("Report") || c.name === "User")).toBe(false);
  });
});

import fs from "fs";
import os from "os";
import path from "path";

import { createDefaultScanConfiguration } from "../../../src/core/pipeline/orchestrator";
import { runDeterministicScan } from "../../../src/core/pipeline/deterministic-scan";

interface Flow {
  at: string;
  from: string;
  to: string;
  type: string;
  categories: string[];
}

/** The flows of a scan that stand for one call, with the kind of component at each end. */
async function callFlows(files: Record<string, string>): Promise<Flow[]> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-class-field-"));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const absolutePath = path.join(root, relativePath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, content, "utf8");
    }
    const configuration = { ...createDefaultScanConfiguration(), enableAiInference: false };
    const { scanResult } = await runDeterministicScan(root, configuration);
    const kinds = new Map(scanResult.components.map((component) => [component.id, component.subType ?? ""]));
    return scanResult.dataFlows
      .filter((flow) => flow.targetScopeReason === "data-access-call")
      .map((flow) => ({
        at: `${flow.sourceLocation?.filePath}:${flow.sourceLocation?.startLine}`,
        from: kinds.get(flow.sourceComponentId) ?? "",
        to: kinds.get(flow.targetComponentId) ?? "",
        type: flow.type,
        categories: flow.dataCategories ?? [],
      }));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const NEST: Record<string, string> = {
  "package.json": JSON.stringify({
    name: "shop",
    dependencies: { "@nestjs/common": "^10.0.0", "@nestjs/core": "^10.0.0", "@prisma/client": "^5.0.0", "graphql-subscriptions": "^2.0.0" },
  }),
  "src/prisma/prisma.service.ts": [
    "import { Injectable } from '@nestjs/common';",
    "import { PrismaClient } from '@prisma/client';",
    "@Injectable()",
    "export class PrismaService extends PrismaClient {}",
  ].join("\n"),
  "src/pubsub/pubsub.service.ts": [
    "import { PubSub } from 'graphql-subscriptions';",
    "export class PubSubService {",
    "  private engine = new PubSub();",
    "}",
  ].join("\n"),
  "src/orders/orders.controller.ts": [
    "import { Controller, Get, Post } from '@nestjs/common';",
    "@Controller({ path: 'orders', version: '1' })",
    "export class OrdersController {",
    "  @Get('list')",
    "  list() {}",
    "  @Post('create')",
    "  create() {}",
    "}",
  ].join("\n"),
  "src/user/user.service.ts": [
    "import { Injectable } from '@nestjs/common';",
    "import { PrismaService } from '../prisma/prisma.service';",
    "import { PubSubService } from '../pubsub/pubsub.service';",
    "@Injectable()",
    "export class UserService {",
    "  constructor(private readonly prisma: PrismaService, private readonly pubsub: PubSubService) {}",
    "  async rename(userUid: string, displayName: string) {",
    "    const user = await this.prisma.user.update({",
    "      where: { uid: userUid },",
    "      data: { displayName },",
    "    });",
    "    await this.pubsub.publish(`user/${user.uid}/updated`, user);",
    "  }",
    "}",
  ].join("\n"),
};

describe("calls on a client that the class gets from outside", () => {
  it("finds a Prisma call on a class field, from the application and not from an API", async () => {
    const flow = (await callFlows(NEST)).find(({ at }) => at === "src/user/user.service.ts:8");
    expect(flow).toMatchObject({ from: "application", to: "database", type: "database_query" });
    expect(flow!.categories).toEqual(expect.arrayContaining(["pd:Name", "pd:UID"]));
  });

  it("finds a published message, and ends it at the message broker", async () => {
    const flow = (await callFlows(NEST)).find(({ at }) => at === "src/user/user.service.ts:12");
    expect(flow).toMatchObject({ from: "application", to: "message_queue", type: "message_queue" });
    expect(flow!.categories).toContain("pd:UID");
  });
});

const LARAVEL: Record<string, string> = {
  "composer.json": '{ "name": "acme/blog", "require": { "laravel/framework": "^11.0" } }',
  "routes/web.php": [
    "<?php",
    "use Illuminate\\Support\\Facades\\Route;",
    "Route::get('articles', [ArticlesController::class, 'index']);",
    "Route::get('articles/{article}', [ArticlesController::class, 'show']);",
    "Route::get('authored', AuthoredArticles::class);",
  ].join("\n"),
  "app/Models/Article.php": [
    "<?php",
    "namespace App\\Models;",
    "use Illuminate\\Database\\Eloquent\\Builder;",
    "use Illuminate\\Database\\Eloquent\\Model;",
    "final class Article extends Model",
    "{",
    "    public function scopePublished(Builder $query): Builder",
    "    {",
    "        return $query->whereNotNull('published_at');",
    "    }",
    "",
    "    public static function feedQuery(): Builder",
    "    {",
    "        return static::with(['tags'])->latest();",
    "    }",
    "",
    "    public static function feed()",
    "    {",
    "        return static::feedQuery()->paginate(20);",
    "    }",
    "",
    "    public static function label(string $title): string",
    "    {",
    "        return strtoupper($title);",
    "    }",
    "}",
  ].join("\n"),
  "app/Http/Controllers/ArticlesController.php": [
    "<?php",
    "namespace App\\Http\\Controllers;",
    "use App\\Models\\Article;",
    "class ArticlesController",
    "{",
    "    public function index()",
    "    {",
    "        $published = Article::published()",
    "            ->take(5)->get();",
    "        $feed = Article::feed();",
    "        $label = Article::label('news');",
    "        return view('articles', compact('published', 'feed', 'label'));",
    "    }",
    "}",
  ].join("\n"),
  "app/Jobs/SyncImage.php": [
    "<?php",
    "namespace App\\Jobs;",
    "final class SyncImage",
    "{",
    "    public function handle(): void",
    "    {",
    "        $this->article->save();",
    "    }",
    "}",
  ].join("\n"),
};

describe("queries of a Laravel model", () => {
  it("finds a call of a local scope and of a static finder, and no call of another static method", async () => {
    const lines = (await callFlows(LARAVEL)).filter(({ at }) => at.includes("ArticlesController")).map(({ at }) => at.split(":")[1]);
    expect(lines).toEqual(expect.arrayContaining(["8", "10"]));
    expect(lines).not.toContain("11");
  });

  it("starts a query of a job at the application, although one route has no controller", async () => {
    const flow = (await callFlows(LARAVEL)).find(({ at }) => at.startsWith("app/Jobs/SyncImage.php"));
    expect(flow).toMatchObject({ from: "application", to: "database" });
  });
});

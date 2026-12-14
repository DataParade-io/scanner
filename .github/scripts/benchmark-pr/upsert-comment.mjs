// Creates or updates the one benchmark comment on a pull request.
//
//   GITHUB_TOKEN=... node upsert-comment.mjs --repo owner/name --pr 123 --body comment.md
import fs from "node:fs";

import { COMMENT_MARKER } from "./lib.mjs";

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const repo = arg("repo");
const pr = arg("pr");
const body = fs.readFileSync(arg("body"), "utf8");
const token = process.env.GITHUB_TOKEN;
const api = process.env.GITHUB_API_URL ?? "https://api.github.com";
if (!repo || !pr || !token) {
  console.error("Need --repo, --pr and GITHUB_TOKEN");
  process.exit(2);
}

async function github(method, url, payload) {
  const response = await fetch(url.startsWith("http") ? url : `${api}${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${await response.text()}`);
  return { data: await response.json(), next: /<([^>]+)>;\s*rel="next"/.exec(response.headers.get("link") ?? "")?.[1] };
}

let existing = null;
let url = `/repos/${repo}/issues/${pr}/comments?per_page=100`;
while (url && !existing) {
  const page = await github("GET", url);
  existing = page.data.find((c) => c.user?.type === "Bot" && c.body?.startsWith(COMMENT_MARKER)) ?? null;
  url = page.next;
}

if (existing) {
  const { data } = await github("PATCH", `/repos/${repo}/issues/comments/${existing.id}`, { body });
  console.log(`Updated ${data.html_url}`);
} else {
  const { data } = await github("POST", `/repos/${repo}/issues/${pr}/comments`, { body });
  console.log(`Created ${data.html_url}`);
}

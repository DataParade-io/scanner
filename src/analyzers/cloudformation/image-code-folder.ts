import fs from "fs";
import path from "path";

import { resolvePathUnderScanRoot } from "../../core/pipeline/resolve-path-under-scan-root";
import type { RawFinding } from "../../core/types/detection";
import type { FileInfo } from "../../core/types/file";
import { normalizeProjectPath } from "../../data-flow/import-graph";
import { signalsOf } from "../../data-flow/rule-signals";

/**
 * The code folder of a SAM function that ships as an image (DATAP-1086).
 *
 * Such a function has no CodeUri. Its Metadata names a Dockerfile, the Dockerfile's command names
 * the handler module, and a COPY instruction names the folder that module comes from.
 */

const MAX_DOCKERFILE_BYTES = 256 * 1024;

/** Where a SAM image function is built from. Paths are relative to the scan root. */
export interface ImageBuild {
  dockerfilePath: string;
  contextFolder: string;
  /** The handler when the template overrides the command of the image. */
  handler?: string;
}

export function imageBuildOfServerlessFunction(
  templateFilePath: string,
  functionProperties: Record<string, unknown>,
  metadata: Record<string, unknown> | undefined,
): ImageBuild | undefined {
  if (functionProperties.PackageType !== "Image" || typeof metadata?.DockerContext !== "string") return undefined;
  const dockerfile = typeof metadata.Dockerfile === "string" ? metadata.Dockerfile : "Dockerfile";
  const templateFolder = path.posix.dirname(normalizeProjectPath(templateFilePath));
  const contextFolder = path.posix.normalize(path.posix.join(templateFolder, metadata.DockerContext));
  const command = (functionProperties.ImageConfig as { Command?: unknown } | undefined)?.Command;
  const handler = Array.isArray(command) && typeof command[0] === "string" ? command[0] : undefined;
  return { dockerfilePath: path.posix.join(contextFolder, dockerfile), contextFolder, ...(handler ? { handler } : {}) };
}

function withoutExtension(filePath: string): string {
  return filePath.slice(0, filePath.length - path.posix.extname(filePath).length);
}

/** The folder that the handler module is copied from, or undefined when the Dockerfile does not settle it. */
export function codeFolderCopiedIntoImage(dockerfile: string, build: ImageBuild, repositoryPaths: Iterable<string>): string | undefined {
  const signals = signalsOf("cloudformation-signals");
  const handler = build.handler ?? signals.values(dockerfile, "image_command").at(-1);
  if (!handler) return undefined;
  const handlerModule = withoutExtension(handler);
  if (!handlerModule) return undefined;

  const modulePaths = new Set([...repositoryPaths].map((filePath) => withoutExtension(normalizeProjectPath(filePath))));
  const folders = new Set<string>();
  for (const copyArguments of signals.values(dockerfile, "image_copy_sources")) {
    const sources = copyArguments.replaceAll("\t", " ").split(" ").filter(Boolean).slice(0, -1);
    for (const source of sources) {
      const sourcePath = path.posix.join(build.contextFolder, source);
      const copiesTheModuleItself = path.posix.basename(withoutExtension(sourcePath)) === path.posix.basename(handlerModule);
      const modulePath = copiesTheModuleItself && modulePaths.has(withoutExtension(sourcePath)) ? withoutExtension(sourcePath) : path.posix.join(sourcePath, handlerModule);
      if (modulePaths.has(modulePath)) folders.add(path.posix.dirname(modulePath));
    }
  }
  const [folder, ...others] = folders;
  return others.length === 0 && folder !== undefined && folder !== "." ? folder : undefined;
}

/** Gives each image function its code folder. Reads only the Dockerfiles that the templates name, inside the scan root. */
export function addCodeFoldersOfImageFunctions(findings: readonly RawFinding[], files: readonly FileInfo[], scanRootDir: string): void {
  for (const finding of findings) {
    const build = finding.properties?.image_build as ImageBuild | undefined;
    if (!build || finding.properties.code_folder !== undefined) continue;
    const dockerfile = resolvePathUnderScanRoot(scanRootDir, build.dockerfilePath);
    if (!dockerfile.ok) continue;
    let content: string;
    try {
      const status = fs.lstatSync(dockerfile.resolved);
      if (!status.isFile() || status.size > MAX_DOCKERFILE_BYTES) continue;
      content = fs.readFileSync(dockerfile.resolved, "utf8");
    } catch {
      continue; // The template names a Dockerfile that this repository does not hold.
    }
    const codeFolder = codeFolderCopiedIntoImage(content, build, files.map((file) => file.path));
    // The folder that holds the template is the application itself, and its section already stands for it.
    if (codeFolder === undefined || normalizeProjectPath(finding.location.filePath).startsWith(`${codeFolder}/`)) continue;
    finding.properties.code_folder = codeFolder;
  }
}

import { codeFolderCopiedIntoImage, imageBuildOfServerlessFunction } from "../../../../src/analyzers/cloudformation/image-code-folder";

const build = { dockerfilePath: "backend/Dockerfile.archiver", contextFolder: "." };
const repositoryPaths = ["backend/lambdas/archiver/index.js", "backend/lambdas/archiver/package.json", "backend/src/index.ts", "worker/src/index.py"];

describe("The code folder of a Lambda function that ships as an image (DATAP-1086)", () => {
  it("reads the Dockerfile path and the build context from the metadata of the function", () => {
    const metadata = { Dockerfile: "backend/Dockerfile.archiver", DockerContext: ".." };
    expect(imageBuildOfServerlessFunction("backend/template.yaml", { PackageType: "Image" }, metadata)).toEqual(build);
    expect(imageBuildOfServerlessFunction("backend/template.yaml", { CodeUri: "src" }, metadata)).toBeUndefined();
    expect(imageBuildOfServerlessFunction("backend/template.yaml", { PackageType: "Image" }, undefined)).toBeUndefined();
  });

  it("takes the folder that the handler module is copied from", () => {
    const dockerfile = 'COPY backend/lambdas/archiver/package.json ./\nCOPY backend/lambdas/archiver/index.js ./\nCMD ["index.handler"]\n';
    expect(codeFolderCopiedIntoImage(dockerfile, build, repositoryPaths)).toBe("backend/lambdas/archiver");
  });

  it("follows a copied folder and a handler that the template sets", () => {
    expect(codeFolderCopiedIntoImage("COPY --chown=app worker/src ./\n", { ...build, handler: "index.run" }, repositoryPaths)).toBe("worker/src");
  });

  it.each([
    ["the command is not a handler", 'COPY backend/lambdas/archiver/index.js ./\nCMD ["node", "index.js"]\n'],
    ["the module comes from another build stage", 'COPY --from=build /out/index.js ./\nCMD ["index.handler"]\n'],
    ["two folders hold the module", 'COPY backend/lambdas/archiver/index.js ./\nCOPY backend/src/index.ts ./\nCMD ["index.handler"]\n'],
    ["the repository does not hold the module", 'COPY dist/index.js ./\nCMD ["index.handler"]\n'],
  ])("gives no folder when %s", (_case, dockerfile) => {
    expect(codeFolderCopiedIntoImage(dockerfile, build, repositoryPaths)).toBeUndefined();
  });
});

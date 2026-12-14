import type { ImportLike } from "../engine";
import { detectorSignals } from "./detector-signals";
import { pythonModuleIndexGeneration, pythonModuleSource, resolvePythonModulePath } from "./source-module-index";
import { receiverBefore } from "./route-groups";

/**
 * Django REST framework view classes (components round 3). A Django route that calls
 * `views.LocaleListView.as_view()` is served by that class; when the class extends a DRF view base
 * (APIView, generics.ListAPIView, a viewset) it is a REST endpoint of a resource, and the list and
 * detail views of one resource are one API, as one viewset would be. Which bases count is the
 * `py_drf_api_view_base` signal of patterns/detector-signals.rules.yaml.
 */
export interface DrfViewClass {
  name: string;
  filePath: string;
  line: number;
  code: string;
}

interface DeclaredClass {
  line: number;
  code: string;
  bases: string[];
}

let cachedGeneration = -1;
const cache = new Map<string, Map<string, DeclaredClass>>();

function baseName(raw: string): string | undefined {
  const text = raw.trim();
  if (!text || text.includes("=")) return undefined;
  const bracket = text.indexOf("[");
  const plain = bracket >= 0 ? text.slice(0, bracket) : text;
  const dot = plain.lastIndexOf(".");
  return (dot >= 0 ? plain.slice(dot + 1) : plain).trim() || undefined;
}

function declaredClasses(filePath: string, source: string): Map<string, DeclaredClass> {
  const generation = pythonModuleIndexGeneration();
  if (generation !== cachedGeneration) {
    cache.clear();
    cachedGeneration = generation;
  }
  const cached = cache.get(filePath);
  if (cached) return cached;
  const classes = new Map<string, DeclaredClass>();
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i]!.trim();
    if (!text.startsWith("class ")) continue;
    const name = detectorSignals().value(text, "py_class_declaration_name");
    const bases = detectorSignals().value(text, "py_class_declaration_bases");
    if (!name || bases === undefined) continue;
    classes.set(name, {
      line: i + 1,
      code: text,
      bases: bases.split(",").map(baseName).filter((base): base is string => base !== undefined),
    });
  }
  cache.set(filePath, classes);
  return classes;
}

/** True when the class extends a DRF view base, directly or through other classes of the same module. */
function isDrfView(name: string, classes: Map<string, DeclaredClass>, seen = new Set<string>()): boolean {
  if (seen.has(name)) return false;
  seen.add(name);
  const declared = classes.get(name);
  if (!declared) return false;
  return declared.bases.some((base) => detectorSignals().has(base, "py_drf_api_view_base") || isDrfView(base, classes, seen));
}

/** Module specs that may hold `reference`, from the imports of the route file. */
function candidateModules(imports: readonly ImportLike[], qualifier: string | undefined, name: string): string[] {
  const specs: string[] = [];
  for (const imp of imports) {
    const modules = Array.isArray(imp.module) ? imp.module : [imp.module];
    const names = Array.isArray(imp.names) ? imp.names : [imp.names];
    for (const module of modules) {
      const onlyDots = module.length > 0 && [...module].every((ch) => ch === ".");
      if (qualifier !== undefined) {
        if (names.includes(qualifier)) specs.push(onlyDots ? `${module}${qualifier}` : `${module}.${qualifier}`);
        const last = module.slice(module.lastIndexOf(".") + 1);
        if (last === qualifier) specs.push(module);
      } else if (names.includes(name)) {
        specs.push(module);
      }
    }
  }
  return specs;
}

/**
 * The DRF view class that the `as_view()` call on a route line names, resolved through the imports
 * of the route file to the module that declares it. Undefined when the class is not found in the
 * scan or does not extend a DRF view base.
 */
export function drfViewClassOfRoute(routeFile: string, imports: readonly ImportLike[], text: string): DrfViewClass | undefined {
  const name = detectorSignals().value(text, "py_django_as_view_class");
  if (!name) return undefined;
  const index = text.indexOf(`${name}.as_view`);
  const qualifier = index > 0 && text[index - 1] === "." ? receiverBefore(text, index - 1) : undefined;
  for (const spec of candidateModules(imports, qualifier, name)) {
    const filePath = resolvePythonModulePath(routeFile, spec);
    const source = filePath ? pythonModuleSource(filePath) : undefined;
    if (!filePath || source === undefined) continue;
    const classes = declaredClasses(filePath, source);
    const declared = classes.get(name);
    if (!declared) continue;
    if (!isDrfView(name, classes)) return undefined;
    return { name, filePath, line: declared.line, code: declared.code };
  }
  return undefined;
}

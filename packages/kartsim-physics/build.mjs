import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import ts from "typescript";

const here = dirname(fileURLToPath(import.meta.url));
const { repository, gitHead } = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
const checkout = join(here, ".cache", gitHead);
const source = join(checkout, "client/src");
const dist = join(here, "dist");

function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    env: { ...process.env, GIT_LFS_SKIP_SMUDGE: "1" },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
}

// The upstream repository contains large game resources and has no root npm package.
// Publish the sparse checkout only after Git has materialized the pinned source.
if (!existsSync(checkout)) {
  mkdirSync(dirname(checkout), { recursive: true });
  const staging = mkdtempSync(join(dirname(checkout), "fetch-"));
  try {
    git(staging, "init", "--quiet");
    git(staging, "remote", "add", "origin", repository);
    git(staging, "fetch", "--depth=1", "--filter=blob:none", "--no-tags", "origin", gitHead);
    git(staging, "sparse-checkout", "set", "--no-cone", "/client/src/");
    git(staging, "checkout", "--quiet", "--detach", gitHead);
    if (!existsSync(checkout)) renameSync(staging, checkout);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
if (!existsSync(join(checkout, ".git")) || git(checkout, "rev-parse", "HEAD") !== gitHead ||
    git(checkout, "status", "--porcelain", "--untracked-files=all", "--", "client/src", ":(exclude)client/src/physics-entry.ts")) {
  throw new Error(`Unexpected KartSim source in ${checkout}. Remove that cache and run npm run prepare again.`);
}

// The generated vehicle, resource and library modules also initialize the entire
// client (UI, graphics, CSV catalogs). Keep the original declarations AL imports
// and their helpers. esbuild's TS loader drops the remaining unused imports.
const bindings = {
  "vehicle.js": ["$40", "Eg", "Vo", "W40", "cv", "$h", "Xt0", "Wh"],
  "formats.js": ["Ri", "VG", "j0"],
  "library.js": ["Q00", "Pn", "vI"],
};

function selectBindings(path, names) {
  const file = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
  const imports = [];
  const declarations = [];
  const used = new Set(names);
  for (const node of file.statements) {
    if (ts.isImportDeclaration(node)) {
      imports.push(node);
    }
    if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text)) {
      declarations.push(node);
    }
    if (ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) {
        if (names.includes(declaration.name.getText(file))) {
          declarations.push(declaration);
        }
      }
    }
  }
  const collect = (node) => {
    if (ts.isIdentifier(node)) used.add(node.text);
    ts.forEachChild(node, collect);
  };
  for (const declaration of declarations) collect(declaration);
  const statements = [];
  for (const statement of imports) {
    const clause = statement.importClause;
    if (!clause) continue;
    const keepDefault = clause.name && used.has(clause.name.text) ? clause.name.getText(file) : "";
    let keepBindings = "";
    if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
      if (used.has(clause.namedBindings.name.text)) keepBindings = clause.namedBindings.getText(file);
    } else if (clause.namedBindings) {
      const specifiers = clause.namedBindings.elements.filter((element) => used.has(element.name.text));
      if (specifiers.length) keepBindings = "{ " + specifiers.map((element) => element.getText(file)).join(", ") + " }";
    }
    if (!keepDefault && !keepBindings) continue;
    const parts = [keepDefault, keepBindings].filter(Boolean).join(", ");
    statements.push(`import ${parts} from ${statement.moduleSpecifier.getText(file)};`);
  }
  for (const declaration of declarations) {
    statements.push(ts.isFunctionDeclaration(declaration) ? declaration.getText(file) : "const " + declaration.getText(file) + ";");
  }
  statements.push("export { " + names.join(", ") + " };");
  return statements.join("\n");
}

const entry = join(source, "physics-entry.ts");
writeFileSync(entry, readFileSync(join(here, "index.ts")));
await build({
  entryPoints: [entry],
  bundle: true,
  format: "esm",
  target: "es2022",
  outfile: join(dist, "index.js"),
  plugins: [{
    name: "kartsim-physics",
    setup(builder) {
      builder.onLoad({ filter: /[/\\]physics[/\\]data[/\\]vehicle-physics-.+\.(csv|json)$/ }, ({ path }) => ({
        contents: readFileSync(path, "utf8"),
        loader: "text",
      }));
      builder.onLoad({ filter: /[/\\]generated[/\\].+\.js$/ }, ({ path }) => {
        const names = bindings[basename(path)];
        const contents = names ? selectBindings(path, names) : readFileSync(path, "utf8");
        return { contents, loader: "ts" };
      });
    },
  }],
});

const program = ts.createProgram([entry], {
  rootDir: source,
  outDir: dist,
  declaration: true,
  emitDeclarationOnly: true,
  noCheck: true,
  resolveJsonModule: false,
  strict: true,
  target: ts.ScriptTarget.ES2022,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  module: ts.ModuleKind.ESNext,
  types: [],
});
const emitted = program.emit();
if (emitted.emitSkipped || emitted.diagnostics.length) {
  throw new Error("KartSim declaration generation failed. " + ts.formatDiagnostics(emitted.diagnostics, ts.createCompilerHost({})));
}

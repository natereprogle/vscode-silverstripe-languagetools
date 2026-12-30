
// Builds the two bundles that ship in the extension: `dist/client/extension.js` and
// `dist/server/server.js`. `--production` minifies them, and `--watch` rebuilds on every
// change.
const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

/**
 * Creates both bundles, then either builds them once or keeps rebuilding them.
 *
 * @returns {Promise<void>} When the build is done, or once watching has started.
 * @throws {Error} When esbuild can't be loaded or a build fails.
 */
async function main() {
  // Imported here rather than at the top, because esbuild is only needed inside `main`.
  const esbuild = await import("esbuild");

  // Two bundles: extension client and language server.
  //
  // ── Client ──────────────────────────────────────────────────────────────
  // Externalises `vscode` only (provided at runtime by the editor host).
  const clientCtx = await esbuild.context({
    entryPoints: ["src/client/extension.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    outfile: "dist/client/extension.js",
    external: ["vscode"],
    logLevel: "warning",
    plugins: [esbuildProblemMatcherPlugin("client")],
  });

  // ── Server ──────────────────────────────────────────────────────────────
  // Bundles every runtime dependency into a single `dist/server/server.js`.
  //
  // Why `mainFields: ["module", "main"]`:
  //   `vscode-html-languageservice` and `vscode-css-languageservice` ship
  //   both UMD (in `lib/umd/`) and ESM (`lib/esm/`) builds.  Their default
  //   `main` is the UMD entry, which uses an AMD-style `define(["require",
  //   "exports", "./relative/path"], …)` wrapper that esbuild can't follow
  //   — relative paths inside the wrapper end up unresolved at runtime.
  //   Preferring the `module` field tells esbuild to use the ESM build,
  //   whose imports are static and resolve cleanly.
  //
  // With everything bundled, the `.vsix` no longer needs to ship the
  // production `node_modules`, saving ~10 MB on the marketplace download.
  const serverCtx = await esbuild.context({
    entryPoints: ["src/server/server.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    mainFields: ["module", "main"],
    outfile: "dist/server/server.js",
    external: [],
    logLevel: "warning",
    plugins: [esbuildProblemMatcherPlugin("server")],
  });

  // Watching keeps the process alive. A single build has to release esbuild to exit.
  if (watch) {
    await Promise.all([clientCtx.watch(), serverCtx.watch()]);
  } else {
    await Promise.all([clientCtx.rebuild(), serverCtx.rebuild()]);
    await Promise.all([clientCtx.dispose(), serverCtx.dispose()]);
  }
}

/**
 * Prints when each build starts and ends, and any errors, in the format that the
 * problem matcher of a VS Code watch task reads.
 *
 * @param {string} label - Which bundle it is for, `client` or `server`.
 * @returns {import('esbuild').Plugin} The plugin.
 */
function esbuildProblemMatcherPlugin(label) {
  return {
    name: `esbuild-problem-matcher-${label}`,
    /**
     * Called by esbuild to add the plugin to a build.
     *
     * @param {import('esbuild').PluginBuild} build - What the plugin can hook into.
     * @returns {void} Nothing.
     */
    setup(build) {
      build.onStart(() => {
        console.log(`[watch:${label}] build started`);
      });
      build.onEnd((result) => {
        result.errors.forEach(({ text, location }) => {
          console.error(`✘ [ERROR:${label}] ${text}`);
          // Some errors are not about a place in a file.
          if (location === null || location === undefined) {
            return;
          }
          console.error(
            `    ${location.file}:${location.line}:${location.column}:`,
          );
        });
        console.log(`[watch:${label}] build finished`);
      });
    },
  };
}

// A failed build must also fail the npm script that started it.
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

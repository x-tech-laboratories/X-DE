# X-DE's JavaScript: the system process and the shell's built pages. It is the same on every machine, so it is built
# once by the building machine's Node, and run by any machine's Node (see wrapped.nix).
{ lib, buildNpmPackage, importNpmLock, nodejs_24 }:

buildNpmPackage {
  pname = "x-de";
  version = "0.1.0";
  nodejs = nodejs_24;
  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../package.json
      ../package-lock.json
      ../tsconfig.base.json
      ../tsconfig.node.json
      ../tsconfig.shell.json
      ../vite.shell.config.ts
      ../src
      ../shell
      ../protocols
    ];
  };
  # Read from package-lock.json, so there is no deps hash to keep in step with it.
  npmDeps = importNpmLock { npmRoot = ../.; };
  npmConfigHook = importNpmLock.npmConfigHook;
  # usocket (dbus-next's native socket) is the one package with an install script, and that script runs the node-gyp 7
  # usocket depends on, which fails under Node 24. So it is built here instead, once that node-gyp is unlinked, with
  # npm's own (rebuilding only usocket, since a full rebuild would link it again).
  npmRebuildFlags = [ "--ignore-scripts" ];
  preBuild = ''
    rm node_modules/.bin/node-gyp
    npm rebuild usocket
  '';
  # The system process (without the tests `npm run build` also checks), then the shell's pages.
  buildPhase = ''
    runHook preBuild
    npx tsc -b tsconfig.node.json
    chmod +x dist/cli.js
    npm run build:shell
    runHook postBuild
  '';
  meta = {
    description = "A desktop where every app and the shell are web code in one shared runtime";
    license = lib.licenses.gpl3Plus;
    mainProgram = "x-de";
  };
}

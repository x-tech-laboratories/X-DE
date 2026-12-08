# X-DE's JavaScript: the system process and the shell's built pages. It is the same on every machine, so it is built
# once by the building machine's Node, and run by any machine's Node (see wrapped.nix).
{ lib, buildNpmPackage, nodejs_24 }:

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
  npmDepsHash = "sha256-i7FTUbEQYQ16ON8O+WLoYd5PH9sk2xdpyXACjbeRQ2s=";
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

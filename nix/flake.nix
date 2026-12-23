{
  description = "CODEX — a personal knowledge base and assistant: contexts that gather items from the apps that keep them";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
    x-app.url = "github:x-tech-laboratories/X-App";
  };

  outputs = { self, nixpkgs, flake-utils, x-app }:
    let
      app = import ./app.nix // { revision = self.rev or self.dirtyRev or null; };
    in
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = import nixpkgs { inherit system; };
      in
      {
        packages.default = x-app.lib.package pkgs app;
        packages.desktop = x-app.lib.desktop_package pkgs app;
        devShells.default = x-app.lib.shell pkgs app;
      }
    ) // {
      # X-App's services.codex, with CODEX's own desktop app and the settings this computer's configuration declares.
      nixosModules.default = {
        imports = [
          (x-app.lib.module self app)
          (import ./module.nix self)
        ];
      };
    };
}

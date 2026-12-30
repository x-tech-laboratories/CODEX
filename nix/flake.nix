# ── X-App's part, written by npx x-app files ──
{
  description = "CODEX";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    x-app.url = "github:x-tech-laboratories/X-App";
    # Not following nixpkgs: WPE-Node's binary cache has WPE WebKit built against its own, which takes hours to build.
    wpe-node.url = "github:WPE-Node/wpe-node";
    # ── The app's own inputs go below ──
    # ── X-App's part, written by npx x-app files ──
  };

  outputs =
    inputs:
    inputs.nixpkgs.lib.recursiveUpdate (inputs.x-app.lib.app_flake inputs ../.) {
      # ── The app's own outputs, laid over X-App's, go below ──
      # X-App's services.codex and programs.codex, with the settings this computer's configuration declares.
      nixosModules.default.imports = [
        (inputs.x-app.lib.app_flake inputs ../.).nixosModules.default
        (import ./module.nix inputs.self)
      ];
      # ── X-App's part, written by npx x-app files ──
    };
}
# ── End of X-App's part ──

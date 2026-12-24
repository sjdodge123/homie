{
  description = "Homie panel firmware for the Spotify Car Thing";

  # Based on https://github.com/JoeyEamigh/nixos-superbird-template.
  # The firmware is built with nixos-superbird by Joey Eamigh and Thing Labs.

  nixConfig = {
    extra-substituters = [
      "https://cache.nixos.org"
      "https://nix-community.cachix.org"
      "https://superbird.attic.claiborne.soy/superbird"
    ];
    extra-trusted-public-keys = [
      "cache.nixos.org-1:6NCHdD59X431o0gWypbMrAURkbJ16ZPMQFGspcDShjY="
      "nix-community.cachix.org-1:mB9FSh9qf2dCimDSUo8Zy7bkq5CX+/rkCWyvRCYg3Fs="
      "superbird:r9Hm/REl7BEr6+9UQoS+nxzqxY2sKUhsDCNy5PGQbDU="
    ];
    auto-optimise-store = true;
  };

  inputs = {
    nixos-superbird.url = "github:joeyeamigh/nixos-superbird/main";
    nixpkgs.follows = "nixos-superbird/nixpkgs";
    deploy-rs.url = "github:serokell/deploy-rs";
  };

  outputs =
    {
      self,
      nixpkgs,
      nixos-superbird,
      deploy-rs,
    }:
    let
      inherit (nixpkgs.lib) nixosSystem optional;

      # Settings for one particular home (addresses of things on its network)
      # live in local.nix, which is ignored by git. See local.example.nix.
      localModules = optional (builtins.pathExists ./local.nix) ./local.nix;
    in
    {
      nixosConfigurations = {
        superbird = nixosSystem {
          system = "aarch64-linux";
          specialArgs = {
            inherit self nixos-superbird;
          };
          modules = [
            nixos-superbird.nixosModules.superbird
            ./panel.nix
          ] ++ localModules;
        };
      };

      # Pushes config changes to a flashed panel over USB without reflashing.
      deploy.nodes = {
        superbird = {
          hostname = "172.16.42.2";
          fastConnection = false;
          remoteBuild = false;
          profiles.system = {
            sshUser = "root";
            path = deploy-rs.lib.aarch64-linux.activate.nixos self.nixosConfigurations.superbird;
            user = "root";
          };
        };
      };
    };
}

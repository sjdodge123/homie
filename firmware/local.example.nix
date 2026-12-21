# Settings for one particular home. Copy this file to local.nix (which git
# ignores) and edit it. The firmware builds fine without a local.nix.
{ ... }:
{
  # Web addresses on your home network that the panel can read the time from.
  # Anything that answers plain HTTP works: the hub, a router page, a NAS.
  homie.timeUrls = [
    "http://192.168.1.10:8123/"
  ];
}

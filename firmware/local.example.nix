# Settings for one particular home. Copy this file to local.nix (which git
# ignores) and edit it. The firmware builds fine without a local.nix.
{ ... }:
{
  # Where the Homie hub lives on your home network. Leave this out and the
  # panel runs from its built-in pages with pretend music.
  homie.hubUrl = "http://192.168.1.10:8380";

  # What this panel calls itself to a hub that keeps no names for panels.
  # A hub that does gives every panel a name of its own, which you change
  # from the hub's pages, so one build serves every panel in the house.
  homie.panelLabel = "Kitchen panel";

  # Web addresses on your home network that the panel can read the time from.
  # Anything that answers plain HTTP works: the hub, a router page, a NAS.
  homie.timeUrls = [
    "http://192.168.1.10:8380/homie/health"
  ];
}

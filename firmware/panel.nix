# What makes a Car Thing a Homie panel, on top of nixos-superbird.
{
  config,
  pkgs,
  lib,
  nixos-superbird,
  ...
}:
let
  cfg = config.homie;

  # nixos-superbird's settings for the screen manager, with its idle timer
  # switched off. Left alone, the screen manager turns the display off after
  # five minutes without input, underneath whatever the browser is showing
  # (Homie's screensaver, or "do not unplug" in the middle of an update),
  # and throws away the first second or two of knob clicks while it wakes.
  # A panel's screen is Homie's to manage. The build stops if the line this
  # changes is no longer there, rather than quietly leaving the timer on.
  westonIni = pkgs.runCommand "homie-weston.ini" { } ''
    sed 's/^#idle-time=0$/idle-time=0/' ${nixos-superbird}/modules/gui/resources/weston.ini > $out
    grep -qx 'idle-time=0' $out
  '';

  # The public half of the key that signs firmware updates. It is made by
  # scripts/publish-firmware.sh, which keeps the private half beside it.
  hasUpdateKey = builtins.pathExists ./keys/update-key.pub;

  # scripts/build-firmware.sh copies the repo's ui/ folder to ./panel-ui before
  # building. Without it, the panel shows the hardware test page.
  hasPanelUi = builtins.pathExists ./panel-ui;

  # Everything the panel's own web server hands out. Built as its own store
  # path: pointing the web server at a folder inside the flake source makes it
  # bind-mount a path that is not on the device, and it fails to start.
  # What the waiting page needs to know. Written at build time so the pages
  # themselves stay the same for every home.
  panelConfig = pkgs.writeText "homie-config.js" ''
    window.HOMIE_PANEL = ${builtins.toJSON { hub = cfg.hubUrl; label = cfg.panelLabel; }};
  '';

  panelSite = pkgs.runCommand "homie-panel-site" { } ''
    mkdir -p $out/test
    cp -r --no-preserve=mode ${./test-page}/. $out/test/
    ${
      if hasPanelUi then
        "cp -r --no-preserve=mode ${./panel-ui}/. $out/"
      else
        "cp --no-preserve=mode ${./test-page}/index.html $out/index.html"
    }
    cp --no-preserve=mode ${./panel/connect.html} $out/connect.html
    cp --no-preserve=mode ${panelConfig} $out/homie-config.js
    # Where a firmware update stands, kept up to date by homie-update.
    ln -s /run/homie/update.json $out/update.json
    # What the Bluetooth link is doing, kept up to date by homie-bt-link. The
    # waiting page reads it to know when to show the pairing screen.
    ln -s /run/homie/bt.json $out/bt.json
    # Which panel this is, written once at start-up by homie-identity. The
    # waiting page hands it to the hub's page, so the hub can name the panel.
    ln -s /run/homie/panel.json $out/panel.json
  '';

  # With a hub to find, start on the waiting page, which hands over to the
  # hub's own pages once it answers. Without one, run from the copy on board.
  startPage =
    if cfg.hubUrl != null then
      "connect.html"
    else if hasPanelUi then
      "panel.html"
    else
      "test/index.html";

  # Browsers only allow the microphone on pages they consider secure, and a
  # hub on a home network is plain http. Name the hub as trusted so voice
  # search can work on pages it serves.
  hubIsTrusted =
    if cfg.hubUrl != null then
      "--unsafely-treat-insecure-origin-as-secure=${cfg.hubUrl}"
    else
      "--disable-sync";

  # nixos-superbird's own kiosk gives the page a fake microphone. Homie needs
  # the real ones for voice search, so the browser is started here instead.
  kiosk = pkgs.writeShellScript "homie-kiosk" ''
    # The web server is socket-activated; wait until it answers.
    for _ in $(seq 1 120); do
      ${pkgs.curl}/bin/curl -sf -o /dev/null http://127.0.0.1/${startPage} && break
      sleep 0.5
    done

    # Everything the panel serves from itself is dated 1970, as all files in
    # the Nix store are, and a browser keeps a page with a date that old for
    # years without asking again. So each build of the panel's pages gets a
    # browser cache of its own, and the caches of earlier builds are removed.
    # Without this a panel goes on showing the pages it was first flashed with.
    site=${panelSite}
    tag="''${site##*/}"
    tag="''${tag%%-*}"
    home="''${HOME:-/home/superbird}"
    cache="$home/.cache/homie-pages-$tag"
    for old in "$home"/.cache/homie-pages-* "$home/.cache/chromium"; do
      [ "$old" = "$cache" ] || rm -rf "$old"
    done

    exec ${pkgs.chromium}/bin/chromium \
      --disk-cache-dir="$cache" \
      --no-gpu \
      --disable-gpu \
      --disable-gpu-compositing \
      --ozone-platform-hint=auto \
      --ozone-platform=wayland \
      --enable-wayland-ime \
      --no-sandbox \
      --autoplay-policy=no-user-gesture-required \
      --use-fake-ui-for-media-stream \
      --alsa-input-device=default \
      ${hubIsTrusted} \
      --disable-sync \
      --remote-debugging-port=9222 \
      --force-device-scale-factor=1.0 \
      --pull-to-refresh=0 \
      --disable-smooth-scrolling \
      --disable-login-animations \
      --disable-modal-animations \
      --noerrdialogs \
      --no-first-run \
      --disable-infobars \
      --fast \
      --fast-start \
      --disable-pinch \
      --disable-translate \
      --overscroll-history-navigation=0 \
      --hide-scrollbars \
      --disable-features=OverlayScrollbar,TranslateUI,TouchpadOverscrollHistoryNavigation,OverscrollHistoryNavigation \
      --password-store=basic \
      --touch-events=enabled \
      --kiosk \
      --app=http://127.0.0.1/${startPage}
  '';

  btLink = pkgs.writeShellScript "homie-bt-link" (builtins.readFile ./panel/bt-link.sh);

  pairButton = pkgs.writeShellScript "homie-pair-button" (builtins.readFile ./panel/pair-button.sh);

  updater = pkgs.writeShellScript "homie-update" (builtins.readFile ./panel/update.sh);

  identity = pkgs.writeShellScript "homie-identity" (builtins.readFile ./panel/identity.sh);

  # The same as a command, to see over SSH which panel this is to the hub:
  # homie-identity print
  identityCommand = pkgs.writeShellScriptBin "homie-identity" ''
    exec ${identity} "$@"
  '';

  # Starts the screen again. The browser comes back on the panel's own
  # waiting page, which is where pairing and updates are shown.
  showWaitingPage = "systemctl restart weston-tty1.service";

  # The updater as a command, for the cable push to put its state on screen:
  # homie-update say installing v1.2.3
  updaterCommand = pkgs.writeShellScriptBin "homie-update" ''
    export HOMIE_SHOW_WAITING_PAGE="${showWaitingPage}"
    export HOMIE_VERSION="${config.superbird.version}"
    exec ${updater} "$@"
  '';

  # The Car Thing has no clock battery, so it wakes up in the past. Any web
  # server on the home network tells the time in its Date header.
  clockSync = pkgs.writeShellScript "homie-clock" ''
    while true; do
      for url in ${lib.escapeShellArgs cfg.timeUrls}; do
        stamp="$(curl -sI -m 5 "$url" | grep -i '^date:' | sed 's/^[Dd]ate: *//' | tr -d '\r')"
        if [ -n "$stamp" ] && date -u -s "$stamp" >/dev/null 2>&1; then
          echo "homie-clock: set from $url"
          sleep 21600
          continue 2
        fi
      done
      sleep 30
    done
  '';
in
{
  options.homie = {
    hubUrl = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      example = "http://192.168.1.10:8380";
      description = ''
        Address of the Homie hub on the home network, with no trailing slash.
        The panel waits for it at start-up and then shows the hub's pages.
        Left unset, the panel runs from the copy of the pages built into it,
        with pretend music.
      '';
    };

    panelLabel = lib.mkOption {
      type = lib.types.str;
      default = "Panel";
      example = "Kitchen panel";
      description = ''
        What this panel calls itself to a hub that does not keep names for
        panels. A hub that does gives each panel a name of its own, which can
        be changed from the hub's pages, and this is not shown.
      '';
    };

    updateKeys = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = lib.optional hasUpdateKey (lib.removeSuffix "\n" (builtins.readFile ./keys/update-key.pub));
      defaultText = "the key in firmware/keys/update-key.pub, if there is one";
      example = [ "homie-update-20260101:AbCd...=" ];
      description = ''
        Public keys whose signature this panel accepts on a firmware update
        fetched from the hub. With none, the panel never offers an update:
        it can only be changed over the cable.
      '';
    };

    timeUrls = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      example = [ "http://192.168.1.10:8123/" ];
      description = ''
        Web addresses on the home network to read the time from. The panel
        sets its clock from the Date header of the first one that answers.
      '';
    };
  };

  config = {
    superbird.name = "Homie";
    superbird.version = "v0.0.12";
    superbird.description = "Homie panel firmware (proof of concept)";

    superbird.bluetooth.name = "Homie Panel";

    # Bundles the command-line installer as a fallback to Terbium.
    superbird.installer.manualScript = true;

    superbird.stateVersion = "0.2";
    system.stateVersion = "24.11";

    # ---- Screen -----------------------------------------------------------

    superbird.gui.app = "${kiosk}";

    environment.etc."weston/weston.ini".source = lib.mkForce westonIni;

    services.static-web-server = {
      enable = true;
      listen = "0.0.0.0:80";
      root = "${panelSite}";
      configuration.general = {
        cache-control-headers = false;
        compression = false;
      };
    };

    # ---- Microphones ------------------------------------------------------

    # Four PDM microphones show up as ALSA card 0. Give programs that ask for
    # "the default microphone" a converted view of them, and no speaker.
    environment.etc."asound.conf".text = ''
      pcm.homie_mic {
        type plug
        slave.pcm "hw:0,0"
      }
      pcm.!default {
        type asym
        playback.pcm "null"
        capture.pcm "homie_mic"
      }
    '';

    # ---- Network ----------------------------------------------------------

    # nixos-superbird tells the USB host that the host itself is the default
    # router, and offers the panel as DNS server. macOS takes both at face
    # value and sends all its traffic to the panel, cutting the computer off
    # from the internet. Send neither option (3 = router, 6 = DNS).
    services.dnsmasq.settings.dhcp-option = lib.mkForce [
      "3"
      "6"
    ];

    # nixos-superbird routes everything through the USB host. A panel on a
    # wall charger has no USB host, and that route would swallow traffic meant
    # for the Bluetooth link. Let the bridge's DHCP supply the default route.
    networking.defaultGateway = lib.mkForce null;
    boot.kernel.sysctl."net.ipv4.conf.all.ignore_routes_with_linkdown" = 1;

    systemd.services.homie-bt-link = lib.mkIf config.superbird.bluetooth.enable {
      description = "Homie Bluetooth network link";
      wantedBy = [ "multi-user.target" ];
      wants = [ "bluetooth.service" ];
      after = [ "bluetooth.service" ];
      path = with pkgs; [
        bash
        bluez
        coreutils
        gawk
        gnugrep
        procps
        systemd
      ];
      # When pairing is asked for, start the screen again. The browser comes
      # back on the panel's own waiting page, which shows the pairing screen.
      environment.HOMIE_SHOW_WAITING_PAGE = showWaitingPage;
      serviceConfig = {
        ExecStart = "${btLink}";
        # /run/homie, where the link's state is written for the waiting page.
        # Kept when the service restarts: the updater writes there too, and a
        # firmware update restarts this service half-way through.
        RuntimeDirectory = "homie";
        RuntimeDirectoryPreserve = true;
        Restart = "always";
        RestartSec = 5;
      };
    };

    # Holding the small fifth button asks the link service to pair again.
    systemd.services.homie-pair-button = lib.mkIf config.superbird.bluetooth.enable {
      description = "Homie hold-to-pair button";
      wantedBy = [ "multi-user.target" ];
      after = [ "homie-bt-link.service" ];
      path = with pkgs; [
        bash
        coreutils
        evtest
        systemd
      ];
      serviceConfig = {
        ExecStart = "${pairButton}";
        Restart = "always";
        RestartSec = 5;
      };
    };

    # ---- Which panel this is ----------------------------------------------

    # Every panel runs the same image, so the hub tells them apart by an id
    # worked out from the serial number the hardware carries. See
    # panel/identity.sh.
    systemd.services.homie-identity = {
      description = "Homie panel identity";
      wantedBy = [ "multi-user.target" ];
      # The screen starts on the waiting page, which reads the id. The page
      # waits a little for it, so this order is a help, not a need.
      before = [ "weston-tty1.service" ];
      path = with pkgs; [
        bash
        coreutils
        gawk
      ];
      serviceConfig = {
        Type = "oneshot";
        ExecStart = "${identity}";
        RemainAfterExit = true;
        # /run/homie is shared with the link and update services.
        RuntimeDirectory = "homie";
        RuntimeDirectoryPreserve = true;
        # /var/lib/homie, where an id is kept when the hardware gives none.
        StateDirectory = "homie";
      };
    };

    # ---- Updates ----------------------------------------------------------

    # Builds published to the hub are signed; these are the keys trusted.
    nix.settings.trusted-public-keys = cfg.updateKeys;

    systemd.services.homie-update = lib.mkIf (cfg.hubUrl != null && cfg.updateKeys != [ ]) {
      description = "Homie firmware updates";
      wantedBy = [ "multi-user.target" ];
      after = [ "homie-bt-link.service" ];
      path = with pkgs; [
        bash
        coreutils
        curl
        evtest
        gawk
        gnugrep
        config.nix.package
        systemd
      ];
      environment = {
        HOMIE_HUB_URL = cfg.hubUrl;
        HOMIE_VERSION = config.superbird.version;
        HOMIE_SHOW_WAITING_PAGE = showWaitingPage;
      };
      serviceConfig = {
        ExecStart = "${updater}";
        RuntimeDirectory = "homie";
        RuntimeDirectoryPreserve = true;
        StateDirectory = "homie";
        Restart = "always";
        RestartSec = 10;
      };
    };

    systemd.services.homie-clock = lib.mkIf (cfg.timeUrls != [ ]) {
      description = "Set the clock from the home network";
      wantedBy = [ "multi-user.target" ];
      path = with pkgs; [
        coreutils
        curl
        gnugrep
        gnused
      ];
      serviceConfig = {
        ExecStart = "${clockSync}";
        Restart = "always";
        RestartSec = 30;
      };
    };

    # Tools for poking at microphones and inputs over SSH.
    environment.systemPackages = [
      pkgs.alsa-utils
      pkgs.evtest
      updaterCommand
      identityCommand
    ];
  };
}

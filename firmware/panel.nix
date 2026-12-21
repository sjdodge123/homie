# What makes a Car Thing a Homie panel, on top of nixos-superbird.
{
  config,
  pkgs,
  lib,
  ...
}:
let
  cfg = config.homie;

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

    exec ${pkgs.chromium}/bin/chromium \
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
      description = "What this panel calls itself to the hub.";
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
    superbird.version = "v0.0.3";
    superbird.description = "Homie panel firmware (proof of concept)";

    superbird.bluetooth.name = "Homie Panel";

    # Bundles the command-line installer as a fallback to Terbium.
    superbird.installer.manualScript = true;

    superbird.stateVersion = "0.2";
    system.stateVersion = "24.11";

    # ---- Screen -----------------------------------------------------------

    superbird.gui.app = "${kiosk}";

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
      serviceConfig = {
        ExecStart = "${btLink}";
        Restart = "always";
        RestartSec = 5;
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
    ];
  };
}

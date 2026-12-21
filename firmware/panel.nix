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
  panelSite = pkgs.runCommand "homie-panel-site" { } ''
    mkdir -p $out/test
    cp -r --no-preserve=mode ${./test-page}/. $out/test/
    ${
      if hasPanelUi then
        "cp -r --no-preserve=mode ${./panel-ui}/. $out/"
      else
        "cp --no-preserve=mode ${./test-page}/index.html $out/index.html"
    }
  '';

  startPage = if hasPanelUi then "panel.html" else "test/index.html";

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
    superbird.version = "v0.0.2";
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

# The Homie hub and the pages it serves, in one image. Nothing is fetched or
# mounted when it runs: the hub's code and everything in ui/ are inside.
#
# Published by .github/workflows/publish-hub.yml as
# ghcr.io/sjdodge123/homie-hub. To build it yourself, do it from the
# repository root so the pages in ui/ are included:
#
#   docker build -f hub/Dockerfile -t homie-hub .
#
# What goes into the build is listed in .dockerignore at the repository root.
# It leaves out ui/dev/, which is for working on the pages.
#
# Settings are environment variables; hub/homie_hub/__main__.py describes
# them all. The ones below are only the defaults that make sense in a
# container. MA_TOKEN has no default and the hub stops without it.
FROM python:3.12-slim-bookworm

LABEL org.opencontainers.image.title="Homie hub" \
      org.opencontainers.image.description="The hub for Homie: shared music control panels for a home, in front of Music Assistant." \
      org.opencontainers.image.licenses="Apache-2.0"

# The user the hub runs as. See docker-entrypoint.sh for when another is used.
RUN groupadd --gid 1000 homie \
 && useradd --uid 1000 --gid homie --no-create-home --home-dir /app --shell /usr/sbin/nologin homie

WORKDIR /app
COPY hub/requirements.txt ./
RUN pip install --no-cache-dir --disable-pip-version-check -r requirements.txt

COPY hub/homie_hub ./homie_hub
COPY ui ./ui
COPY --chmod=755 hub/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# The two folders the hub writes to. /firmware holds published panel firmware
# and its upload token; /state holds what the hub remembers, which today is
# the names given to panels. Mount something over each to keep them across
# upgrades.
RUN mkdir /firmware /state && chown homie:homie /firmware /state
VOLUME ["/firmware", "/state"]

ENV HOMIE_UI_DIR=/app/ui \
    HOMIE_FIRMWARE_DIR=/firmware \
    HOMIE_STATE_DIR=/state \
    HOMIE_PORT=8380 \
    MA_URL=http://127.0.0.1:8095 \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

EXPOSE 8380

# Healthy means the hub itself answers. Whether it has reached Music
# Assistant is in the answer ("musicAssistant"), not in the verdict: a hub
# waiting for Music Assistant to come back is working as intended.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:' + (os.environ.get('HOMIE_PORT') or '8380') + '/homie/health', timeout=4)"]

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["python", "-m", "homie_hub"]

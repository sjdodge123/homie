# Build from the repository root so the pages in ui/ are included:
#   docker build -f hub/Dockerfile -t homie-hub .
FROM python:3.12-slim

WORKDIR /app
COPY hub/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY hub/homie_hub ./homie_hub
COPY ui ./ui

ENV HOMIE_UI_DIR=/app/ui \
    PYTHONUNBUFFERED=1
EXPOSE 8380
CMD ["python", "-m", "homie_hub"]

FROM python:3.13-slim

# OCR languages baked into the image, as Tesseract codes separated by spaces. This is what the
# published image on ghcr.io contains. Each one adds only a few MB. Pick which to use at run time
# with LEXICON_OCR_LANGS (e.g. eng+deu). To build with a different set:
#   docker build --build-arg TESSERACT_LANGS="eng jpn" .
ARG TESSERACT_LANGS="eng deu fra spa ita por nld pol rus"

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    HOST=0.0.0.0 \
    PORT=8080 \
    LEXICON_LIBRARY=/pdfs \
    LEXICON_CONFIG=/config

RUN apt-get update \
 && apt-get install -y --no-install-recommends tesseract-ocr gosu tini \
 && for lang in $TESSERACT_LANGS; do apt-get install -y --no-install-recommends "tesseract-ocr-$lang"; done \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --gid 1000 lexicon \
 && useradd --uid 1000 --gid lexicon --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin lexicon \
 && mkdir /config /pdfs \
 && chown lexicon:lexicon /config

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY app ./app
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

VOLUME ["/config"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ.get('PORT', '8080'), timeout=4)"

ENTRYPOINT ["/usr/bin/tini", "--", "/entrypoint.sh"]
CMD ["python", "-m", "app"]

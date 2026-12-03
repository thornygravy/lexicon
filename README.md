# Lexicon

A self-hosted library for your PDFs. Point it at the folders you already have and get a fast web UI to browse them and search inside every one, including scanned pages.

Think Jellyfin, but for PDFs: your folders stay exactly as they are, and Lexicon builds a searchable library on top.

## Quick start

```yaml
services:
  lexicon:
    build: .
    container_name: lexicon
    restart: unless-stopped
    ports:
      - "8484:8080"
    environment:
      PUID: 1000
      PGID: 1000
    volumes:
      - /appdata/lexicon/config:/config
      - /appdata/lexicon/pdfs:/pdfs:ro
```

```sh
docker compose up -d --build
```

Open <http://localhost:8484>. Your first scan starts right away. PDFs appear as soon as their text is read, and scanned pages become searchable as OCR finishes them.

## What you get

- **Your folders, as they are.** Subfolders become folders in the UI. Natural sorting puts "Chapter 2" before "Chapter 10".
- **Search inside every PDF.** Results show the page, a highlighted excerpt, and every other page in that document that matches. Search also matches file names, ignores accents, and understands word endings (`noodle` finds `noodles`). Put words in "quotes" to match a phrase.
- **OCR for scans.** Pages without a text layer are read with Tesseract. Each page is saved as it finishes, so you can search a 400-page scan before it's done.
- **Thumbnails, recently added, sort by name, date, size or page count.**
- **Works on a phone.** The folder list becomes a drawer.

## How it works

- **Your PDFs are never modified.** The library is only read, so you can mount it with `:ro`. OCR text, the search index and thumbnails live in `/config`.
- **`/config` is disposable.** Delete it and Lexicon rebuilds everything from your PDFs. Back it up if you'd rather not wait for OCR again.
- **Scanning is a periodic check, not a file watcher,** so it works on NFS and SMB shares. Press **Rescan** in the sidebar to check immediately.
- **Safe against a missing mount.** If the library folder is empty or unreadable on a scan, Lexicon keeps the existing index instead of wiping it.
- Hidden files and folders (starting with `.`) and system folders like `@eaDir` and `#recycle` are skipped. Symlinked folders are not followed.

## Configuration

Set these as environment variables.

| Variable | Default | What it does |
| --- | --- | --- |
| `PUID`, `PGID` | `1000` | User and group the app runs as. Files in `/config` are owned by them. |
| `LEXICON_SCAN_INTERVAL` | `300` | Seconds between checks for new, changed or removed PDFs. `0` means only at startup and when you press Rescan. |
| `LEXICON_OCR` | `true` | Turn OCR on or off. |
| `LEXICON_OCR_LANGS` | `eng` | Tesseract languages, joined with `+`, e.g. `eng+deu`. They must be installed in the image (see below). |
| `LEXICON_OCR_WORKERS` | `2` | PDFs OCR'd in parallel. Each uses about one CPU core. |
| `LEXICON_OCR_DPI` | `300` | Resolution pages are rendered at for OCR. `200` is faster and usually fine for clean scans. |
| `LEXICON_OCR_MIN_CHARS` | `25` | A page with less text than this is treated as a scan and sent to OCR. |
| `LEXICON_USER`, `LEXICON_PASSWORD` | unset | Set both to require a login (HTTP basic auth). |
| `LEXICON_LOG_LEVEL` | `INFO` | `DEBUG` for more detail. |
| `PORT` | `8080` | Port inside the container. |

### More OCR languages

Languages are installed when the image is built. In `docker-compose.yml`:

```yaml
    build:
      context: .
      args:
        TESSERACT_LANGS: "eng deu fra spa"
    environment:
      LEXICON_OCR_LANGS: eng+deu+fra+spa
```

Lexicon logs a warning at startup for any requested language that isn't installed.

## Security

There is no user system yet. If Lexicon is reachable from outside your home network, put it behind a reverse proxy with authentication (Authelia, Authentik, Caddy basic auth, and so on), or set `LEXICON_USER` and `LEXICON_PASSWORD` and serve it over HTTPS. Basic auth sends the password with every request, so don't use it over plain HTTP outside your LAN.

## Develop

```sh
pip install -r requirements.txt pytest httpx      # plus tesseract-ocr on your PATH
python scripts/make_demo_library.py /tmp/demo/pdfs
LEXICON_LIBRARY=/tmp/demo/pdfs LEXICON_CONFIG=/tmp/demo/config PORT=8484 python -m app
pytest -q
```

The API is documented at `/docs` while the app is running.

## Known limits

- Opening a PDF uses your browser's built-in viewer. Page jumps work everywhere; highlighting the search term inside the viewer depends on the browser. Phones usually open the file in their own viewer.
- A single PDF is OCR'd by one worker. Several large scanned books run in parallel, but one huge book does not split across workers.
- Search is word-based with English stemming. It won't find a word that OCR misread.
- Encrypted PDFs are listed but can't be indexed.

## Ideas for later

Tags and collections, multiple libraries, per-user accounts, a bundled PDF reader with in-page highlights, OPDS, a REST token for scripts, and a file watcher for local disks.

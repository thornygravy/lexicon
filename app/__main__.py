import logging
import os

import uvicorn


def main() -> None:
    level = os.environ.get("LEXICON_LOG_LEVEL", "INFO").upper()
    logging.basicConfig(level=level, format="%(asctime)s %(levelname)-7s %(name)s: %(message)s")
    uvicorn.run(
        "app.main:app",
        host=os.environ.get("HOST", "0.0.0.0"),
        port=int(os.environ.get("PORT", "8080")),
        log_level=level.lower(),
        access_log=False,
    )


if __name__ == "__main__":
    main()

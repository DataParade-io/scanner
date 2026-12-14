"""Page the on-call channel when a job fails."""

import os

import requests

TOKEN = os.environ.get("ONCALL_BOT_TOKEN", "")


def page_oncall(channel: int, summary: str) -> None:
    requests.post(
        f"https://api.telegram.org/bot{TOKEN}/sendMessage",
        json={"chat_id": channel, "text": summary},
        timeout=5,
    )

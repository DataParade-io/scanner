"""Draft replies to support tickets with a hosted model."""

import os

from openai import OpenAI

writer = OpenAI(
    base_url="https://api.mistral.ai/v1",
    api_key=os.environ.get("MISTRAL_API_KEY", ""),
)


def draft_reply(ticket_body: str) -> str:
    completion = writer.chat.completions.create(
        model="mistral-small-latest",
        messages=[{"role": "user", "content": ticket_body}],
    )
    return completion.choices[0].message.content or ""

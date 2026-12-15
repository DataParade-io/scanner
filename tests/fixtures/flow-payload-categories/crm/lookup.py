"""Check that a CRM record exists before a sync."""

import os

import requests


def record_exists(record_key: str) -> dict:
    response = requests.get(
        f"https://api.hubapi.com/crm/v3/objects/deals/{record_key}",
        headers={"Authorization": f"Bearer {os.environ.get('HUBSPOT_TOKEN', '')}"},
        timeout=5,
    )
    if response.status_code != 200:
        return {"found": False, "message": "lookup failed"}
    return {"found": True}

"""Record a new lead as a tracking event."""

import httpx


def record_lead(customer_email: str, visitor_ip: str, browser_user_agent: str) -> None:
    httpx.post(
        "https://api.segment.io/v1/track",
        json={
            "event": "Lead Created",
            "properties": {"contact": customer_email},
            "context": {"ip": visitor_ip, "userAgent": browser_user_agent},
        },
        timeout=5,
    )

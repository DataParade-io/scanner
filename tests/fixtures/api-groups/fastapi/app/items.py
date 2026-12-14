from fastapi import APIRouter

router = APIRouter(tags=["items"])


@router.get("/items")
async def list_items():
    return []

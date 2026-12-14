from fastapi import APIRouter

router = APIRouter(prefix="/api/v1/users", tags=["accounts"])


@router.get("/")
async def list_users():
    return []


@router.delete("/{user_id}")
async def delete_user(user_id: int):
    return {}

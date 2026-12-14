import psycopg2
from fastapi import FastAPI


app = FastAPI()
conn = psycopg2.connect("postgres://example")


@app.get("/health")
async def health():
    return {}

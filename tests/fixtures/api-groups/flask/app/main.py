import psycopg2
from flask import Flask


app = Flask(__name__)
conn = psycopg2.connect("postgres://example")


@app.route("/health")
def health():
    return "ok"

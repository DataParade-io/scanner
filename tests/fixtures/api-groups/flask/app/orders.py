from flask import Blueprint, jsonify

orders = Blueprint("orders", __name__)


@orders.route("/orders")
def list_orders():
    return jsonify([])

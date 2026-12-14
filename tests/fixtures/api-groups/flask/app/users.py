from flask import Blueprint, jsonify

users_bp = Blueprint("users", __name__, url_prefix="/users")


@users_bp.route("/", methods=["GET"])
def list_users():
    return jsonify([])


@users_bp.post("/<int:user_id>")
def update_user(user_id):
    return jsonify({})

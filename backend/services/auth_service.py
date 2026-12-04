"""Accounts, revocable auth tokens, and private recommendation history."""

from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import secrets

from backend.database import connect, initialize_database, is_postgres, transaction
from backend.utils.errors import APIError


TOKEN_LIFETIME = timedelta(days=7)


def hash_password(password: str, salt_hex: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt_hex), 260000).hex()


def user_response(user):
    return {"id": user["id"], "name": user["name"], "email": user["email"],
            "state": user["state"], "district": user["district"]}


def _create_token(connection, user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    expires = (datetime.now(timezone.utc) + TOKEN_LIFETIME).isoformat()
    connection.execute(
        "INSERT INTO auth_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
        (token_hash, user_id, expires),
    )
    return token


def register_user(database_path, name: str, email: str, password: str, state: str = "", district: str = "") -> dict:
    if len(password) < 6:
        raise APIError("Password must contain at least 6 characters.", 400, "weak_password")
    if not name.strip():
        raise APIError("Name is required.", 400, "validation_error")
    email = email.strip().lower()
    salt = secrets.token_hex(16)
    password_hash = hash_password(password, salt)
    with transaction(database_path) as connection:
        cursor = connection.execute(
            """INSERT INTO users (name, email, password_hash, salt, state, district, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING""",
            (name.strip(), email, password_hash, salt, state.strip(), district.strip(),
             datetime.now(timezone.utc).isoformat()),
        )
        if cursor.rowcount == 0:
            raise APIError("Email is already registered.", 409, "email_exists")
        user = connection.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
        token = _create_token(connection, user["id"])
    return {"access_token": token, "token_type": "bearer", "user": user_response(user)}


def login_user(database_path, email: str, password: str) -> dict:
    query = "SELECT * FROM users WHERE email = ?"
    if is_postgres(database_path):
        query += " FOR UPDATE"
    with transaction(database_path, lock_writes=True) as connection:
        user = connection.execute(query, (email.strip().lower(),)).fetchone()
        if not user or not hmac.compare_digest(hash_password(password, user["salt"]), user["password_hash"]):
            raise APIError("Invalid email or password.", 401, "invalid_credentials")
        token = _create_token(connection, user["id"])
    return {"access_token": token, "token_type": "bearer", "user": user_response(user)}


def user_for_token(database_path, token: str | None):
    if not token:
        return None
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    now = datetime.now(timezone.utc).isoformat()
    with transaction(database_path) as connection:
        row = connection.execute(
            """SELECT users.* FROM auth_tokens
               JOIN users ON users.id = auth_tokens.user_id
               WHERE auth_tokens.token_hash = ? AND auth_tokens.expires_at > ?""",
            (token_hash, now),
        ).fetchone()
    return user_response(row) if row else None


def revoke_token(database_path, token: str | None):
    if not token:
        return
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    with transaction(database_path) as connection:
        connection.execute("DELETE FROM auth_tokens WHERE token_hash = ?", (token_hash,))


def update_account(database_path, user_id: int, updates: dict) -> dict:
    allowed = {key: updates[key] for key in ("name", "state", "district") if key in updates}
    if not allowed:
        raise APIError("Provide at least one editable account field.", 422, "validation_error")
    for field, value in allowed.items():
        if not isinstance(value, str):
            raise APIError(f"'{field}' must be text.", 422, "validation_error", {field: "must be text"})
        allowed[field] = value.strip()
    if "name" in allowed and not allowed["name"]:
        raise APIError("Name cannot be blank.", 422, "validation_error", {"name": "required"})
    if any(len(value) > 120 for value in allowed.values()):
        raise APIError("Account fields must be 120 characters or fewer.", 422, "validation_error")
    fields = ", ".join(f"{field} = ?" for field in allowed)
    with transaction(database_path) as connection:
        connection.execute(f"UPDATE users SET {fields} WHERE id = ?", (*allowed.values(), user_id))
        user = connection.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    if not user:
        raise APIError("Account not found.", 404, "account_not_found")
    return user_response(user)


def change_password(database_path, user_id: int, current_password: str, new_password: str) -> dict:
    if len(new_password) < 8:
        raise APIError("New password must contain at least 8 characters.", 422, "weak_password")
    query = "SELECT * FROM users WHERE id = ?"
    if is_postgres(database_path):
        query += " FOR UPDATE"
    with transaction(database_path, lock_writes=True) as connection:
        user = connection.execute(query, (user_id,)).fetchone()
        if not user or not hmac.compare_digest(hash_password(current_password, user["salt"]), user["password_hash"]):
            raise APIError("Current password is incorrect.", 401, "invalid_credentials")
        salt = secrets.token_hex(16)
        connection.execute(
            "UPDATE users SET password_hash = ?, salt = ? WHERE id = ?",
            (hash_password(new_password, salt), salt, user_id),
        )
        connection.execute("DELETE FROM auth_tokens WHERE user_id = ?", (user_id,))
        token = _create_token(connection, user_id)
        refreshed_user = connection.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return {"access_token": token, "token_type": "bearer", "user": user_response(refreshed_user)}


def save_recommendation(database_path, user_id: int, inputs: dict, result: dict) -> int:
    query = """INSERT INTO recommendation_history
               (user_id, input_json, result_json, predicted_crop, created_at)
               VALUES (?, ?, ?, ?, ?)"""
    postgres = is_postgres(database_path)
    if postgres:
        query += " RETURNING id"
    with transaction(database_path) as connection:
        cursor = connection.execute(
            query,
            (user_id, json.dumps(inputs, ensure_ascii=False), json.dumps(result, ensure_ascii=False),
             result.get("predicted_crop"), datetime.now(timezone.utc).isoformat()),
        )
        return int(cursor.fetchone()["id"] if postgres else cursor.lastrowid)


def list_recommendation_history(database_path, user_id: int, limit: int = 20, offset: int = 0) -> list:
    with transaction(database_path) as connection:
        rows = connection.execute(
            """SELECT id, input_json, result_json, predicted_crop, created_at
               FROM recommendation_history WHERE user_id = ?
               ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?""",
            (user_id, limit, offset),
        ).fetchall()
    return [{
        "id": row["id"],
        "input": json.loads(row["input_json"]),
        "result": json.loads(row["result_json"]),
        "predicted_crop": row["predicted_crop"],
        "created_at": row["created_at"],
    } for row in rows]


def delete_recommendation(database_path, user_id: int, history_id: int) -> bool:
    with transaction(database_path) as connection:
        cursor = connection.execute(
            "DELETE FROM recommendation_history WHERE id = ? AND user_id = ?",
            (history_id, user_id),
        )
        return cursor.rowcount > 0

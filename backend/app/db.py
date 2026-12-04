"""MongoDB client and User Repository for EchoSOS."""

from __future__ import annotations

import logging
import os
import time
from typing import Any, Dict, Optional

from dotenv import load_dotenv
from pymongo import MongoClient
from pymongo.errors import PyMongoError

load_dotenv()

logger = logging.getLogger("echosos.db")


class UserRepository:
    """Manages User documents in MongoDB with an in-memory fallback if DB is unreachable."""

    def __init__(self) -> None:
        self.uri = os.getenv("MONGODB_URI", "").strip()
        self.db_name = os.getenv("MONGODB_DB_NAME", "echosos").strip()
        self._client: Optional[MongoClient] = None
        self._db = None
        self._users_col = None
        self._fallback_users: Dict[str, Dict[str, Any]] = {}  # keyed by username
        self._connected = False

        self._init_connection()

    def _init_connection(self) -> None:
        """Attempt to connect to MongoDB and build indexes."""
        if not self.uri:
            logger.warning("[MongoDB] No MONGODB_URI set; using in-memory user repository.")
            return

        try:
            # serverSelectionTimeoutMS=5000 to avoid hanging if DB unreachable
            self._client = MongoClient(self.uri, serverSelectionTimeoutMS=5000)
            # Ping to trigger connection check
            self._client.admin.command("ping")
            self._db = self._client[self.db_name]
            self._users_col = self._db["users"]

            # Ensure unique indexes on username and mobile_number
            self._users_col.create_index("username", unique=True)
            self._users_col.create_index("mobile_number", unique=True)
            self._connected = True
            logger.info("[MongoDB] Connected successfully to %s (db: %s)", self.db_name, self.db_name)
        except Exception as exc:
            self._connected = False
            self._client = None
            self._db = None
            self._users_col = None
            logger.warning(
                "[MongoDB] Connection failed (%s); using in-memory user repository for now. "
                "Check credentials in .env.",
                exc,
            )

    @property
    def is_connected(self) -> bool:
        return self._connected

    def find_by_username(self, username: str) -> Optional[Dict[str, Any]]:
        """Look up user by case-insensitive username."""
        clean_user = username.strip().lower()
        if self._connected and self._users_col is not None:
            try:
                doc = self._users_col.find_one({"username_lower": clean_user})
                if doc:
                    doc["_id"] = str(doc["_id"])
                    return doc
            except PyMongoError as err:
                logger.error("[MongoDB] find_by_username error: %s", err)

        # Fallback
        for u in self._fallback_users.values():
            if u.get("username_lower") == clean_user:
                return dict(u)
        return None

    def find_by_mobile(self, mobile_number: str) -> Optional[Dict[str, Any]]:
        """Look up user by cleaned mobile number."""
        clean_mobile = mobile_number.strip().replace(" ", "").replace("-", "")
        if self._connected and self._users_col is not None:
            try:
                doc = self._users_col.find_one({"mobile_number": clean_mobile})
                if doc:
                    doc["_id"] = str(doc["_id"])
                    return doc
            except PyMongoError as err:
                logger.error("[MongoDB] find_by_mobile error: %s", err)

        # Fallback
        for u in self._fallback_users.values():
            if u.get("mobile_number") == clean_mobile:
                return dict(u)
        return None

    def create(self, user_doc: Dict[str, Any]) -> Dict[str, Any]:
        """Save a new user document."""
        clean_user = user_doc["username"].strip().lower()
        user_doc["username_lower"] = clean_user
        user_doc["created_at"] = time.time()
        user_doc["updated_at"] = time.time()

        if self._connected and self._users_col is not None:
            try:
                res = self._users_col.insert_one(user_doc)
                user_doc["_id"] = str(res.inserted_id)
                logger.info("[MongoDB] User created in database: %s", user_doc["username"])
                return user_doc
            except PyMongoError as err:
                logger.error("[MongoDB] create user error: %s; falling back to memory", err)

        # Fallback
        user_doc["_id"] = f"mem_{int(time.time() * 1000)}"
        self._fallback_users[clean_user] = dict(user_doc)
        logger.info("[MemoryDB] User created in memory: %s", user_doc["username"])
        return user_doc

    def update_password(self, username: str, new_password_hash: str) -> bool:
        """Update a user's hashed password."""
        clean_user = username.strip().lower()
        now = time.time()
        if self._connected and self._users_col is not None:
            try:
                res = self._users_col.update_one(
                    {"username_lower": clean_user},
                    {"$set": {"password_hash": new_password_hash, "updated_at": now}},
                )
                if res.modified_count > 0:
                    return True
            except PyMongoError as err:
                logger.error("[MongoDB] update_password error: %s", err)

        # Fallback
        for u in self._fallback_users.values():
            if u.get("username_lower") == clean_user:
                u["password_hash"] = new_password_hash
                u["updated_at"] = now
                return True
        return False


# Singleton shared user repository
user_repo = UserRepository()

"""Authentication endpoints, password hashing, and JWT tokens."""

from __future__ import annotations

import logging
import os
import time
from typing import Any, Dict, Optional

import bcrypt
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, Header, HTTPException
import jwt
from pydantic import BaseModel, Field

from .db import user_repo
from .otp import normalize_phone, sms_service

load_dotenv()

logger = logging.getLogger("echosos.auth")

JWT_SECRET = os.getenv("JWT_SECRET", "echosos_secret_key_2026_devansh")
JWT_ALGORITHM = "HS256"
JWT_EXPIRATION_SECONDS = 7 * 24 * 3600  # 7 days

router = APIRouter(prefix="/api/auth", tags=["auth"])


# --- Pydantic Request Models ---

class SendOtpIn(BaseModel):
    mobile_number: str
    purpose: str = "signup"  # "signup" | "forgot_password"
    username: Optional[str] = None


class RegisterIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    age: int = Field(..., ge=1, le=120)
    mobile_number: str = Field(..., min_length=8, max_length=20)
    nationality: str = Field(default="Indian", max_length=50)
    sex: str = Field(..., max_length=20)  # "Male" | "Female" | "Other"
    alternate_number: str = Field(..., min_length=8, max_length=20)  # Emergency contact
    username: str = Field(..., min_length=3, max_length=50)
    password: str = Field(..., min_length=6, max_length=100)
    otp: str = Field(..., min_length=4, max_length=10)


class LoginIn(BaseModel):
    username: str
    password: str


class ForgotPasswordIn(BaseModel):
    identifier: str  # username or mobile number
    otp: str
    new_password: str = Field(..., min_length=6, max_length=100)


# --- Security Helpers ---

def hash_password(password: str) -> str:
    """Hash password using bcrypt."""
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, hashed: str) -> bool:
    """Verify plain password against bcrypt hash."""
    try:
        return bcrypt.checkpw(password.encode("utf-8"), hashed.encode("utf-8"))
    except Exception:
        return False


def create_token(user_id: str, username: str) -> str:
    """Generate a signed JWT token."""
    payload = {
        "sub": user_id,
        "username": username,
        "exp": int(time.time()) + JWT_EXPIRATION_SECONDS,
        "iat": int(time.time()),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def decode_token(token: str) -> Optional[Dict[str, Any]]:
    """Decode and validate a JWT token."""
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except Exception:
        return None


def get_current_user(authorization: Optional[str] = Header(None)) -> Dict[str, Any]:
    """Dependency to extract user from Authorization header."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid Authorization header.")

    token = authorization.split(" ")[1]
    payload = decode_token(token)
    if not payload:
        raise HTTPException(status_code=401, detail="Token has expired or is invalid.")

    user = user_repo.find_by_username(payload["username"])
    if not user:
        raise HTTPException(status_code=401, detail="User not found.")

    # Remove password hash before returning
    user.pop("password_hash", None)
    return user


def sanitize_user(user: Dict[str, Any]) -> Dict[str, Any]:
    """Return user dict without sensitive fields."""
    copy = dict(user)
    copy.pop("password_hash", None)
    return copy


# --- Endpoints ---

@router.post("/send-otp")
def send_otp(payload: SendOtpIn) -> dict:
    """Send an OTP code to a mobile number for Signup or Forgot Password."""
    phone = payload.mobile_number.strip()
    if not phone:
        raise HTTPException(status_code=400, detail="Mobile number is required.")

    # Check signup duplication
    if payload.purpose == "signup":
        existing = user_repo.find_by_mobile(phone)
        if existing:
            raise HTTPException(
                status_code=400, detail="An account with this mobile number already exists."
            )
    elif payload.purpose == "forgot_password":
        # Look up by username or phone
        user = None
        if payload.username:
            user = user_repo.find_by_username(payload.username)
        if not user:
            user = user_repo.find_by_mobile(phone)
        if not user:
            raise HTTPException(
                status_code=404, detail="No registered account found with this phone number."
            )
        phone = user["mobile_number"]

    ok, message = sms_service.send_otp(phone)
    if not ok:
        raise HTTPException(status_code=500, detail=message)

    return {"status": "ok", "message": message, "mobile_number": phone}


@router.post("/register")
def register(payload: RegisterIn) -> dict:
    """Verify OTP and register a new user in MongoDB."""
    phone = payload.mobile_number.strip()

    # 1. Verify OTP code
    valid, msg = sms_service.check_otp(phone, payload.otp)
    if not valid:
        raise HTTPException(status_code=400, detail=msg)

    # 2. Check username uniqueness
    if user_repo.find_by_username(payload.username):
        raise HTTPException(status_code=400, detail="Username is already taken. Please choose another.")

    # 3. Check mobile uniqueness
    if user_repo.find_by_mobile(phone):
        raise HTTPException(status_code=400, detail="Mobile number is already registered.")

    # 4. Hash password and persist to MongoDB
    user_doc = {
        "name": payload.name.strip(),
        "age": payload.age,
        "mobile_number": phone,
        "normalized_mobile": normalize_phone(phone),
        "nationality": payload.nationality.strip(),
        "sex": payload.sex.strip(),
        "alternate_number": payload.alternate_number.strip(),
        "username": payload.username.strip(),
        "password_hash": hash_password(payload.password),
        "is_verified": True,
    }

    created = user_repo.create(user_doc)
    token = create_token(str(created["_id"]), created["username"])

    return {
        "status": "ok",
        "message": "Registration successful!",
        "token": token,
        "user": sanitize_user(created),
    }


@router.post("/login")
def login(payload: LoginIn) -> dict:
    """Authenticate username and password; returns JWT token."""
    user = user_repo.find_by_username(payload.username)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid username or password.")

    if not verify_password(payload.password, user.get("password_hash", "")):
        raise HTTPException(status_code=401, detail="Invalid username or password.")

    token = create_token(str(user["_id"]), user["username"])
    return {
        "status": "ok",
        "message": "Login successful",
        "token": token,
        "user": sanitize_user(user),
    }


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordIn) -> dict:
    """Verify OTP and update user password."""
    ident = payload.identifier.strip()
    user = user_repo.find_by_username(ident)
    if not user:
        user = user_repo.find_by_mobile(ident)
    if not user:
        raise HTTPException(status_code=404, detail="User account not found.")

    phone = user["mobile_number"]

    # Verify OTP
    valid, msg = sms_service.check_otp(phone, payload.otp)
    if not valid:
        raise HTTPException(status_code=400, detail=msg)

    # Update password
    new_hash = hash_password(payload.new_password)
    user_repo.update_password(user["username"], new_hash)

    token = create_token(str(user["_id"]), user["username"])
    return {
        "status": "ok",
        "message": "Password reset successfully. You are now logged in.",
        "token": token,
        "user": sanitize_user(user),
    }


@router.get("/me")
def get_me(user: Dict[str, Any] = Depends(get_current_user)) -> dict:
    """Return the profile of the currently logged in user."""
    return {"status": "ok", "user": user}

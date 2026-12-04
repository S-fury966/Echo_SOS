"""Tests for Authentication endpoints (Registration, Login, Forgot Password, OTP)."""

from fastapi.testclient import TestClient

from backend.app.db import user_repo
from backend.app.main import app
from backend.app.otp import sms_service

client = TestClient(app)


def test_auth_full_flow(monkeypatch):
    phone = "+919999988888"
    fixed_otp = "123456"

    # Isolate test from live MongoDB Atlas state
    monkeypatch.setattr(user_repo, "_connected", False)
    monkeypatch.setattr(user_repo, "_fallback_users", {})

    # Mock OTP check to accept "123456" for our test phone
    monkeypatch.setattr(sms_service, "send_otp", lambda p: (True, "OTP sent"))
    monkeypatch.setattr(sms_service, "check_otp", lambda p, code: (True, "OK") if code == fixed_otp else (False, "Invalid"))

    # 1. Send OTP for signup
    res = client.post("/api/auth/send-otp", json={"mobile_number": phone, "purpose": "signup"})
    assert res.status_code == 200
    assert res.json()["status"] == "ok"

    # 2. Register with invalid OTP should fail
    res_fail = client.post(
        "/api/auth/register",
        json={
            "name": "Devansh Test",
            "age": 24,
            "mobile_number": phone,
            "nationality": "Indian",
            "sex": "Male",
            "alternate_number": "+919876543210",
            "username": "devansh_test",
            "password": "Password123!",
            "otp": "000000",
        },
    )
    assert res_fail.status_code == 400

    # 3. Register with correct OTP succeeds
    res_reg = client.post(
        "/api/auth/register",
        json={
            "name": "Devansh Test",
            "age": 24,
            "mobile_number": phone,
            "nationality": "Indian",
            "sex": "Male",
            "alternate_number": "+919876543210",
            "username": "devansh_test",
            "password": "Password123!",
            "otp": fixed_otp,
        },
    )
    assert res_reg.status_code == 200
    data = res_reg.json()
    assert "token" in data
    assert data["user"]["username"] == "devansh_test"
    assert data["user"]["name"] == "Devansh Test"
    assert data["user"]["alternate_number"] == "+919876543210"
    token = data["token"]

    # 4. GET /api/auth/me with Bearer token
    res_me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert res_me.status_code == 200
    assert res_me.json()["user"]["username"] == "devansh_test"

    # 5. Login with wrong password fails
    res_bad_login = client.post("/api/auth/login", json={"username": "devansh_test", "password": "WrongPassword"})
    assert res_bad_login.status_code == 401

    # 6. Login with correct password succeeds
    res_login = client.post("/api/auth/login", json={"username": "devansh_test", "password": "Password123!"})
    assert res_login.status_code == 200
    assert "token" in res_login.json()

    # 7. Forgot password
    res_forgot = client.post(
        "/api/auth/forgot-password",
        json={"identifier": "devansh_test", "otp": fixed_otp, "new_password": "NewSecretPassword!"},
    )
    assert res_forgot.status_code == 200

    # 8. Login with new password succeeds
    res_new_login = client.post("/api/auth/login", json={"username": "devansh_test", "password": "NewSecretPassword!"})
    assert res_new_login.status_code == 200

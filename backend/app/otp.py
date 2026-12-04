"""Twilio OTP Verification Service for EchoSOS."""

from __future__ import annotations

import logging
import os
import random
import time
from typing import Dict, Optional, Tuple

from dotenv import load_dotenv

load_dotenv()

logger = logging.getLogger("echosos.sms")


def normalize_phone(phone: str, default_country: str = "+91") -> str:
    """Normalize phone number to E.164 format (+91XXXXXXXXXX)."""
    clean = phone.strip().replace(" ", "").replace("-", "").replace("(", "").replace(")", "")
    if clean.startswith("+"):
        return clean
    if clean.startswith("0"):
        clean = clean[1:]
    # Default to India (+91) if 10-digit number
    if len(clean) == 10:
        return f"{default_country}{clean}"
    return f"+{clean}"


class TwilioVerifyService:
    """Twilio Verify v2 service with local development fallback."""

    def __init__(self) -> None:
        self.account_sid = os.getenv("TWILIO_ACCOUNT_SID", "").strip()
        self.auth_token = os.getenv("TWILIO_AUTH_TOKEN", "").strip()
        self.service_sid = os.getenv("TWILIO_VERIFY_SERVICE_SID", "").strip()
        self.default_country = os.getenv("TWILIO_DEFAULT_COUNTRY_CODE", "+91").strip()

        self._client = None
        self._dev_otps: Dict[str, Tuple[str, float]] = {}  # phone -> (code, expires_at)

        self._init_client()

    def _init_client(self) -> None:
        if self.account_sid and self.auth_token:
            try:
                from twilio.rest import Client

                self._client = Client(self.account_sid, self.auth_token)
                logger.info("[Twilio] Client initialized (Verify Service: %s)", self.service_sid or "auto")
            except Exception as exc:
                self._client = None
                logger.warning("[Twilio] Client failed to initialize: %s", exc)

    def send_otp(self, phone: str) -> Tuple[bool, str]:
        """Send a 6-digit OTP to the phone number via Twilio Verify or fallback."""
        normalized = normalize_phone(phone, self.default_country)

        # 1. Try real Twilio Verify if configured
        if self._client and self.service_sid:
            try:
                verification = self._client.verify.v2.services(self.service_sid).verifications.create(
                    to=normalized, channel="sms"
                )
                logger.info("[Twilio] OTP SMS sent to %s (Status: %s, SID: %s)", normalized, verification.status, verification.sid)
                return True, f"OTP sent to {normalized}"
            except Exception as exc:
                logger.warning("[Twilio] Verification API error (%s); activating dev fallback OTP", exc)

        # 2. Local Fallback OTP (works offline / sandbox / unverified destination)
        code = f"{random.randint(100000, 999999)}"
        expires_at = time.time() + 300  # 5 minutes
        self._dev_otps[normalized] = (code, expires_at)
        logger.info("[DEV OTP] ----------------------------------------")
        logger.info("[DEV OTP] Verification code for %s: %s", normalized, code)
        logger.info("[DEV OTP] ----------------------------------------")
        print(f"\n[DEV OTP] >>> Verification Code for {normalized}: {code} <<<\n")
        return True, f"OTP sent to {normalized} (Dev mode active: check terminal for code)"

    def check_otp(self, phone: str, code: str) -> Tuple[bool, str]:
        """Verify the entered OTP against Twilio or fallback."""
        normalized = normalize_phone(phone, self.default_country)
        clean_code = code.strip()

        # 1. Try Twilio Verify check
        if self._client and self.service_sid:
            try:
                check = self._client.verify.v2.services(self.service_sid).verification_checks.create(
                    to=normalized, code=clean_code
                )
                if check.status == "approved":
                    logger.info("[Twilio] OTP verified successfully for %s", normalized)
                    return True, "Verification successful"
                logger.warning("[Twilio] OTP check failed for %s: status=%s", normalized, check.status)
            except Exception as exc:
                logger.warning("[Twilio] check_otp API error (%s); checking dev cache", exc)

        # 2. Check dev cache fallback
        cached = self._dev_otps.get(normalized)
        if cached:
            cached_code, expires_at = cached
            if time.time() > expires_at:
                return False, "OTP has expired. Please request a new one."
            if cached_code == clean_code:
                del self._dev_otps[normalized]
                logger.info("[DEV OTP] Fallback OTP verified for %s", normalized)
                return True, "Verification successful"

        return False, "Invalid OTP code. Please check and try again."


# Singleton shared instance
sms_service = TwilioVerifyService()

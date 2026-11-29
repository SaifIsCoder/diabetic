"""Unit and integration tests for ES256 asymmetric and HS256 symmetric Supabase JWT authentication."""

import time
import uuid
import pytest
import jwt
from unittest.mock import MagicMock
from cryptography.hazmat.primitives.asymmetric import ec

import app


@pytest.fixture
def es256_keypair():
    private_key = ec.generate_private_key(ec.SECP256R1())
    public_key = private_key.public_key()
    return private_key, public_key


def test_es256_valid_token_verification(monkeypatch, es256_keypair):
    """Verify that ES256 token with valid signature is verified via JWKS."""
    private_key, public_key = es256_keypair
    user_id = str(uuid.uuid4())
    token = jwt.encode(
        {"sub": user_id, "aud": "authenticated", "exp": int(time.time()) + 3600, "email": "test@example.com"},
        private_key,
        algorithm="ES256",
        headers={"kid": "test-key-id"}
    )

    # Mock get_jwks_client to return our public key
    mock_jwks_client = MagicMock()
    mock_signing_key = MagicMock()
    mock_signing_key.key = public_key
    mock_jwks_client.get_signing_key_from_jwt.return_value = mock_signing_key

    monkeypatch.setattr(app, "get_jwks_client", lambda url: mock_jwks_client)
    monkeypatch.setenv("REQUIRE_AUTH", "true")

    app_instance = app.create_app()
    with app_instance.test_request_context(headers={"Authorization": f"Bearer {token}"}):
        is_auth, payload = app.verify_auth_token()
        assert is_auth is True
        assert payload["sub"] == user_id
        assert payload["email"] == "test@example.com"


def test_es256_forged_token_rejected(monkeypatch, es256_keypair):
    """Verify that an ES256 token signed with an untrusted private key is rejected."""
    _, public_key = es256_keypair
    attacker_key = ec.generate_private_key(ec.SECP256R1())

    forged_token = jwt.encode(
        {"sub": "attacker", "aud": "authenticated", "exp": int(time.time()) + 3600},
        attacker_key,
        algorithm="ES256",
        headers={"kid": "test-key-id"}
    )

    mock_jwks_client = MagicMock()
    mock_signing_key = MagicMock()
    mock_signing_key.key = public_key  # Server expects public_key, but token signed with attacker_key
    mock_jwks_client.get_signing_key_from_jwt.return_value = mock_signing_key

    monkeypatch.setattr(app, "get_jwks_client", lambda url: mock_jwks_client)
    monkeypatch.setenv("REQUIRE_AUTH", "true")

    app_instance = app.create_app()
    with app_instance.test_request_context(headers={"Authorization": f"Bearer {forged_token}"}):
        is_auth, err = app.verify_auth_token()
        assert is_auth is False
        assert "Invalid token" in err or "Signature verification failed" in err


def test_hs256_backward_compatibility(monkeypatch):
    """Verify that standard HS256 tokens signed with SUPABASE_JWT_SECRET still succeed."""
    secret = "test-legacy-supabase-secret-key-32b"
    monkeypatch.setenv("SUPABASE_JWT_SECRET", secret)
    user_id = str(uuid.uuid4())

    token = jwt.encode(
        {"sub": user_id, "aud": "authenticated", "exp": int(time.time()) + 3600},
        secret,
        algorithm="HS256"
    )

    app_instance = app.create_app()
    with app_instance.test_request_context(headers={"Authorization": f"Bearer {token}"}):
        is_auth, payload = app.verify_auth_token()
        assert is_auth is True
        assert payload["sub"] == user_id


def test_missing_auth_header_when_required(monkeypatch):
    """Verify 401 when Authorization header is missing and auth is required."""
    monkeypatch.setenv("REQUIRE_AUTH", "true")

    app_instance = app.create_app()
    with app_instance.test_request_context():
        is_auth, err = app.verify_auth_token()
        assert is_auth is False
        assert "Missing or invalid Authorization header" in err

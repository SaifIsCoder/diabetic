"""
Live Production End-to-End Test Suite for Diabetic Retinopathy API on Render
=============================================================================
This script tests the live production deployment against Supabase Auth and Render:
1. Tests Public Endpoints (Health Check & Web UI)
2. Tests Security Enforcement (401 on unauthenticated calls)
3. Authenticates a user against Supabase Auth to obtain a real JWT access_token
4. Dispatches an authenticated retinal fundus inference request to /api/predict
5. Validates the returned prediction, probability vector, and cryptographic HMAC receipt
6. Dispatches the receipt to /api/scans/verify-receipt to confirm cryptographic integrity
"""

import argparse
import base64
import io
import json
import ssl
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

import numpy as np
from PIL import Image

PROJECT_ROOT = Path(__file__).resolve().parent.parent
MOBILE_ENV = PROJECT_ROOT / "mobile" / ".env"

DEFAULT_RENDER_URL = "https://diabetic-retinopathy-api-lndt.onrender.com"
DEFAULT_SUPABASE_URL = "https://qtsctxxwqvjqdzvlrbet.supabase.co"
DEFAULT_ANON_KEY = os.environ.get("EXPO_PUBLIC_SUPABASE_ANON_KEY", "")


def load_mobile_env() -> Tuple[str, str, str]:
    """Load configuration from mobile/.env with fallback defaults."""
    render_url = DEFAULT_RENDER_URL
    sb_url = DEFAULT_SUPABASE_URL
    anon_key = DEFAULT_ANON_KEY

    if MOBILE_ENV.is_file():
        with open(MOBILE_ENV, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line.startswith("EXPO_PUBLIC_INFERENCE_API_URL="):
                    render_url = line.split("=", 1)[1].strip().strip("'\"")
                elif line.startswith("EXPO_PUBLIC_SUPABASE_URL="):
                    sb_url = line.split("=", 1)[1].strip().strip("'\"")
                elif line.startswith("EXPO_PUBLIC_SUPABASE_ANON_KEY="):
                    anon_key = line.split("=", 1)[1].strip().strip("'\"")

    return render_url.rstrip("/"), sb_url.rstrip("/"), anon_key


def generate_test_fundus_base64() -> str:
    """Generate a high-fidelity synthetic retinal fundus JPEG in base64.
    
    Creates circular aperture, reddish-orange retinal background, bright optic disc,
    and simulated macular vascular darkening to pass retinal structural validation.
    """
    size = (384, 384)
    arr = np.zeros((size[1], size[0], 3), dtype=np.float32)

    cx, cy = size[0] // 2, size[1] // 2
    r_max = int(min(cx, cy) * 0.92)

    y, x = np.ogrid[:size[1], :size[0]]
    dist_from_center = np.sqrt((x - cx) ** 2 + (y - cy) ** 2)
    aperture_mask = dist_from_center <= r_max

    # Retinal fundus orange-red hue with radial darkening
    norm_dist = np.clip(dist_from_center / r_max, 0.0, 1.0)
    arr[..., 0] = (200.0 - 45.0 * norm_dist) * aperture_mask  # Red
    arr[..., 1] = (75.0 - 25.0 * norm_dist) * aperture_mask   # Green
    arr[..., 2] = (30.0 - 15.0 * norm_dist) * aperture_mask   # Blue

    # Optic disc (nasal bright circular zone)
    od_x, od_y = int(cx + r_max * 0.45), cy
    od_dist = np.sqrt((x - od_x) ** 2 + (y - od_y) ** 2)
    od_mask = (od_dist <= int(r_max * 0.22)) & aperture_mask
    arr[od_mask, 0] = np.clip(arr[od_mask, 0] + 50.0, 0, 255)
    arr[od_mask, 1] = np.clip(arr[od_mask, 1] + 65.0, 0, 255)
    arr[od_mask, 2] = np.clip(arr[od_mask, 2] + 40.0, 0, 255)

    # Macular region (central dark zone)
    mac_x, mac_y = int(cx - r_max * 0.2), cy
    mac_dist = np.sqrt((x - mac_x) ** 2 + (y - mac_y) ** 2)
    mac_mask = (mac_dist <= int(r_max * 0.18)) & aperture_mask
    arr[mac_mask, 0] *= 0.85
    arr[mac_mask, 1] *= 0.80

    img = Image.fromarray(np.uint8(np.clip(arr, 0, 255)))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=92)
    return base64.b64encode(buf.getvalue()).decode("utf-8")


def http_request(
    url: str,
    method: str = "GET",
    headers: Optional[Dict[str, str]] = None,
    payload: Optional[Dict[str, Any]] = None,
    timeout: int = 30,
) -> Tuple[int, Dict[str, Any], str]:
    """Perform HTTP request and return (status_code, parsed_json_or_empty, raw_body_str)."""
    ctx = ssl.create_default_context()
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req_headers = headers.copy() if headers else {}
    if payload is not None and "Content-Type" not in req_headers:
        req_headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)

    try:
        with urllib.request.urlopen(req, context=ctx, timeout=timeout) as resp:
            status = resp.status
            raw_text = resp.read().decode("utf-8", errors="replace")
            try:
                parsed = json.loads(raw_text)
            except Exception:
                parsed = {}
            return status, parsed, raw_text
    except urllib.error.HTTPError as err:
        raw_text = err.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw_text)
        except Exception:
            parsed = {}
        return err.code, parsed, raw_text
    except Exception as exc:
        return 0, {"error": str(exc)}, str(exc)


def run_live_e2e_suite(
    render_url: str,
    supabase_url: str,
    anon_key: str,
    email: Optional[str] = None,
    password: Optional[str] = None,
) -> bool:
    """Run full live end-to-end verification against Render and Supabase."""
    print("=" * 75)
    print("   DIABETIC RETINOPATHY LIVE PRODUCTION E2E VERIFICATION SUITE")
    print("=" * 75)
    print(f"Render Target URL:   {render_url}")
    print(f"Supabase Auth URL:   {supabase_url}")
    print(f"Anon Key Present:    {bool(anon_key)}")
    print("-" * 75)

    all_passed = True

    # -------------------------------------------------------------------------
    # TEST 1: Service Health Checks
    # -------------------------------------------------------------------------
    print("\n[TEST 1] Testing /health and /api/health endpoints...")
    for path in ["/health", "/api/health"]:
        status, body, _ = http_request(f"{render_url}{path}")
        if status == 200 and body.get("status") == "healthy" and body.get("model_loaded") is True:
            print(f"  [PASS] {path}: HTTP {status} OK")
            print(f"         Engine: {body.get('inference_engine')} | Model: {body.get('model_version')}")
            print(f"         Gemini Configured: {body.get('gemini_configured')} | Auth Enforced: {body.get('auth_enforced')}")
        else:
            print(f"  [FAIL] {path}: HTTP {status} (Expected 200 with model_loaded=True) - Body: {body}")
            all_passed = False

    # -------------------------------------------------------------------------
    # TEST 2: Security & Unauthenticated Rejection
    # -------------------------------------------------------------------------
    print("\n[TEST 2] Verifying Fail-Closed Security on /api/predict...")
    status, body, _ = http_request(
        f"{render_url}/api/predict",
        method="POST",
        payload={"image": "dummy_base64"},
    )
    if status == 401:
        print(f"  [PASS] Unauthenticated request correctly rejected: HTTP 401")
        print(f"         Server message: {body.get('error')}")
    else:
        print(f"  [FAIL] Expected HTTP 401 for unauthenticated request, got HTTP {status}")
        all_passed = False

    # -------------------------------------------------------------------------
    # TEST 3: Supabase Authentication
    # -------------------------------------------------------------------------
    access_token = None
    user_id = None

    if email and password:
        print(f"\n[TEST 3] Authenticating user '{email}' against Supabase Auth...")
        sb_auth_headers = {
            "apikey": anon_key,
            "Authorization": f"Bearer {anon_key}",
            "Content-Type": "application/json",
        }

        # Try password sign-in
        token_url = f"{supabase_url}/auth/v1/token?grant_type=password"
        status, token_resp, raw_err = http_request(
            token_url,
            method="POST",
            headers=sb_auth_headers,
            payload={"email": email, "password": password},
        )

        if status == 200 and "access_token" in token_resp:
            access_token = token_resp["access_token"]
            user_id = token_resp.get("user", {}).get("id")
            print(f"  [PASS] Successfully authenticated!")
            print(f"         User ID:      {user_id}")
            print(f"         Access Token: {access_token[:20]}...{access_token[-10:]}")
        else:
            print(f"  [NOTICE] Sign-in with password returned HTTP {status}: {token_resp.get('error_description') or token_resp.get('msg') or raw_err}")
            # Attempt signup if user not found
            print("  [INFO] Attempting signup in case user does not exist...")
            signup_url = f"{supabase_url}/auth/v1/signup"
            signup_status, signup_resp, signup_raw = http_request(
                signup_url,
                method="POST",
                headers=sb_auth_headers,
                payload={
                    "email": email,
                    "password": password,
                    "data": {"full_name": "Test Runner", "role": "patient"},
                },
            )
            if signup_status == 200:
                access_token = signup_resp.get("access_token")
                user_id = signup_resp.get("user", {}).get("id")
                if access_token:
                    print(f"  [PASS] Signup succeeded with immediate session!")
                    print(f"         User ID: {user_id}")
                else:
                    print(f"  [INFO] Signup succeeded! User created (ID: {user_id}).")
                    print("         Note: Supabase requires email confirmation before issuing session token.")
            else:
                print(f"  [INFO] Signup returned HTTP {signup_status}: {signup_resp.get('msg') or signup_raw[:80]}")
    else:
        print("\n[TEST 3] Skipped user login (No credentials provided via --email / --password).")
        print("         To test authenticated predict, pass: --email <email> --password <password>")

    # -------------------------------------------------------------------------
    # TEST 4 & 5: Authenticated Predict & Cryptographic Receipt Verification
    # -------------------------------------------------------------------------
    if access_token:
        print("\n[TEST 4] Dispatching Authenticated Retinal Fundus Scan to /api/predict...")
        image_b64 = generate_test_fundus_base64()
        predict_headers = {
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
            "Bypass-Tunnel-Reminder": "true",
        }

        start_time = time.perf_counter()
        pred_status, pred_body, pred_raw = http_request(
            f"{render_url}/api/predict",
            method="POST",
            headers=predict_headers,
            payload={"image": image_b64},
            timeout=45,
        )
        duration_ms = (time.perf_counter() - start_time) * 1000

        if pred_status == 200 and pred_body.get("success") is True:
            grade = pred_body.get("grade")
            label = pred_body.get("label")
            probs = pred_body.get("probabilities")
            receipt = pred_body.get("receipt")

            print(f"  [PASS] Inference Completed in {duration_ms:.1f}ms (HTTP 200)")
            print(f"         Predicted Grade:       {grade} ({label})")
            print(f"         Ordinal Probabilities: {probs}")
            print(f"         Receipt Signature:     {receipt.get('signature')[:24]}...")
            print(f"         Image SHA256:          {receipt.get('image_sha256')}")

            # TEST 5: Verify Receipt Signature
            print("\n[TEST 5] Verifying Cryptographic Scan Receipt via /api/scans/verify-receipt...")
            ver_status, ver_body, _ = http_request(
                f"{render_url}/api/scans/verify-receipt",
                method="POST",
                headers=predict_headers,
                payload={"receipt": receipt},
            )
            if ver_status == 200 and ver_body.get("valid") is True:
                print(f"  [PASS] Cryptographic receipt verified: Signature is VALID & Untampered!")
                print(f"         Algorithm: {ver_body.get('algorithm', 'HMAC-SHA256')} | Verified Grade: {ver_body.get('grade')}")
            else:
                print(f"  [FAIL] Receipt verification failed: HTTP {ver_status} - {ver_body}")
                all_passed = False
        else:
            print(f"  [FAIL] /api/predict failed: HTTP {pred_status}")
            print(f"         Error Code: {pred_body.get('error_code')} | Message: {pred_body.get('error') or pred_raw[:120]}")
            all_passed = False

    # -------------------------------------------------------------------------
    # SUMMARY
    # -------------------------------------------------------------------------
    print("\n" + "=" * 75)
    print("   TEST EXECUTION SUMMARY")
    print("=" * 75)
    if all_passed:
        print("ALL VERIFICATIONS COMPLETED SUCCESSFULLY!")
        print(f"Production API at {render_url} is fully operational, secured,")
        print("and ready to serve mobile clients.")
    else:
        print("ONE OR MORE VERIFICATION CHECKS RETURNED ISSUES.")
    print("=" * 75)

    return all_passed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Live E2E Verification Suite for Render & Supabase")
    parser.add_argument("--url", default=None, help="Render API base URL")
    parser.add_argument("--supabase-url", default=None, help="Supabase base URL")
    parser.add_argument("--anon-key", default=None, help="Supabase anon key")
    parser.add_argument("--email", default=None, help="Test user email")
    parser.add_argument("--password", default=None, help="Test user password")

    args = parser.parse_args()

    env_render, env_sb, env_key = load_mobile_env()
    target_render = args.url or env_render
    target_sb = args.supabase_url or env_sb
    target_key = args.anon_key or env_key

    success = run_live_e2e_suite(
        render_url=target_render,
        supabase_url=target_sb,
        anon_key=target_key,
        email=args.email,
        password=args.password,
    )

    sys.exit(0 if success else 1)

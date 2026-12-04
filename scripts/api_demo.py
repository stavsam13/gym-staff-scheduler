"""Phase 2 acceptance walk-through against a deployed stack (fake staff only).

    uv run python scripts/api_demo.py --api <ApiUrl> --client-id <UserPoolClientId> \
        --username <manager email> [--month 2027-02]
    uv run python scripts/api_demo.py setup-totp --client-id ... --username ...

Signs in with username + password (and the TOTP code once it is set up), then:
adds 15 fake trainers, records leave, generates a month, runs "who can cover?",
publishes week 1 and downloads its CSV. Passwords and codes are read from the
terminal, never from arguments or files.
"""

from __future__ import annotations

import argparse
import datetime as dt
import getpass
import json
import os
import sys
import time
import urllib.error
import urllib.request
from typing import Any

import boto3
from botocore import UNSIGNED
from botocore.config import Config
from scheduler_solver.samples import STAFF


def cognito(region: str) -> Any:
    return boto3.client(
        "cognito-idp", region_name=region, config=Config(signature_version=UNSIGNED)
    )


def sign_in(region: str, client_id: str, username: str) -> str:
    """Returns an access token. Handles the first-login password change and TOTP."""
    idp = cognito(region)
    resp = idp.initiate_auth(
        ClientId=client_id,
        AuthFlow="USER_PASSWORD_AUTH",
        AuthParameters={"USERNAME": username, "PASSWORD": getpass.getpass("Password: ")},
    )
    while "ChallengeName" in resp:
        name = resp["ChallengeName"]
        answers = {"USERNAME": username}
        if name == "NEW_PASSWORD_REQUIRED":
            answers["NEW_PASSWORD"] = getpass.getpass("Choose a new password (14+ chars): ")
        elif name == "SOFTWARE_TOKEN_MFA":
            answers["SOFTWARE_TOKEN_MFA_CODE"] = input("Authenticator code: ").strip()
        else:
            sys.exit(f"Unsupported challenge {name}; sign in through the web login instead.")
        resp = idp.respond_to_auth_challenge(
            ClientId=client_id,
            ChallengeName=name,
            Session=resp["Session"],
            ChallengeResponses=answers,
        )
    return str(resp["AuthenticationResult"]["AccessToken"])


def setup_totp(region: str, token: str) -> None:
    idp = cognito(region)
    secret = idp.associate_software_token(AccessToken=token)["SecretCode"]
    print("Add this secret to your authenticator app (manual entry, TOTP, 30 s):")
    print(f"  {secret}")
    code = input("Code shown by the app: ").strip()
    idp.verify_software_token(AccessToken=token, UserCode=code, FriendlyDeviceName="authenticator")
    idp.set_user_mfa_preference(
        AccessToken=token, SoftwareTokenMfaSettings={"Enabled": True, "PreferredMfa": True}
    )
    print("TOTP is on: password sign-ins now also ask for a code.")


class Api:
    def __init__(self, base: str, token: str) -> None:
        self.base = base.rstrip("/")
        self.token = token

    def call(self, method: str, path: str, body: Any = None, raw: bool = False) -> Any:
        req = urllib.request.Request(
            self.base + path,
            method=method,
            data=None if body is None else json.dumps(body).encode(),
            headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                text = resp.read().decode()
        except urllib.error.HTTPError as exc:
            sys.exit(f"{method} {path} -> {exc.code}: {exc.read().decode()}")
        if raw:
            return text
        return json.loads(text) if text else None


def demo(api: Api, month: str) -> None:
    print("Settings:", api.call("GET", "/settings")["minRestHours"], "h minimum rest")
    created = api.call(
        "POST", "/employees/bulk", [{"name": n, "contractHours": h} for _, n, h, _ in STAFF]
    )
    staff = {e["name"]: e["id"] for e in api.call("GET", "/employees")}
    print(f"Trainers: {len(staff)} ({len(created)} new)")

    first = f"{month}-01"
    week = _first_monday(month)
    leave = api.call(
        "POST",
        "/leave",
        {"employeeId": staff["Thalia"], "start": week, "end": week, "type": "sick"},
    )
    print("Leave saved", leave["leave"]["start"], *leave["warnings"])

    job = api.call("POST", f"/plans/{month}/generate", {})
    print("Generating, job", job["jobId"], end="", flush=True)
    while job["status"] in ("queued", "running"):
        time.sleep(2)
        print(".", end="", flush=True)
        job = api.call("GET", f"/jobs/{job['jobId']}")
    print(" ", job["status"], job.get("error") or "")
    if job["status"] != "succeeded":
        sys.exit(1)
    version = job["planVersion"]
    plan = api.call("GET", f"/plans/{month}/v/{version}")
    print(f"Plan v{version}: {len(plan['assignments'])} shifts, {plan['result']['status']}")
    for line in plan["result"]["explanations"]:
        print("  ", line)

    hard = api.call("POST", f"/plans/{month}/v/{version}/validate")["hard"]
    print("Hard-rule violations:", len(hard))

    sick = next(a for a in plan["assignments"] if a["date"] > first)
    cover = api.call(
        "POST",
        f"/plans/{month}/v/{version}/cover",
        {"date": sick["date"], "employeeId": sick["employeeId"], "markUnavailable": True},
    )
    print(f"Who can cover {sick['date']} {sick['start']}-{sick['end']}?")
    for c in cover["candidates"][:3]:
        print(f"   {c['status']:4} {c['name']} ({c['kind']}, {c['shift']})")

    pub = api.call("POST", f"/plans/{month}/v/{version}/weeks/{week}/publish")
    print(f"Published week {week} as v{pub['version']}")
    csv_text = api.call("GET", f"/publications/{week}/v/{pub['version']}/export.csv", raw=True)
    print(f"CSV: {len(csv_text.splitlines()) - 1} rows; first: {csv_text.splitlines()[1]}")


def _first_monday(month: str) -> str:
    day = dt.date.fromisoformat(f"{month}-01")
    return (day + dt.timedelta(days=(7 - day.weekday()) % 7)).isoformat()


def main() -> None:
    parser = argparse.ArgumentParser(description="Gym scheduler API walk-through")
    parser.add_argument("command", nargs="?", choices=["demo", "setup-totp"], default="demo")
    parser.add_argument("--api", help="ApiUrl stack output (demo only)")
    parser.add_argument("--client-id", required=True)
    parser.add_argument("--username", required=True)
    parser.add_argument("--month", default="2027-02")
    parser.add_argument("--region", default=os.environ.get("AWS_REGION", "eu-central-1"))
    args = parser.parse_args()
    token = sign_in(args.region, args.client_id, args.username)
    if args.command == "setup-totp":
        setup_totp(args.region, token)
    else:
        if not args.api:
            parser.error("--api is required for the demo")
        demo(Api(args.api, token), args.month)


if __name__ == "__main__":
    main()

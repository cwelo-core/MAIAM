"""Plain-Python tool wrapper. Standard library only; MAIAM failures deny execution."""
import json
import os
import sys
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


class MaiamRefusal(RuntimeError):
    pass


def call(method, path, body=None):
    base = os.environ.get("MAIAM_URL", "http://127.0.0.1:3000").rstrip("/")
    key = os.environ.get("MAIAM_AGENT_KEY")
    if not key:
        raise MaiamRefusal("MAIAM agent key is required; action refused.")
    data = None if body is None else json.dumps(body).encode()
    request = Request(base + path, data=data, method=method, headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=5) as response:
            payload = json.loads(response.read())
            status = response.status
    except (HTTPError, URLError, TimeoutError, json.JSONDecodeError) as error:
        raise MaiamRefusal("MAIAM is unavailable or refused the action.") from error
    if status < 200 or status >= 300:
        raise MaiamRefusal("MAIAM refused the action.")
    return payload


def refund(customer, amount_eur):
    action = {"tool": "payments.refund", "args": {"customer": customer, "amountEur": amount_eur}}
    proposed = call("POST", "/api/v1/actions", action)
    decision = proposed.get("decision", {})
    if decision.get("decision") == "approval_required":
        return {"status": "awaiting_owner_approval", "decision": decision}
    if decision.get("decision") != "allow" or proposed.get("executable") is not True:
        raise MaiamRefusal("MAIAM did not explicitly allow this action; action refused.")
    return call("POST", f"/api/v1/actions/{decision['decisionId']}/execute", action)


def execute_approved_refund(customer, amount_eur, decision_id):
    action = {"tool": "payments.refund", "args": {"customer": customer, "amountEur": amount_eur}}
    current = call("GET", f"/api/v1/actions/{decision_id}")
    if current.get("decision", {}).get("status") != "approved" or current.get("executable") is not True:
        raise MaiamRefusal("MAIAM has not explicitly approved this exact action; action refused.")
    return call("POST", f"/api/v1/actions/{decision_id}/execute", action)


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else "refund"
    customer = sys.argv[2] if len(sys.argv) > 2 else "ACME GmbH"
    amount = float(sys.argv[3]) if len(sys.argv) > 3 else 60
    if command == "refund":
        result = refund(customer, amount)
    elif command == "execute-approved" and len(sys.argv) > 4:
        result = execute_approved_refund(customer, amount, sys.argv[4])
    else:
        raise SystemExit("Usage: refund CUSTOMER AMOUNT | execute-approved CUSTOMER AMOUNT DECISION_ID")
    print(json.dumps(result))

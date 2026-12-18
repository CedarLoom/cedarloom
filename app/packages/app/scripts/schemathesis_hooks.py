"""Schemathesis hooks for the gate: every undo case that carries a well-formed change id gets a freshly recorded change in
the fixture's watched clone."""

import atexit
import collections
import json
import os
import re
import urllib.request

import schemathesis

UNDO = "/api/changes/{id}/undo"
CHANGE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
HASH = re.compile(r"[0-9a-f]{64}")
answers = collections.Counter()


@schemathesis.hook
def before_call(context, case, kwargs):
    # A malformed id or body is a negative case: it keeps its own 4xx answer.
    change = (case.path_parameters or {}).get("id")
    if case.method not in ("GET", "POST") or case.operation.path != UNDO:
        return
    if not isinstance(change, str) or not CHANGE_ID.fullmatch(change):
        return
    with urllib.request.urlopen(os.environ["CEDARLOOM_FIXTURES"], timeout=30) as reply:
        fresh = json.load(reply)
    case.path_parameters["id"] = fresh["id"]
    case.query = {**(case.query or {}), "clone": fresh["clone"]}
    sent = case.body.get("planHash") if isinstance(case.body, dict) and set(case.body) == {"planHash"} else None
    if isinstance(sent, str) and HASH.fullmatch(sent):
        case.body["planHash"] = fresh["planHash"]


@schemathesis.hook
def after_call(context, case, response):
    if case.operation.path == UNDO:
        answers[(case.method, response.status_code)] += 1


@atexit.register
def report():
    print("undo answers (method, status: count):", dict(sorted(answers.items())))

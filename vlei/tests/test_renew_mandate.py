# SPDX-License-Identifier: AGPL-3.0
# -*- encoding: utf-8 -*-
"""
`renew-mandate` reissues the agent's Transfer Mandate alone. These tests read the registry step only (no witness, no
`kli`): the issuance itself is `etape_credentials`, covered by the real ecosystem and test_mandate.py.
"""
import copy
import sys
from pathlib import Path

RACINE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RACINE / "tools"))

import orchestrator  # noqa: E402


def registre():
    return {
        "aids": {"racine": "ERACINE", "agent-fifr": "EAGENT", "pers-fifr": "EPERS"},
        "registres": {"pers-fifr": {"nom": "reg-pers-fifr", "regk": "EREG"}},
        "credentials": {
            "oor-pers-fifr": {"said": "EOOR", "admis": True},
            "mandat-agent-fifr": {"said": "EANCIEN", "admis": True},
            "mandat-expire-agent-fifr": {"said": "EEXPIRE", "admis": True},
        },
        "oobis": [],
        "revocations": {},
    }


def renouveler(monkeypatch, reg):
    appels = []
    monkeypatch.setattr(orchestrator, "ecrire_registre", lambda r: None)
    monkeypatch.setattr(orchestrator, "dire", lambda *a, **k: None)  # the journal lives in vlei/.etat: never written
    monkeypatch.setattr(orchestrator, "etape_credentials", lambda r: appels.append(copy.deepcopy(r)))
    orchestrator.etape_renouveler_mandat(reg)
    return appels


def test_the_admitted_mandate_is_archived_then_issued_again(monkeypatch):
    reg = registre()
    appels = renouveler(monkeypatch, reg)
    assert len(appels) == 1
    vu = appels[0]
    assert "mandat-agent-fifr" not in vu["credentials"]
    anciens = vu["mandatsAnterieurs"]
    assert [m["cle"] for m in anciens] == ["mandat-agent-fifr"]
    assert anciens[0]["said"] == "EANCIEN" and anciens[0]["remplaceLe"].endswith("Z")


def test_everything_else_is_left_as_it_is(monkeypatch):
    reg = registre()
    avant = copy.deepcopy(reg)
    vu = renouveler(monkeypatch, reg)[0]
    assert vu["aids"] == avant["aids"]
    assert vu["registres"] == avant["registres"]
    autres = {k: v for k, v in avant["credentials"].items() if k != "mandat-agent-fifr"}
    assert {k: v for k, v in vu["credentials"].items()} == autres


def test_a_mandate_in_progress_is_resumed_not_replaced(monkeypatch):
    reg = registre()
    reg["credentials"]["mandat-agent-fifr"] = {"said": "EENCOURS", "admis": False}
    vu = renouveler(monkeypatch, reg)[0]
    assert vu["credentials"]["mandat-agent-fifr"]["said"] == "EENCOURS"
    assert "mandatsAnterieurs" not in vu


def test_a_second_renewal_keeps_both_previous_mandates(monkeypatch):
    reg = registre()
    reg["mandatsAnterieurs"] = [{"cle": "mandat-agent-fifr", "said": "EPLUSANCIEN", "remplaceLe": "2026-10-01T00:00:00Z"}]
    vu = renouveler(monkeypatch, reg)[0]
    assert [m["said"] for m in vu["mandatsAnterieurs"]] == ["EPLUSANCIEN", "EANCIEN"]

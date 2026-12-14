# SPDX-License-Identifier: AGPL-3.0
# -*- encoding: utf-8 -*-
"""
Every vLEI party a live pass names has a sheet the export writes (sorties/parties/<party>.json) and a presentation,
the revoked former holder included: the refusal-vlei pass loads it by name, and a missing sheet would crash the pass
instead of refusing it. Reads the exported outputs only (no witness, no kli).
"""
import json
import re
import sys
from pathlib import Path

RACINE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RACINE))

from tools import orchestrator  # noqa: E402

LIVE_PASS = RACINE.parent / "examples" / "corridor-fx" / "live-pass.mjs"
SORTIES = RACINE / "sorties"


def parties_named_by_the_live_pass():
    texte = LIVE_PASS.read_text()
    return sorted(set(re.findall(r"'(fi-(?:fr|sg1)-[a-z-]+)'", texte)))


def test_the_live_pass_names_the_four_parties():
    assert parties_named_by_the_live_pass() == [
        "fi-fr-agent-mandate", "fi-fr-ancien-revoque", "fi-fr-payeur", "fi-sg1-beneficiaire"]


def test_the_export_knows_every_party_the_live_pass_names():
    assert set(parties_named_by_the_live_pass()) <= set(orchestrator.PARTIES)


def test_each_named_party_has_its_sheet_and_presentation():
    for nom in parties_named_by_the_live_pass():
        fiche = json.loads((SORTIES / "parties" / f"{nom}.json").read_text())
        assert fiche["party"] == nom
        assert (RACINE.parent / fiche["presentation"]).is_file(), fiche["presentation"]

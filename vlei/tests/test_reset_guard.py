# SPDX-License-Identifier: AGPL-3.0
# -*- encoding: utf-8 -*-
"""
The reset guard of ecosystem.sh. A reset deletes the keystores of the test root, so it must name the root it
deletes: the current root AID read in .etat/registre.json, or `none` when there is no state. Each test runs a copy of
ecosystem.sh in a temporary folder with its own .etat; the real state of this tree is never touched.
"""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ICI = Path(__file__).resolve().parents[1]


@pytest.fixture()
def copie(tmp_path):
    shutil.copy(ICI / "ecosystem.sh", tmp_path / "ecosystem.sh")
    (tmp_path / ".venv" / "bin").mkdir(parents=True)
    os.symlink(sys.executable, tmp_path / ".venv" / "bin" / "python")
    return tmp_path


def poser_etat(dossier, racine):
    etat = dossier / ".etat"
    (etat / "pids").mkdir(parents=True)
    (etat / "registre.json").write_text(json.dumps({"aids": {"racine": racine}}))
    (dossier / "sorties" / "parties").mkdir(parents=True)
    return etat


def lancer(dossier, *args):
    return subprocess.run(["bash", str(dossier / "ecosystem.sh"), *args], capture_output=True, text=True, timeout=60)


def test_a_reset_without_confirmation_is_refused_and_deletes_nothing(copie):
    etat = poser_etat(copie, "Eracine-de-test-1")
    for args in (("reset",), ("issue", "--reset"), ("reset", "--reset-confirm")):
        r = lancer(copie, *args)
        assert r.returncode == 2, (args, r.stdout, r.stderr)
        assert (etat / "registre.json").exists() and (copie / "sorties" / "parties").exists()


def test_a_reset_naming_another_root_or_none_is_refused(copie):
    etat = poser_etat(copie, "Eracine-de-test-1")
    for autre in ("Eracine-de-test-2", "none", ""):
        r = lancer(copie, "reset", "--reset-confirm", autre)
        assert r.returncode == 2, (autre, r.stdout, r.stderr)
        assert (etat / "registre.json").exists()


def test_a_reset_naming_the_current_root_deletes_the_state_and_the_outputs(copie):
    etat = poser_etat(copie, "Eracine-de-test-1")
    r = lancer(copie, "reset", "--reset-confirm", "Eracine-de-test-1")
    assert r.returncode == 0, r.stderr
    assert not etat.exists() and not (copie / "sorties" / "parties").exists()


def test_without_a_state_only_none_confirms(copie):
    r = lancer(copie, "reset", "--reset-confirm", "Eracine-de-test-1")
    assert r.returncode == 2, r.stderr
    r = lancer(copie, "reset", "--reset-confirm", "none")
    assert r.returncode == 0, r.stderr

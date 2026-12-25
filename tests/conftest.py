import os
from pathlib import Path

import pytest

from f1sim.ingest import RaceData

FIXTURE = Path(__file__).parent / "fixtures" / "2023-02-saudi-arabian.json.gz"


def pytest_collection_modifyitems(config, items):
    if os.environ.get("F1SIM_NETWORK") == "1":
        return
    skip = pytest.mark.skip(reason="network test: set F1SIM_NETWORK=1 to run")
    for item in items:
        if "network" in item.keywords:
            item.add_marker(skip)


@pytest.fixture(scope="session")
def race() -> RaceData:
    """Processed 2023 Saudi Arabian GP (one safety car), as produced by f1sim.ingest."""
    return RaceData.load(FIXTURE)


@pytest.fixture(autouse=True)
def no_network(request, monkeypatch):
    """Offline by default: any HTTP request from a test that is not marked ``network`` fails loudly."""
    if "network" in request.keywords:
        return

    def refuse(*args, **kwargs):
        raise AssertionError("test tried to reach the network")

    monkeypatch.setattr("urllib.request.urlopen", refuse)

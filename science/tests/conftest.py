"""Make the ``monza`` package importable (science/ on sys.path) and share fixtures."""
import sys
from pathlib import Path

import pytest

SCIENCE = Path(__file__).resolve().parents[1]
if str(SCIENCE) not in sys.path:
    sys.path.insert(0, str(SCIENCE))

from monza.params import load_params, vehicle_from  # noqa: E402
from monza.track import load_track  # noqa: E402


@pytest.fixture(scope="session")
def params():
    p, _ = load_params(use_calibration=False)
    return p


@pytest.fixture(scope="session")
def veh(params):
    return vehicle_from(params)


@pytest.fixture(scope="session")
def track(params):
    return load_track(params["sigmaKappa"]["value"])

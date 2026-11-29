import importlib
from collections.abc import Iterator

import pytest
from pytest import MonkeyPatch

import config.settings


@pytest.fixture
def restore_settings_module(monkeypatch: MonkeyPatch) -> Iterator[None]:
    yield
    monkeypatch.undo()
    importlib.reload(config.settings)

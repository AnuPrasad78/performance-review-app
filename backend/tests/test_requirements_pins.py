"""requirements.txt must pin every runtime dependency pyproject.toml declares.

The api image installs from requirements.txt alone, so a dependency added
only to pyproject.toml passes a local editable install yet crashes the
deployed app on import.
"""

import re
import tomllib
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent


def _name(requirement: str) -> str:
    return re.split(r"[\[=<>~!; ]", requirement.strip(), maxsplit=1)[0].lower().replace("_", "-")


def _pins(path: Path) -> dict[str, str]:
    pins: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line and not line.startswith("-"):
            pins[_name(line)] = line
    return pins


def test_every_pyproject_dependency_is_pinned_in_requirements() -> None:
    declared = tomllib.loads((BACKEND / "pyproject.toml").read_text(encoding="utf-8"))
    pinned = _pins(BACKEND / "requirements.txt")

    missing = [
        requirement
        for requirement in declared["project"]["dependencies"]
        if _name(requirement) not in pinned
    ]

    assert missing == [], f"add to requirements.txt: {missing}"


def test_pinned_versions_match_pyproject() -> None:
    declared = tomllib.loads((BACKEND / "pyproject.toml").read_text(encoding="utf-8"))
    pinned = _pins(BACKEND / "requirements.txt")

    mismatched = [
        (requirement, pinned[_name(requirement)])
        for requirement in declared["project"]["dependencies"]
        if "==" in requirement
        and _name(requirement) in pinned
        and requirement.split("==", 1)[1] != pinned[_name(requirement)].split("==", 1)[1]
    ]

    assert mismatched == [], f"pyproject.toml and requirements.txt disagree: {mismatched}"

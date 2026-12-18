"""AST-based architecture boundary tests enforcing Clean Architecture Dependency Rules."""

import ast
import sys
from pathlib import Path

import pytest

APP_ROOT = Path(__file__).resolve().parents[2] / "app"
DOMAIN_ROOT = APP_ROOT / "domain"
EXCEPTIONS_FILE = APP_ROOT / "core" / "exceptions.py"
SERVICES_ROOT = APP_ROOT / "services"
INFRASTRUCTURE_ROOT = APP_ROOT / "infrastructure"

FORBIDDEN_DOMAIN_TOP_LEVEL = {
    "alembic",
    "asyncpg",
    "fastapi",
    "httpx",
    "numpy",
    "pandas",
    "pydantic",
    "pydantic_settings",
    "requests",
    "scipy",
    "sqlalchemy",
    "starlette",
    "structlog",
    "uvicorn",
}

FORBIDDEN_SERVICES_IMPORTS = {
    "asyncpg",
    "fastapi",
    "httpx",
    "requests",
    "sqlalchemy",
    "starlette",
}

FORBIDDEN_INFRASTRUCTURE_IMPORTS = {
    "fastapi",
    "starlette",
}


def _iter_python_files(root: Path) -> list[Path]:
    return sorted(path for path in root.rglob("*.py") if "__pycache__" not in path.parts)


def _extract_imports(file_path: Path) -> list[str]:
    tree = ast.parse(file_path.read_text(encoding="utf-8"), filename=str(file_path))
    imports: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.append(alias.name)
        elif isinstance(node, ast.ImportFrom) and node.module is not None:
            imports.append(node.module)
    return imports


@pytest.mark.unit
def test_domain_imports_only_pure_python_stdlib_and_allowed_internal_modules() -> None:
    """Verify `app/domain/` imports only stdlib, `app.domain.*`, or `app.core.exceptions`."""
    violations: list[str] = []

    for py_file in _iter_python_files(DOMAIN_ROOT):
        rel = py_file.relative_to(APP_ROOT)
        for mod in _extract_imports(py_file):
            top_level = mod.split(".", maxsplit=1)[0]
            if top_level in FORBIDDEN_DOMAIN_TOP_LEVEL:
                violations.append(f"{rel}: forbidden third-party import '{mod}'")
                continue
            if top_level == "app":
                if not (
                    mod == "app.core.exceptions"
                    or mod == "app.domain"
                    or mod.startswith("app.domain.")
                ):
                    violations.append(f"{rel}: forbidden internal import '{mod}'")
                continue
            if top_level not in sys.stdlib_module_names:
                violations.append(f"{rel}: non-stdlib import '{mod}'")

    assert not violations, "Domain Dependency Rule violations:\n" + "\n".join(violations)


@pytest.mark.unit
def test_core_exceptions_is_pure_python_stdlib() -> None:
    """Verify `app/core/exceptions.py` stays 100% stdlib so `app.domain` can safely import it."""
    violations: list[str] = []
    for mod in _extract_imports(EXCEPTIONS_FILE):
        top_level = mod.split(".", maxsplit=1)[0]
        if top_level not in sys.stdlib_module_names:
            violations.append(f"core/exceptions.py: non-stdlib import '{mod}'")

    assert not violations, "core/exceptions.py purity violations:\n" + "\n".join(violations)


@pytest.mark.unit
def test_services_layer_dependency_boundaries() -> None:
    """Verify `app/services/` never imports web, DB driver, HTTP client, api, or infrastructure."""
    violations: list[str] = []
    for py_file in _iter_python_files(SERVICES_ROOT):
        rel = py_file.relative_to(APP_ROOT)
        for mod in _extract_imports(py_file):
            top_level = mod.split(".", maxsplit=1)[0]
            if top_level in FORBIDDEN_SERVICES_IMPORTS:
                violations.append(f"{rel}: forbidden import '{mod}'")
            elif mod.startswith(("app.api", "app.infrastructure")):
                violations.append(f"{rel}: forbidden outward layer import '{mod}'")

    assert not violations, "Services Dependency Rule violations:\n" + "\n".join(violations)


@pytest.mark.unit
def test_infrastructure_layer_dependency_boundaries() -> None:
    """Verify `app/infrastructure/` never imports FastAPI, Starlette, `api`, or `services`."""
    violations: list[str] = []
    for py_file in _iter_python_files(INFRASTRUCTURE_ROOT):
        rel = py_file.relative_to(APP_ROOT)
        for mod in _extract_imports(py_file):
            top_level = mod.split(".", maxsplit=1)[0]
            if top_level in FORBIDDEN_INFRASTRUCTURE_IMPORTS:
                violations.append(f"{rel}: forbidden import '{mod}'")
            elif mod.startswith(("app.api", "app.services")):
                violations.append(f"{rel}: forbidden upward layer import '{mod}'")

    assert not violations, "Infrastructure Dependency Rule violations:\n" + "\n".join(violations)


@pytest.mark.unit
def test_no_bare_except_anywhere_in_app() -> None:
    """Verify no bare `except:` clause exists anywhere inside `backend/app/`."""
    violations: list[str] = []
    for py_file in _iter_python_files(APP_ROOT):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.ExceptHandler) and node.type is None:
                rel = py_file.relative_to(APP_ROOT)
                violations.append(f"{rel}:{node.lineno}: bare except clause")

    assert not violations, "Bare except violations:\n" + "\n".join(violations)

"""employees — organizational/roster information for one person.

Auth stays OUT of this table by design (user_accounts arrives with the
role-gated admin feature); this row is only who someone *is*, not how
they sign in. Columns mirror the roster CSV the admin uploads (the 2026
master-data template's 19 columns).

Multi-value cells: since pr_0017 the leader-role columns and Current
Account / Project may hold several comma-separated values — lists join
with ", " (one space after each comma) so the filter and facet code can
split deterministically; the importer normalizes to that shape.
"""

import datetime

from sqlalchemy import Date, DateTime, Index, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class Employee(Base):
    __tablename__ = "employees"

    employee_id: Mapped[str] = mapped_column(String(50), primary_key=True)
    employee_name: Mapped[str] = mapped_column(String(150))
    email: Mapped[str] = mapped_column(String(255), unique=True)
    designation: Mapped[str | None] = mapped_column(String(150))
    location: Mapped[str | None] = mapped_column(String(150))
    org: Mapped[str | None] = mapped_column(String(150))
    business_unit: Mapped[str | None] = mapped_column(String(150))
    # The roster CSV's split pair (A8): what was once one merged
    # "Current Account / Project" cell is two columns; the migration copied
    # every stored merged value into current_account, so project starts
    # empty wherever the team has not re-uploaded yet. Both may hold
    # comma-separated lists since pr_0017.
    current_account: Mapped[str | None] = mapped_column(String(500))
    project: Mapped[str | None] = mapped_column(String(500))
    # Manager links are plain name columns in the current schema (not employee
    # references) — an accepted simplification, flagged for redesign later.
    # Each may hold several comma-separated names since pr_0017, each with a
    # mirrored email column that pairs positionally with the names.
    delivery_head: Mapped[str | None] = mapped_column(String(500))
    delivery_head_email: Mapped[str | None] = mapped_column(String(500))
    delivery_manager: Mapped[str | None] = mapped_column(String(500))
    delivery_manager_email: Mapped[str | None] = mapped_column(String(500))
    business_partner: Mapped[str | None] = mapped_column(String(500))
    business_partner_email: Mapped[str | None] = mapped_column(String(500))
    reporting_manager: Mapped[str | None] = mapped_column(String(500))
    reporting_manager_email: Mapped[str | None] = mapped_column(String(500))
    employment_status: Mapped[str | None] = mapped_column(String(50))
    # Legacy column: real seeded values live here, but the roster CSV does not
    # carry it, so roster writes never touch it (migration A3).
    joining_date: Mapped[datetime.date | None] = mapped_column(Date())
    created_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(), server_default=func.now()
    )
    updated_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(), server_default=func.now(), onupdate=func.now()
    )


# Every authenticated request resolves its identity through
# EmployeeRepository.get_by_email, which matches lower(email); the
# case-sensitive unique constraint cannot serve that predicate.
Index("idx_employees_email_lower", func.lower(Employee.email))

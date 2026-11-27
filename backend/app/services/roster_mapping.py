"""Translation between the roster CSV contract (RosterEmployeeOut) and the
employees table (Employee).

The name correspondences live in schemas.employee.ROSTER_ATTRIBUTES so every
layer can share them without reaching into models; this module adds the
object-level operations (build a model from a row, copy a row over a model,
rebuild a row from a model, diff a row against a model).

Since the roster split its merged "Current Account / Project" column (A8),
the Current Account and Project schema fields map to their own employees
columns one-to-one — the CSV header and the column names agree verbatim.
"""

from pydantic.alias_generators import to_camel

from app.models.employee import Employee
from app.schemas.employee import ROSTER_ATTRIBUTES, RosterEmployeeOut


def wire_field(schema_field: str) -> str:
    """The camelCase name the frontend receives for that schema field."""
    return to_camel(schema_field)


def to_employee(row: RosterEmployeeOut) -> Employee:
    """A fresh Employee carrying every rostered attribute of `row` — used for
    inserts; the caller owns persistence."""
    employee = Employee(employee_id=row.employee_id)
    copy_row(employee, row)
    return employee


def copy_row(employee: Employee, row: RosterEmployeeOut) -> None:
    """Write every rostered attribute of `row` onto `employee` — used for
    updates, where only a full overwrite decided by the admin is correct.
    employee_id is the model's own key and stays out of the loop; the apply
    step carries it as the row's (possibly new) PK next to the stored one.
    email is copied verbatim — matches are made case-insensitively, so this
    only normalizes the stored casing."""
    for schema_field, column in ROSTER_ATTRIBUTES:
        setattr(employee, column, getattr(row, schema_field))


def to_row(employee: Employee) -> RosterEmployeeOut:
    # CSV columns are required strings while the table columns are nullable;
    # an unset cell round-trips as its empty-string parse. joining_date is the
    # one date member: an unset value round-trips as None, not "".
    values: dict[str, object] = {}
    for schema_field, column in ROSTER_ATTRIBUTES:
        stored = getattr(employee, column)
        if schema_field == "joining_date":
            values[schema_field] = stored
        else:
            values[schema_field] = stored or ""
    return RosterEmployeeOut(employee_id=employee.employee_id, **values)


def changed_wire_fields(existing: Employee, incoming: RosterEmployeeOut) -> list[str]:
    """Wire (camelCase) names of the fields where the stored employee differs
    from the incoming row — the preview table shows exactly those. employee_id
    is diffed as a value change even though copy_row leaves it alone: email
    anchors the match, the CSV may still move the ID onto an updated employee."""
    diffed: tuple[tuple[str, str], ...] = (("employee_id", "employee_id"),) + ROSTER_ATTRIBUTES
    return [
        wire_field(schema_field)
        for schema_field, column in diffed
        # Both sides are normalized to "" when unset, so a stored row with a
        # blank cell and an incoming blank cell (or None date) diff as equal
        # — dates and strings alike — without per-field branches here.
        if (getattr(existing, column) or "") != (getattr(incoming, schema_field) or "")
    ]

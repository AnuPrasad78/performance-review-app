"""Who counts as a "Reporting Manager" — the Manager View's role rule.

A manager is a roster employee whose name another roster row names in its
reporting_manager column: the roster is the single source of the role, and
no flag or table is introduced for it. The match is case-insensitive and
whitespace-trimmed because roster name strings are not normalized upstream;
the employee's own row is excluded so someone who lists themselves as their
own reporting manager does not become their own manager view's subject.
"""

from app.repositories.employee_repository import EmployeeRepository


async def is_manager(
    manager_name: str,
    manager_employee_id: str,
    employee_repository: EmployeeRepository,
) -> bool:
    return await employee_repository.has_direct_reportees(
        manager_name, exclude_employee_id=manager_employee_id
    )

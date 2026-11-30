"""The reminder dispatch's in-process clock.

The scheduled reminder is a promise the server keeps by itself: an admin
can log out, close the browser and go home — the api process owns the
timer, and every interval it hands the service its turn through the very
same dispatch the cron endpoint drives (one schedule shape, one skip
rule, one code path).

Enabled when the dispatch token is configured — the same switch the HTTP
cron door reads, so deployments choose once: an external cron calling the
token-gated endpoint, or this process's own heartbeat (or both; the
dispatch's row status makes double delivery impossible to double-send).
"""

import asyncio
import logging

from app.core.config import Settings
from app.core.db import session_factory
from app.repositories.evaluation_repository import EvaluationRepository
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.reminder_receipt_repository import ReminderReceiptRepository
from app.repositories.review_cycle_repository import ReviewCycleRepository
from app.repositories.scheduled_reminder_repository import ScheduledReminderRepository
from app.services.notify import dispatch_due_reminders

logger = logging.getLogger(__name__)


async def _dispatch_pass(settings: Settings) -> None:
    """One turn of the clock: due reminders send, or the failure logs and
    the next tick retries — a stuck pass must never kill the loop."""
    async with session_factory()() as session:
        try:
            dispatched = await dispatch_due_reminders(
                scheduled_reminder_repository=ScheduledReminderRepository(session),
                employee_repository=EmployeeRepository(session),
                evaluation_repository=EvaluationRepository(session),
                cycle_repository=ReviewCycleRepository(session),
                reminder_receipt_repository=ReminderReceiptRepository(session),
                settings=settings,
            )
            await session.commit()
            if dispatched > 0:
                logger.info(
                    "Reminder dispatch pass sent %d scheduled batch(es).", dispatched
                )
        except Exception:
            await session.rollback()
            logger.exception("Reminder dispatch pass failed; retrying next tick.")


async def dispatch_loop(settings: Settings) -> None:
    logger.info(
        "Reminder dispatch loop started — checking every %s s.",
        settings.dispatch_interval_seconds,
    )
    while True:
        await asyncio.sleep(settings.dispatch_interval_seconds)
        await _dispatch_pass(settings)

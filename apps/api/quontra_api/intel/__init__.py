"""Autonomous market-intelligence loop.

Layers:
  * tools       - deterministic facts (indicators, structure, backtests, risk)
  * agents      - specialised reasoning over those facts, structured messages
  * orchestrator- bounded plan/investigate/decide cycle producing a Decision
  * guard       - mechanical execution safety (paper-only, limits, audit)
  * evaluation  - measured outcomes and accuracy accounting
"""

from .evaluation import accuracy_stats, evaluate_outcome
from .guard import REAL_EXECUTION_ENABLED, ExecutionGuard, Limits
from .orchestrator import analyze_intel

__all__ = [
    "REAL_EXECUTION_ENABLED",
    "ExecutionGuard",
    "Limits",
    "accuracy_stats",
    "analyze_intel",
    "evaluate_outcome",
]

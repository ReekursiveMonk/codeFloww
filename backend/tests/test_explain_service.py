"""Stage C: the /api/explain decision path."""
from __future__ import annotations

import pytest

from app.config import Limits, Settings
from app.models import ExplainRequest
from app.service import ExecutionService
from app.trace_schema import TraceInvalid
from tests.fakes import FakeSandbox


def service(**limits) -> ExecutionService:
    return ExecutionService(FakeSandbox(), Settings(limits=Limits(**limits)))


def test_every_step_is_explained(real_trace):
    result = service().explain(ExplainRequest(trace=real_trace))
    assert len(result.explanations) == len(real_trace["steps"])
    assert [e.index for e in result.explanations] == list(range(len(real_trace["steps"])))
    assert result.source == "rules", "nothing may claim an AI source unless AI produced it"


def test_a_single_step_can_be_requested(real_trace):
    result = service().explain(ExplainRequest(trace=real_trace, step_index=5))
    assert len(result.explanations) == 1
    assert result.explanations[0].index == 5
    assert result.explanations[0].details


def test_every_explanation_has_content(real_trace):
    for item in service().explain(ExplainRequest(trace=real_trace)).explanations:
        assert item.title and item.next
        assert item.details and all(d.strip() for d in item.details)


def test_a_step_outside_the_trace_is_refused(real_trace):
    with pytest.raises(TraceInvalid, match="outside this trace"):
        service().explain(ExplainRequest(trace=real_trace, step_index=10_000))
    with pytest.raises(TraceInvalid):
        service().explain(ExplainRequest(trace=real_trace, step_index=-1))


def test_a_foreign_trace_is_refused():
    with pytest.raises(TraceInvalid):
        service().explain(ExplainRequest(trace={"version": 1, "steps": [{"made": "up"}]}))


def test_an_oversized_trace_is_refused(real_trace):
    with pytest.raises(TraceInvalid, match="larger than"):
        service(max_trace_bytes=10_000).explain(ExplainRequest(trace=real_trace))


def test_explaining_does_not_modify_the_trace(real_trace):
    import copy
    before = copy.deepcopy(real_trace)
    service().explain(ExplainRequest(trace=real_trace))
    assert real_trace == before, "an explanation must never alter the execution data"

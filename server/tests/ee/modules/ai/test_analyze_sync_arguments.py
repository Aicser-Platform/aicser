"""Non-streaming Ask passes only arguments the orchestrator takes (a missing one failed every agent question)."""

import ast
import inspect


def test_execute_takes_what_analyze_sync_sends():
    from ee.modules.ai.services import analyze_service as A
    from ee.modules.ai.services.langgraph_orchestrator import LangGraphMultiAgentOrchestrator as O

    tree = ast.parse(inspect.getsource(A))
    sent = {k.arg for n in ast.walk(tree) if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
            and n.func.attr == "execute" and isinstance(n.func.value, ast.Name) and n.func.value.id == "orchestrator"
            for k in n.keywords if k.arg}
    assert sent and sent <= set(inspect.signature(O.execute).parameters)

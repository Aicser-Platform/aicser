"""What a person reads when the model fails: what happened and what to do, never a bare 'Temporary error'."""
from ee.modules.ai.services import litellm_service as LS


def test_too_long_for_the_model_says_what_to_do_and_is_not_retried():
    err = ("litellm.BadRequestError: OpenAIException - the request exceeds the available context size, "
           "try increasing it")  # llama.cpp's wording
    assert LS._user_facing_error_message(err, 400) == LS.CONTEXT_TOO_LONG
    assert LS._try_later(err, 400) is False


def test_a_slow_model_is_named_as_slow():
    msg = LS._user_facing_error_message("litellm.Timeout: Request timed out after 180s")
    assert "took too long" in msg

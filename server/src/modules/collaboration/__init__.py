"""CE shim: redirect src.modules.collaboration.* to ee/modules/collaboration/ when EE is enabled."""
import os

from src.core.edition import is_ee_enabled

_ee_path = os.path.normpath(
    os.path.join(os.path.dirname(__file__), "..", "..", "..", "ee", "modules", "collaboration")
)

if is_ee_enabled() and os.path.isdir(_ee_path):
    __path__ = [_ee_path]

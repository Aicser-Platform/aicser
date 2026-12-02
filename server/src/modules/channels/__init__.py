"""CE shim: redirect src.modules.channels.* to ee/modules/channels/ (team channels and direct messages) when EE is present."""
import os as _os

from src.core.edition import is_ee_enabled

_ee_path = _os.path.normpath(_os.path.join(_os.path.dirname(__file__), "..", "..", "..", "ee", "modules", "channels"))
if is_ee_enabled() and _os.path.isdir(_ee_path):
    __path__ = [_ee_path]

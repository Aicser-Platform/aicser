"""CE shim: redirect src.modules.domains.* to ee/modules/domains/ (an organization's domains, the addresses of its
public pages, and mail as its domain) when EE is present."""
import os as _os

from src.core.edition import is_ee_enabled

_ee_path = _os.path.normpath(_os.path.join(_os.path.dirname(__file__), "..", "..", "..", "ee", "modules", "domains"))
if is_ee_enabled() and _os.path.isdir(_ee_path):
    __path__ = [_ee_path]

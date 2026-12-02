"""Who signs a frozen version, and in what order.

The rules the record is built to meet are the ones electronic-signature laws share
(Singapore ETA, Malaysia Electronic Commerce Act, Thailand ETA, Vietnam's electronic
transaction law, Indonesia's ITE law, the US ESIGN Act, the EU eIDAS simple electronic
signature): the person intends to sign, they are identified, the mark is tied to one
document, and a later change is visible. A thumbprint here is ink, not a stored biometric.
This is not a digital certificate from a government-licensed certification authority.
"""

from __future__ import annotations

import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from src.modules.office_files.fields import FIELD_ID, removed, text_of
from src.modules.office_files.seals import MARKS

# The sender and every party confirm this sentence. The three wordings are the
# English, Khmer and Vietnamese text in the product; any of them is a valid consent.
# The current terms, then the earlier wording (signatures made under it stay valid).
TERMS = (
    "Signing terms. I agree to sign this document electronically and to receive it as an electronic record. My signature, stamp or thumbprint image applies to this version only; a later edit is a new, unsigned version. The document, the signer, the time and the method used to identify me are kept as evidence, and everyone who can open the document can see my mark. The image is never used to identify me by biometrics. This is an electronic signature, not a certificate from a licensed certification authority. Some documents, such as land transfers, wills, and certain family or court papers, may still require such a certificate or a signature on paper.",
    "លក្ខខណ្ឌចុះហត្ថលេខា។ ខ្ញុំយល់ព្រមចុះហត្ថលេខាលើឯកសារនេះតាមអេឡិចត្រូនិក និងទទួលវាជាកំណត់ត្រាអេឡិចត្រូនិក។ ហត្ថលេខា ត្រា ឬរូបស្នាមមេដៃរបស់ខ្ញុំអនុវត្តចំពោះកំណែនេះតែប៉ុណ្ណោះ ការកែប្រែក្រោយមកគឺជាកំណែថ្មីដែលមិនទាន់ចុះហត្ថលេខា។ ឯកសារ អ្នកចុះហត្ថលេខា ពេលវេលា និងវិធីបញ្ជាក់អត្តសញ្ញាណត្រូវបានរក្សាទុកជាភស្តុតាង ហើយអ្នកដែលអាចបើកឯកសារអាចឃើញស្លាករបស់ខ្ញុំ។ រូបភាពនេះមិនត្រូវបានប្រើដើម្បីកំណត់អត្តសញ្ញាណតាមជីវមាត្រទេ។ នេះជាហត្ថលេខាអេឡិចត្រូនិក មិនមែនវិញ្ញាបនបត្រពីអាជ្ញាធរបញ្ជាក់ដែលមានអាជ្ញាប័ណ្ណទេ។ ឯកសារខ្លះ ដូចជាការផ្ទេរដី មតកសាសន៍ និងឯកសារគ្រួសារ ឬតុលាការមួយចំនួន អាចនៅតែត្រូវការវិញ្ញាបនបត្រនោះ ឬហត្ថលេខាលើក្រដាស។",
    "Điều khoản ký. Tôi đồng ý ký tài liệu này bằng điện tử và nhận nó dưới dạng hồ sơ điện tử. Chữ ký, con dấu hoặc hình vân tay của tôi chỉ áp dụng cho phiên bản này; chỉnh sửa sau đó là một phiên bản mới, chưa ký. Tài liệu, người ký, thời điểm và cách xác định danh tính được lưu làm bằng chứng, và mọi người mở được tài liệu đều thấy dấu của tôi. Hình ảnh không bao giờ được dùng để nhận dạng sinh trắc học. Đây là chữ ký điện tử, không phải chứng thư của tổ chức chứng thực được cấp phép. Một số giấy tờ, như chuyển nhượng đất, di chúc và một số giấy tờ gia đình hoặc tòa án, có thể vẫn cần chứng thư đó hoặc chữ ký trên giấy.",
)
DISCLOSURES = frozenset(
    {
        *TERMS,
        "I agree to use an electronic record for this document. My mark is my electronic signature on this exact version. A copied picture does not sign anything else. A thumbprint here is ink I place, not a fingerprint that is stored or matched. This record is kept with the document and the audit trail. It is not a digital certificate from a government-licensed certification authority. Some acts still need that certificate or a signature on paper, including in many places a transfer of land, a will, and certain family or court documents.",
        "ខ្ញុំយល់ព្រមប្រើកំណត់ត្រាអេឡិចត្រូនិកសម្រាប់ឯកសារនេះ។ ស្លាកសញ្ញារបស់ខ្ញុំគឺជាហត្ថលេខាអេឡិចត្រូនិករបស់ខ្ញុំលើកំណែនេះ។ រូបដែលចម្លងមកមិនចុះហត្ថលេខាអ្វីផ្សេងទេ។ ស្នាមមេដៃនៅទីនេះគឺជាទឹកខ្មៅដែលខ្ញុំដាក់ មិនមែនជាស្នាមម្រាមដៃដែលត្រូវរក្សាទុក ឬផ្គូផ្គងទេ។ កំណត់ត្រានេះត្រូវបានរក្សាជាមួយឯកសារ និងកំណត់ហេតុសវនកម្ម។ វាមិនមែនជាវិញ្ញាបនបត្រឌីជីថលពីអាជ្ញាធរបញ្ជាក់ដែលរដ្ឋផ្តល់អាជ្ញាប័ណ្ណទេ។ ទង្វើខ្លះនៅតែត្រូវការវិញ្ញាបនបត្រនោះ ឬហត្ថលេខាលើក្រដាស រួមទាំងនៅកន្លែងជាច្រើន ការផ្ទេរដី ឆន្ទៈចុងក្រោយ និងឯកសារគ្រួសារ ឬតុលាការមួយចំនួន។",
        "Tôi đồng ý dùng một hồ sơ điện tử cho tài liệu này. Dấu của tôi là chữ ký điện tử của tôi trên đúng phiên bản này. Một hình sao chép không ký được việc gì khác. Vân tay ở đây là mực tôi đặt, không phải vân tay được lưu hay đối chiếu. Hồ sơ này được giữ cùng tài liệu và nhật ký kiểm tra. Đây không phải chứng thư số của một tổ chức chứng thực được nhà nước cấp phép. Một số giao dịch vẫn cần chứng thư đó hoặc chữ ký trên giấy, ở nhiều nơi gồm chuyển nhượng đất, di chúc, và một số giấy tờ gia đình hoặc tòa án.",
    }
)

ORDERS = frozenset({"sequential", "parallel"})
MAX_PARTIES = 12
CODE_MINUTES = 10
CODE_SEND_LIMIT = 5
CODE_FAIL_LIMIT = 5
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def accept_disclosure(text: str) -> str:
    """The consent sentence, unchanged, or empty when it is not one we show."""
    sentence = (text or "").strip()
    return sentence if sentence in DISCLOSURES else ""


def clean_party(raw: dict) -> dict | None:
    """A party the sender named: a name, an email, and which mark they will apply."""
    name = str(raw.get("name") or "").strip()[:200]
    email = str(raw.get("email") or "").strip().lower()[:200]
    mark = str(raw.get("mark") or "sign")
    if not name or not _EMAIL.match(email) or mark not in MARKS:
        return None
    field = str(raw.get("field_id") or "").strip()
    return {"name": name, "email": email, "mark": mark, "field_id": field if FIELD_ID.match(field) else None}


def open_turns(parties: list[dict], order: str) -> None:
    """Whose turn it is. In order, only the earliest person still waiting. All at once, everyone waiting."""
    waiting = [p for p in parties if p["status"] in ("pending", "current")]
    waiting.sort(key=lambda p: p["position"])
    if order == "parallel":
        for party in waiting:
            party["status"] = "current"
        return
    for index, party in enumerate(waiting):
        party["status"] = "current" if index == 0 else "pending"


def finish(parties: list[dict], order: str) -> str:
    """The request status after a party has signed or declined."""
    if any(p["status"] == "declined" for p in parties):
        return "declined"
    if parties and all(p["status"] == "signed" for p in parties):
        return "completed"
    open_turns(parties, order)
    return "sent"


def mask_email(email: str) -> str:
    """Enough of an address to recognize it, without handing the whole address to every reader."""
    local, _, domain = (email or "").partition("@")
    if not domain:
        return ""
    head = local[:1]
    return f"{head}***@{domain}"


def new_token() -> tuple[str, str]:
    """A guest link secret, and the hash that is all we store."""
    raw = secrets.token_urlsafe(32)
    return raw, hashlib.sha256(raw.encode()).hexdigest()


def token_hash(raw: str) -> str:
    return hashlib.sha256((raw or "").encode()).hexdigest()


def new_code() -> tuple[str, str, datetime]:
    """A six-digit code, its hash, and when it stops working."""
    code = f"{secrets.randbelow(1_000_000):06d}"
    return code, hashlib.sha256(code.encode()).hexdigest(), datetime.now(timezone.utc) + timedelta(minutes=CODE_MINUTES)


def code_matches(stored: str | None, offered: str, expires_at: datetime | None, now: datetime | None = None) -> bool:
    """The code is the one we sent, and it has not expired."""
    if not stored or not expires_at:
        return False
    moment = now or datetime.now(timezone.utc)
    expiry = expires_at if expires_at.tzinfo else expires_at.replace(tzinfo=timezone.utc)
    if moment > expiry:
        return False
    offered_hash = hashlib.sha256((offered or "").strip().encode()).hexdigest()
    return secrets.compare_digest(stored, offered_hash)


def plain_text(body: Any) -> str:
    """The words of a document, so a guest can read the version they are signing."""
    parts: list[str] = []

    def walk(node: Any) -> None:
        if isinstance(node, list):
            for child in node:
                walk(child)
            return
        if not isinstance(node, dict):
            return
        if node.get("type") == "text" and not removed(node):
            parts.append(str(node.get("text") or ""))
        elif node.get("type") == "smartField":
            parts.append(text_of(node.get("attrs") or {}))
        walk(node.get("content") or [])
        if node.get("type") in ("paragraph", "heading"):
            parts.append("\n")

    content = body.get("content") if isinstance(body, dict) else body
    walk(content)
    return "".join(parts).strip()[:20000]


def guest_link(base: str, token: str) -> str:
    return f"{base.rstrip('/')}/shared/sign/{token}"

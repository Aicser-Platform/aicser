"""
Object storage service for user profile avatar uploads.
Stores images under orgs/<org_id>/users/<user_id>/avatars/avatar.webp.
"""

import asyncio
import io
import logging
import os
from datetime import datetime, timezone, timedelta
from typing import Optional
from urllib.parse import quote, unquote, urlparse

import boto3
from azure.core.exceptions import AzureError, ResourceNotFoundError
from azure.identity import DefaultAzureCredential
from azure.storage.blob import (
    BlobServiceClient,
    BlobSasPermissions,
    ContentSettings,
    generate_blob_sas,
)
from botocore.config import Config
from botocore.exceptions import ClientError
from PIL import Image

logger = logging.getLogger(__name__)


def is_avatar_data_uri(avatar_url: str) -> bool:
    """Return True for CE avatars stored directly in users.avatar_url."""
    return avatar_url.startswith("data:image/")


def _s3_env_config() -> dict:
    return {
        "provider": os.getenv("S3_PROVIDER", "aws").strip() or "aws",
        "endpoint_url": os.getenv("S3_ENDPOINT_URL", "").strip(),
        "access_key_id": os.getenv("S3_ACCESS_KEY_ID", "").strip(),
        "secret_access_key": os.getenv("S3_SECRET_ACCESS_KEY", "").strip(),
        "bucket_name": os.getenv("S3_BUCKET_NAME", "").strip(),
        "region": os.getenv("S3_REGION", "us-east-1").strip() or "us-east-1",
    }


def _s3_client_from_config(config: dict):
    endpoint_url = config.get("endpoint_url") or None
    addressing_style = "path" if endpoint_url else "virtual"
    return boto3.client(
        "s3",
        endpoint_url=endpoint_url,
        aws_access_key_id=config.get("access_key_id"),
        aws_secret_access_key=config.get("secret_access_key"),
        region_name=config.get("region") or "us-east-1",
        config=Config(s3={"addressing_style": addressing_style}),
    )


def _s3_public_url(object_key: str, config: dict) -> str:
    bucket = config["bucket_name"]
    endpoint_url = (config.get("endpoint_url") or "").rstrip("/")
    encoded_key = quote(object_key, safe="/")
    if endpoint_url:
        return f"{endpoint_url}/{bucket}/{encoded_key}"
    region = config.get("region") or "us-east-1"
    return f"https://{bucket}.s3.{region}.amazonaws.com/{encoded_key}"


def _s3_key_from_url(avatar_url: str, config: dict) -> Optional[str]:
    bucket = config.get("bucket_name") or ""
    if not bucket:
        return None

    parsed = urlparse(avatar_url)
    endpoint_url = (config.get("endpoint_url") or "").rstrip("/")

    if endpoint_url:
        endpoint = urlparse(endpoint_url)
        expected_prefix = f"/{bucket}/"
        if parsed.netloc == endpoint.netloc and parsed.path.startswith(expected_prefix):
            return unquote(parsed.path[len(expected_prefix):])
        return None

    host = parsed.netloc
    virtual_prefix = f"{bucket}.s3."
    if host.startswith(virtual_prefix) and parsed.path.startswith("/"):
        return unquote(parsed.path.lstrip("/"))

    path_prefix = f"/{bucket}/"
    if host.startswith("s3.") and parsed.path.startswith(path_prefix):
        return unquote(parsed.path[len(path_prefix):])

    return None


def generate_avatar_s3_url(
    avatar_url: str, expiry_hours: int = 1, config: dict | None = None
) -> str:
    """Return a presigned S3 URL for a stored avatar URL when S3 is configured."""
    config = {**_s3_env_config(), **(config or {})}
    if not all(
        [config["access_key_id"], config["secret_access_key"], config["bucket_name"]]
    ):
        return avatar_url

    object_key = _s3_key_from_url(avatar_url, config)
    if not object_key:
        return avatar_url

    try:
        client = _s3_client_from_config(config)
        return client.generate_presigned_url(
            "get_object",
            Params={"Bucket": config["bucket_name"], "Key": object_key},
            ExpiresIn=max(60, int(expiry_hours * 3600)),
        )
    except Exception as exc:
        logger.warning("S3 avatar presign skipped: %s", exc)
        return avatar_url


def generate_avatar_sas_url(avatar_url: str, expiry_hours: int = 1) -> str:
    """
    Return a time-limited SAS URL for a private avatar blob.

    Pure crypto operation — reads env vars directly and does NOT open any
    network connection to Azure Storage.  Safe to call even in environments
    where DefaultAzureCredential is not configured.

    Returns the original URL unchanged if any required env var is missing.
    """
    if is_avatar_data_uri(avatar_url):
        return avatar_url

    s3_url = generate_avatar_s3_url(avatar_url, expiry_hours=expiry_hours)
    if s3_url != avatar_url:
        return s3_url

    account_key = os.getenv("AZURE_STORAGE_ACCOUNT_KEY", "")
    container_name = os.getenv("AZURE_STORAGE_CONTAINER_NAME", "")
    account_url = os.getenv("AZURE_STORAGE_ACCOUNT_URL", "").rstrip("/")

    # Derive account name from env var or parse it from the account URL.
    # URL format: https://<account_name>.blob.core.windows.net
    account_name = os.getenv("AZURE_STORAGE_ACCOUNT_NAME", "")
    if not account_name and account_url:
        try:
            host = account_url.split("//", 1)[1].split("/")[0]  # e.g. aicserstaging.blob.core.windows.net
            account_name = host.split(".")[0]
        except (IndexError, AttributeError):
            pass

    if not all([account_name, account_key, container_name, account_url]):
        logger.warning("SAS generation skipped: one or more Azure storage env vars are missing")
        return avatar_url

    prefix = f"{account_url}/{container_name}/"
    if not avatar_url.startswith(prefix):
        logger.warning(f"SAS generation skipped: URL does not match expected prefix '{prefix}'")
        return avatar_url

    blob_name = avatar_url[len(prefix):]
    expiry = datetime.now(timezone.utc) + timedelta(hours=expiry_hours)
    sas_token = generate_blob_sas(
        account_name=account_name,
        container_name=container_name,
        blob_name=blob_name,
        account_key=account_key,
        permission=BlobSasPermissions(read=True),
        expiry=expiry,
    )
    return f"{account_url}/{container_name}/{blob_name}?{sas_token}"


ALLOWED_CONTENT_TYPES = {
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
}


MAX_AVATAR_SIZE_BYTES = 5 * 1024 * 1024  # 5 MB
AVATAR_MAX_DIMENSION = 256  # px — longest side capped at this
AVATAR_WEBP_QUALITY = 85  # 0-100; 85 is a good size/quality balance


def compress_image_to_webp(file_content: bytes) -> bytes:
    """Resize image to AVATAR_MAX_DIMENSION and convert to WebP. CE-safe (no Azure dep)."""
    with Image.open(io.BytesIO(file_content)) as img:
        if img.mode == "P":
            img = img.convert("RGBA")
        elif img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGB")
        img.thumbnail((AVATAR_MAX_DIMENSION, AVATAR_MAX_DIMENSION), Image.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="WEBP", quality=AVATAR_WEBP_QUALITY, method=6)
        return buf.getvalue()


async def resolve_storage_backend() -> tuple[str, Optional[dict]]:
    """Resolve which blob storage backend (if any) is configured for
    avatar/logo image uploads: '' (Azure default), 'postgresql', or 's3'.

    Checks the STORAGE_BACKEND env var first, then the runtime system-
    settings override (which can flip a self-host deployment's backend
    without a redeploy). Extracted from upload_avatar's own inline version
    of this so upload_organization_logo can honor the exact same "no cloud
    storage configured -> compressed data URI" fallback instead of the two
    features drifting apart (logo upload used to skip this check entirely
    and just hard-503 - see upload_organization_logo's own comment).

    Returns (backend, s3_config) - s3_config is only populated when
    backend == "s3" (the config S3AvatarStorageService needs).
    """
    storage_backend = os.getenv("STORAGE_BACKEND", "").strip().lower()
    storage_config: Optional[dict] = None
    try:
        from src.core.system_settings.runtime_config import get_effective_storage_config

        effective_storage = await get_effective_storage_config()
        effective_backend = str(effective_storage.get("backend") or "").strip().lower()
        if effective_storage.get("enabled") and effective_backend:
            storage_backend = effective_backend
            if effective_backend == "s3":
                storage_config = effective_storage
    except Exception:
        logger.debug(
            "Runtime storage config unavailable; using env storage backend",
            exc_info=True,
        )
    return storage_backend, storage_config


class AvatarStorageService:
    """Azure Blob Storage service for profile avatar images."""

    def __init__(self) -> None:
        account_url = os.getenv("AZURE_STORAGE_ACCOUNT_URL", "")
        if not account_url:
            raise ValueError("AZURE_STORAGE_ACCOUNT_URL environment variable is required")

        container_name = os.getenv("AZURE_STORAGE_CONTAINER_NAME", "")
        if not container_name:
            raise ValueError("AZURE_STORAGE_CONTAINER_NAME environment variable is required")

        self.account_url = account_url.rstrip("/")
        self.container_name = container_name
        self.account_name = os.getenv("AZURE_STORAGE_ACCOUNT_NAME", "")
        self.account_key = os.getenv("AZURE_STORAGE_ACCOUNT_KEY", "")

        self.blob_service_client = BlobServiceClient(
            account_url=account_url,
            credential=DefaultAzureCredential(),
        )
        self._ensure_container_exists()

    # ── internal helpers ─────────────────────────────────────────────────────

    def _ensure_container_exists(self) -> None:
        try:
            container_client = self.blob_service_client.get_container_client(self.container_name)
            if not container_client.exists():
                container_client.create_container()
                logger.info(f"✅ Created Azure Blob Storage container: {self.container_name}")
            else:
                logger.debug(f"Container {self.container_name} already exists")
        except AzureError as e:
            logger.error(f"❌ Failed to ensure container exists: {str(e)}")
            raise

    def _compress_to_webp(self, file_content: bytes) -> bytes:
        """Resize to AVATAR_MAX_DIMENSION and convert to WebP."""
        with Image.open(io.BytesIO(file_content)) as img:
            # Palette mode → RGBA to preserve transparency; everything else → RGB
            if img.mode == "P":
                img = img.convert("RGBA")
            elif img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGB")

            img.thumbnail((AVATAR_MAX_DIMENSION, AVATAR_MAX_DIMENSION), Image.LANCZOS)

            buf = io.BytesIO()
            img.save(buf, format="WEBP", quality=AVATAR_WEBP_QUALITY, method=6)
            return buf.getvalue()

    def _generate_user_blob_name(self, org_id: str, user_id: str) -> str:
        return f"orgs/{org_id}/users/{user_id}/avatars/avatar.webp"

    def _generate_org_blob_name(self, org_id: str) -> str:
        return f"orgs/{org_id}/avatars/avatar.webp"

    def _blob_name_from_url(self, avatar_url: str) -> Optional[str]:
        """Extract blob name from a previously stored avatar URL."""
        prefix = f"{self.account_url}/{self.container_name}/"
        if avatar_url.startswith(prefix):
            return avatar_url[len(prefix):]
        return None

    def generate_sas_url(self, avatar_url: str, expiry_hours: int = 1) -> str:
        """
        Return a time-limited SAS URL for a private blob.

        Falls back to the original URL if account credentials are not
        available (e.g. in local dev without a real storage account).
        """
        if not self.account_name or not self.account_key:
            logger.warning("SAS generation skipped: AZURE_STORAGE_ACCOUNT_NAME/KEY not set")
            return avatar_url

        blob_name = self._blob_name_from_url(avatar_url)
        if not blob_name:
            return avatar_url

        expiry = datetime.now(timezone.utc) + timedelta(hours=expiry_hours)
        sas_token = generate_blob_sas(
            account_name=self.account_name,
            container_name=self.container_name,
            blob_name=blob_name,
            account_key=self.account_key,
            permission=BlobSasPermissions(read=True),
            expiry=expiry,
        )
        return f"{self.account_url}/{self.container_name}/{blob_name}?{sas_token}"

    # ── public API ───────────────────────────────────────────────────────────

    async def upload_avatar(
        self,
        file_content: bytes,
        org_id: str,
        content_type: str,
        user_id: Optional[str] = None,
    ) -> str:
        """
        Validate and upload a profile avatar image.

        Pass user_id for a user avatar (orgs/{org_id}/users/{user_id}/avatars/avatar.webp).
        Omit user_id for an org avatar (orgs/{org_id}/avatars/avatar.webp).

        Returns the public URL of the stored blob.
        Raises ValueError for invalid type/size, AzureError on storage failure.
        """
        if content_type not in ALLOWED_CONTENT_TYPES:
            raise ValueError(
                f"Unsupported image type '{content_type}'. "
                f"Allowed: {', '.join(sorted(ALLOWED_CONTENT_TYPES))}"
            )

        if len(file_content) > MAX_AVATAR_SIZE_BYTES:
            raise ValueError(
                f"File too large ({len(file_content)} bytes). "
                f"Maximum is {MAX_AVATAR_SIZE_BYTES} bytes (5 MB)."
            )

        blob_name = (
            self._generate_user_blob_name(org_id, user_id)
            if user_id
            else self._generate_org_blob_name(org_id)
        )

        # Resize and convert to WebP regardless of the original format
        webp_content = await asyncio.to_thread(self._compress_to_webp, file_content)
        logger.info(
            "🖼️ Avatar compressed: %d bytes → %d bytes (WebP)",
            len(file_content),
            len(webp_content),
        )

        try:
            blob_client = self.blob_service_client.get_blob_client(
                container=self.container_name,
                blob=blob_name,
            )

            def _upload() -> None:
                metadata = {"org_id": org_id}
                if user_id:
                    metadata["user_id"] = user_id
                blob_client.upload_blob(
                    data=webp_content,
                    content_settings=ContentSettings(content_type="image/webp"),
                    metadata=metadata,
                    overwrite=True,
                )

            await asyncio.to_thread(_upload)

            public_url = f"{self.account_url}/{self.container_name}/{blob_name}"
            logger.info(f"✅ Avatar uploaded: {blob_name}")
            return public_url

        except AzureError as e:
            logger.error(f"❌ Failed to upload avatar: {str(e)}")
            raise

    async def delete_avatar(self, avatar_url: str) -> bool:
        """
        Delete a previously stored avatar blob by its URL.
        Returns True if deleted, False if the blob didn't exist.
        """
        blob_name = self._blob_name_from_url(avatar_url)
        if not blob_name:
            logger.warning(f"⚠️ Cannot parse blob name from URL: {avatar_url}")
            return False

        try:
            blob_client = self.blob_service_client.get_blob_client(
                container=self.container_name,
                blob=blob_name,
            )

            exists = await asyncio.to_thread(blob_client.exists)
            if not exists:
                logger.warning(f"⚠️ Avatar blob not found for deletion: {blob_name}")
                return False

            await asyncio.to_thread(blob_client.delete_blob)
            logger.info(f"✅ Deleted avatar: {blob_name}")
            return True

        except ResourceNotFoundError:
            logger.warning(f"⚠️ Avatar blob not found for deletion: {blob_name}")
            return False
        except AzureError as e:
            logger.error(f"❌ Failed to delete avatar blob: {str(e)}")
            raise


class S3AvatarStorageService:
    """S3-compatible storage service for profile avatar images."""

    def __init__(self, config: dict | None = None) -> None:
        resolved = {**_s3_env_config(), **(config or {})}
        if not all(
            [resolved["access_key_id"], resolved["secret_access_key"], resolved["bucket_name"]]
        ):
            raise ValueError(
                "S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, and S3_BUCKET_NAME are required"
            )

        self.config = resolved
        self.bucket_name = resolved["bucket_name"]
        self._client = _s3_client_from_config(resolved)

    def _compress_to_webp(self, file_content: bytes) -> bytes:
        return compress_image_to_webp(file_content)

    def _generate_user_blob_name(self, org_id: str, user_id: str) -> str:
        return f"orgs/{org_id}/users/{user_id}/avatars/avatar.webp"

    def _generate_org_blob_name(self, org_id: str) -> str:
        return f"orgs/{org_id}/avatars/logo.webp"

    async def upload_avatar(
        self,
        file_content: bytes,
        org_id: str,
        content_type: str,
        user_id: Optional[str] = None,
    ) -> str:
        if content_type not in ALLOWED_CONTENT_TYPES:
            raise ValueError(
                f"Unsupported image type '{content_type}'. "
                f"Allowed: {', '.join(sorted(ALLOWED_CONTENT_TYPES))}"
            )

        if len(file_content) > MAX_AVATAR_SIZE_BYTES:
            raise ValueError(
                f"File too large ({len(file_content)} bytes). Maximum is {MAX_AVATAR_SIZE_BYTES} bytes (5 MB)."
            )

        object_key = (
            self._generate_user_blob_name(org_id, user_id)
            if user_id
            else self._generate_org_blob_name(org_id)
        )
        webp_content = await asyncio.to_thread(self._compress_to_webp, file_content)

        def _put() -> None:
            metadata = {"org_id": org_id}
            if user_id:
                metadata["user_id"] = user_id
            self._client.put_object(
                Bucket=self.bucket_name,
                Key=object_key,
                Body=webp_content,
                ContentType="image/webp",
                Metadata=metadata,
            )

        try:
            await asyncio.to_thread(_put)
            public_url = _s3_public_url(object_key, self.config)
            logger.info("✅ Avatar uploaded to S3: %s", object_key)
            return public_url
        except ClientError as exc:
            logger.error("❌ Failed to upload S3 avatar %s: %s", object_key, exc)
            raise

    async def delete_avatar(self, avatar_url: str) -> bool:
        object_key = _s3_key_from_url(avatar_url, self.config)
        if not object_key:
            logger.warning("⚠️ Cannot parse S3 object key from URL: %s", avatar_url)
            return False

        def _delete() -> bool:
            self._client.delete_object(Bucket=self.bucket_name, Key=object_key)
            return True

        try:
            result = await asyncio.to_thread(_delete)
            logger.info("✅ Deleted S3 avatar: %s", object_key)
            return result
        except ClientError as exc:
            logger.error("❌ Failed to delete S3 avatar %s: %s", object_key, exc)
            raise


async def display_url(avatar_url: Optional[str]) -> Optional[str]:
    """The URL a browser can show for a stored avatar: data URIs as they are, stored objects signed for an hour (S3
    when the runtime storage is S3, Azure otherwise). Used wherever people's pictures are shown."""
    if not avatar_url or is_avatar_data_uri(avatar_url):
        return avatar_url
    try:
        from src.core.system_settings.runtime_config import get_effective_storage_config

        storage_config = await get_effective_storage_config()
        if storage_config.get("enabled") and str(storage_config.get("backend") or "").strip().lower() == "s3":
            return generate_avatar_s3_url(avatar_url, config=storage_config)
    except Exception:  # noqa: BLE001 - fall back to the env/default resolver
        logger.debug("Runtime avatar storage config unavailable; using env/default URL resolver", exc_info=True)
    return generate_avatar_sas_url(avatar_url)


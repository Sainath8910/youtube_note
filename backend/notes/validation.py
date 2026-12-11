import base64
import binascii
import ipaddress
import math
import re
from io import BytesIO
from urllib.parse import urlsplit

from PIL import Image, UnidentifiedImageError
from PIL.Image import DecompressionBombError

from rest_framework import serializers

MAX_DOCUMENT_BYTES = 20 * 1024 * 1024
MAX_BLOCKS = 500
MAX_BLOCK_CONTENT_CHARS = 100_000
MAX_BLOCK_ID_CHARS = 128
MAX_HEADING_CHARS = 500
MAX_PARAGRAPH_CHARS = 5_000
MAX_LIST_CHARS = 5_000
MAX_CODE_CHARS = 20_000
MAX_URL_CHARS = 2048
MAX_RESOURCE_TITLE_CHARS = 500
MAX_RESOURCE_DESCRIPTION_CHARS = 1000
MAX_IMAGE_DESCRIPTION_CHARS = 500
MAX_TABLE_ROWS = 20
MAX_TABLE_COLUMNS = 12
MAX_TABLE_CELL_CHARS = 500
MAX_CHECKLIST_ITEMS = 500
MAX_CHECKLIST_ITEM_CHARS = 500
MAX_LIST_ITEMS = 500
MAX_IMAGE_DATA_URI_BYTES = 5 * 1024 * 1024
MAX_IMAGE_PIXELS = 40_000_000
MAX_IMAGE_DIMENSION = 10_000
SUPPORTED_IMAGE_MIME_TYPES = {"image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"}

BLOCK_TYPES = {
    "paragraph", "heading", "equation", "timestamp", "page_position",
    "image", "url", "code", "command", "bullet_list", "numbered_list",
    "table", "checklist", "screenshot",
}

DATA_URI_PATTERN = re.compile(
    r"^data:(image/(?:png|jpeg|jpg|gif|webp|bmp));base64,([A-Za-z0-9+/]*={0,2})$",
    re.IGNORECASE,
)


def validate_external_url(value, field_name="URL"):
    if not isinstance(value, str) or not value:
        raise serializers.ValidationError(f"{field_name} must be a valid HTTP or HTTPS URL.")
    try:
        parsed = urlsplit(value)
    except ValueError:
        raise serializers.ValidationError(f"{field_name} must be a valid HTTP or HTTPS URL.") from None
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or len(value) > 2048
    ):
        raise serializers.ValidationError(f"{field_name} must be a public HTTP or HTTPS URL.")
    hostname = parsed.hostname.lower()
    blocked_names = {"localhost", "0.0.0.0"}
    if hostname in blocked_names or hostname.endswith(".localhost"):
        raise serializers.ValidationError(f"{field_name} must not target a local network host.")
    try:
        address = ipaddress.ip_address(hostname)
        if address.is_private or address.is_loopback or address.is_link_local:
            raise serializers.ValidationError(f"{field_name} must not target a local network host.")
    except ValueError:
        pass
    return value


def validate_image_value(value):
    if not isinstance(value, str) or not value:
        raise serializers.ValidationError("Image value must be a supported image URL or data URI.")
    if value.startswith("data:"):
        match = DATA_URI_PATTERN.fullmatch(value)
        if not match:
            raise serializers.ValidationError("Malformed or unsupported image data URI.")
        encoded = match.group(2)
        if len(encoded) % 4 != 0:
            raise serializers.ValidationError("Malformed image base64 payload.")
        try:
            decoded = base64.b64decode(encoded, validate=True)
        except (binascii.Error, ValueError):
            raise serializers.ValidationError("Malformed image base64 payload.") from None
        if len(decoded) > MAX_IMAGE_DATA_URI_BYTES:
            raise serializers.ValidationError("Image payload exceeds the 5 MB limit.")
        try:
            with Image.open(BytesIO(decoded)) as image:
                image.verify()
            with Image.open(BytesIO(decoded)) as image:
                declared = match.group(1).lower()
                format_name = (image.format or "").upper()
                format_matches = {
                    "image/png": "PNG",
                    "image/jpeg": "JPEG",
                    "image/jpg": "JPEG",
                    "image/gif": "GIF",
                    "image/webp": "WEBP",
                    "image/bmp": "BMP",
                }
                if format_matches.get(declared) != format_name:
                    raise serializers.ValidationError("Image MIME type does not match the image bytes.")
                width, height = image.size
                if (
                    width < 1 or height < 1
                    or width > MAX_IMAGE_DIMENSION
                    or height > MAX_IMAGE_DIMENSION
                    or width * height > MAX_IMAGE_PIXELS
                ):
                    raise serializers.ValidationError("Image dimensions exceed the supported limits.")
        except UnidentifiedImageError:
            raise serializers.ValidationError("Image bytes are malformed or unsupported.") from None
        except (DecompressionBombError, OSError, SyntaxError):
            raise serializers.ValidationError("Image bytes are malformed or unsupported.") from None
        return value
    return validate_external_url(value, "Image URL")


def validate_rich_document(document, allow_legacy=False):
    if allow_legacy and document in ({}, None):
        return document
    if not isinstance(document, dict):
        raise serializers.ValidationError({"document": "Document must be an object."})

    try:
        import json
        encoded = json.dumps(document, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    except (TypeError, ValueError, UnicodeEncodeError):
        raise serializers.ValidationError({"document": "Document is not valid JSON."}) from None
    if len(encoded) > MAX_DOCUMENT_BYTES:
        raise serializers.ValidationError({"document": "Document exceeds the 20 MB size limit."})

    if document.get("version") != 1:
        raise serializers.ValidationError({"document": "Document version must be 1."})
    blocks = document.get("blocks")
    if not isinstance(blocks, list):
        raise serializers.ValidationError({"document": "Document blocks must be a list."})
    if len(blocks) > MAX_BLOCKS:
        raise serializers.ValidationError({"document": f"Document cannot contain more than {MAX_BLOCKS} blocks."})

    seen_ids = set()
    for index, block in enumerate(blocks):
        prefix = f"document.blocks[{index}]"
        if not isinstance(block, dict):
            raise serializers.ValidationError({prefix: "Block must be an object."})
        block_id = block.get("id")
        block_type = block.get("type")
        content = block.get("content")
        if not isinstance(block_id, str) or not block_id.strip() or len(block_id) > MAX_BLOCK_ID_CHARS:
            raise serializers.ValidationError({prefix: "Block id must be a non-empty string."})
        if block_id in seen_ids:
            raise serializers.ValidationError({prefix: "Block ids must be unique within the document."})
        seen_ids.add(block_id)
        if block_type not in BLOCK_TYPES:
            raise serializers.ValidationError({prefix: f"Unsupported block type: {block_type!r}."})
        if not isinstance(content, str):
            raise serializers.ValidationError({prefix: "Block content must be text within the size limit."})
        if block_type not in {"image", "screenshot"} and len(content) > MAX_BLOCK_CONTENT_CHARS:
            raise serializers.ValidationError({prefix: "Block content must be text within the size limit."})

        content_limit = {
            "heading": MAX_HEADING_CHARS,
            "paragraph": MAX_PARAGRAPH_CHARS,
            "equation": MAX_PARAGRAPH_CHARS,
            "bullet_list": MAX_LIST_CHARS,
            "numbered_list": MAX_LIST_CHARS,
            "code": MAX_CODE_CHARS,
            "command": MAX_CODE_CHARS,
        }.get(block_type)
        if content_limit is not None and len(content) > content_limit:
            raise serializers.ValidationError(
                {prefix: f"{block_type.title()} text exceeds the {content_limit:,} character limit."}
            )

        metadata = block.get("metadata")
        if metadata is not None and not isinstance(metadata, dict):
            raise serializers.ValidationError({prefix: "Block metadata must be an object."})
        metadata = metadata or {}
        if len(metadata) > 50:
            raise serializers.ValidationError({prefix: "Block metadata has too many fields."})

        if block_type in {"image", "screenshot"}:
            image = metadata.get("image")
            if not image:
                image = content
            if image is not None:
                validate_image_value(image)
            elif block_type in {"image", "screenshot"}:
                raise serializers.ValidationError({prefix: f"{block_type.title()} blocks require image content."})

        if block_type == "table":
            rows = metadata.get("table_rows", [])
            if not isinstance(rows, list) or len(rows) > MAX_TABLE_ROWS:
                raise serializers.ValidationError({prefix: "Table rows exceed the supported limit."})
            for row_index, row in enumerate(rows):
                if not isinstance(row, list) or len(row) > MAX_TABLE_COLUMNS:
                    raise serializers.ValidationError({prefix: f"Table row {row_index} is malformed or too large."})
                if any(not isinstance(cell, str) or len(cell) > MAX_TABLE_CELL_CHARS for cell in row):
                    raise serializers.ValidationError({prefix: f"Table row {row_index} contains malformed content."})

        if block_type == "checklist":
            items = metadata.get("checklist_items", [])
            if not isinstance(items, list) or len(items) > MAX_CHECKLIST_ITEMS:
                raise serializers.ValidationError({prefix: "Checklist item count is invalid or too large."})
            item_ids = set()
            for item_index, item in enumerate(items):
                if not isinstance(item, dict):
                    raise serializers.ValidationError({prefix: f"Checklist item {item_index} is malformed."})
                item_id = item.get("id")
                if not isinstance(item_id, str) or not item_id or len(item_id) > MAX_BLOCK_ID_CHARS:
                    raise serializers.ValidationError({prefix: f"Checklist item {item_index} is missing a valid id."})
                if item_id in item_ids:
                    raise serializers.ValidationError({prefix: "Checklist item ids must be unique."})
                item_ids.add(item_id)
                if not isinstance(item.get("text"), str) or not isinstance(item.get("checked"), bool):
                    raise serializers.ValidationError({prefix: f"Checklist item {item_index} is malformed."})
                if len(item["text"]) > MAX_CHECKLIST_ITEM_CHARS:
                    raise serializers.ValidationError(
                        {prefix: f"Checklist item {item_index} exceeds the {MAX_CHECKLIST_ITEM_CHARS} character limit."}
                    )

        if block_type in {"bullet_list", "numbered_list"}:
            lines = [line for line in content.splitlines() if line.strip()]
            if len(lines) > MAX_LIST_ITEMS:
                raise serializers.ValidationError({prefix: "List contains too many items."})

        if block_type == "url":
            if len(content) > MAX_URL_CHARS:
                raise serializers.ValidationError({prefix: f"URL exceeds the {MAX_URL_CHARS} character limit."})
            if len(metadata.get("title") or "") > MAX_RESOURCE_TITLE_CHARS:
                raise serializers.ValidationError({prefix: f"Resource title exceeds the {MAX_RESOURCE_TITLE_CHARS} character limit."})
            if len(metadata.get("description") or "") > MAX_RESOURCE_DESCRIPTION_CHARS:
                raise serializers.ValidationError({prefix: f"Resource description exceeds the {MAX_RESOURCE_DESCRIPTION_CHARS} character limit."})
            for field in ("url", "thumbnail"):
                value = metadata.get(field)
                if value:
                    validate_external_url(value, f"{prefix} {field}")

        if block_type == "image":
            alt = metadata.get("alt")
            if alt is not None and (not isinstance(alt, str) or len(alt) > MAX_IMAGE_DESCRIPTION_CHARS):
                raise serializers.ValidationError(
                    {prefix: f"Image description exceeds the {MAX_IMAGE_DESCRIPTION_CHARS} character limit."}
                )

        if "timestamp_seconds" in metadata:
            value = metadata["timestamp_seconds"]
            if (
                isinstance(value, bool)
                or not isinstance(value, (int, float))
                or value < 0
                or (isinstance(value, float) and not math.isfinite(value))
            ):
                raise serializers.ValidationError({prefix: "timestamp_seconds must be a non-negative finite number."})

    return document

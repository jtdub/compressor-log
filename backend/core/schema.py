"""Hooks that change the generated OpenAPI schema."""

from typing import Any

REQUEST_SUFFIX = "Request"


def mark_response_properties_required(result: dict[str, Any], **kwargs: Any) -> Any:
    """Mark each property of a response component as required.

    A response component is a schema whose name does not end in "Request".
    The API always sends each field of a response.
    """
    for name, schema in result.get("components", {}).get("schemas", {}).items():
        properties = schema.get("properties")
        if properties and not name.endswith(REQUEST_SUFFIX):
            schema["required"] = sorted(properties)
    return result

from django.test import Client


def test_schema_lists_health_and_config_paths(client: Client) -> None:
    response = client.get("/api/schema/?format=json")
    assert response.status_code == 200
    paths = response.json()["paths"]
    assert "/api/v1/health/" in paths
    assert "/api/v1/config/" in paths


def test_docs_page_returns_200(client: Client) -> None:
    assert client.get("/api/docs/").status_code == 200


def test_schema_has_no_basic_auth_scheme(client: Client) -> None:
    schemes = client.get("/api/schema/?format=json").json()["components"]
    assert "basicAuth" not in schemes.get("securitySchemes", {})


def test_schema_gives_the_invite_role_its_own_enum_and_splits_requests(
    client: Client,
) -> None:
    schemas = client.get("/api/schema/?format=json").json()["components"]["schemas"]
    assert schemas["InviteRoleEnum"]["enum"] == ["admin", "operator"]
    assert schemas["RoleEnum"]["enum"] == ["owner", "admin", "operator"]
    invite_request = schemas["InviteRequest"]
    assert invite_request["properties"]["role"] == {
        "$ref": "#/components/schemas/InviteRoleEnum"
    }
    assert "role" in invite_request["required"]
    assert "id" not in invite_request["properties"]

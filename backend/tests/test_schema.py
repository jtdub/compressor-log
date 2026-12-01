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
    invite = schemas["InviteRequest"]
    assert invite["properties"]["role"] == {
        "$ref": "#/components/schemas/InviteRoleEnum"
    }
    assert "role" in invite["required"]
    assert "id" not in invite["properties"]


def test_schema_marks_each_property_of_a_response_component_required(
    client: Client,
) -> None:
    schemas = client.get("/api/schema/?format=json").json()["components"]["schemas"]
    org = schemas["Org"]
    assert set(org["required"]) == set(org["properties"])
    assert {"currency", "unit_system", "timezone", "default_location"} <= set(
        org["required"]
    )


def test_schema_keeps_the_fields_of_a_request_component_optional(
    client: Client,
) -> None:
    schemas = client.get("/api/schema/?format=json").json()["components"]["schemas"]
    org_request = schemas["OrgRequest"]
    assert set(org_request["required"]) < set(org_request["properties"])
    assert "currency" not in org_request["required"]

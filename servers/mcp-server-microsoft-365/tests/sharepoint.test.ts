import { test, expect } from "vitest";
import { fixture, isolation } from "./fixture.js";
const path = "/sharepoint/mcp";
const siteId = "example.sharepoint.com" + ",12345678-abcd-4321-8210-123456789abc".repeat(2);
const site = { id: siteId, displayName: "Site" };
const driveId = "b!drive";
const libraries = { value: [{ id: driveId, driveType: "documentLibrary" }] };
const local = { name: "file", id: "id", parentReference: { driveId } };
const remote = { ...local, remoteItem: { id: "other" } };
const foreign = { ...local, parentReference: { driveId: "different" } };
isolation(path, "get_site", { siteId }, { siteId: "example.com/other" }, (user) => ({
  ...site,
  displayName: user,
}));
test("limits site results to the root host and checks library membership before item reads", async () => {
  const { call, graph, respond } = fixture(path);
  const other = siteId.replace("example", "another");
  respond(site, { value: [site, { id: other }] }, site, site, libraries);
  expect((await call("search_sites", { query: "Work" })).data.items).toEqual([site]);
  expect((await call("get_site", { siteId: other })).code).toBe("unsupported_site");
  expect((await call("browse_sharepoint", { siteId, driveId: "wrong" })).code).toBe(
    "foreign_drive"
  );
  expect(graph).toHaveBeenCalledTimes(5);
  expect(
    (await call("search_sharepoint", { siteId, driveId: "../drive", query: "work" })).code
  ).toBe("invalid_input");
  expect(graph).toHaveBeenCalledTimes(5);
});
test("browse and search omit links and foreign or remote items", async () => {
  const { call, respond, graph } = fixture(path);
  const page = { value: [remote, foreign, { ...local, "@microsoft.graph.downloadUrl": "hidden" }] };
  respond(site, libraries, site, libraries, page, site, libraries, page);
  expect((await call("list_site_libraries", { siteId })).data.items).toEqual(libraries.value);
  expect((await call("browse_sharepoint", { siteId, driveId })).data.items).toEqual([local]);
  expect((await call("search_sharepoint", { siteId, driveId, query: "abc" })).data.items).toEqual([
    local,
  ]);
  expect(String(graph.mock.calls[7][0])).toContain("/drives/b!drive/root/search(q='abc')");
});
test.each([remote, foreign])("rejects nonlocal folder metadata before children", async (entry) => {
  const { call, respond, graph } = fixture(path);
  respond(site, libraries, entry);
  expect((await call("browse_sharepoint", { siteId, driveId, folderId: "id" })).code).toBe(
    "foreign_drive"
  );
  expect(graph).toHaveBeenCalledTimes(3);
});
test("a verified local folder returns only its children", async () => {
  const { call, respond, graph } = fixture(path);
  respond(site, libraries, { ...local, folder: {} }, { value: [local] });
  expect((await call("browse_sharepoint", { siteId, driveId, folderId: "id" })).data.items).toEqual(
    [local]
  );
  expect(String(graph.mock.calls[3][0])).toContain("/drives/b!drive/items/id/children");
});
test("library beyond 25 opens only after matching its site list; bounds produce a distinct refusal", async () => {
  const { call, respond, graph } = fixture(path);
  const more = (n: number) => ({
    value: Array(25).fill({ id: "other", driveType: "documentLibrary" }),
    "@odata.nextLink": `https://graph.microsoft.com/v1.0/sites/${siteId}/drives?$skiptoken=${n}`,
  });
  respond(site, more(1), libraries, { value: [local] }, site, more(1), more(2), more(3), more(4));
  expect((await call("browse_sharepoint", { siteId, driveId })).data.items).toEqual([local]);
  expect((await call("browse_sharepoint", { siteId, driveId })).code).toBe("too_many_libraries");
  expect(graph).toHaveBeenCalledTimes(9);
});

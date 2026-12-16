import { expect, test } from "vitest";
import { fixture, isolation } from "./fixture.js";
const path = "/onedrive/mcp",
  drive = { value: [{ id: "own", driveType: "business" }] };
const local = {
  id: "a",
  name: "local",
  parentReference: { driveId: "own" },
  shared: { scope: "users" },
  "@microsoft.graph.downloadUrl": "hidden",
};
const remote = { ...local, remoteItem: { id: "another" } };
const foreign = { ...local, parentReference: { driveId: "other" } };
isolation(path, "get_onedrive_item", { id: "a" }, { id: "../other" }, (user) => ({
  ...drive,
  ...local,
  name: user,
}));
test("OneDrive does not accept drive selection or uncertain ownership", async () => {
  const { call, graph, respond } = fixture(path);
  expect((await call("browse_onedrive", { driveId: "other" })).code).toBe("invalid_input");
  expect(graph).not.toHaveBeenCalled();
  respond({ value: [...drive.value, ...drive.value] }, { id: "other", driveType: "business" });
  expect((await call("browse_onedrive")).code).toBe("foreign_drive");
});
test("OneDrive root, search and details omit links, foreign and remote entries; outward shares remain", async () => {
  const { call, graph, respond } = fixture(path);
  const page = { value: [remote, foreign, local] };
  respond(drive, page, drive, page, drive, local);
  const expected = { id: "a", name: "local", parentReference: { driveId: "own" } };
  expect((await call("browse_onedrive")).data.items).toEqual([expected]);
  expect((await call("search_onedrive", { query: "O'Neil" })).data.items).toEqual([expected]);
  expect(String(graph.mock.calls[3][0])).toContain("/me/drive/root/search(q='O%27%27Neil')");
  expect((await call("get_onedrive_item", { id: "a" })).data).toEqual(expected);
});
test.each([remote, foreign])(
  "refuses unsafe item and folder before retrieving children",
  async (value) => {
    const { call, graph, respond } = fixture(path);
    respond(drive, value, drive, value);
    expect((await call("get_onedrive_item", { id: "a" })).code).toBe("foreign_drive");
    expect((await call("browse_onedrive", { folderId: "a" })).code).toBe("foreign_drive");
    expect(graph).toHaveBeenCalledTimes(4);
  }
);
test("no drive or only libraries does not trigger automatic provisioning", async () => {
  const { call, respond, graph } = fixture(path);
  respond({ value: [] }, { value: [{ id: "lib", driveType: "documentLibrary" }] });
  for (let i = 0; i < 2; i++) expect((await call("browse_onedrive")).code).toBe("no_onedrive");
  expect(graph).toHaveBeenCalledTimes(2);
});
test("multiple business drives use the primary and warn about unverifiable hits", async () => {
  const { call, respond, graph } = fixture(path);
  respond({ value: [{ id: "extra", driveType: "business" }, ...drive.value] }, drive.value[0], {
    value: [local, { id: "b", name: "unverified" }],
  });
  const { data } = await call("search_onedrive", { query: "file" });
  expect(data.omitted).toBe(1);
  expect(data.hint).toContain("Incomplete");
  expect(data.items).toHaveLength(1);
  expect(new URL(String(graph.mock.calls[1][0])).pathname).toBe("/v1.0/me/drive");
});

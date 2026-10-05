import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client } from "../shared/schema";
import { indexClients, searchClientPage, CLIENT_PAGE_SIZE } from "../client/src/lib/clientSearch";

const clients = Array.from({ length: 268 }, (_, id) => ({
  id: id + 1, name: `Client ${id + 1}`, addressText: `Address ${id + 1}`,
  city: id === 267 ? "Durban" : null, contactPerson: id === 267 ? "Field contact" : null,
  phone: id === 267 ? "0123456789" : null, email: id === 267 ? "reports@example.test" : null,
} as Client));
const index = indexClients(clients);

test("client rendering is bounded while every client remains searchable", () => {
  const first = searchClientPage(index, "", 1);
  assert.equal(first.clients.length, CLIENT_PAGE_SIZE);
  assert.equal(first.total, 268);
  assert.equal(first.totalPages, 12);
  assert.equal(searchClientPage(index, "", 2).clients[0].id, 25);
  for (const query of ["Client 268", "Address 268", " DURBAN ", "field CONTACT", "0123456789", "REPORTS@example.test"]) {
    const result = searchClientPage(index, query, 1);
    assert.deepEqual(result.clients.map(client => client.id), [268], query);
  }
});

test("client pagination safely clamps after deleting or filtering results", () => {
  assert.equal(searchClientPage(index, "Durban", 12).page, 1);
  const last = searchClientPage(index, "", 99);
  assert.equal(last.page, 12);
  assert.equal(last.clients.length, 4);
  assert.equal(last.start, 264);
  assert.equal(searchClientPage(index, "no-such-client", 12).total, 0);
  assert.equal(searchClientPage([], "", 1).page, 1);
  assert.equal(searchClientPage(index, "", -1).page, 1);
});

import type { Client } from "@shared/schema";

export const CLIENT_PAGE_SIZE = 24;

export function indexClients(clients: Client[]) {
  return clients.map(client => ({
    client,
    text: [client.name, client.addressText, client.city, client.contactPerson, client.phone, client.email]
      .filter(Boolean).join("\n").toLowerCase(),
  }));
}

export function searchClientPage(
  index: ReturnType<typeof indexClients>,
  search: string,
  requestedPage: number,
) {
  const query = search.trim().toLowerCase();
  const matches = query ? index.filter(item => item.text.includes(query)) : index;
  const total = matches.length;
  const totalPages = Math.max(1, Math.ceil(total / CLIENT_PAGE_SIZE));
  const page = Math.max(1, Math.min(totalPages, requestedPage));
  const start = (page - 1) * CLIENT_PAGE_SIZE;
  return { clients: matches.slice(start, start + CLIENT_PAGE_SIZE).map(item => item.client), total, totalPages, page, start };
}

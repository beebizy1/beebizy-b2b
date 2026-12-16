import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it } from "vitest";
import { DataProvider } from "@/data/provider";
import { memoryAdapter } from "@/data/memory/adapter";
import { emptyConferenceContent } from "@/data/conference";
import ConferenceExtras from "./ConferenceExtras";

it("does not initialize an editable draft from the previous setup revision on first render", () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  });
  const eventId = "setup-revision-test";
  client.setQueryData(
    ["conference-extra-content", memoryAdapter.cacheScope, eventId],
    {
      revision: 1,
      document: emptyConferenceContent(),
      publishedDocument: null,
      publishedRevision: null,
    },
  );
  const panel = createElement(ConferenceExtras, {
    eventId,
    onSaved: async () => {},
  });
  const tree = createElement(DataProvider, {
    adapter: memoryAdapter,
    children: panel,
  });
  const html = renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, tree),
  );
  expect(html).toContain("Loading event details");
  expect(html).not.toContain("Save details and review preview");
  client.clear();
});

import { describe, expect, it } from "vitest";
import { renderArticlePage, renderSearchPage } from "../app/services/help-desk-article-page";

const home = "/pages/help";
const endpoint = "/apps/help-desk";
const result = (id: string, question: string, answer = "Choose Track Order below with your order number.") => ({ id, question, answer, collection: "Orders & Delivery", source: "article" as const });

describe("The Help Center's search results page", () => {
  it("lists every answer found as a card that opens it, with popular questions beside them", () => {
    const html = renderSearchPage([result("a1", "Where is my order?"), result("a2", "My order is delayed")], { home, endpoint, query: "where is my order", popular: [{ id: "p1", question: "Can I cancel my order?" }] });
    expect(html).toContain("{% layout 'theme' %}");
    expect(html).toContain("2 answers for “where is my order”");
    expect(html).toContain('href="/apps/help-desk?article=a1&amp;from=%2Fpages%2Fhelp&amp;q=where+is+my+order"');
    expect(html).toContain("Choose Track Order below with your order number.");
    expect(html).toContain("Popular questions");
    expect(html).toContain("Can I cancel my order?");
    expect(html).toContain('aria-current="page">Search results');
    // Searching again stays on the results page, and remembers the Help Desk page.
    expect(html).toContain('<form method="get" action="/apps/help-desk" role="search">');
    expect(html).toContain('name="search" value="where is my order"');
    expect(html).toContain('<input type="hidden" name="from" value="/pages/help">');
  });

  it("says what it searched instead, when nothing matched, and escapes what was typed", () => {
    expect(renderSearchPage([result("a1", "Can I cancel my order?")], { home, endpoint, query: "cancle", popular: [], correctedTo: "cancel" })).toContain("Showing results for “cancel”");
    expect(renderSearchPage([result("a1", "Where is my order?")], { home, endpoint, query: "parcel", popular: [], related: true })).toContain("No exact match for “parcel”");
    const none = renderSearchPage([], { home, endpoint, query: "<b>{{ shop }}</b>", popular: [] });
    expect(none).toContain("No answers for “&lt;b&gt;&#123;&#123; shop &#125;&#125;&lt;/b&gt;” yet");
    expect(none).not.toContain("{{ shop }}");
    expect(none).toContain("Send us a request");
  });

  it("searches from an answer's page open the results page", () => {
    const html = renderArticlePage({ id: "a1", question: "Where is my order?", answer: "Track it below.", collection: "Orders & Delivery", action: "", source: "article", url: "", image: "" },
      { home, endpoint, related: [], popular: [], query: "" });
    expect(html).toContain('<form method="get" action="/apps/help-desk" role="search">');
    expect(html).toContain('name="search"');
  });
});

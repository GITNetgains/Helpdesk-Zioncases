import { describe, expect, it, vi } from "vitest";
import { flatRatesFor } from "../app/services/help-desk-shipping";
import { loadShippingSetup } from "../app/services/help-desk-shipping.server";
import { balanceWarning } from "../app/services/help-desk-address.server";

const json = (body: unknown) => new Response(JSON.stringify(body));
const usd = (amount: string) => ({ amount, currencyCode: "USD" });
const region = (code: string) => ({ __typename: "MarketRegionCountry", code });

const usMarket = {
  conditions: { regionsCondition: { applicationLevel: "SPECIFIED", regions: { nodes: [region("US")] } } },
  delivery: { shipping: { isEnabled: true, optionDefinitions: { nodes: [
    { __typename: "DeliveryFlatRateOptionDefinition", isActive: true, currency: "USD", description: null, name: "Standard", freeDeliveryMinimumValue: usd("70.0"),
      rateGroups: { nodes: [{ rate: { price: usd("8.0") } }] } },
    { __typename: "DeliveryWeightBasedOptionDefinition", isActive: true, currency: "USD", description: "Heavy orders", name: "Freight", freeDeliveryMinimumValue: null,
      rateGroups: { nodes: [{ rates: { nodes: [{ minWeight: { value: 0, unit: "POUNDS" }, maxWeight: { value: 10, unit: "POUNDS" }, price: usd("20.0") }] } }] } },
    { __typename: "DeliveryCarrierCalculatedOptionDefinition", isActive: true, currency: "USD", description: "UPS", freeDeliveryMinimumValue: null },
    { __typename: "DeliveryFlatRateOptionDefinition", isActive: false, currency: "USD", description: null, name: "Old", freeDeliveryMinimumValue: null, rateGroups: { nodes: [] } },
  ] } } },
};
const worldMarket = {
  conditions: { regionsCondition: { applicationLevel: "ALL", regions: { nodes: [] } } },
  delivery: { shipping: { isEnabled: true, optionDefinitions: { nodes: [
    { __typename: "DeliveryValueBasedOptionDefinition", isActive: true, currency: "USD", description: null, name: "International", freeDeliveryMinimumValue: null,
      rateGroups: { nodes: [{ rates: { nodes: [{ minValue: usd("0"), maxValue: usd("100"), price: usd("30.0") }, { minValue: usd("100"), maxValue: null, price: usd("10.0") }] } }] } },
  ] } } },
};
// A child market with no shipping of its own uses its parent's.
const texasMarket = { conditions: { regionsCondition: { applicationLevel: "SPECIFIED", regions: { nodes: [{ __typename: "MarketRegionSubdivision", code: "US-TX", country: { code: "US" } }] } } }, delivery: { shipping: null } };
const disabled = { ...worldMarket, delivery: { shipping: { isEnabled: false, optionDefinitions: { nodes: [] } } } };

const marketAdmin = (marketDriven: boolean) => ({
  graphql: vi.fn(async (query: string, options?: { variables?: Record<string, unknown> }) => {
    if (query.includes("HelpDeskShippingModel")) return json({ data: { shop: { currencyCode: "USD", shopAddress: { countryCodeV2: "US" }, features: { marketDrivenShipping: marketDriven } }, deliveryPromiseSettings: { processingTime: null } } });
    if (query.includes("HelpDeskMarkets")) return json({ data: { markets: { nodes: [
      { id: "m/us", name: "United States", status: "ACTIVE", parentMarkets: { nodes: [] } },
      { id: "m/world", name: "International", status: "ACTIVE", parentMarkets: { nodes: [] } },
      { id: "m/tx", name: "Texas", status: "ACTIVE", parentMarkets: { nodes: [{ id: "m/us" }] } },
      { id: "m/off", name: "Off", status: "ACTIVE", parentMarkets: { nodes: [] } },
      { id: "m/draft", name: "Draft", status: "DRAFT", parentMarkets: { nodes: [] } },
    ] } } });
    if (query.includes("HelpDeskMarketShipping")) {
      const market = { "m/us": usMarket, "m/world": worldMarket, "m/tx": texasMarket, "m/off": disabled }[options?.variables?.id as string];
      return json({ data: { market } });
    }
    if (query.includes("HelpDeskShipping")) return json({ data: { shop: { currencyCode: "USD" }, deliveryProfiles: { nodes: [] } } });
    throw new Error(`unexpected ${query}`);
  }),
});

describe("market-driven shipping", () => {
  it("reads the shipping options from the shop's markets, not its delivery profiles", async () => {
    const admin = marketAdmin(true);
    const setup = await loadShippingSetup(admin, "markets.myshopify.com");
    expect(setup?.zones.map((zone) => [zone.name, zone.restOfWorld, zone.countries])).toEqual([
      ["United States", false, [{ code: "US", provinces: [] }]],
      ["International", true, []],
      ["Texas", false, [{ code: "US", provinces: ["TX"] }]],
    ]);
    expect(admin.graphql.mock.calls.some(([query]) => /deliveryProfiles/.test(query))).toBe(false);
    // The draft market isn't asked for.
    expect(admin.graphql.mock.calls.filter(([query]) => query.includes("HelpDeskMarketShipping"))).toHaveLength(4);
    // Flat rate, free over $70, weight tier and carrier rate; the inactive option is left out.
    expect(setup!.zones[0].rates.map((rate) => [rate.name, rate.price, rate.minTotal, rate.maxWeightOz])).toEqual([
      ["Standard", 8, null, null], ["Standard", 0, 70, null], ["Freight", 20, null, 160], ["UPS", null, null, null],
    ]);
    expect(flatRatesFor(setup!, "US", "CA", { weightOz: 40, total: 50 })).toEqual([{ name: "Standard", price: 8, currency: "USD" }, { name: "Freight", price: 20, currency: "USD" }]);
    expect(flatRatesFor(setup!, "US", "CA", { weightOz: 40, total: 90 })[0]).toEqual({ name: "Standard", price: 0, currency: "USD" });
    // Texas inherits the United States options.
    expect(setup!.zones[2].rates).toEqual(setup!.zones[0].rates);
    // Order-value tiers abroad.
    expect(flatRatesFor(setup!, "FR", "", { weightOz: null, total: 150 })).toEqual([{ name: "International", price: 10, currency: "USD" }]);
  });

  it("keeps reading delivery profiles for shops still on the legacy model", async () => {
    const admin = marketAdmin(false);
    expect(await loadShippingSetup(admin, "legacy.myshopify.com")).toMatchObject({ zones: [] });
    expect(admin.graphql.mock.calls.some(([query]) => query.includes("HelpDeskMarkets"))).toBe(false);
  });

  it("asks for the read_markets permission when it's missing", async () => {
    const admin = { graphql: vi.fn(async (query: string) => query.includes("HelpDeskShippingModel")
      ? json({ data: { shop: { currencyCode: "USD", features: { marketDrivenShipping: true } } } })
      : json({ errors: [{ message: "Access denied for markets field. Required access: `read_markets` access scope." }] })) };
    expect(await loadShippingSetup(admin, "noscope.myshopify.com")).toBeNull();
  });
});

describe("taxes recalculated on an address change", () => {
  const balance = (tax: string, outstanding: string) => ({ tax: usd(tax), outstanding: usd(outstanding) });
  it("says nothing when the taxes didn't change", () => {
    expect(balanceWarning(balance("5.00", "0.00"), balance("5.00", "0.00"))).toBe("");
    expect(balanceWarning(null, balance("5.00", "0.00"))).toBe("");
  });
  it("tells staff to collect or refund the difference", () => {
    expect(balanceWarning(balance("5.00", "0.00"), balance("7.50", "2.50"))).toBe("Shopify recalculated the taxes for the new address: $5.00 → $7.50. The customer now owes $2.50. Send an invoice or mark it as paid from the order in Shopify.");
    expect(balanceWarning(balance("5.00", "0.00"), balance("3.00", "-2.00"))).toBe("Shopify recalculated the taxes for the new address: $5.00 → $3.00. The customer is owed $2.00. Refund the difference from the order in Shopify.");
  });
});

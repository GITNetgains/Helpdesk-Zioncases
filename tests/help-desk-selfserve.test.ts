import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, rmSync } from "node:fs";

// Self-service in the request page's chat (help-desk-selfserve.server.ts),
// against a real (temporary) database and a stand-in for Shopify: the order
// can change only while it's still at the warehouse and was placed with the
// ticket's email; otherwise nothing changes and the team is asked instead.
const shop = "selfserve.myshopify.com";
vi.mock("../app/db.server", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { PrismaClient } = await import("@prisma/client");
  const dir = mkdtempSync(join(tmpdir(), "help-desk-selfserve-"));
  (globalThis as { selfServeDbDir?: string }).selfServeDbDir = dir;
  return { default: new PrismaClient({ datasourceUrl: `file:${join(dir, "test.sqlite").replaceAll("\\", "/")}` }) };
});

import db from "../app/db.server";
import { assistantTurn } from "../app/services/help-desk-assistant.server";
import { renderRequestPage } from "../app/services/help-desk-request-page";
import { ORDER_ACTIONS_MARK, selfCancelOrder, selfChangeAddress, selfEditOrder, selfServiceOptions } from "../app/services/help-desk-selfserve.server";

beforeAll(async () => {
  for (const migration of readdirSync("prisma/migrations").filter((name) => !name.endsWith(".toml")).sort()) {
    for (const statement of readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8").split(";").filter((value) => value.trim())) await db.$executeRawUnsafe(statement);
  }
});
afterAll(async () => {
  await db.$disconnect();
  rmSync((globalThis as { selfServeDbDir?: string }).selfServeDbDir!, { recursive: true, force: true });
});

// The order as Shopify returns it, still at the warehouse unless changed.
let order: Record<string, unknown>;
const freshOrder = () => ({
  id: "gid://shopify/Order/7001", legacyResourceId: "7001", name: "#1024", email: "Sandy@Example.com", createdAt: "2026-11-28T12:00:00Z", cancelledAt: null,
  displayFinancialStatus: "PAID", displayFulfillmentStatus: "UNFULFILLED", requiresShipping: true, returnStatus: "NO_RETURN", capturable: false,
  totalRefundedSet: { shopMoney: { amount: "0" } }, totalPriceSet: { shopMoney: { amount: "149.99", currencyCode: "USD" } },
  shippingAddress: { name: "Sandy Lee", address1: "1 Old Road", address2: "", city: "Austin", provinceCode: "TX", zip: "73301", countryCodeV2: "US", phone: "" },
  shippingLine: { title: "Standard" },
  lineItems: { nodes: [{ id: "gid://shopify/LineItem/1", title: "Display Case", variantTitle: "Black", sku: "ZC-DC-BLK", quantity: 2, currentQuantity: 2, unfulfilledQuantity: 2, product: { id: "gid://shopify/Product/55" }, image: null }] },
  fulfillments: [],
});
const calls: string[] = [];
const admin = {
  graphql: vi.fn(async (query: string, options?: { variables?: Record<string, unknown> }) => {
    const reply = (data: unknown) => new Response(JSON.stringify({ data }));
    if (query.includes("HelpDeskOrderById")) return reply({ order });
    if (query.includes("query HelpDeskOrder(")) return reply({ orders: { nodes: [order] } });
    if (query.includes("HelpDeskVariants")) return reply({ product: { variants: { nodes: [
      { id: "gid://shopify/ProductVariant/1", title: "Black", price: "74.99", availableForSale: true, selectedOptions: [{ name: "Color", value: "Black" }] },
      { id: "gid://shopify/ProductVariant/2", title: "Blue", price: "74.99", availableForSale: true, selectedOptions: [{ name: "Color", value: "Blue" }] },
    ] } } });
    if (query.includes("HelpDeskUpdateAddress")) { calls.push(`address ${JSON.stringify(options?.variables)}`); return reply({ orderUpdate: { order: { id: order.id }, userErrors: [] } }); }
    if (query.includes("HelpDeskCancelOrder")) { calls.push(`cancel ${JSON.stringify(options?.variables)}`); order = { ...order, cancelledAt: "2026-11-30T10:00:00Z" }; return reply({ orderCancel: { job: { id: "j1" }, orderCancelUserErrors: [] } }); }
    calls.push(`other ${query.slice(0, 60)}`);
    return reply({});
  }),
};

let token = "";
let ticketId = "";
let number = 1000;
beforeEach(async () => {
  order = freshOrder();
  calls.length = 0;
  token = Array.from({ length: 48 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
  const ticket = await db.helpDeskTicket.create({ data: {
    shop, number: ++number, requestKey: token, name: "Sandy Lee", email: "sandy@example.com", topic: "Order Inquiry", products: "[]", accessToken: token,
    details: JSON.stringify({ orderNumber: "1024" }),
  } as never });
  ticketId = ticket.id;
});

const address = { name: "Sandy Lee", address1: "308 South 2nd Street", address2: "", city: "Babylon", province: "NY", zip: "11757", country: "US", phone: "" };

describe("Self-service in the chat", () => {
  it("offers the order's items and their other colours while it's still at the warehouse", async () => {
    const options = await selfServiceOptions(db, admin, shop, token);
    expect(options).toMatchObject({ available: true, reason: "", order: { name: "#1024", addressText: expect.stringContaining("Austin") } });
    expect(options.order!.items).toEqual([expect.objectContaining({ lineItemId: "gid://shopify/LineItem/1", title: "Display Case", variant: "Black", quantity: 2,
      variants: [expect.objectContaining({ id: "gid://shopify/ProductVariant/1", title: "Black" }), expect.objectContaining({ id: "gid://shopify/ProductVariant/2", title: "Blue" })] })]);
  });

  it("changes nothing for an order that shipped, or was placed with another email", async () => {
    order = { ...freshOrder(), displayFulfillmentStatus: "FULFILLED", fulfillments: [{ createdAt: "2026-11-29T09:00:00Z", status: "SUCCESS", displayStatus: "IN_TRANSIT", deliveredAt: null, estimatedDeliveryAt: null, inTransitAt: null, trackingInfo: [] }] };
    expect(await selfServiceOptions(db, admin, shop, token)).toMatchObject({ available: false, reason: expect.stringContaining("can't be changed here") });
    expect(await selfCancelOrder(db, admin, shop, token, "Changed my mind")).toMatchObject({ ok: false });
    order = { ...freshOrder(), email: "someone@else.com" };
    expect(await selfServiceOptions(db, admin, shop, token)).toMatchObject({ available: false, reason: expect.stringContaining("different email") });
    expect(await selfCancelOrder(db, admin, shop, token, "Changed my mind")).toMatchObject({ ok: false });
    expect(await selfChangeAddress(db, admin, shop, token, address)).toMatchObject({ ok: false });
    // Shopify was never asked to change anything.
    expect(calls.filter((call) => !call.startsWith("other"))).toEqual([]);
    // A token that isn't the ticket's finds nothing.
    expect(await selfServiceOptions(db, admin, shop, "f".repeat(48))).toMatchObject({ available: false });
  });

  it("changes the shipping address in Shopify at once, as the team's button does", async () => {
    expect(await selfChangeAddress(db, admin, shop, token, { ...address, zip: "" })).toMatchObject({ ok: false, errors: { zip: expect.any(String) } });
    const result = await selfChangeAddress(db, admin, shop, token, address);
    expect(result).toMatchObject({ ok: true, message: expect.stringContaining("308 South 2nd Street") });
    expect(calls.some((call) => call.startsWith("address") && call.includes("308 South 2nd Street"))).toBe(true);
    const ticket = await db.helpDeskTicket.findUniqueOrThrow({ where: { id: ticketId } });
    expect(ticket).toMatchObject({ addressStatus: "Updated", addressDecidedBy: "Customer (self-service)", status: "Resolved" });
    expect(JSON.parse(ticket.details)).toMatchObject({ orderNumber: "1024", shipAddress1: "308 South 2nd Street", shipZip: "11757" });
  });

  it("cancels the whole order in Shopify, refunded to the original payment method", async () => {
    const result = await selfCancelOrder(db, admin, shop, token, "Ordered by mistake");
    expect(result).toMatchObject({ ok: true, message: expect.stringContaining("is cancelled") });
    const cancel = calls.find((call) => call.startsWith("cancel"))!;
    expect(cancel).toContain('"restock":true');
    expect(cancel).toContain('"notifyCustomer":true');
    const ticket = await db.helpDeskTicket.findUniqueOrThrow({ where: { id: ticketId } });
    expect(ticket.cancelStatus).toBe("Cancelled");
    expect(JSON.parse(ticket.details)).toMatchObject({ cancelScope: "Whole order", cancelReason: "Ordered by mistake" });
  }, 15_000);

  it("won't remove everything as an edit (that's a cancellation), and refuses an edit with no change", async () => {
    expect(await selfEditOrder(db, admin, shop, token, { lines: [{ lineItemId: "gid://shopify/LineItem/1", quantity: 0 }] }, true)).toMatchObject({ ok: false, message: expect.stringContaining("cancel the order instead") });
    expect(await selfEditOrder(db, admin, shop, token, { lines: [{ lineItemId: "gid://shopify/LineItem/1", quantity: 2 }] }, true)).toMatchObject({ ok: false, message: expect.stringContaining("Change a quantity") });
  });

  it("the assistant offers the buttons when the customer asks to change their order", async () => {
    const turn = await assistantTurn(db, admin, shop, ticketId, "can I change the shipping address on my order?");
    expect(turn.reply).toContain(ORDER_ACTIONS_MARK);
    expect(turn.notifyTeam).toBe(false);
    // Once it has shipped: no buttons.
    order = { ...freshOrder(), displayFulfillmentStatus: "FULFILLED", fulfillments: [{ createdAt: "2026-11-29T09:00:00Z", status: "SUCCESS", displayStatus: "IN_TRANSIT", deliveredAt: null, estimatedDeliveryAt: null, inTransitAt: null, trackingInfo: [] }] };
    expect((await assistantTurn(db, admin, shop, ticketId, "can I change the shipping address on my order?")).reply).not.toContain(ORDER_ACTIONS_MARK);
  });

  it("shows the buttons in the chat, with valid script and nothing the theme reads as Liquid", async () => {
    const ticket = await db.helpDeskTicket.findUniqueOrThrow({ where: { id: ticketId } });
    const html = renderRequestPage({ ...ticket, messages: [{ id: "m1", kind: "bot", author: "Assistant", body: `Good news!\n${ORDER_ACTIONS_MARK}`, createdAt: new Date() }] } as never,
      { imageCounts: new Map(), requestImages: 0, products: [], receivedProducts: [], canReply: true, maxImages: 3, maxLength: 5000 });
    expect(html).toContain('data-hdt-self="address"');
    expect(html).toContain('data-hdt-self="cancel"');
    expect(html).toContain('data-hdt-self="edit"');
    expect(html).not.toContain(ORDER_ACTIONS_MARK);
    // Countries and states for the address form.
    expect(html).toContain('id="hdt-countries"');
    expect(JSON.parse(html.match(/<script type="application\/json" id="hdt-countries">([\s\S]*?)<\/script>/)![1])).toContainEqual(["US", "United States"]);
    // The theme renders the page as Liquid: no tags or outputs slip in.
    const body = html.replace(/^\{% layout 'theme' %\}/, "");
    expect(body).not.toMatch(/\{\{|\{%/);
    // Every script on the page is valid JavaScript.
    for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) expect(() => new Function(code)).not.toThrow();
  });
});
